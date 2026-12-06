/** E2EE 发送模式（本地设置；关闭后消息明文发送，服务端仍不做内容解析）。 */
export type E2eeMode = 'auto' | 'ml-kem-1024' | 'hybrid-x25519-mlkem-1024' | 'polar-lac-256' | 'off';

const STORAGE_KEY = 'robochat.e2ee.mode';

function storageKeyFor(userId?: string | null): string {
  const normalized = userId?.trim();
  return normalized ? `${STORAGE_KEY}.${normalized}` : STORAGE_KEY;
}

function parseMode(raw: string | null): E2eeMode | null {
  if (
    raw === 'auto' ||
    raw === 'off' ||
    raw === 'polar-lac-256' ||
    raw === 'ml-kem-1024' ||
    raw === 'hybrid-x25519-mlkem-1024'
  ) {
    return raw;
  }
  return null;
}

export function loadE2eeMode(userId?: string | null): E2eeMode {
  try {
    const scoped = parseMode(localStorage.getItem(storageKeyFor(userId)));
    if (scoped !== null) return scoped;
    if (userId) {
      // 兼容旧版未按账号隔离的全局键（仅当全局不是 'off' 时继承，避免其他账号关闭 E2EE 污染新账号）
      const legacy = parseMode(localStorage.getItem(STORAGE_KEY));
      if (legacy !== null && legacy !== 'off') return legacy;
    }
  } catch {
    // localStorage 不可用时按默认处理
  }
  return 'auto';
}

export function saveE2eeMode(mode: E2eeMode, userId?: string | null): void {
  try {
    localStorage.setItem(storageKeyFor(userId), mode);
  } catch {
    // 忽略持久化失败：本次会话仍按内存值生效
  }
}

/** 将 UI 模式名映射为 `@robochat/crypto` 注册的底层算法 ID。 */
export function modeToAlgorithmId(mode: E2eeMode): string | null {
  if (mode === 'hybrid-x25519-mlkem-1024') return 'x25519-ml-kem-1024';
  if (mode === 'ml-kem-1024') return 'ml-kem-1024';
  if (mode === 'polar-lac-256') return 'polar-lac-256';
  return null;
}

export function modeLabel(mode: E2eeMode): string {
  if (mode === 'auto') return '自动（跟随当前算法）';
  if (mode === 'off') return '关闭 E2EE（明文）';
  if (mode === 'hybrid-x25519-mlkem-1024') return 'X25519 + ML-KEM-1024 + AES-256-GCM';
  if (mode === 'polar-lac-256') return 'PolarLAC-256 + AES-256-GCM';
  return 'ML-KEM-1024 + AES-256-GCM';
}
