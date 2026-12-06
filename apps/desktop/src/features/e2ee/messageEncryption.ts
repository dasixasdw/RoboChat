import type { CipherEnvelopeV2, E2eeClient } from '@robochat/crypto';
import type { MessageOut } from '@robochat/api-client';
import { ApiError } from '@robochat/shared';

import { apiClient } from '../auth/api';
import { getE2eeClient } from './e2eeManager';
import { loadE2eeMode } from './mode';
import { loadPeerKey, savePeerKey } from './peerKeyCache';

/** 可诊断的 E2EE 发送/解密错误（不含私钥/identity/token 内容）。 */
export class E2eeMessageError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'E2eeMessageError';
    this.code = code;
  }
}

/** 获取 direct 会话中除当前用户外的唯一对方 userId（依据成员，不推断用户名）。 */
export async function getPeerUserId(
  conversationId: string,
  currentUserId: string,
): Promise<string> {
  const members = await apiClient.listMembers(conversationId);
  const others = members.filter(
    (member) => member.principal_type === 'user' && member.principal_id !== currentUserId,
  );
  if (others.length === 0) {
    throw new E2eeMessageError('会话中没有其他成员', 'PEER_NOT_FOUND');
  }
  if (others.length > 1) {
    throw new E2eeMessageError('当前会话不是单聊，无法确定对方', 'NOT_DIRECT');
  }
  const peer = others[0];
  if (peer == null) throw new E2eeMessageError('无法确定对方成员', 'PEER_NOT_FOUND');
  return peer.principal_id;
}

export interface ConversationRecipient {
  principalId: string;
  principalType: 'user' | 'bot';
}

/**
 * 取会话内除自己外的活跃成员（人类用户 + Bot，未退出）。
 *
 * Bot 作为独立 E2EE Principal 参与加密（方案 S），因此纳入接收者集合；
 * 纯人类会话行为不变（仍只返回 user）。
 */
export async function getConversationRecipientIds(
  conversationId: string,
  currentUserId: string,
): Promise<ConversationRecipient[]> {
  const members = await apiClient.listMembers(conversationId);
  return members
    .filter((member) => member.principal_type === 'user' || member.principal_type === 'bot')
    .filter((member) => member.left_at === null || member.left_at === undefined)
    .filter((member) => member.principal_id !== currentUserId)
    .map((member) => ({
      principalId: member.principal_id,
      principalType: member.principal_type as 'user' | 'bot',
    }));
}

/**
 * 加密明文（解析会话对方 → 取公钥 → 加密），返回可直接入队/发送的 CipherEnvelopeV2。
 * 在线优先实时获取；网络错误时回退使用本地非敏感公钥缓存（无缓存则明确失败）。
 */
export async function encryptMessageForSend(
  plaintext: string,
  conversationId: string,
  currentUserId: string,
): Promise<CipherEnvelopeV2> {
  const mode = loadE2eeMode(currentUserId);
  if (mode === 'off') {
    // 用户显式关闭 E2EE：发送 v=0 明文信封；服务端仍按密文容器原样存储。
    return {
      v: 0,
      alg: 'NONE',
      body: { text: plaintext },
      keys: {},
    } as unknown as CipherEnvelopeV2;
  }
  try {
    const recipients = await resolveRecipients(conversationId, currentUserId);
    return await encryptForRecipients(plaintext, recipients, currentUserId);
  } catch (error) {
    // 非网络错误（401/403/无效公钥/格式错误）不当作断网处理，直接抛给上层。
    if (!(error instanceof ApiError) || error.retryable !== true) throw error;
    // 网络错误：尝试本地缓存（复用 encryptForRecipients 以严格遵循当前 E2EE 模式）
    const cached = loadPeerKey(currentUserId, conversationId);
    if (cached == null) {
      throw new E2eeMessageError('当前离线且无对方公钥缓存，无法加密发送', 'NO_PEER_KEY_CACHE');
    }
    return encryptForRecipients(
      plaintext,
      [{ userId: cached.peerUserId, publicKeyBundle: cached.publicKeyBundle, isBot: false }],
      currentUserId,
    );
  }
}

export interface ResolvedRecipient {
  userId: string;
  publicKeyBundle: string;
  isBot: boolean;
}

/**
 * 拉取会话成员的接收者公钥列表（服务端在线获取）。
 * - 人类成员走 `GET /users/{id}/public-key`；
 * - Bot 成员走 `GET /bots/{id}/public-key`；
 * - 纯人类单聊顺带写入离线公钥缓存，供断网发送回退。
 */
export async function resolveRecipients(
  conversationId: string,
  currentUserId: string,
): Promise<ResolvedRecipient[]> {
  const recipients = await getConversationRecipientIds(conversationId, currentUserId);
  if (recipients.length === 0) {
    throw new E2eeMessageError('会话中没有其他成员', 'PEER_NOT_FOUND');
  }
  const resolved: ResolvedRecipient[] = [];
  for (const recipient of recipients) {
    const publicKey =
      recipient.principalType === 'bot'
        ? (await apiClient.getBotPublicKey(recipient.principalId)).public_key
        : (await apiClient.getPublicKey(recipient.principalId)).public_key;
    resolved.push({
      userId: recipient.principalId,
      publicKeyBundle: publicKey,
      isBot: recipient.principalType === 'bot',
    });
    if (recipients.length === 1 && recipient.principalType === 'user') {
      // 仅纯人类单聊缓存（缓存结构是"每会话一个对方公钥"）
      savePeerKey(currentUserId, conversationId, recipient.principalId, publicKey);
    }
  }
  return resolved;
}

/**
 * 对一组接收者加密。含 Bot 时强制使用 ML-KEM-768/1024（Bot 不支持 512），
 * 纯人类会话仍使用当前选中算法。
 */
