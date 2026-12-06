/** 运行期配置：全部来自 Vite 环境变量，避免散落硬编码。 */

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8000';

// 用 `||` 而不是 `??`：CI 传入空字符串时回退到本机默认地址
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL;

export const WS_URL =
  import.meta.env.VITE_WS_URL || `${API_BASE_URL.replace(/^http/, 'ws')}/ws`;

export const TCP_TLS = import.meta.env.VITE_TCP_TLS !== 'false';

const DEFAULT_TCP_PORT = TCP_TLS ? '8443' : '8001';

/** 从 HTTP(S) base URL 推导 TCP 地址：同主机 + 默认 8001 端口。 */
export function deriveTcpUrl(apiBaseUrl: string, port: string = DEFAULT_TCP_PORT): string {
  try {
    const url = new URL(apiBaseUrl);
    return `${url.hostname}:${port}`;
  } catch {
    return `127.0.0.1:${port}`;
  }
}

/** 自定义 TCP 传输地址（`host:port`）；Tauri 壳内使用。 */
export const TCP_URL =
  import.meta.env.VITE_TCP_URL ||
  deriveTcpUrl(API_BASE_URL, import.meta.env.VITE_TCP_PORT || DEFAULT_TCP_PORT);
