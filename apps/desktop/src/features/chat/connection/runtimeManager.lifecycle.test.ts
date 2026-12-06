// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cc = vi.hoisted(() => {
  const sockets: Array<{
    options: Record<string, unknown>;
    connect: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  }> = [];
  const runtimes: Array<{ resume: ReturnType<typeof vi.fn>; handleEvent: ReturnType<typeof vi.fn> }> = [];

  class FakeChatSocket {
    options: Record<string, unknown>;
    connect: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      this.connect = vi.fn();
      this.close = vi.fn();
      this.send = vi.fn(() => true);
      sockets.push(this);
    }
  }
  class FakeClientCoreRuntime {
    restore = vi.fn(async () => {});
    resume = vi.fn(async () => ({ sync: {}, outbox: { sent: 0, remaining: 0, blocked: false } }));
    enqueue = vi.fn(async () => ({ status: 'queued', item: {} }));
    flushOutbox = vi.fn(async () => ({ sent: 0, remaining: 0, blocked: false }));
    handleEvent = vi.fn(async () => ({ handled: false }));
    constructor() {
      runtimes.push(this);
    }
  }
  class FakeOutbox {
    onChange?: (s: { items: unknown[] }) => void;
    restore = vi.fn(async () => {});
    retryFailed = vi.fn(async () => {});
    flush = vi.fn(async () => ({ sent: 0, remaining: 0, blocked: false }));
    entries = vi.fn(() => []);
    constructor(opts?: { onChange?: (s: { items: unknown[] }) => void }) {
      this.onChange = opts?.onChange;
    }
  }
  return { ChatSocket: FakeChatSocket, ClientCoreRuntime: FakeClientCoreRuntime, Outbox: FakeOutbox, sockets, runtimes };
});

vi.mock('@robochat/client-core', () => ({
  ChatSocket: cc.ChatSocket,
  ClientCoreRuntime: cc.ClientCoreRuntime,
  Outbox: cc.Outbox,
}));

vi.mock('../../auth/store', () => ({
  getAccessToken: () => 'test-token',
}));

import {
  sendRawEvent,
  startRuntime,
  stopRuntime,
  subscribeServerEvents,
  useRuntimeStore,
  type RuntimeDeps,
} from './runtimeManager';

function deps(): RuntimeDeps {
  return {
    engine: {},
    cache: { load: async () => null, save: async () => {} },
    transport: {},
    outboxSender: { send: async () => ({ client_msg_id: 'c', message_id: 'm', seq: 1, created_at: 'x' }) },
  } as unknown as RuntimeDeps;
}

beforeEach(() => {
  cc.sockets.length = 0;
  cc.runtimes.length = 0;
  stopRuntime();
  window.dispatchEvent(new Event('online')); // 重置网络状态
  useRuntimeStore.setState({ status: 'offline' });
});

