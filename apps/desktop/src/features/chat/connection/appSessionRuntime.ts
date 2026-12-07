import type { MessageOut } from '@robochat/api-client';
import type { CipherEnvelopeV2 } from '@robochat/crypto';
import type {
  MessageAck,
  OutboxItem,
  OutboxMessageInput,
  SyncEngine,
  SyncEngineSnapshot,
} from '@robochat/client-core';

import { apiClient, ensureFreshAccessToken } from '../../auth/api';
import { useAuthStore } from '../../auth/store';
import { clearImagePreviewCache } from '../../files/chatFile';
import { getPlatform } from '../../../shared/platform';
import { usePresenceStore } from '../presence/presenceStore';
import { createSyncTransport, createUserScopedCache, toKeyValueStorage } from '../sync/adapters';
import { createOwnedSyncEngine } from '../sync/engineFactory';
import {
  reconnectRuntimeIfNeeded,
  startRuntime,
  stopRuntime,
  subscribeServerEvents,
} from './runtimeManager';

export interface OutboxUiHandlers {
  onAck?: (conversationId: string, clientMsgId: string, sent: MessageOut) => void;
  onFailed?: (item: OutboxItem) => void;
}

type SnapshotListener = (snapshot: SyncEngineSnapshot) => void;

// 应用级登录态单例：只要软件已登录并在运行，长连接与同步引擎持续存活，切换设置/AI/拓扑等页面不中断在线状态。
let engineOwnerId: string | null = null;
let sharedEngine: SyncEngine | null = null;
let latestSnapshot: SyncEngineSnapshot | null = null;
const snapshotListeners = new Set<SnapshotListener>();
const pendingFileLinks = new Map<string, string>();
let activeOutboxHandlers: OutboxUiHandlers | null = null;
let unsubscribePresenceEvents: (() => void) | null = null;
let focusListenersRegistered = false;
let lastPresenceRefreshAt = 0;
const PRESENCE_FOCUS_COOLDOWN_MS = 5000;

function ensureFocusReconnectListeners(): void {
  if (focusListenersRegistered || typeof window === 'undefined') return;
  focusListenersRegistered = true;
  const onResume = () => {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return;
    if (engineOwnerId !== userId) {
      ensureAppSessionRuntime(userId);
    } else {
      reconnectRuntimeIfNeeded();
    }
    const now = Date.now();
    if (now - lastPresenceRefreshAt >= PRESENCE_FOCUS_COOLDOWN_MS) {
      lastPresenceRefreshAt = now;
      void usePresenceStore.getState().refreshPeers();
    }
  };
  window.addEventListener('focus', onResume);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') onResume();
    });
  }
}

/** 获取或创建当前账号共享的 SyncEngine；账号切换时自动重置旧账号状态。 */
export function getAppSyncEngine(userId: string): SyncEngine {
  if (sharedEngine !== null && engineOwnerId === userId) {
    return sharedEngine;
  }
  if (engineOwnerId !== null && engineOwnerId !== userId) {
    stopRuntime();
    unsubscribePresenceEvents?.();
    unsubscribePresenceEvents = null;
    usePresenceStore.getState().reset();
    clearImagePreviewCache();
    pendingFileLinks.clear();
    latestSnapshot = null;
  }
  engineOwnerId = userId;
  sharedEngine = createOwnedSyncEngine(
    userId,
    (snapshot) => {
      latestSnapshot = snapshot;
      for (const listener of snapshotListeners) {
        try {
          listener(snapshot);
        } catch {
          // 单个订阅者异常不影响其他监听者
        }
      }
    },
    () => useAuthStore.getState().user?.id ?? '',
  );
  return sharedEngine;
}

