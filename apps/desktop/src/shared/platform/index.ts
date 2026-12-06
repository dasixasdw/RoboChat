import { createTauriPlatform } from './tauri';
import type { PlatformAdapter } from './types';
import { webPlatform } from './web';

export * from './types';

let cached: PlatformAdapter | null = null;

/** 是否运行在 Tauri 壳内（决定用 TCP 还是 WebSocket 传输）。 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && window.__TAURI_INTERNALS__ !== undefined;
}

/** 获取当前平台实现：Tauri 壳内用 Tauri 能力，浏览器内用 Web 实现。 */
export function getPlatform(): PlatformAdapter {
  if (cached !== null) return cached;
  cached = isTauriRuntime() ? createTauriPlatform() : webPlatform;
  return cached;
}
