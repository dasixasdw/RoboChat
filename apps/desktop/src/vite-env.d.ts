/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_WS_URL?: string;
  readonly VITE_TCP_URL?: string;
  readonly VITE_TCP_PORT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  /** Tauri 2 注入的内部对象；Web 环境下不存在 */
  __TAURI_INTERNALS__?: unknown;
}
