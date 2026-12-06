/**
 * 自定义 TCP 传输的前端适配（B 路线）。
 *
 * `ChatSocket` 只依赖 `WebSocketLike` 的最小接口，这里用 Tauri 的
 * `tcp_connect` / `tcp_send` / `tcp_close` 命令和 `tcp://*` 事件实现同样的语义：
 * 每个 `TcpSocket` 对应一次连接尝试，断开后由 `ChatSocket` 统一调度重连。
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { WebSocketLike } from '@robochat/client-core';

const READY_OPEN = 1;
const READY_CLOSED = 3;

export class TcpSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readyState = 0;

  private unlisteners: UnlistenFn[] = [];
  private disposed = false;

  constructor(
    private readonly url: string,
    private readonly tls: boolean = true,
  ) {
    void this.start();
  }

  private async start(): Promise<void> {
    try {
      const unlisteners = await Promise.all([
        listen('tcp://open', () => {
          if (this.disposed) return;
          this.readyState = READY_OPEN;
          this.onopen?.({});
        }),
        listen<string>('tcp://frame', (event) => {
          if (this.disposed) return;
          this.onmessage?.({ data: event.payload });
        }),
        listen<string>('tcp://close', (event) => {
          this.finish(String(event.payload ?? '连接已断开'));
        }),
      ]);
      this.unlisteners = unlisteners;
      // 若在异步 listen 期间已被 close()，立刻释放监听器且不再发起 tcp_connect
      if (this.disposed) {
        this.release();
        return;
      }
      await invoke('tcp_connect', { url: this.url, tls: this.tls });
    } catch (error) {
      this.onerror?.(error);
      this.finish(error instanceof Error ? error.message : String(error));
    }
  }

  send(data: string): void {
    if (this.disposed) return;
    void invoke('tcp_send', { payload: data }).catch((error: unknown) => {
      this.onerror?.(error);
    });
  }

  close(_code?: number, _reason?: string): void {
    this.disposed = true;
    this.readyState = READY_CLOSED;
    void invoke('tcp_close').catch(() => undefined);
    this.release();
  }

  private finish(reason: string): void {
    if (this.disposed) return;
    this.disposed = true;
    this.readyState = READY_CLOSED;
    this.release();
    this.onclose?.({ code: 1006, reason });
  }

  private release(): void {
    for (const unlisten of this.unlisteners) {
      try {
        unlisten();
      } catch {
        // 忽略卸载失败（WebView 正在销毁时可能抛错）
      }
    }
    this.unlisteners = [];
  }
}

/** 供 `ChatSocket.webSocketFactory` 使用：每次连接尝试创建一个新的 TcpSocket。 */
export function createTcpSocketFactory(tls = true): (url: string) => WebSocketLike {
  return (url) => new TcpSocket(url, tls);
}
