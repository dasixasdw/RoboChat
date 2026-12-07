import {
  ChatSocket,
  ClientCoreRuntime,
  Outbox,
  type ClientCache,
  type MessageAck,
  type OutboxItem,
  type OutboxMessageInput,
  type SyncEngine,
  type SyncTransport,
} from '@robochat/client-core';
import type { AnyWSEvent, OutgoingEventInit } from '@robochat/ws-protocol';
import { create } from 'zustand';

import { getAccessToken } from '../../auth/store';
import { TCP_TLS, TCP_URL, WS_URL } from '../../../shared/config';
import { isTauriRuntime } from '../../../shared/platform';
import { createTcpSocketFactory } from './tcpSocket';

export type RuntimeConnectionStatus = 'online' | 'offline' | 'reconnecting';

interface RuntimeState {
  status: RuntimeConnectionStatus;
  /** 最近一次心跳 RTT（毫秒）；未连接/未测到为 null（网络延迟监测）。 */
  rttMs: number | null;
}

export const useRuntimeStore = create<RuntimeState>(() => ({ status: 'offline', rttMs: null }));

export interface OutboxSenderLike {
  send(item: OutboxMessageInput): Promise<MessageAck>;
}

export interface RuntimeDeps {
  engine: SyncEngine;
  cache: ClientCache;
  transport: SyncTransport;
  outboxSender: OutboxSenderLike;
  /** outbox 中某条消息进入 failed（永久失败）时回调，用于更新 UI。 */
  onOutboxFailed?: (item: OutboxItem) => void;
  /** 可选：自定义 token 获取器（支持过期前自动续期）；默认读取 store 中的 access_token。 */
  getToken?: () => string | null | Promise<string | null>;
}

// 模块级单例：一次只存在一个账号的 runtime。
let socket: ChatSocket | null = null;
let runtime: ClientCoreRuntime | null = null;
let outbox: Outbox | null = null;
let ownerId: string | null = null;
let startingForUserId: string | null = null;
let generation = 0;
let socketStatus = 'idle';
let networkOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let listenersRegistered = false;
let lastResumeTriggerAt = 0;
const RESUME_COOLDOWN_MS = 1500;

/** 未被 client-core 消费的服务端事件订阅者（如 conversation.member.* / conversation.updated）。 */
export type ServerEventListener = (event: AnyWSEvent) => void;
const serverEventListeners = new Set<ServerEventListener>();

/** 订阅"客户端内核未处理"的服务端事件；返回取消订阅函数。 */
export function subscribeServerEvents(listener: ServerEventListener): () => void {
  serverEventListeners.add(listener);
  return () => {
    serverEventListeners.delete(listener);
  };
}

function dispatchServerEvent(event: AnyWSEvent): void {
  for (const listener of serverEventListeners) {
    try {
      listener(event);
    } catch {
      // 单个订阅者异常不影响其它订阅者（与后端事件总线语义一致）
    }
  }
}

/** 组合 WS 状态与浏览器网络状态：断网优先显示 offline。 */
function recomputeStatus(): RuntimeConnectionStatus {
  if (!networkOnline) return 'offline';
  return mapSocketStatus(socketStatus);
}

/**
 * 窗口重新聚焦 / 网络恢复时调用：若长连接已离线或处于退避重连中，立即发起重连；
 * 若已在线则触发一次增量同步与 outbox 冲刷。
 */
export function reconnectRuntimeIfNeeded(options: { force?: boolean } = {}): void {
  if (ownerId === null || socket === null) return;
  const now = Date.now();
  if (!options.force && now - lastResumeTriggerAt < RESUME_COOLDOWN_MS) return;
  lastResumeTriggerAt = now;

  if (typeof navigator !== 'undefined') {
    networkOnline = navigator.onLine;
  }
  if (!networkOnline) {
    useRuntimeStore.setState({ status: 'offline', rttMs: null });
    return;
  }

  if (socketStatus === 'offline' || socketStatus === 'idle' || socketStatus === 'reconnecting') {
    useRuntimeStore.setState({ status: 'reconnecting' });
    void socket.connect();
    return;
  }
  if (socketStatus === 'connected' && runtime !== null) {
    void runtime.resume();
  }
}

function ensureNetworkListeners(): void {
  if (listenersRegistered || typeof window === 'undefined') return;
  listenersRegistered = true;
  window.addEventListener('online', () => {
    networkOnline = true;
    useRuntimeStore.setState({ status: recomputeStatus() });
    reconnectRuntimeIfNeeded({ force: true });
  });
  window.addEventListener('offline', () => {
    networkOnline = false;
    useRuntimeStore.setState({ status: recomputeStatus() });
  });
  window.addEventListener('focus', () => {
    reconnectRuntimeIfNeeded();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        reconnectRuntimeIfNeeded();
      }
    });
  }
}

/** 从 HTTP(S) base URL 推导 WS(S) URL。 */
export function deriveWsUrl(apiBaseUrl: string): string {
  const base = apiBaseUrl.replace(/\/$/, '');
  const ws = base.replace(/^http/, 'ws');
  return `${ws}/ws`;
}

