import { getPlatform } from '../../shared/platform';

/**
 * E2EE 身份结构（与 `@robochat/crypto` 的 `KemIdentity` 结构一致）。
 * 本地结构定义，避免直接依赖 crypto 包；后续 crypto 接入后可替换为导入类型。
 * 注意：secretKeys 是私钥，绝不能上传、不写入日志/控制台/测试报告。
 */
export interface KemIdentity {
  publicKeyBundle: string;
  secretKeys: Record<string, string>;
}

/** 账号专属身份存储 key（带版本号）。 */
export function identityStorageKey(userId: string): string {
  return `botchat.e2ee.identity.v1.${userId}`;
}

/** 校验公钥包是否为合法 JSON 结构（{v:1, keys:{...}}），对齐 crypto 的 parsePublicKeyBundle。 */
function isValidPublicKeyBundle(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; keys?: unknown };
    if (parsed.v !== 1) return false;
    if (typeof parsed.keys !== 'object' || parsed.keys === null) return false;
    return Object.values(parsed.keys as Record<string, unknown>).every(
      (value) => typeof value === 'string',
    );
  } catch {
    return false;
  }
}

/** 结构校验：publicKeyBundle 合法 JSON 包 + secretKeys 为 string 映射。 */
export function isKemIdentity(value: unknown): value is KemIdentity {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { publicKeyBundle?: unknown; secretKeys?: unknown };
  if (typeof candidate.publicKeyBundle !== 'string') return false;
  if (!isValidPublicKeyBundle(candidate.publicKeyBundle)) return false;
  if (typeof candidate.secretKeys !== 'object' || candidate.secretKeys === null) return false;
  return Object.values(candidate.secretKeys as Record<string, unknown>).every(
    (item) => typeof item === 'string',
  );
}

/** 解析并校验身份 JSON；损坏/非法时抛错（调用方进入错误态，不覆盖旧数据）。 */
function parseIdentity(raw: string): KemIdentity {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('本地身份数据损坏（JSON 解析失败），请勿删除，需手动处理');
  }
  if (!isKemIdentity(parsed)) {
    throw new Error('本地身份数据结构非法，请勿删除，需手动处理');
  }
  return parsed;
}

/**
 * 读取本地身份（私钥只存平台安全存储：Windows DPAPI / WebCrypto 加密仓库）。
 *
 * - 安全存储不存在、但旧版 localStorage 有明文身份时：迁移进安全存储并删除明文；
 * - 存在但 JSON 损坏或结构非法：抛错（不删除、不重建、不覆盖服务器公钥）。
 */
export async function loadIdentity(userId: string): Promise<KemIdentity | null> {
  const platform = getPlatform();
  const key = identityStorageKey(userId);

  // 安全存储读取异常（如仓库损坏/密钥丢失）必须向上抛出，绝不能静默当作 null 覆写已有私钥
  const raw = await platform.secure.get(key);
  if (raw !== null) return parseIdentity(raw);

  // 旧版本把私钥明文放在 localStorage：迁移成功后删除明文
  const legacy = platform.storage.get(key);
  if (legacy === null) return null;
  const migrated = parseIdentity(legacy);
  try {
    await platform.secure.set(key, JSON.stringify(migrated));
    platform.storage.remove(key);
  } catch {
    // 安全存储不可用：保留旧数据，本次仍可用，下次启动重试迁移
  }
  return migrated;
}

/** 保存身份到平台安全存储。 */
export async function saveIdentity(userId: string, identity: KemIdentity): Promise<void> {
  await getPlatform().secure.set(identityStorageKey(userId), JSON.stringify(identity));
}

export async function clearIdentity(userId: string): Promise<void> {
  const platform = getPlatform();
  const key = identityStorageKey(userId);
  await platform.secure.remove(key);
  platform.storage.remove(key);
}