describe('runtime 生命周期', () => {
  it('启动账号 A 会创建 ChatSocket 并 connect', async () => {
    await startRuntime('A', deps());
    expect(cc.sockets).toHaveLength(1);
    expect(cc.sockets[0]?.connect).toHaveBeenCalled();
  });

  it('同一账号重复启动不会创建第二个连接', async () => {
    await startRuntime('A', deps());
    await startRuntime('A', deps());
    expect(cc.sockets).toHaveLength(1);
  });

  it('切换到 B 时停止旧 socket 并为 B 创建新 socket', async () => {
    await startRuntime('A', deps());
    await startRuntime('B', deps());
    expect(cc.sockets).toHaveLength(2);
    expect(cc.sockets[0]?.close).toHaveBeenCalled();
    expect(cc.sockets[1]?.connect).toHaveBeenCalled();
  });

  it('stopRuntime 关闭 socket 并置 offline', async () => {
    await startRuntime('A', deps());
    stopRuntime();
    expect(cc.sockets[0]?.close).toHaveBeenCalled();
    expect(useRuntimeStore.getState().status).toBe('offline');
  });

  it('多次 stop 不抛异常', async () => {
    await startRuntime('A', deps());
    stopRuntime();
    expect(() => stopRuntime()).not.toThrow();
  });

  it('A→B→A 后第一次 A 的旧 socket 回调被丢弃', async () => {
    await startRuntime('A', deps());
    const socketA = cc.sockets[0]!;
    const onEventA = socketA.options.onEvent as (e: unknown) => void;
    const onStatusA = socketA.options.onStatusChange as (s: string) => void;

    await startRuntime('B', deps());
    await startRuntime('A', deps());

    useRuntimeStore.setState({ status: 'online' });
    onStatusA('offline');
    expect(useRuntimeStore.getState().status).toBe('online');

    onEventA({ type: 'message.created', data: {} });
  });

  it('offline 事件使状态变为 offline', async () => {
    await startRuntime('A', deps());
    // 模拟 WS 已连接
    const onStatus = cc.sockets[0]!.options.onStatusChange as (s: string) => void;
    onStatus('connected');
    expect(useRuntimeStore.getState().status).toBe('online');

    // 浏览器 offline 事件（DevTools Offline 不触发 WS 断开）
    window.dispatchEvent(new Event('offline'));
    expect(useRuntimeStore.getState().status).toBe('offline');
  });

  it('online 事件恢复状态并触发 resume（即使 WS 未断开）', async () => {
    await startRuntime('A', deps());
    const onStatus = cc.sockets[0]!.options.onStatusChange as (s: string) => void;
    onStatus('connected');
    window.dispatchEvent(new Event('offline'));
    expect(useRuntimeStore.getState().status).toBe('offline');

    cc.runtimes[0]?.resume.mockClear();
    window.dispatchEvent(new Event('online'));
    expect(useRuntimeStore.getState().status).toBe('online');
    expect(cc.runtimes[0]?.resume).toHaveBeenCalled();
  });
});

describe('serverEvent 转发（subscribeServerEvents）', () => {
  it('message.completed 即使被 runtime 消费，也会转发给页面订阅者', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeServerEvents(listener);
    try {
      await startRuntime('A', deps());
      const onEvent = cc.sockets[0]!.options.onEvent as (e: unknown) => void;
      cc.runtimes[0]!.handleEvent.mockResolvedValue({
        handled: true,
        kind: 'message',
        committed: 1,
        buffered: 0,
      });

      const event = { type: 'message.completed', data: { run_id: 'r1', draft_id: 'd1', message: {} } };
      onEvent(event);

      await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(event));
    } finally {
      unsubscribe();
    }
  });

  it('message.delta / message.failed 未消费时转发给页面订阅者', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeServerEvents(listener);
    try {
      await startRuntime('A', deps());
      const onEvent = cc.sockets[0]!.options.onEvent as (e: unknown) => void;
      cc.runtimes[0]!.handleEvent.mockResolvedValue({ handled: false });

      const delta = { type: 'message.delta', data: {} };
      onEvent(delta);
      await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(delta));

      listener.mockClear();
      const failed = { type: 'message.failed', data: {} };
      onEvent(failed);
      await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(failed));
    } finally {
      unsubscribe();
    }
  });

  it('被 runtime 消费的 message.created 仍转发给页面通知订阅者，其他已消费事件（如 message.ack）不转发', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeServerEvents(listener);
    try {
      await startRuntime('A', deps());
      const onEvent = cc.sockets[0]!.options.onEvent as (e: unknown) => void;
      cc.runtimes[0]!.handleEvent.mockResolvedValue({
        handled: true,
        kind: 'message',
        committed: 1,
        buffered: 0,
      });

      onEvent({ type: 'message.ack', data: {} });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(listener).not.toHaveBeenCalled();

      onEvent({ type: 'message.created', data: {} });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(listener).toHaveBeenCalledWith({ type: 'message.created', data: {} });
    } finally {
      unsubscribe();
    }
  });
});

describe('sendRawEvent', () => {
  it('未启动 runtime 时返回 false（不发送）', () => {
    stopRuntime();
    expect(sendRawEvent({ type: 'ai.cancel', data: { run_id: 'r1' } })).toBe(false);
  });

  it('启动后把事件透传给 socket.send 并返回其返回值', async () => {
    await startRuntime('A', deps());
    const event = { id: 'e1', type: 'ai.retry', data: { run_id: 'r1' } };
    expect(sendRawEvent(event)).toBe(true);
    expect(cc.sockets[0]?.send).toHaveBeenCalledWith(event);
  });
});
