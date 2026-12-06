import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatSocket, type WebSocketLike } from './socket';

class FakeSocket implements WebSocketLike {
  readonly sent: string[] = [];
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  authOk(): void {
    this.onmessage?.({
      data: JSON.stringify({ v: 1, id: 'server-auth', type: 'auth.ok', ts: 1, data: {} }),
    });
  }

  /** 回一个 pong（带服务端回显的 nonce），用于 RTT 与看门狗测试。 */
  pong(nonce: string): void {
    this.onmessage?.({
      data: JSON.stringify({ v: 1, id: 'server-pong', type: 'pong', ts: 1, data: { nonce } }),
    });
  }

  /** 取最近一条 ping 的 nonce；没有则返回 null。 */
  lastPingNonce(): string | null {
    for (let index = this.sent.length - 1; index >= 0; index -= 1) {
      const frame = JSON.parse(this.sent[index] ?? '{}') as {
        type?: string;
        data?: { nonce?: string };
      };
      if (frame.type === 'ping' && typeof frame.data?.nonce === 'string') {
        return frame.data.nonce;
      }
    }
    return null;
  }

  serverClose(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: 'network lost' });
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ChatSocket connection state machine', () => {
  it('moves through connecting, connected, reconnecting and offline', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const statuses: string[] = [];
    const client = new ChatSocket({
      url: 'ws://localhost/ws',
      getToken: () => 'token',
      onEvent: () => undefined,
      onStatusChange: (status) => statuses.push(status),
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      reconnect: { baseMs: 100, maxMs: 100, jitter: 0 },
    });

    await client.connect();
    expect(client.currentStatus).toBe('connecting');
    const first = sockets[0];
    expect(first).toBeDefined();
    first?.open();
    expect(client.currentStatus).toBe('authenticating');
    expect(first?.sent).toHaveLength(1);

    first?.authOk();
    expect(client.currentStatus).toBe('connected');
    expect(client.isOpen).toBe(true);

    first?.serverClose();
    expect(client.currentStatus).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(100);
    expect(client.currentStatus).toBe('connecting');
    expect(sockets).toHaveLength(2);

    client.close();
    expect(client.currentStatus).toBe('offline');
    expect(statuses).toEqual([
      'connecting',
      'authenticating',
      'connected',
      'reconnecting',
      'connecting',
      'offline',
    ]);
  });

  it('stops in offline after max reconnect attempts', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const client = new ChatSocket({
      url: 'ws://localhost/ws',
      getToken: () => 'token',
      onEvent: () => undefined,
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      reconnect: { baseMs: 10, maxMs: 10, jitter: 0, maxAttempts: 1 },
    });

    await client.connect();
    sockets[0]?.open();
    sockets[0]?.authOk();
    sockets[0]?.serverClose();
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(2);
    sockets[1]?.serverClose();
    expect(client.currentStatus).toBe('offline');
  });

  it('enters offline when no access token is available', async () => {
    const client = new ChatSocket({
      url: 'ws://localhost/ws',
      getToken: () => null,
      onEvent: () => undefined,
      webSocketFactory: () => new FakeSocket(),
    });

    await client.connect();
    expect(client.currentStatus).toBe('offline');
  });

  it('enters offline when the token provider fails', async () => {
    const client = new ChatSocket({
      url: 'ws://localhost/ws',
      getToken: () => {
        throw new Error('refresh failed');
      },
      onEvent: () => undefined,
      webSocketFactory: () => new FakeSocket(),
    });

    await client.connect();
    expect(client.currentStatus).toBe('offline');
  });
});
describe('网络延迟监测（RTT）与心跳看门狗', () => {
  function connectSocket(options: {
    onRtt?: (rttMs: number) => void;
    heartbeatIntervalMs?: number;
    pongTimeoutMs?: number;
  }): { client: ChatSocket; sockets: FakeSocket[] } {
    const sockets: FakeSocket[] = [];
    const client = new ChatSocket({
      url: 'ws://localhost/ws',
      getToken: () => 'token',
      onEvent: () => undefined,
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      heartbeatIntervalMs: options.heartbeatIntervalMs ?? 25_000,
      pongTimeoutMs: options.pongTimeoutMs ?? 60_000,
      onRtt: options.onRtt,
      reconnect: { baseMs: 10, maxMs: 10, jitter: 0 },
    });
    return { client, sockets };
  }

  it('连接后立即探活，并用 pong 回显的 nonce 计算 RTT', async () => {
    vi.useFakeTimers();
    const samples: number[] = [];
    const { client, sockets } = connectSocket({ onRtt: (rtt) => samples.push(rtt) });

    await client.connect();
    sockets[0]?.open();
    sockets[0]?.authOk();

    const nonce = sockets[0]?.lastPingNonce() ?? null;
    expect(nonce).not.toBeNull();
    await vi.advanceTimersByTimeAsync(40);
    sockets[0]?.pong(nonce ?? '');

    expect(client.currentRttMs).toBe(40);
    expect(samples).toEqual([40]);
  });

  it('RTT 取最近 5 次滑动平均', async () => {
    vi.useFakeTimers();
    const samples: number[] = [];
    const { client, sockets } = connectSocket({
      heartbeatIntervalMs: 1000,
      onRtt: (rtt) => samples.push(rtt),
    });

    await client.connect();
    sockets[0]?.open();
    sockets[0]?.authOk();

    // 第一次：ping A 在 t=0 发出，100ms 后回 pong → RTT=100
    const first = sockets[0]?.lastPingNonce() ?? '';
    await vi.advanceTimersByTimeAsync(100);
    sockets[0]?.pong(first);
    expect(client.currentRttMs).toBe(100);

    // 第二次：推进到下一次心跳（t=1000）拿到 ping B，200ms 后回 pong → RTT=200
    await vi.advanceTimersByTimeAsync(900);
    const second = sockets[0]?.lastPingNonce() ?? '';
    expect(second).not.toBe(first);
    await vi.advanceTimersByTimeAsync(200);
    sockets[0]?.pong(second);

    // 平均 (100 + 200) / 2 = 150
    expect(client.currentRttMs).toBe(150);
    expect(samples.at(-1)).toBe(150);
  });

  it('超过 pongTimeout 没有 pong 时主动断开并重连（半开连接自愈）', async () => {
    vi.useFakeTimers();
    const { client, sockets } = connectSocket({
      heartbeatIntervalMs: 500,
      pongTimeoutMs: 2000,
    });

    await client.connect();
    sockets[0]?.open();
    sockets[0]?.authOk();
    expect(client.currentStatus).toBe('connected');

    // 3 秒没有任何 pong：看门狗触发 close → onclose → 退避重连
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.currentStatus).not.toBe('connected');
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
  });

  it('持续收到 pong 时看门狗不会误杀连接', async () => {
    vi.useFakeTimers();
    const { client, sockets } = connectSocket({
      heartbeatIntervalMs: 500,
      pongTimeoutMs: 2000,
    });

    await client.connect();
    sockets[0]?.open();
    sockets[0]?.authOk();

    for (let index = 0; index < 8; index += 1) {
      const nonce = sockets[0]?.lastPingNonce() ?? '';
      sockets[0]?.pong(nonce);
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(client.currentStatus).toBe('connected');
    expect(sockets).toHaveLength(1);
  });
});