/** 把 client-core 的 SocketStatus 映射为 UI 连接状态。 */
export function mapSocketStatus(status: string): RuntimeConnectionStatus {
  switch (status) {
    case 'connected':
      return 'online';
    case 'connecting':
    case 'authenticating':
    case 'reconnecting':
      return 'reconnecting';
    default:
      return 'offline';
  }
}

/** 启动（或复用）当前账号的 runtime。 */
export async function startRuntime(userId: string, deps: RuntimeDeps): Promise<void> {
  if (socket !== null) {
    if (ownerId === userId) return; // 同账号已启动，避免重复连接
    stopRuntime(); // 不同账号：先停旧
  } else if (startingForUserId === userId) {
    return; // 同账号正在异步 restore，避免 StrictMode 并发创建双重 ChatSocket
  }
  const gen = ++generation;
  ownerId = userId;
  startingForUserId = userId;
  ensureNetworkListeners();
  outbox = new Outbox({
    onChange: (snapshot) => {
      for (const item of snapshot.items) {
        if (item.status === 'failed') deps.onOutboxFailed?.(item);
      }
    },
  });
  runtime = new ClientCoreRuntime({
    sync: deps.engine,
    outbox,
    syncTransport: deps.transport,
    outboxSender: deps.outboxSender,
    cache: deps.cache,
  });
  try {
    await runtime.restore();
  } catch {
    // 缓存恢复失败：安全降级，继续建立连接（缓存冷启动由 ChatPage 同步流程另行处理）
  }

  // restore 期间如果发生了 stopRuntime（登出/切换账号），必须中止，杜绝僵尸长连接
  if (gen !== generation) return;
  startingForUserId = null;

  socketStatus = 'idle';
  useRuntimeStore.setState({ status: recomputeStatus(), rttMs: null });

  // B 路线：Tauri 壳内走自定义 TCP；浏览器/测试环境保留 WebSocket。
  const useTcp = isTauriRuntime();
  socket = new ChatSocket({
    url: useTcp ? TCP_URL : WS_URL,
    webSocketFactory: useTcp ? createTcpSocketFactory(TCP_TLS) : undefined,
    getToken: deps.getToken ?? (() => getAccessToken()),
    onEvent: (event) => {
      if (gen !== generation) return; // 代次保护：旧 runtime 事件丢弃
      void runtime?.handleEvent(event).then((result) => {
        if (gen !== generation) return;
        // 内核未处理的事件（会话/成员变更等）交给页面订阅者；
        // message.created / message.completed 虽被内核消费，仍需转发给页面以驱动来信通知与移除流式草稿。
        if (
          !result.handled ||
          event.type === 'message.created' ||
          event.type === 'message.completed'
        ) {
          dispatchServerEvent(event);
        }
      });
    },
    onRtt: (rttMs) => {
      if (gen !== generation) return; // 代次保护
      useRuntimeStore.setState({ rttMs });
    },
    onStatusChange: (status) => {
      if (gen !== generation) return; // 代次保护
      socketStatus = status;
      // 断开时清空延迟读数，避免离线仍显示「42ms」
      useRuntimeStore.setState({
        status: recomputeStatus(),
        rttMs: status === 'connected' ? useRuntimeStore.getState().rttMs : null,
      });
      if (status === 'connected') {
        void runtime?.resume(); // 重连成功：先同步，再冲刷 outbox
      }
    },
  });
  void socket.connect();
}

/** 停止当前账号的 runtime 并释放连接。 */
export function stopRuntime(): void {
  generation += 1;
  startingForUserId = null;
  socket?.close();
  socket = null;
  runtime = null;
  outbox = null;
  ownerId = null;
  socketStatus = 'idle';
  useRuntimeStore.setState({ status: recomputeStatus(), rttMs: null });
}

/** 把一条已加密的消息入队 outbox。 */
export async function enqueueMessage(input: OutboxMessageInput): Promise<boolean> {
  if (runtime === null) return false;
  await runtime.enqueue(input);
  return true;
}

/** 主动冲刷 outbox（在线时立即发送）。 */
export async function flushOutbox(): Promise<void> {
  if (runtime === null) return;
  await runtime.flushOutbox();
}

/** 把 outbox 中某条 failed 消息重置为 pending（重试前调用；无匹配项则 no-op）。 */
export async function retryOutboxMessage(clientMsgId: string): Promise<void> {
  if (outbox === null) return;
  await outbox.retryFailed(clientMsgId);
}

/** 暴露当前 outbox 是否有待发/失败消息（测试用）。 */
export function hasPendingOutbox(): boolean {
  return outbox !== null && outbox.entries().length > 0;
}

/**
 * 发送一条原始 WS 客户端事件（如 `ai.cancel` / `ai.retry`）。
 * 实时控制类事件不走 outbox（断线不应排队重放）；未连接时返回 false，由调用方决定反馈。
 */
export function sendRawEvent(event: OutgoingEventInit): boolean {
  if (socket === null) return false;
  return socket.send(event);
}
