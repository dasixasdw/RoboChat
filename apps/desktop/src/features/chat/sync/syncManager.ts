import type {
  ClientCache,
  SyncEngine,
  SyncEngineSnapshot,
  SyncRunResult,
  SyncTransport,
} from '@robochat/client-core';

import type { ConversationSummary } from '../conversations/types';
import type { MessagesByConversation } from '../messages/conversationMessages';
import { mapSyncConversationToSummary, mapSyncMessageToChatMessage } from './mappers';

export interface UiSyncState {
  conversations: ConversationSummary[];
  messagesByConversation: MessagesByConversation;
}

/** 从 SyncEngine 快照派生 UI 状态（会话摘要 + 按会话隔离的消息）。 */
export function snapshotToUiState(snapshot: SyncEngineSnapshot): UiSyncState {
  const conversations = snapshot.conversations.map((entry) =>
    mapSyncConversationToSummary(entry.conversation),
  );
  const messagesByConversation: MessagesByConversation = {};
  for (const entry of snapshot.conversations) {
    messagesByConversation[entry.conversation.id] = entry.messages.map(mapSyncMessageToChatMessage);
  }
  return { conversations, messagesByConversation };
}

/**
 * 合并同步消息与本地消息：
 * - 保留本地「发送中 / 发送失败」等尚未被服务端确认的消息（相同 client_msg_id 不再重复）；
 * - 保留已成功解密的消息内容（相同 id 的同步消息不重置为「待解密」，避免每次同步重新解密/闪回占位）。
 */
export function mergeMessagesByConversation(
  synced: MessagesByConversation,
  local: MessagesByConversation,
): MessagesByConversation {
  const result: MessagesByConversation = {};
  for (const [conversationId, syncedMessages] of Object.entries(synced)) {
    const localMessages = local[conversationId] ?? [];
    const localById = new Map(
      localMessages.filter((message) => message.id != null).map((message) => [message.id as string, message]),
    );
    const mergedSynced = syncedMessages.map((message) => {
      const prev = message.id != null ? localById.get(message.id) : undefined;
      if (prev == null) return message;
      const merged = { ...message };
      if (
        message.decrypt_state === 'pending' &&
        (prev.decrypt_state === 'decrypted' || prev.decrypt_state === 'failed')
      ) {
        merged.content = prev.content;
        merged.decrypt_state = prev.decrypt_state;
      }
      // 文件/图片消息的密钥/元数据只存在于客户端，同步快照里没有；用本地缓存补齐，
      // 否则重新同步后发送者自己也无法解密下载或渲染图片（M3-FILES-CHAT-9/12）。
      if (merged.status !== 'recalled') {
        if (merged.file == null && prev.file != null) {
          merged.kind = prev.kind;
          merged.file = prev.file;
          merged.content = prev.content;
        }
        if (merged.image == null && prev.image != null) {
          merged.kind = prev.kind;
          merged.image = prev.image;
          merged.content = prev.content;
        }
      }
      return merged;
    });
    const syncedServerIds = new Set(
      mergedSynced.map((message) => message.id).filter((id): id is string => id != null),
    );
    const syncedClientMsgIds = new Set(
      mergedSynced.map((message) => message.client_msg_id).filter((id): id is string => id != null),
    );
    const retained = localMessages.filter((message) => {
      if (message.send_state !== 'sent') {
        // 未确认消息：client_msg_id 未被同步确认则保留
        return !(message.client_msg_id != null && syncedClientMsgIds.has(message.client_msg_id));
      }
      // 已确认但不在本次同步结果中的消息（历史分页加载的旧消息）也保留
      return message.id != null && !syncedServerIds.has(message.id);
    });
    result[conversationId] = [...mergedSynced, ...retained];
  }
  for (const [conversationId, localMessages] of Object.entries(local)) {
    if (result[conversationId] == null) {
      result[conversationId] = localMessages;
    }
  }
  return result;
}

export interface SyncManagerDeps {
  engine: SyncEngine;
  cache: ClientCache;
  transport: SyncTransport;
  /** 缓存恢复完成后的回调：用于先展示缓存内容，不等远程同步完成。 */
  onCacheRestored?: () => void;
}

/**
 * 冷启动流程：
 * 1. 读取本地缓存并恢复快照（读取失败则安全降级，继续远程同步）；
 * 2. 恢复成功后立即触发 onCacheRestored，让 UI 先展示缓存内容；
 * 3. 远程增量同步（SyncEngine 内部处理 full_resync_required / has_more / 游标）；
 * 4. 同步成功后持久化最新快照。
 */
export async function restoreAndSync(deps: SyncManagerDeps): Promise<SyncRunResult> {
  let restored = false;
  try {
    const state = await deps.cache.load();
    if (state?.sync) {
      await deps.engine.restore(state.sync);
      restored = true;
    }
  } catch {
    // 缓存读取失败：安全降级，继续远程同步
  }

  if (restored) deps.onCacheRestored?.();

  const result = await deps.engine.sync(deps.transport);

  await deps.cache.save({ version: 1, sync: deps.engine.snapshot() });
  return result;
}
