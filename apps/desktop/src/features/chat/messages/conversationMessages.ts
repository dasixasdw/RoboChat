import { dedupeByIdAndClientMsgId, sortBySeq } from './sortDedupe';
import type {
  ChatFileMeta,
  ChatImageMeta,
  ChatMessage,
  MessageDecryptState,
  MessageSendState,
} from './types';

/** 按会话 id 索引的消息映射（UI 内存态；持久化缓存存的是密文快照，不存明文）。 */
export type MessagesByConversation = Record<string, ChatMessage[]>;

/** 读取某个会话的消息；未选中或未知会话返回空数组。 */
export function getMessagesForConversation(
  map: MessagesByConversation,
  conversationId: string | null,
): ChatMessage[] {
  if (conversationId == null) return [];
  return map[conversationId] ?? [];
}

/** 图片消息解密完成：写入图片元数据。 */
export function updateMessageImage(
  map: MessagesByConversation,
  conversationId: string,
  id: string,
  image: ChatImageMeta,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.id === id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = {
    ...target,
    kind: 'image',
    image,
    content: image.name,
    decrypt_state: 'decrypted',
  };
  return { ...map, [conversationId]: nextMessages };
}

/** 发送端上传完成后回填本地图片元数据（按 client_msg_id 定位）。 */
export function updateMessageImageByClientId(
  map: MessagesByConversation,
  conversationId: string,
  client_msg_id: string,
  image: ChatImageMeta,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.client_msg_id === client_msg_id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = { ...target, kind: 'image', image, content: image.name };
  return { ...map, [conversationId]: nextMessages };
}

/** 向指定会话追加一条消息，返回新映射；不修改原映射，不影响其它会话。 */
export function appendMessageToConversation(
  map: MessagesByConversation,
  conversationId: string,
  message: ChatMessage,
): MessagesByConversation {
  return {
    ...map,
    [conversationId]: [...(map[conversationId] ?? []), message],
  };
}

/**
 * 原地更新指定会话中某条消息的 send_state（按 client_msg_id 定位）。
 * - 返回新映射，不修改原映射、原数组、原消息对象；
 * - 会话或消息不存在时原样返回原映射；
 * - 不修改其它会话、同会话其它消息，也不新增消息。
 */
export function updateMessageSendState(
  map: MessagesByConversation,
  conversationId: string,
  client_msg_id: string,
  send_state: MessageSendState,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.client_msg_id === client_msg_id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map; // 防御性分支：满足严格索引类型
  const nextMessages = messages.slice();
  nextMessages[index] = { ...target, send_state };
  return { ...map, [conversationId]: nextMessages };
}

/** 服务端成功返回后，把本地乐观消息（按 client_msg_id）标记为 sent 并回填 id/seq/时间。 */
export function ackMessage(
  map: MessagesByConversation,
  conversationId: string,
  client_msg_id: string,
  sent: { id: string; seq: number; created_at: string },
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.client_msg_id === client_msg_id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = {
    ...target,
    id: sent.id,
    seq: sent.seq,
    created_at: sent.created_at,
    send_state: 'sent',
  };
  return { ...map, [conversationId]: nextMessages };
}

/**
 * 把更早的历史消息前置合并到会话消息列表：
 * - 与现有消息一起按 seq 排序、按 id/client_msg_id 去重；
 * - 不覆盖已有消息（历史消息 seq 更小，排序后在前；相同 id 由去重按先出现者保留）。
 */
export function prependHistoryMessages(
  map: MessagesByConversation,
  conversationId: string,
  olderMessages: ChatMessage[],
): MessagesByConversation {
  const current = map[conversationId] ?? [];
  const merged = dedupeByIdAndClientMsgId(sortBySeq([...olderMessages, ...current]));
  return { ...map, [conversationId]: merged };
}

/** 文件消息解密完成：写入文件元数据，并把展示文本设为文件名。 */
export function updateMessageFile(
  map: MessagesByConversation,
  conversationId: string,
  id: string,
  file: ChatFileMeta,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.id === id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = {
    ...target,
    kind: 'file',
    file,
    content: file.name,
    decrypt_state: 'decrypted',
  };
  return { ...map, [conversationId]: nextMessages };
}

/** 发送端上传完成后回填本地文件元数据（按 client_msg_id 定位，发送者可直接下载）。 */
export function updateMessageFileByClientId(
  map: MessagesByConversation,
  conversationId: string,
  client_msg_id: string,
  file: ChatFileMeta,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.client_msg_id === client_msg_id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = {
    ...target,
    kind: 'file',
    file,
    content: file.name,
  };
  return { ...map, [conversationId]: nextMessages };
}

/** 更新同步消息的解密结果（按服务端 id 定位）。 */
export function updateMessageDecrypt(
  map: MessagesByConversation,
  conversationId: string,
  id: string,
  content: string,
  decrypt_state: MessageDecryptState,
): MessagesByConversation {
  const messages = map[conversationId];
  if (messages == null) return map;
  const index = messages.findIndex((message) => message.id === id);
  if (index === -1) return map;
  const target = messages[index];
  if (target == null) return map;
  const nextMessages = messages.slice();
  nextMessages[index] = { ...target, content, decrypt_state };
  return { ...map, [conversationId]: nextMessages };
}
/** 撤回占位文案（与同步映射保持一致）。 */
export const RECALLED_PLACEHOLDER = '[消息已撤回]';

/**
 * 本地应用「已撤回」：把自己的消息立即改成占位，不等服务端回包/同步。
 * 只改指定会话里的指定消息，其它消息与顺序保持不变。
 */
export function markMessageRecalled(
  prev: MessagesByConversation,
  conversationId: string,
  messageId: string,
): MessagesByConversation {
  const current = prev[conversationId];
  if (current === undefined) return prev;
  let changed = false;
  const next = current.map((message) => {
    if (message.id !== messageId || message.status === 'recalled') return message;
    changed = true;
    return {
      ...message,
      status: 'recalled',
      kind: 'text' as const,
      file: undefined,
      image: undefined,
      content: RECALLED_PLACEHOLDER,
      decrypt_state: 'decrypted' as const,
      ciphertext: undefined,
    };
  });
  if (!changed) return prev;
  return { ...prev, [conversationId]: next };
}