/** 订阅同步引擎快照；如已有最新快照则立即回放，保证从设置等页面切回聊天零闪烁。 */
export function subscribeSyncSnapshot(
  userId: string,
  listener: SnapshotListener,
): () => void {
  getAppSyncEngine(userId);
  snapshotListeners.add(listener);
  if (latestSnapshot !== null && engineOwnerId === userId) {
    listener(latestSnapshot);
  }
  return () => {
    snapshotListeners.delete(listener);
  };
}

/** 注册待 ACK 回填 message_id 的文件映射（页面切换后后台仍可完成回填）。 */
export function registerPendingFileLink(clientMsgId: string, fileId: string): void {
  pendingFileLinks.set(clientMsgId, fileId);
}

/** 绑定当前挂载聊天页的 Outbox UI 回调；卸载时仅解绑回调，不中断底层连接。 */
export function setOutboxUiHandlers(handlers: OutboxUiHandlers): () => void {
  activeOutboxHandlers = handlers;
  return () => {
    if (activeOutboxHandlers === handlers) {
      activeOutboxHandlers = null;
    }
  };
}

/**
 * 确保当前登录账号的实时长连接已启动（幂等）。
 * 只要软件处于登录态即保持持续在线；切换任意子页面不会断开连接。
 */
export function ensureAppSessionRuntime(userId: string): void {
  const engine = getAppSyncEngine(userId);
  const cache = createUserScopedCache(toKeyValueStorage(getPlatform().storage), userId);
  if (cache === null) return;
  const transport = createSyncTransport();
  ensureFocusReconnectListeners();

  if (unsubscribePresenceEvents === null && typeof subscribeServerEvents === 'function') {
    unsubscribePresenceEvents = subscribeServerEvents((event) => {
      if (event.type !== 'presence.update') return;
      const data = event.data as
        | { user_id?: string; online?: boolean; last_seen_at?: string | null }
        | undefined;
      if (typeof data?.user_id !== 'string' || typeof data?.online !== 'boolean') return;
      usePresenceStore
        .getState()
        .applyPresenceUpdate(data.user_id, data.online, data.last_seen_at ?? null);
    });
  }
  void usePresenceStore.getState().refreshPeers();

  void startRuntime(userId, {
    engine,
    cache,
    transport,
    getToken: ensureFreshAccessToken,
    onOutboxFailed: (item) => {
      if (useAuthStore.getState().user?.id !== userId) return;
      activeOutboxHandlers?.onFailed?.(item);
    },
    outboxSender: {
      async send(item: OutboxMessageInput): Promise<MessageAck> {
        const sent = await apiClient.sendMessage(item.conversation_id, {
          client_msg_id: item.client_msg_id,
          kind: (item.kind ?? 'text') as 'text' | 'file' | 'image',
          content: item.content as CipherEnvelopeV2,
          mentions: item.mentions,
        });
        if (useAuthStore.getState().user?.id === userId) {
          activeOutboxHandlers?.onAck?.(item.conversation_id, item.client_msg_id, sent);
        }
        // ACK 后把文件绑定到消息（message_id 回填），即使已切到其他页面也会在后台完成
        const fileId = pendingFileLinks.get(item.client_msg_id);
        if (fileId != null) {
          pendingFileLinks.delete(item.client_msg_id);
          void apiClient.linkFile(fileId, sent.id).catch(() => undefined);
        }
        return {
          client_msg_id: sent.client_msg_id ?? item.client_msg_id,
          message_id: sent.id,
          seq: sent.seq,
          created_at: sent.created_at,
        };
      },
    },
  });
}

/** 仅在退出登录 / 会话失效时调用：断开长连接并清理账号级内存态。 */
export function stopAppSessionRuntime(): void {
  stopRuntime();
  unsubscribePresenceEvents?.();
  unsubscribePresenceEvents = null;
  usePresenceStore.getState().reset();
  clearImagePreviewCache();
  engineOwnerId = null;
  sharedEngine = null;
  latestSnapshot = null;
  pendingFileLinks.clear();
  activeOutboxHandlers = null;
}
