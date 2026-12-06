/** E2EE 发送模式（本地设置；关闭后消息明文发送，服务端仍不做内容解析）。 */
export type E2eeMode = 'auto' | 'ml-kem-1024' | 'hybrid-x25519-mlkem-1024' | 'polar-lac-256' | 'off';

const STORAGE_KEY = 'robochat.e2ee.mode';

export function loadE2eeMode(): E2eeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (
      raw === 'auto' ||
      raw === 'off' ||
      raw === 'polar-lac-256' ||
      raw === 'ml-kem-1024' ||
      raw === 'hybrid-x25519-mlkem-1024'
    ) {
      return raw;
    }
  } catch {
    // localStorage 不可用时按默认处理
  }
  return 'auto';
}

export function saveE2eeMode(mode: E2eeMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // 忽略持久化失败：本次会话仍按内存值生效
  }
}

export function modeLabel(mode: E2eeMode): string {
  if (mode === 'auto') return '自动（跟随当前算法）';
  if (mode === 'off') return '关闭 E2EE（明文）';
  if (mode === 'hybrid-x25519-mlkem-1024') return 'X25519 + ML-KEM-1024 + AES-256-GCM';
  if (mode === 'polar-lac-256') return 'PolarLAC-256 + AES-256-GCM';
  return 'ML-KEM-1024 + AES-256-GCM';
}