function bundleHasAlgorithm(bundle: string, algorithmId: string): boolean {
  try {
    const parsed = JSON.parse(bundle) as { keys?: Record<string, unknown> };
    return typeof parsed.keys?.[algorithmId] === 'string';
  } catch {
    return false;
  }
}

function pickCommonAlgorithm(
  recipients: ResolvedRecipient[],
  candidates: string[],
): string | undefined {
  return candidates.find((id) => recipients.every((r) => bundleHasAlgorithm(r.publicKeyBundle, id)));
}

export async function encryptForRecipients(
  plaintext: string,
  recipients: ResolvedRecipient[],
  currentUserId: string,
): Promise<CipherEnvelopeV2> {
  const client = getE2eeClient(currentUserId);
  if (client === null) throw new E2eeMessageError('E2EE 尚未初始化', 'E2EE_NOT_READY');
  const mode = loadE2eeMode(currentUserId);
  const hasBot = recipients.some((r) => r.isBot);

  let algorithmId: string | undefined;
  if (mode === 'polar-lac-256') {
    algorithmId = 'polar-lac-256';
  } else if (mode === 'ml-kem-1024') {
    // 显式选择高强度算法时禁止静默降级至 ml-kem-768 / ml-kem-512
    const matched = pickCommonAlgorithm(recipients, ['ml-kem-1024']);
    if (matched === undefined) {
      throw new E2eeMessageError(
        '会话成员不支持 ML-KEM-1024，已拒绝静默降级为弱算法',
        'ALGORITHM_UNSUPPORTED',
      );
    }
    algorithmId = matched;
  } else if (mode === 'hybrid-x25519-mlkem-1024') {
    if (!hasBot) {
      const matched = pickCommonAlgorithm(recipients, ['x25519-ml-kem-1024']);
      if (matched === undefined) {
        throw new E2eeMessageError(
          '会话成员不支持 X25519+ML-KEM-1024 混合加密，已拒绝静默降级',
          'ALGORITHM_UNSUPPORTED',
        );
      }
      algorithmId = matched;
    } else {
      // Bot 仅支持 ML-KEM-1024/768（不支持 X25519 混合），禁止降级至 ml-kem-512
      const matched = pickCommonAlgorithm(recipients, ['ml-kem-1024', 'ml-kem-768']);
      if (matched === undefined) {
        throw new E2eeMessageError(
          '会话成员不支持 ML-KEM-1024/768，已拒绝静默降级为弱算法',
          'ALGORITHM_UNSUPPORTED',
        );
      }
      algorithmId = matched;
    }
  } else if (hasBot) {
    algorithmId = pickBotAlgorithm(client);
  }
  return client.encrypt(
    plaintext,
    recipients.map((r) => ({ userId: r.userId, publicKeyBundle: r.publicKeyBundle })),
    algorithmId,
  );
}

/** 为含 Bot 的会话选择 ML-KEM-768/1024。 */
function pickBotAlgorithm(client: E2eeClient): string {
  const available = client.availableAlgorithms.filter((a) => a.available).map((a) => a.id);
  if (available.includes('ml-kem-768')) return 'ml-kem-768';
  if (available.includes('ml-kem-1024')) return 'ml-kem-1024';
  throw new E2eeMessageError(
    '当前客户端缺少 ML-KEM-768/1024 密钥，无法给 Bot 发消息',
    'BOT_KEM_UNAVAILABLE',
  );
}

/** 获取对方公钥并加密明文；传入 publicKeyBundle 时不再发起公钥请求。 */
export async function encryptForPeer(
  plaintext: string,
  peerUserId: string,
  currentUserId: string,
  publicKeyBundle?: string,
): Promise<CipherEnvelopeV2> {
  const client = getE2eeClient(currentUserId);
  if (client === null) throw new E2eeMessageError('E2EE 尚未初始化', 'E2EE_NOT_READY');
  const bundle = publicKeyBundle ?? (await apiClient.getPublicKey(peerUserId)).public_key;
  return client.encrypt(plaintext, [{ userId: peerUserId, publicKeyBundle: bundle }]);
}

export interface SendEncryptedOptions {
  conversationId: string;
  plaintext: string;
  currentUserId: string;
  clientMsgId: string;
}

/** 完整真实发送：获取对方 → 取公钥 → 加密 → 发送，返回服务端 MessageOut。 */
export async function sendEncryptedMessage(
  options: SendEncryptedOptions,
): Promise<MessageOut> {
  const envelope = await encryptMessageForSend(
    options.plaintext,
    options.conversationId,
    options.currentUserId,
  );
  return apiClient.sendMessage(options.conversationId, {
    client_msg_id: options.clientMsgId,
    kind: 'text',
    content: envelope,
  });
}

/** 解密单个密文信封，返回明文；失败抛错（调用方负责降级，绝不展示密文）。 */
export async function decryptMessageContent(
  content: unknown,
  currentUserId: string,
): Promise<string> {
  const plain = content as { v?: number; body?: { text?: string } } | null;
  if (plain?.v === 0 && typeof plain.body?.text === 'string') {
    // 仅当本机用户显式关闭 E2EE 时接受 v=0 明文信封，阻断被攻陷服务端/MITM 静默明文降级伪造
    if (loadE2eeMode(currentUserId) !== 'off') {
      throw new E2eeMessageError(
        '收到未加密明文消息（v=0），当前已开启端到端加密已拒绝静默降级',
        'PLAINTEXT_DOWNGRADE_REJECTED',
      );
    }
    return plain.body.text;
  }
  const client = getE2eeClient(currentUserId);
  if (client === null) throw new E2eeMessageError('E2EE 尚未初始化', 'E2EE_NOT_READY');
  return client.decrypt(content as CipherEnvelopeV2);
}
