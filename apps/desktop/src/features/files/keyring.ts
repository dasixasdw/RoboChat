/**
 * 本机文件地址（含解密密钥）的密钥环。
 *
 * 存储位置：平台安全存储
 * - Tauri 桌面端：Windows DPAPI 加密仓库（Rust `secure_storage_*`）；
 * - Web / 非 Windows：WebCrypto 加密仓库（IndexedDB，密钥不可导出）。
 *
 * 启动时把旧版逐条明文 localStorage（`botchat.files.address.<id>`）迁移进加密仓库：
 * 只有写入成功才删除旧明文，避免迁移失败导致密钥丢失。
 */

import { getPlatform } from '../../shared/platform';

const VAULT_KEY = 'botchat.files.keyring.v1';
const LEGACY_PREFIX = 'botchat.files.address.';

let cache: Map<string, string> | null = null;
let persistence: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): void {
  persistence = persistence.then(task).catch(() => {
    // 写入失败不阻断使用：本进程内仍可读取 cache，下次启动再尝试持久化
  });
}

function persist(): void {
  if (cache === null) return;
  const snapshot = JSON.stringify(Object.fromEntries(cache));
  enqueue(async () => {
    await getPlatform().secure.set(VAULT_KEY, snapshot);
  });
}

/** 收集旧版明文地址（仅 localStorage）。 */
function legacyEntries(): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) return entries;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === null || !key.startsWith(LEGACY_PREFIX)) continue;
      const value = storage.getItem(key);
      if (value !== null) entries.push([key.slice(LEGACY_PREFIX.length), value]);
    }
  } catch {
    // localStorage 不可用时忽略迁移
  }
  return entries;
}

function removeLegacyEntries(): void {
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) return;
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(LEGACY_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // ignore
  }
}

/** 启动装载：读取加密仓库并迁移旧版明文地址。 */
export async function bootstrapFileKeyring(): Promise<void> {
  if (cache !== null) return;

  const entries = new Map<string, string>();
  let raw: string | null;
  try {
    raw = await getPlatform().secure.get(VAULT_KEY);
  } catch {
    raw = null;
  }

  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [fileId, address] of Object.entries(parsed)) {
        if (typeof address === 'string') entries.set(fileId, address);
      }
    } catch {
      // 仓库内容损坏：保留空集合，后续写入会重建
    }
  }

  const legacy = legacyEntries();
  for (const [fileId, address] of legacy) entries.set(fileId, address);
  cache = entries;

  if (legacy.length > 0) {
    try {
      await getPlatform().secure.set(VAULT_KEY, JSON.stringify(Object.fromEntries(entries)));
      removeLegacyEntries();
    } catch {
      // 迁移失败：旧明文保留，下次启动重试
    }
  }
}

/** 读取文件的分享地址（含密钥）；未迁移/未保存时返回 null。 */
export function loadFileAddress(fileId: string): string | null {
  return cache?.get(fileId) ?? null;
}

export function saveFileAddress(fileId: string, address: string): void {
  cache ??= new Map();
  cache.set(fileId, address);
  persist();
}

export function removeFileAddress(fileId: string): void {
  if (cache?.delete(fileId) === true) persist();
}

/** 等待挂起的持久化完成（测试 / 退出前调用）。 */
export function flushFileKeyringPersistence(): Promise<void> {
  return persistence;
}

/** 登出时重置内存密钥环缓存，防止同机切换账号读取前一个账号的缓存。 */
export function resetFileKeyring(): void {
  cache = null;
}
