/**
 * 平台无关的聊天长连接状态机。
 *
 * 职责：
 *  - 连接生命周期：connect → auth 握手 → open → 断线自动重连（指数退避）；
 *  - 心跳：open 后周期性 ping，服务端回 pong；
 *  - 事件解析：信封校验后交给上层（不掺业务逻辑）。
 *
 * 不依赖浏览器/React/Tauri：WebSocket 通过工厂注入，便于测试与 Web 端复用。
 */
import {
  buildEnvelope,
  parseEnvelope,
  type AnyWSEvent,
  type OutgoingEventInit,
} from '@robochat/ws-protocol';

import { computeBackoff, type BackoffOptions } from './backoff';

export type SocketStatus =
  'idle' | 'connecting' | 'authenticating' | 'connected' | 'reconnecting' | 'offline';

export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  readyState: number;
}

export interface ChatSocketOptions {
  /** ws://127.0.0.1:8000/ws */
  url: string;
  /** 取当前 access token（异步：可能要先刷新） */
  getToken: () => string | null | Promise<string | null>;
  onEvent: (event: AnyWSEvent) => void;
  onStatusChange?: (status: SocketStatus) => void;
  onError?: (error: Error) => void;
  /** 测试注入；默认使用全局 WebSocket */
  webSocketFactory?: (url: string) => WebSocketLike;
  reconnect?: BackoffOptions & {
    enabled?: boolean;
    /** 连续重连尝试上限；达到后进入 offline。默认无限重试。 */
    maxAttempts?: number;
  };
  /** 心跳间隔，默认 25s */
  heartbeatIntervalMs?: number;
  /** 连续多久没收到 pong 视为断线并重连，默认 60s；0 表示关闭看门狗 */
  pongTimeoutMs?: number;
  /** RTT 变化回调（毫秒，最近 5 次滑动平均）；用于网络延迟监测 UI */
  onRtt?: (rttMs: number) => void;
  /** 握手超时，默认 8s */
  handshakeTimeoutMs?: number;
}

export class ChatSocket {
  private readonly options: ChatSocketOptions;
  private status: SocketStatus = 'idle';
  private socket: WebSocketLike | null = null;
  private attempt = 0;
  private manualClose = false;
  /** 连接代际号：每次 open()/close() 递增，确保过期 socket 回调与并发 await 不污染当前状态。 */
  private connGen = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** 心跳看门狗：长时间没有 pong 就主动断开重连（半开连接自愈）。 */
  private pongWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  /** 已发出但还没回来的 ping：nonce → 发送时间（用于算 RTT）。 */
  private readonly pendingPings = new Map<string, number>();
  /** 最近若干次 RTT 采样（毫秒）。 */
  private readonly rttSamples: number[] = [];
  private lastRttMs: number | null = null;
  private lastPongAt = 0;

  constructor(options: ChatSocketOptions) {
    this.options = options;
  }

  get currentStatus(): SocketStatus {
    return this.status;
  }

  get isOpen(): boolean {
    return this.status === 'connected';
  }

  /** 最近一次 RTT（毫秒，5 次滑动平均）；未测到返回 null。 */
  get currentRttMs(): number | null {
    return this.lastRttMs;
  }

  async connect(): Promise<void> {
    if (
      this.status === 'connecting' ||
      this.status === 'authenticating' ||
      this.status === 'connected'
    ) {
      return;
    }
    this.manualClose = false;
    this.clearTimers();
    this.attempt = 0;
    await this.open();
  }

  close(): void {
    this.manualClose = true;
    this.connGen += 1;
    this.clearTimers();
    const current = this.socket;
    this.socket = null;
    current?.close(1000, 'client closed');
    this.setStatus('offline');
  }

  /** 发送事件；未连接时返回 false（由上层决定排队策略，M1 客户端 outbox 负责重发）。 */
  send(event: OutgoingEventInit): boolean {
    if (this.status !== 'connected' || this.socket === null) return false;
    this.socket.send(JSON.stringify(buildEnvelope(event)));
    return true;
  }

