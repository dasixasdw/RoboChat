// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  unlisten: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => state.invoke(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    state.handlers.set(name, handler);
    return state.unlisten;
  }),
}));

import { TcpSocket } from './tcpSocket';

function emit(name: string, payload: unknown): void {
  state.handlers.get(name)?.({ payload });
}

async function waitForConnect(socket: TcpSocket): Promise<void> {
  await vi.waitFor(() => {
    expect(state.invoke).toHaveBeenCalledWith('tcp_connect', { url: socket['url'], tls: true });
  });
}

describe('TcpSocket', () => {
  beforeEach(() => {
    state.handlers.clear();
    state.invoke.mockReset();
    state.invoke.mockResolvedValue(undefined);
    state.unlisten.mockReset();
  });

  it('把 tcp://open|frame|close 映射为 WebSocketLike 回调', async () => {
    const socket = new TcpSocket('1.2.3.4:8001');
    const onopen = vi.fn();
    const onmessage = vi.fn();
    const onclose = vi.fn();
    socket.onopen = onopen;
    socket.onmessage = onmessage;
    socket.onclose = onclose;

    await waitForConnect(socket);
    expect(socket.readyState).toBe(0);

    emit('tcp://open', null);
    expect(socket.readyState).toBe(1);
    expect(onopen).toHaveBeenCalledTimes(1);

    emit('tcp://frame', '{"type":"ping"}');
    expect(onmessage).toHaveBeenCalledWith({ data: '{"type":"ping"}' });

    emit('tcp://close', 'server closed');
    expect(socket.readyState).toBe(3);
    expect(onclose).toHaveBeenCalledWith({ code: 1006, reason: 'server closed' });
    expect(state.unlisten).toHaveBeenCalledTimes(3);
  });

  it('send/close 调用 Tauri 命令；手动关闭不再触发 onclose', async () => {
    const socket = new TcpSocket('10.0.0.1:8001');
    const onclose = vi.fn();
    socket.onclose = onclose;
    await waitForConnect(socket);

    socket.send('{"type":"message.send"}');
    expect(state.invoke).toHaveBeenCalledWith('tcp_send', {
      payload: '{"type":"message.send"}',
    });

    socket.close();
    expect(state.invoke).toHaveBeenCalledWith('tcp_close');
    expect(state.unlisten).toHaveBeenCalledTimes(3);

    emit('tcp://close', 'late');
    expect(onclose).not.toHaveBeenCalled();
  });

  it('连接失败触发 onerror + onclose', async () => {
    state.invoke.mockRejectedValueOnce(new Error('connect failed'));
    const socket = new TcpSocket('10.0.0.1:8001');
    const onerror = vi.fn();
    const onclose = vi.fn();
    socket.onerror = onerror;
    socket.onclose = onclose;

    await vi.waitFor(() => {
      expect(onclose).toHaveBeenCalledTimes(1);
    });
    expect(onerror).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledWith(
      expect.objectContaining({ reason: expect.stringContaining('connect failed') }),
    );
  });
});