  private setStatus(next: SocketStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.options.onStatusChange?.(next);
  }

  private createSocket(): WebSocketLike {
    if (this.options.webSocketFactory) return this.options.webSocketFactory(this.options.url);
    return new WebSocket(this.options.url) as unknown as WebSocketLike;
  }

  private async open(): Promise<void> {
    const gen = ++this.connGen;
    this.clearTimers();
    this.setStatus('connecting');
    let token: string | null;
    try {
      token = await this.options.getToken();
    } catch (error) {
      if (gen !== this.connGen || this.manualClose) return;
      this.options.onError?.(toError(error, '获取访问令牌失败'));
      if (
        typeof error === 'object' &&
        error !== null &&
        'retryable' in error &&
        (error as { retryable?: unknown }).retryable === true
      ) {
        this.scheduleReconnect();
        return;
      }
      this.setStatus('offline');
      return;
    }
    if (gen !== this.connGen || this.manualClose) return;
    if (!token) {
      this.setStatus('offline');
      this.options.onError?.(new Error('缺少访问令牌，无法建立长连接'));
      return;
    }

    let socket: WebSocketLike;
    try {
      socket = this.createSocket();
    } catch (error) {
      if (gen !== this.connGen || this.manualClose) return;
      this.setStatus('offline');
      this.options.onError?.(toError(error, '创建 WebSocket 连接失败'));
      return;
    }
    if (gen !== this.connGen || this.manualClose) {
      socket.close(1000, 'stale socket');
      return;
    }
    this.socket = socket;

    this.handshakeTimer = setTimeout(() => {
      if (gen !== this.connGen || this.socket !== socket) return;
      this.options.onError?.(new Error('WS 握手超时'));
      socket.close(4401, 'auth timeout');
    }, this.options.handshakeTimeoutMs ?? 8000);

    socket.onopen = () => {
      if (gen !== this.connGen || this.socket !== socket) return;
      this.setStatus('authenticating');
      socket.send(JSON.stringify(buildEnvelope({ type: 'auth', data: { token } })));
    };

    socket.onmessage = (event: { data: unknown }) => {
      if (gen !== this.connGen || this.socket !== socket) return;
      this.handleIncoming(event.data);
    };

    socket.onerror = () => {
      if (gen !== this.connGen || this.socket !== socket) return;
      this.options.onError?.(new Error('WS 连接错误'));
    };

    socket.onclose = () => {
      if (gen !== this.connGen || this.socket !== socket) return;
      this.socket = null;
      this.clearTimers();
      if (this.manualClose) {
        this.setStatus('offline');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private handleIncoming(raw: unknown): void {
    let envelope;
    try {
      envelope = parseEnvelope(raw);
    } catch (error) {
      this.options.onError?.(new Error(`WS 帧格式不合法: ${String(error)}`));
      return;
    }

    if (envelope.type === 'auth.ok') {
      this.attempt = 0;
      this.clearHandshakeTimer();
      this.setStatus('connected');
      this.startHeartbeat();
      return;
    }

    // 心跳回包：记录存活时间 + 计算 RTT（网络延迟监测），仍透传给上层（不改变既有行为）。
    if (envelope.type === 'pong') {
      this.lastPongAt = Date.now();
      const nonce = (envelope.data as { nonce?: string } | undefined)?.nonce;
      if (typeof nonce === 'string') {
        const sentAt = this.pendingPings.get(nonce);
        if (sentAt !== undefined) {
          this.pendingPings.delete(nonce);
          this.recordRtt(Date.now() - sentAt);
        }
      }
    }

    // 握手阶段的错误：交给上层展示并停止自动重连（如 token 失效）
    if (this.status === 'authenticating' && envelope.type === 'error') {
      const data = envelope.data as { code?: string } | undefined;
      this.manualClose = true;
      this.connGen += 1;
      this.options.onError?.(new Error(data?.code ?? 'AUTH_FAILED'));
      this.clearTimers();
      this.setStatus('offline');
      const current = this.socket;
      this.socket = null;
      current?.close(4403, 'auth failed');
      return;
    }

    // 未完成 auth.ok 前不向业务层透传未鉴权帧
    if (this.status !== 'connected') return;

    this.options.onEvent(envelope as unknown as AnyWSEvent);
  }

  private startHeartbeat(): void {
    this.clearHeartbeatTimer();
    const interval = this.options.heartbeatIntervalMs ?? 25_000;
    const sendPing = (): void => {
      const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      this.pendingPings.set(nonce, Date.now());
      // 防止长时间无回包时 Map 无限增长
      if (this.pendingPings.size > 32) {
        const oldest = this.pendingPings.keys().next().value;
        if (oldest !== undefined) this.pendingPings.delete(oldest);
      }
      this.send({ type: 'ping', data: { nonce } });
    };
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(sendPing, interval);
    // 连接建立后立即探活一次，尽快拿到首个 RTT（不必等 25s）
    sendPing();
    this.startPongWatchdog();
  }

  /**
   * 心跳看门狗：超过 `pongTimeoutMs` 没收到 pong → 认为连接已半开（Wi-Fi 切换、代理挂死等），
   * 主动关闭以触发 `onclose` → 自动重连。与 docs/protocol.md §2「60s 无 pong 视为断线」对齐。
   */
  private startPongWatchdog(): void {
    this.clearPongWatchdog();
    const timeout = this.options.pongTimeoutMs ?? 60_000;
    if (timeout <= 0) return;
    const tick = Math.max(1000, Math.min(5_000, Math.floor(timeout / 4)));
    const gen = this.connGen;
    this.pongWatchdogTimer = setInterval(() => {
      if (gen !== this.connGen || this.status !== 'connected') return;
      if (Date.now() - this.lastPongAt <= timeout) return;
      this.options.onError?.(new Error('心跳超时：长时间未收到 pong，主动重连'));
      this.lastPongAt = Date.now();
      const socket = this.socket;
      this.clearTimers();
      // 保留 this.socket 引用直至 socket.close() 同步触发 onclose（避免跳过重连），若异步未触发则兜底重连
      socket?.close(4000, 'heartbeat timeout');
      if (this.socket === socket && gen === this.connGen) {
        this.socket = null;
        if (!this.manualClose) this.scheduleReconnect();
      }
    }, tick);
  }

  private recordRtt(rttMs: number): void {
    if (!Number.isFinite(rttMs) || rttMs < 0) return;
    this.rttSamples.push(rttMs);
    while (this.rttSamples.length > 5) this.rttSamples.shift();
    const average = Math.round(
      this.rttSamples.reduce((total, sample) => total + sample, 0) / this.rttSamples.length,
    );
    this.lastRttMs = average;
    this.options.onRtt?.(average);
  }

  private scheduleReconnect(): void {
    const reconnect = this.options.reconnect ?? {};
    if (reconnect.enabled === false) {
      this.setStatus('offline');
      return;
    }
    if (reconnect.maxAttempts !== undefined && this.attempt >= reconnect.maxAttempts) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('reconnecting');
    const delay = computeBackoff(this.attempt, reconnect);
    this.attempt += 1;
    this.clearReconnectTimer();
    const scheduledGen = this.connGen;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (scheduledGen !== this.connGen || this.manualClose) return;
      void this.open();
    }, delay);
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearPongWatchdog(): void {
    if (this.pongWatchdogTimer !== null) {
      clearInterval(this.pongWatchdogTimer);
      this.pongWatchdogTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHandshakeTimer();
    this.clearHeartbeatTimer();
    this.clearPongWatchdog();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

function toError(error: unknown, fallback: string): Error {
  if (error instanceof Error) return error;
  const message = typeof error === 'string' && error.length > 0 ? error : fallback;
  return new Error(message);
}
