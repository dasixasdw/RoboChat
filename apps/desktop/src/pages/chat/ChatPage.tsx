import type { ConversationOut, PeerPresenceOut, UserOut } from '@robochat/api-client';
import type { SyncEngine, SyncMessage } from '@robochat/client-core';
import type { MessageCompletedData, MessageDeltaData, MessageFailedData } from '@robochat/ws-protocol';
import { createClientId, formatDateTime } from '@robochat/shared';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { apiClient, fetchMe } from '../../features/auth/api';
import { ParticleLogoCanvas } from '../../features/brand/ParticleLogoCanvas';
import { safeImageMimeForBytes } from '../../features/files/image';
import { useAuthStore } from '../../features/auth/store';
import { useProfileStore } from '../../features/profile/preferences';
import { Composer } from '../../features/chat/composer/Composer';
import { parseMentions, type ParsedMention } from '../../features/chat/composer/mentionParser';
import type { MentionCandidate } from '../../features/chat/composer/mentionTrigger';
import { BotBindDialog } from '../../features/chat/bots/BotBindDialog';
import {
  resolveBotMentions,
  sessionBotsFromMembers,
  type SessionBot,
} from '../../features/chat/bots/sessionBot';
import { ConversationList } from '../../features/chat/conversations/ConversationList';
import {
  toConversationSummary,
  updateConversationTitle,
  upsertConversation,
} from '../../features/chat/conversations/conversationMappers';
import { resolveDirectPeerTitle } from '../../features/chat/conversations/peerTitle';
import { NewConversationDialog } from '../../features/chat/conversations/NewConversationDialog';
import type { ConversationLoadStatus } from '../../features/chat/conversations/mockConversations';
import type { ConversationSummary } from '../../features/chat/conversations/types';
import { MemberListDialog } from '../../features/chat/members/MemberListDialog';
import { MessageList } from '../../features/chat/messages/MessageList';
import {
  ackMessage,
  appendMessageToConversation,
  getMessagesForConversation,
  markMessageRecalled,
  prependHistoryMessages,
  updateMessageDecrypt,
  updateMessageFile,
  updateMessageFileByClientId,
  updateMessageImage,
  updateMessageImageByClientId,
  updateMessageSendState,
  type MessagesByConversation,
} from '../../features/chat/messages/conversationMessages';
import type { ChatImageMeta, ChatMessage } from '../../features/chat/messages/types';
import {
  createSyncTransport,
  createUserScopedCache,
  toKeyValueStorage,
} from '../../features/chat/sync/adapters';
import {
  mergeMessagesByConversation,
  restoreAndSync,
  snapshotToUiState,
} from '../../features/chat/sync/syncManager';
import { mapSyncMessageToChatMessage } from '../../features/chat/sync/mappers';
import { ConnectionBadge, type ConnectionStatus } from '../../features/chat/connection/ConnectionBadge';
import {
  ensureAppSessionRuntime,
  getAppSyncEngine,
  registerPendingFileLink,
  setOutboxUiHandlers,
  stopAppSessionRuntime,
  subscribeSyncSnapshot,
} from '../../features/chat/connection/appSessionRuntime';
import {
  enqueueMessage,
  flushOutbox,
  retryOutboxMessage,
  sendRawEvent,
  subscribeServerEvents,
  useRuntimeStore,
} from '../../features/chat/connection/runtimeManager';
import {
  decryptMessageContent,
  encryptMessageForSend,
} from '../../features/e2ee/messageEncryption';
import { getE2eeClient, useE2eeStore } from '../../features/e2ee/e2eeManager';
import {
  bytesToImageDataUrl,
  cacheImageDataUrl,
  downloadAndDecryptChatFile,
  getCachedImageDataUrl,
  parseImagePayload,
  parseFilePayload,
  payloadToImageMeta,
  payloadToMeta,
  saveFileBytes,
  uploadEncryptedFileForChat,
  uploadEncryptedImageForChat,
  uploadStickerForChat,
} from '../../features/files/chatFile';
import { extensionToFormat } from '../../features/files/image';
import {
  extractFilesFromDataTransfer,
  hasFileTransfer,
  isEditableElement,
  isSupportedChatImage,
  mimeToImageFormat,
  normalizeTransferFile,
} from '../../features/files/transferInput';
import {
  deleteSticker,
  listStickers,
  loadStickerMetaCache,
  saveImageAsSticker,
  type StickerOut,
} from '../../features/stickers/stickers';
import {
  ensureNotificationPermission,
  focusAppWindow,
  setUnreadBadge,
} from '../../features/notifications/notifier';
import { notificationCoalescer } from '../../features/notifications/coalesce';
import { buildNotificationBody } from '../../features/notifications/content';
import { shouldNotify, useNotificationSettings } from '../../features/notifications/settings';
import {
  applyClearPending,
  applyCompleted,
  applyDelta,
  applyFailByRunId,
  applyFailed,
  applyRemoveByRunId,
  applySetPending,
  clearDrafts,
  getDraftsForConversation,
  useStreamingStore,
} from '../../features/chat/streaming/drafts';
import { botIdentitiesFromMembers, type BotIdentity } from '../../features/chat/streaming/botIdentity';
import type { StreamingDraft } from '../../features/chat/streaming/types';
import { usePresenceStore } from '../../features/chat/presence/presenceStore';
import { getPlatform } from '../../shared/platform';

function formatLastSeen(iso: string | null | undefined): string | null {
  if (iso == null || iso === '') return null;
  if (Number.isNaN(new Date(iso).getTime())) return null;
  return formatDateTime(iso);
}

function Sidebar({
  user,
  conversations,
  conversationStatus,
  selectedConversationId,
  onSelectConversation,
  onRetryConversations,
  onNewConversation,
  onOpenPeerChat,
}: {
  user: UserOut;
  conversations: readonly ConversationSummary[];
  conversationStatus: ConversationLoadStatus;
  selectedConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onRetryConversations: () => void;
  onNewConversation: () => void;
  onOpenPeerChat: (peer: PeerPresenceOut) => Promise<void>;
}) {
  const navigate = useNavigate();
  const displayName = useProfileStore((state) => state.displayName);
  const avatarDataUrl = useProfileStore((state) => state.avatarDataUrl);
  const effectiveName = displayName ?? user.display_name;
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'conversations' | 'contacts'>('conversations');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [openingPeerId, setOpeningPeerId] = useState<string | null>(null);

  const peers = usePresenceStore((state) => state.peers);
  const peersLoading = usePresenceStore((state) => state.loading);
  const peersError = usePresenceStore((state) => state.error);
  const directPeerByConversationId = usePresenceStore((state) => state.directPeerByConversationId);
  const refreshPeers = usePresenceStore((state) => state.refreshPeers);

  const peerOnlineByConversationId: Record<string, boolean> = {};
  for (const [conversationId, peer] of Object.entries(directPeerByConversationId)) {
    peerOnlineByConversationId[conversationId] = peer.online;
  }

  const onlinePeerCount = peers.filter((peer) => peer.online).length;
  const trimmed = search.trim().toLowerCase();
  const visibleConversations =
    trimmed.length === 0
      ? conversations
      : conversations.filter(
          (item) =>
            item.title.toLowerCase().includes(trimmed) ||
            item.last_message_preview.toLowerCase().includes(trimmed),
        );

  const visiblePeers = peers.filter((peer) => {
    if (onlineOnly && !peer.online) return false;
    if (trimmed.length === 0) return true;
    return (
      peer.display_name.toLowerCase().includes(trimmed) ||
      peer.username.toLowerCase().includes(trimmed)
    );
  });

  async function handlePeerClick(peer: PeerPresenceOut) {
    if (openingPeerId !== null) return;
    setOpeningPeerId(peer.user_id);
    try {
      await onOpenPeerChat(peer);
      setTab('conversations');
    } finally {
      setOpeningPeerId(null);
    }
  }

  return (
    <aside className="rc-sidebar flex w-[288px] shrink-0 flex-col">
      <button
        type="button"
        onClick={() => navigate('/profile')}
        className="flex h-[4.5rem] shrink-0 items-center gap-3 border-b border-slate-500/15 px-4 text-left transition hover:bg-white/[0.04]"
        aria-label="进入个人主页"
      >
        {avatarDataUrl !== null ? (
          <img
            src={avatarDataUrl}
            alt="头像"
            className="size-10 shrink-0 rounded-2xl object-cover ring-1 ring-slate-500/30"
          />
        ) : (
          <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500/35 via-violet-500/30 to-sky-400/30 text-sm font-semibold text-white ring-1 ring-white/10">
            {effectiveName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-100">{effectiveName}</p>
          <p className="truncate text-[11px] text-slate-400">@{user.username}</p>
        </div>
        <span className="rc-pill text-[10px] text-sky-300">E2EE</span>
      </button>

      <div className="flex min-h-0 flex-1 flex-col p-3.5">
        <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="侧边栏视图"
            className="grid flex-1 grid-cols-2 rounded-xl border border-slate-500/20 bg-slate-950/40 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'conversations'}
              onClick={() => setTab('conversations')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-medium transition ${
                tab === 'conversations'
                  ? 'bg-gradient-to-r from-indigo-500/80 to-sky-500/80 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>会话</span>
              <span className="font-mono text-[10px] tabular-nums opacity-85">
                {conversations.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'contacts'}
              onClick={() => {
                setTab('contacts');
                void refreshPeers();
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-medium transition ${
                tab === 'contacts'
                  ? 'bg-gradient-to-r from-indigo-500/80 to-sky-500/80 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${
                  onlinePeerCount > 0
                    ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                    : 'bg-slate-500'
                }`}
              />
              <span>联系人</span>
              <span className="font-mono text-[10px] tabular-nums opacity-85">
                {onlinePeerCount}/{peers.length}
              </span>
            </button>
          </div>
          <Button
            variant="secondary"
            onClick={onNewConversation}
            className="shrink-0 px-2.5 py-1.5 text-[11px]"
          >
            新建
          </Button>
        </div>

        <div className="relative mb-3 shrink-0">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tab === 'conversations' ? '搜索会话或消息预览…' : '筛选通讯联系人…'}
            aria-label={tab === 'conversations' ? '搜索会话' : '筛选通讯联系人'}
            className="rc-input w-full rounded-xl px-3.5 py-2 text-xs placeholder:text-slate-400/80"
          />
        </div>

        {tab === 'conversations' ? (
          <ConversationList
            status={conversationStatus}
            conversations={visibleConversations}
            selectedId={selectedConversationId}
            onSelect={onSelectConversation}
            onRetry={onRetryConversations}
            peerOnlineByConversationId={peerOnlineByConversationId}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOnlineOnly(false)}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                    !onlineOnly
                      ? 'border border-sky-400/40 bg-sky-500/15 text-sky-200'
                      : 'border border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  全部 {peers.length}
                </button>
                <button
                  type="button"
                  onClick={() => setOnlineOnly(true)}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium transition ${
                    onlineOnly
                      ? 'border border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                      : 'border border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  仅在线 {onlinePeerCount}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void refreshPeers()}
                disabled={peersLoading}
                className="text-[10px] text-slate-400 transition hover:text-sky-300 disabled:opacity-50"
              >
                {peersLoading ? '刷新中…' : '刷新'}
              </button>
            </div>

            {peersError !== null ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-6 text-center">
                <p className="text-xs text-rose-300">{peersError}</p>
                <Button variant="secondary" onClick={() => void refreshPeers()} className="text-xs">
                  重试
                </Button>
              </div>
            ) : visiblePeers.length === 0 ? (
              <div className="flex flex-1 items-center justify-center px-3 py-6 text-center text-xs text-slate-500">
                {peers.length === 0
                  ? '暂无建立过通讯的联系人'
                  : onlineOnly
                  ? '当前没有在线联系人'
                  : '未找到匹配的联系人'}
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                {visiblePeers.map((peer) => {
                  const lastSeenText = formatLastSeen(peer.last_seen_at);
                  const busy = openingPeerId === peer.user_id;
                  return (
                    <button
                      key={peer.user_id}
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePeerClick(peer)}
                      className="group flex w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2.5 text-left transition hover:border-slate-500/20 hover:bg-white/[0.045] disabled:opacity-60"
                    >
                      <div className="relative grid size-9 shrink-0 place-items-center rounded-2xl border border-slate-500/25 bg-gradient-to-br from-slate-800/85 to-slate-900/85 text-xs font-semibold text-slate-200">
                        {(peer.display_name.charAt(0) || '?').toUpperCase()}
                        <span
                          title={peer.online ? '在线' : '离线'}
                          className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-slate-950 ${
                            peer.online
                              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                              : 'bg-slate-500/80'
                          }`}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-slate-100">
                            {peer.display_name}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              peer.online
                                ? 'border border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                                : 'border border-slate-600/30 bg-slate-800/60 text-slate-400'
                            }`}
                          >
                            {peer.online ? '在线' : '离线'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          @{peer.username}
                          {!peer.online && lastSeenText !== null ? ` · 最近在线 ${lastSeenText}` : ''}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function StickerThumb({ meta }: { meta: ChatImageMeta | null | undefined }) {
  const [url, setUrl] = useState<string | null>(() =>
    meta != null ? getCachedImageDataUrl(meta.fileId, meta.sha256) : null,
  );

  useEffect(() => {
    if (meta === null || meta === undefined) return;
    const cached = getCachedImageDataUrl(meta.fileId, meta.sha256);
    if (cached !== null) {
      setUrl(cached);
      return;
    }
    let cancelled = false;
    void downloadAndDecryptChatFile(meta)
      .then((bytes) => {
        if (cancelled) return;
        const safeMime = safeImageMimeForBytes(bytes);
        if (safeMime === null) return;
        const dataUrl = bytesToImageDataUrl(bytes, safeMime);
        cacheImageDataUrl(meta.fileId, meta.sha256, dataUrl);
        setUrl(dataUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [meta]);

  if (meta === null || meta === undefined || url === null) {
    return <span className="text-xs text-slate-500">图片</span>;
  }
  return <img src={url} alt="表情包" className="max-h-14 max-w-14 rounded object-contain" />;
}

export interface ChatPageProps {
  /** 连接状态（可选）；未提供时不显示连接状态徽标，也不臆造默认状态。 */
  connectionStatus?: ConnectionStatus;
}

export function ChatPage({ connectionStatus }: ChatPageProps = {}) {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const [platformVersion, setPlatformVersion] = useState<string>('');
  const [messagesByConversation, setMessagesByConversation] = useState<MessagesByConversation>({});
  const [historyStatus, setHistoryStatus] = useState<'idle' | 'loading' | 'error' | 'end'>('idle');
  /** 撤回失败提示（3 秒自动消失，避免污染消息流） */
  const [recallError, setRecallError] = useState<string | null>(null);
  /** 各会话「对方已读到的 seq」（已读回执，用于给最新一条自己的消息标「已读」） */
  const [peerReadSeqs, setPeerReadSeqs] = useState<Record<string, number>>({});
  const [draft, setDraft] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationStatus, setConversationStatus] = useState<ConversationLoadStatus>('loading');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [showNewConversation, setShowNewConversation] = useState(false);
  // 窗口是否在前台：未聚焦时收到的消息不算「看过」（未读语义见下方标记已读的 effect）
  const [windowFocused, setWindowFocused] = useState(
    () =>
      typeof document === 'undefined' ||
      typeof document.hasFocus !== 'function' ||
      document.hasFocus(),
  );
  const [memberDialog, setMemberDialog] = useState<ConversationOut | null>(null);
  const [conversationNotice, setConversationNotice] = useState<string | null>(null);
  const [botDialog, setBotDialog] = useState<ConversationOut | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  const [stickers, setStickers] = useState<StickerOut[]>([]);
  const [stickerMeta, setStickerMeta] = useState<Record<string, ChatImageMeta>>({});
  const [stickerNotice, setStickerNotice] = useState<string | null>(null);
  const [chatDragging, setChatDragging] = useState(false);
  const chatDragDepthRef = useRef(0);
  const handleSendFilesRef = useRef<(files: File[]) => void>(() => undefined);
  const runtimeStatus = useRuntimeStore((state) => state.status);
  const runtimeRttMs = useRuntimeStore((state) => state.rttMs);
  const e2eeStatus = useE2eeStore((state) => state.status);
  const directPeerByConversationId = usePresenceStore((state) => state.directPeerByConversationId);
  const presenceByUserId = usePresenceStore((state) => state.byUserId);
  const conversationMemberIds = usePresenceStore((state) => state.conversationMemberIds);
  const refreshPeers = usePresenceStore((state) => state.refreshPeers);
  const refreshConversationPresence = usePresenceStore(
    (state) => state.refreshConversationPresence,
  );
  const draftsByConversation = useStreamingStore((state) => state.draftsByConversation);
  const notificationsEnabled = useNotificationSettings((state) => state.enabled);
  const retryingRef = useRef<Set<string>>(new Set());
  const decryptingRef = useRef<Set<string>>(new Set());
  const aiOpRef = useRef<Map<string, { runId: string; type: 'cancel' | 'retry' }>>(new Map());
  const peerTitleCacheRef = useRef<Map<string, string>>(new Map());
  const resolvingTitlesRef = useRef<Set<string>>(new Set());
  const botIdentityRef = useRef<Map<string, BotIdentity>>(new Map());
  const sessionBotsRef = useRef<SessionBot[]>([]);
  const [mentionCandidates, setMentionCandidates] = useState<MentionCandidate[]>([]);
  const [membersVersion, setMembersVersion] = useState(0);
  const selectedConversationIdRef = useRef<string | null>(null);
  const historyLoadingRef = useRef(false);
  const historyEndRef = useRef(false);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const syncSeqRef = useRef(0);
  const sessionGenerationRef = useRef(0);

  function getSyncEngine(userId: string): SyncEngine {
    return getAppSyncEngine(userId);
  }

  const startSync = useCallback(() => {
    const userId = useAuthStore.getState().user?.id ?? '';
    if (userId.trim().length === 0) {
      setConversationStatus('error');
      return; // 缺少用户身份，拒绝恢复缓存
    }
    const cache = createUserScopedCache(toKeyValueStorage(getPlatform().storage), userId);
    if (cache === null) {
      setConversationStatus('error');
      return;
    }
    const engine = getSyncEngine(userId);
    const transport = createSyncTransport();
    const seq = (syncSeqRef.current += 1);
    setConversationStatus('loading');
    void restoreAndSync({
      engine,
      cache,
      transport,
      onCacheRestored: () => {
        if (seq !== syncSeqRef.current) return; // 忽略过期同步结果
        if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
        setConversationStatus('success'); // 缓存已恢复，先展示缓存内容
      },
    })
      .then(() => {
        if (seq !== syncSeqRef.current) return; // 忽略过期同步结果
        if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
        setConversationStatus('success');
      })
      .catch(() => {
        if (seq !== syncSeqRef.current) return; // 忽略过期同步结果
        if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
        setConversationStatus('error');
      });
  }, []);

  useEffect(() => {
    if (user === null) {
      navigate('/login', { replace: true });
      return;
    }
    // 用 /me 校验 token 仍然有效（同时验证端到端 REST 链路）
    void fetchMe()
      .then((fresh) => setUser(fresh))
      .catch(() => {
        /* 401 已由 apiClient.onUnauthorized 清理登录态 */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void getPlatform()
      .getVersion()
      .then(setPlatformVersion)
      .catch(() => setPlatformVersion('unknown'));
  }, []);

  // 账号会话代次：每次账号上下文变化使旧异步任务失效（A→B→A 防护）。
  useEffect(() => {
    sessionGenerationRef.current += 1;
  }, [user?.id]);

  // 账号切换：清空表情包面板的内存态并移除本账号缓存 key，避免串号。
  useEffect(() => {
    const userId = user?.id;
    if (userId === undefined || userId === null) return;
    setStickers([]);
    setStickerMeta({});
    setStickerPanelOpen(false);
  }, [user?.id]);

  // 绑定应用级长连接与同步快照（须早于 startSync 注册监听）：切页卸载 ChatPage 时仅解绑 UI 回调，不中断全局在线连接。
  useEffect(() => {
    const userId = user?.id;
    if (userId == null) {
      stopAppSessionRuntime();
      return;
    }
    const gen = sessionGenerationRef.current;
    const unsubscribeSnapshot = subscribeSyncSnapshot(userId, (snapshot) => {
      if (gen !== sessionGenerationRef.current) return;
      const ui = snapshotToUiState(snapshot);
      setConversations(ui.conversations);
      setMessagesByConversation((prev) =>
        mergeMessagesByConversation(ui.messagesByConversation, prev),
      );
    });
    const unsetHandlers = setOutboxUiHandlers({
      onAck: (conversationId, clientMsgId, sent) => {
        if (gen !== sessionGenerationRef.current) return;
        setMessagesByConversation((prev) => ackMessage(prev, conversationId, clientMsgId, sent));
      },
      onFailed: (item) => {
        if (gen !== sessionGenerationRef.current) return;
        setMessagesByConversation((prev) =>
          updateMessageSendState(prev, item.conversation_id, item.client_msg_id, 'failed'),
        );
      },
    });
    ensureAppSessionRuntime(userId);
    return () => {
      unsubscribeSnapshot();
      unsetHandlers();
    };
  }, [user?.id]);

  useEffect(() => {
    startSync();
  }, [startSync]);

  useEffect(() => {
    return () => {
      syncSeqRef.current += 1; // 使卸载后未完成的同步结果失效
      sessionGenerationRef.current += 1; // 使卸载后未完成的异步回调失效
    };
  }, []);

  // 解密同步消息：异步、按 id 去重、账号切换丢弃旧结果、单条失败不影响其它消息。
  // 等待 E2EE 就绪后才解密（否则 client 未初始化会导致「无法解密」被误判）。
  useEffect(() => {
    const userId = user?.id;
    const gen = sessionGenerationRef.current;
    if (userId == null) return;
    if (getE2eeClient(userId) === null) return; // E2EE 未就绪，保持 pending，等就绪后由 e2eeStatus 触发重跑
    for (const [conversationId, messages] of Object.entries(messagesByConversation)) {
      for (const message of messages) {
        if (message.decrypt_state !== 'pending' || message.ciphertext == null || message.id == null) {
          continue;
        }
        const id = message.id;
        if (decryptingRef.current.has(id)) continue;
        decryptingRef.current.add(id);
        void decryptMessageContent(message.ciphertext, userId)
          .then((plaintext) => {
            if (gen !== sessionGenerationRef.current) return; // 会话代次已变化
            if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
            const filePayload = parseFilePayload(plaintext);
            const imagePayload = filePayload === null ? parseImagePayload(plaintext) : null;
            setMessagesByConversation((prev) =>
              imagePayload !== null
                ? updateMessageImage(prev, conversationId, id, payloadToImageMeta(imagePayload))
                : filePayload !== null
                ? updateMessageFile(prev, conversationId, id, payloadToMeta(filePayload))
                : updateMessageDecrypt(prev, conversationId, id, plaintext, 'decrypted'),
            );
          })
          .catch(() => {
            if (gen !== sessionGenerationRef.current) return;
            if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
            setMessagesByConversation((prev) =>
              updateMessageDecrypt(
                prev,
                conversationId,
                id,
                '无法解密此消息（可能缺少密钥：如加入群聊前的消息）',
                'failed',
              ),
            );
          })
          .finally(() => {
            decryptingRef.current.delete(id);
          });
      }
    }
  }, [messagesByConversation, user?.id, e2eeStatus]);

  // 解析 direct 会话的对方名称（缓存，账号切换丢弃旧结果）。
  useEffect(() => {
    const userId = user?.id;
    const gen = sessionGenerationRef.current;
    if (userId == null) return;
    for (const conv of conversations) {
      if (conv.type !== 'direct') continue;
      const key = `${conv.id}:${userId}`;
      const cached = peerTitleCacheRef.current.get(key);
      if (cached != null) {
        setConversations((prev) => updateConversationTitle(prev, conv.id, cached));
        continue;
      }
      if (resolvingTitlesRef.current.has(key)) continue;
      resolvingTitlesRef.current.add(key);
      void resolveDirectPeerTitle(conv.id, userId)
        .then((title) => {
          if (gen !== sessionGenerationRef.current) return; // 会话代次已变化
          if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
          peerTitleCacheRef.current.set(key, title);
          setConversations((prev) => updateConversationTitle(prev, conv.id, title));
        })
        .catch(() => {
          if (gen !== sessionGenerationRef.current) return;
          if (useAuthStore.getState().user?.id !== userId) return;
          peerTitleCacheRef.current.set(key, '单聊'); // 失败缓存，避免无限重试
        })
        .finally(() => {
          resolvingTitlesRef.current.delete(key);
        });
    }
  }, [conversations, user?.id]);

  const activeConversationType =
    conversations.find((item) => item.id === selectedConversationId)?.type ?? null;

  // 解析当前会话的 Bot 成员身份与群聊可 @ 候选列表（M2-UI + 群聊 @ 弹窗）。
  // `message.delta` 只带 bot_id，名称/头像取会话成员 meta 的绑定快照；拉取失败时保持旧映射。
  useEffect(() => {
    const conversationId = selectedConversationId;
    const userId = user?.id;
    const gen = sessionGenerationRef.current;
    // 会话/账号切换：先清空，避免发送时误用上一会话的 Bot 绑定信息或 @ 列表。
    sessionBotsRef.current = [];
    setMentionCandidates([]);
    if (conversationId == null || userId == null) return;
    let cancelled = false;
    void apiClient
      .listMembers(conversationId)
      .then(async (members) => {
        if (cancelled || gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        const map = new Map<string, BotIdentity>();
        const botCandidates: MentionCandidate[] = [];
        for (const identity of botIdentitiesFromMembers(members)) {
          map.set(identity.bot_id, identity);
          botCandidates.push({
            id: identity.bot_id,
            type: 'bot',
            name: identity.display_name || 'Bot',
            avatarUrl: identity.avatar_url,
          });
        }
        botIdentityRef.current = map;
        sessionBotsRef.current = sessionBotsFromMembers(members);

        // 群聊展示 Bot + 其他群成员；单聊若绑定了 Bot 也可直接 @Bot
        if (activeConversationType !== 'group') {
          setMentionCandidates(botCandidates);
          return;
        }
        const otherUserIds = members
          .filter(
            (m) =>
              m.principal_type === 'user' &&
              m.left_at == null &&
              m.principal_id !== userId,
          )
          .map((m) => m.principal_id);
        if (otherUserIds.length === 0) {
          setMentionCandidates(botCandidates);
          return;
        }
        try {
          const profiles = await apiClient.getUsersBatch(otherUserIds);
          if (cancelled || gen !== sessionGenerationRef.current) return;
          const userCandidates: MentionCandidate[] = profiles.map((p) => ({
            id: p.id,
            type: 'user',
            name: (p.display_name || p.username).trim() || p.username,
            subtitle: `@${p.username}`,
            avatarUrl: p.avatar_url ?? null,
          }));
          setMentionCandidates([...botCandidates, ...userCandidates]);
        } catch {
          if (!cancelled && gen === sessionGenerationRef.current) {
            setMentionCandidates(botCandidates);
          }
        }
      })
      .catch(() => {
        // 拉取失败：保留旧映射；草稿身份可能缺失，展示层回退为通用「Bot」标识。
        // sessionBotsRef 已清空，未识别到 Bot 时按「无 Bot」处理，不臆造触发意图。
      });
    return () => {
      cancelled = true;
    };
  }, [selectedConversationId, user?.id, activeConversationType, membersVersion]);

  // 会话切换时重置历史分页状态
  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
    historyLoadingRef.current = false;
    historyEndRef.current = false;
    setHistoryStatus('idle');
  }, [selectedConversationId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  // 未读角标（M3-NOTIFY-3）：窗口标题显示总未读（(3) RoboChat），0 时还原
  useEffect(() => {
    const total = conversations.reduce((sum, item) => sum + Math.max(item.unread, 0), 0);
    setUnreadBadge(total);
  }, [conversations]);

  // 首次进入且开启了通知：申请一次权限（幂等；被拒绝时静默降级，不影响聊天）
  useEffect(() => {
    if (!notificationsEnabled) return;
    void ensureNotificationPermission();
  }, [notificationsEnabled]);

  // 窗口失焦/重新聚焦 → 更新 windowFocused；回到前台后由下面的 effect 补一次已读
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFocus = () => {
      const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      setWindowFocused(
        visible && (typeof document.hasFocus !== 'function' || document.hasFocus()),
      );
    };
    window.addEventListener('focus', syncFocus);
    window.addEventListener('blur', syncFocus);
    document.addEventListener('visibilitychange', syncFocus);
    return () => {
      window.removeEventListener('focus', syncFocus);
      window.removeEventListener('blur', syncFocus);
      document.removeEventListener('visibilitychange', syncFocus);
    };
  }, []);

  // 未读语义：只有「窗口打开且在前台看到」才算已读。
  // 选中会话、当前会话有新消息（conversations 变化）、窗口重新聚焦都会触发这里；
  // 后台时收到的消息保持未读，等用户回到窗口再清零。
  useEffect(() => {
    const conversationId = selectedConversationId;
    const userId = user?.id;
    if (conversationId == null || userId == null || !windowFocused) return;
    const conv = conversations.find((c) => c.id === conversationId);
    if (conv == null || conv.unread <= 0 || conv.last_seq <= 0) return;
    const lastSeq = conv.last_seq;
    const gen = sessionGenerationRef.current;
    const engine = getSyncEngine(userId);
    // 本地乐观清零
    setConversations((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)),
    );
    // 后台标记已读（幂等，只前进）；成功后把服务端已读游标同步回 SyncEngine，
    // 使缓存持久化最新已读状态（否则重新登录会恢复旧的 last_read_seq / unread）。
    void apiClient.markRead(conversationId, lastSeq)
      .then((result) => {
        if (gen !== sessionGenerationRef.current) return; // 会话代次已变化
        if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
        void engine.markRead(conversationId, result.last_read_seq);
      })
      .catch(() => {
        // 标记失败忽略：下次进入/聚焦会重试
      });
  }, [selectedConversationId, user?.id, conversations, windowFocused]);

  const loadOlderMessages = useCallback(async () => {
    const userId = user?.id;
    const conversationId = selectedConversationId;
    if (userId == null || conversationId == null) return;
    if (historyLoadingRef.current || historyEndRef.current) return;
    const gen = sessionGenerationRef.current;
    const messages = messagesByConversation[conversationId] ?? [];
    const seqs = messages.map((m) => m.seq).filter((s): s is number => s != null);
    if (seqs.length === 0) {
      historyEndRef.current = true;
      setHistoryStatus('end');
      return;
    }
    const oldestSeq = Math.min(...seqs);
    historyLoadingRef.current = true;
    setHistoryStatus('loading');
    try {
      const page = await apiClient.listMessages(conversationId, { before_seq: oldestSeq, limit: 50 });
      if (gen !== sessionGenerationRef.current) return; // 会话代次已变化
      if (useAuthStore.getState().user?.id !== userId) return; // 账号已切换
      if (selectedConversationIdRef.current !== conversationId) return; // 会话已切换
      const older = page.items.map((m) => mapSyncMessageToChatMessage(m as SyncMessage));
      setMessagesByConversation((prev) => prependHistoryMessages(prev, conversationId, older));
      if (!page.has_more || older.length === 0) {
        historyEndRef.current = true;
        setHistoryStatus('end');
      } else {
        setHistoryStatus('idle');
      }
    } catch {
      if (gen !== sessionGenerationRef.current) return;
      if (useAuthStore.getState().user?.id !== userId) return;
      setHistoryStatus('error');
    } finally {
      historyLoadingRef.current = false;
    }
  }, [user?.id, selectedConversationId, messagesByConversation]);

  function handleSend(content: string, mentions: ParsedMention[]) {
    if (user === null || selectedConversationId === null) return;
    const conversationId = selectedConversationId;
    const userId = user.id;
    const clientMsgId = createClientId();
    const gen = sessionGenerationRef.current;
    // 在明文输入阶段把提及/指令解析到当前会话唯一 Bot（快照，避免加密期间会话切换导致串味）。
    const botMentions = resolveBotMentions(mentions, sessionBotsRef.current);
    const nextMessage: ChatMessage = {
      id: null,
      client_msg_id: clientMsgId,
      seq: null,
      sender_id: userId,
      send_state: 'sending',
      content,
      created_at: new Date().toISOString(),
    };
    setMessagesByConversation((prev) => appendMessageToConversation(prev, conversationId, nextMessage));
    setDraft('');

    void (async () => {
      try {
        // 1. 加密（密文入 outbox，明文不入队/不落盘）
        const envelope = await encryptMessageForSend(content, conversationId, userId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 2. 入队 outbox（mentions 随条目持久化，重试/断网补发不丢失触发意图）
        const enqueued = await enqueueMessage({
          client_msg_id: clientMsgId,
          conversation_id: conversationId,
          kind: 'text',
          content: envelope,
          mentions: botMentions,
        });
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        if (!enqueued) throw new Error('连接未就绪');
        // 3. 冲刷（在线立即发送，离线待重连后由 runtime resume 冲刷）
        await flushOutbox();
      } catch {
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        setMessagesByConversation((prev) =>
          updateMessageSendState(prev, conversationId, clientMsgId, 'failed'),
        );
      }
    })();
  }

  // 文件发送失败后可重试：保留原始 File（发送成功即释放），重试复用同一条上传/加密链路
  const pendingFilesRef = useRef<Map<string, File>>(new Map());

  function startFileSend(file: File, conversationId: string, clientMsgId: string) {
    const userId = useAuthStore.getState().user?.id;
    if (userId == null) return;
    const gen = sessionGenerationRef.current;
    pendingFilesRef.current.set(clientMsgId, file);
    void (async () => {
      try {
        // 1. 本地加密 → 上传密文（带 conversation_id，服务端内容寻址去重）
        const { envelopeText, payload } = await uploadEncryptedFileForChat(file, conversationId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 2. 回填发送者本地的文件元数据（含文件密钥），否则自己也无法下载（M3-FILES-CHAT-9/12）
        registerPendingFileLink(clientMsgId, payload.fileId);
        setMessagesByConversation((prev) =>
          updateMessageFileByClientId(prev, conversationId, clientMsgId, {
            fileId: payload.fileId,
            name: payload.name,
            size: payload.size,
            mime: payload.mime,
            keyB64: payload.k,
            ivB64: payload.iv,
            sha256: payload.sha256,
          }),
        );
        // 3. 文件元数据 + 文件密钥放进消息信封（按会话成员逐人加密）
        const envelope = await encryptMessageForSend(envelopeText, conversationId, userId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 4. 入队 + 冲刷（断网时留在 outbox，重连后自动发送）
        const enqueued = await enqueueMessage({
          client_msg_id: clientMsgId,
          conversation_id: conversationId,
          kind: 'file',
          content: envelope,
        });
        if (!enqueued) throw new Error('连接未就绪');
        await flushOutbox();
        pendingFilesRef.current.delete(clientMsgId);
      } catch {
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        setMessagesByConversation((prev) =>
          updateMessageSendState(prev, conversationId, clientMsgId, 'failed'),
        );
      }
    })();
  }

  function startImageSend(file: File, conversationId: string, clientMsgId: string) {
    const userId = useAuthStore.getState().user?.id;
    if (userId == null) return;
    const gen = sessionGenerationRef.current;
    void (async () => {
      try {
        const { envelopeText, payload } = await uploadEncryptedImageForChat(file, conversationId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        registerPendingFileLink(clientMsgId, payload.fileId);
        const meta = payloadToImageMeta(payload);
        setMessagesByConversation((prev) =>
          updateMessageImageByClientId(prev, conversationId, clientMsgId, meta),
        );
        const envelope = await encryptMessageForSend(envelopeText, conversationId, userId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        const enqueued = await enqueueMessage({
          client_msg_id: clientMsgId,
          conversation_id: conversationId,
          kind: 'image',
          content: envelope,
        });
        if (!enqueued) throw new Error('连接未就绪');
        await flushOutbox();
      } catch (error) {
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        setFileNotice(error instanceof Error ? error.message : '图片发送失败，请重试');
        setMessagesByConversation((prev) =>
          updateMessageSendState(prev, conversationId, clientMsgId, 'failed'),
        );
      }
    })();
  }

  function handleSendFiles(files: File[]) {
    if (user === null || selectedConversationId === null) return;
    const conversationId = selectedConversationId;
    const userId = user.id;
    const now = new Date();
    for (let index = 0; index < files.length; index += 1) {
      const rawFile = files[index];
      if (rawFile === undefined) continue;
      const file = normalizeTransferFile(rawFile, index, now);
      const clientMsgId = createClientId();
      const isImage = isSupportedChatImage(file);
      const imageFormat = extensionToFormat(file.name) ?? mimeToImageFormat(file.type) ?? 'png';
      const imageMeta: ChatImageMeta | null = isImage
        ? {
            fileId: '',
            name: file.name,
            size: file.size,
            mime: file.type || 'image/*',
            keyB64: '',
            ivB64: '',
            width: 0,
            height: 0,
            format: imageFormat,
          }
        : null;
      const optimistic: ChatMessage = {
        id: null,
        client_msg_id: clientMsgId,
        seq: null,
        sender_id: userId,
        send_state: 'sending',
        content: file.name,
        created_at: new Date().toISOString(),
        kind: isImage ? 'image' : 'file',
        ...(isImage ? { image: imageMeta } : {
          file: {
            fileId: '',
            name: file.name,
            size: file.size,
            mime: file.type || 'application/octet-stream',
            keyB64: '',
            ivB64: '',
          },
        }),
      };
      setMessagesByConversation((prev) =>
        appendMessageToConversation(prev, conversationId, optimistic),
      );
      if (isImage) startImageSend(file, conversationId, clientMsgId);
      else startFileSend(file, conversationId, clientMsgId);
    }
  }

  handleSendFilesRef.current = handleSendFiles;

  // 整窗文件/图片粘贴（Ctrl+V）与拖拽兜底：
  // 1) 在当前会话窗口任意非输入区按 Ctrl+V 直接发送剪贴板图片或文件；
  // 2) 防止误把文件拖到聊天框外时触发浏览器/WebView 默认跳转打开文件；
  // 3) 释放拖拽后统一清理遮罩，避免在子组件（如 Composer）内松手后遮罩残留。
  useEffect(() => {
    const hasModal = showNewConversation || memberDialog !== null || botDialog !== null;

    const handleWindowPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || hasModal || selectedConversationId === null) return;
      if (isEditableElement(event.target)) return;
      const files = extractFilesFromDataTransfer(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      handleSendFilesRef.current(files);
    };

    const handleWindowDragOver = (event: globalThis.DragEvent) => {
      if (hasFileTransfer(event.dataTransfer)) {
        event.preventDefault();
      }
    };

    const handleWindowDropOrEnd = (event: globalThis.DragEvent) => {
      if (event.type === 'drop' && hasFileTransfer(event.dataTransfer)) {
        event.preventDefault();
      }
      chatDragDepthRef.current = 0;
      setChatDragging(false);
    };

    window.addEventListener('paste', handleWindowPaste);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('drop', handleWindowDropOrEnd);
    window.addEventListener('dragend', handleWindowDropOrEnd);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('drop', handleWindowDropOrEnd);
      window.removeEventListener('dragend', handleWindowDropOrEnd);
    };
  }, [selectedConversationId, showNewConversation, memberDialog, botDialog]);

  function handleChatDragEnter(event: DragEvent<HTMLElement>) {
    if (selectedConversationId === null) return;
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    chatDragDepthRef.current += 1;
    setChatDragging(true);
  }

  function handleChatDragOver(event: DragEvent<HTMLElement>) {
    if (selectedConversationId === null) return;
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setChatDragging(true);
  }

  function handleChatDragLeave(event: DragEvent<HTMLElement>) {
    if (selectedConversationId === null) return;
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    chatDragDepthRef.current = Math.max(0, chatDragDepthRef.current - 1);
    if (chatDragDepthRef.current === 0) {
      setChatDragging(false);
    }
  }

  function handleChatDrop(event: DragEvent<HTMLElement>) {
    chatDragDepthRef.current = 0;
    setChatDragging(false);
    if (selectedConversationId === null) return;
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    const files = extractFilesFromDataTransfer(event.dataTransfer);
    if (files.length > 0) handleSendFiles(files);
  }

  async function handleDownloadFile(message: ChatMessage) {
    const meta = message.file;
    if (meta === null || meta === undefined || meta.fileId.length === 0) return;
    try {
      const bytes = await downloadAndDecryptChatFile(meta);
      saveFileBytes(bytes, meta.name);
    } catch (error) {
      setFileNotice(error instanceof Error ? error.message : '文件下载失败');
    }
  }

  async function openStickerPanel() {
    if (user === null) return;
    const next = !stickerPanelOpen;
    setStickerPanelOpen(next);
    setStickerNotice(null);
    if (!next) return;
    try {
      const [list, meta] = await Promise.all([
        listStickers(),
        loadStickerMetaCache(user.id),
      ]);
      if (useAuthStore.getState().user?.id !== user.id) return;
      setStickers(list.items);
      setStickerMeta(meta);
    } catch (error) {
      setStickerNotice(error instanceof Error ? error.message : '表情包加载失败');
    }
  }

  async function handleSaveSticker(message: ChatMessage) {
    const meta = message.image;
    if (user === null || meta === null || meta === undefined || meta.fileId.length === 0) return;
    try {
      await saveImageAsSticker(user.id, meta.fileId, message.id ?? null, meta);
      setStickerNotice('已保存为个人表情包');
    } catch (error) {
      setStickerNotice(error instanceof Error ? error.message : '保存失败，请重试');
    }
  }

  async function handleSendSticker(sticker: StickerOut) {
    if (user === null || selectedConversationId === null) return;
    const meta = stickerMeta[sticker.id];
    const fileId = sticker.file_id;
    if (meta === undefined || fileId === null) {
      setStickerNotice('表情包缺少本机解密密钥，暂不可发送');
      return;
    }
    const conversationId = selectedConversationId;
    const userId = user.id;
    const clientMsgId = createClientId();
    const optimistic: ChatMessage = {
      id: null,
      client_msg_id: clientMsgId,
      seq: null,
      sender_id: userId,
      send_state: 'sending',
      content: meta.name,
      created_at: new Date().toISOString(),
      kind: 'image',
      image: meta,
    };
    setMessagesByConversation((prev) =>
      appendMessageToConversation(prev, conversationId, optimistic),
    );
    try {
      const { envelopeText, image } = await uploadStickerForChat(meta, conversationId);
      const envelope = await encryptMessageForSend(envelopeText, conversationId, userId);
      const enqueued = await enqueueMessage({
        client_msg_id: clientMsgId,
        conversation_id: conversationId,
        kind: 'image',
        content: envelope,
      });
      if (!enqueued) throw new Error('连接未就绪');
      await flushOutbox();
      setMessagesByConversation((prev) =>
        updateMessageImageByClientId(prev, conversationId, clientMsgId, image),
      );
      setStickerPanelOpen(false);
    } catch {
      setMessagesByConversation((prev) =>
        updateMessageSendState(prev, conversationId, clientMsgId, 'failed'),
      );
    }
  }

  async function handleDeleteSticker(sticker: StickerOut) {
    try {
      await deleteSticker(sticker.id);
      setStickers((prev) => prev.filter((item) => item.id !== sticker.id));
      setStickerNotice('表情包已删除');
    } catch (error) {
      setStickerNotice(error instanceof Error ? error.message : '删除失败，请重试');
    }
  }

  /** 撤回自己的消息：先本地乐观改成占位，再以服务端结果为准（失败回滚为原文并提示）。 */
  async function handleRecall(message: ChatMessage) {
    const conversationId = selectedConversationIdRef.current;
    const messageId = message.id;
    if (conversationId === null || typeof messageId !== 'string') return;
    const snapshotMessage = { ...message };
    setMessagesByConversation((prev) => markMessageRecalled(prev, conversationId, messageId));
    try {
      await apiClient.recallMessage(messageId);
      setRecallError(null);
      // 其他成员由服务端 `message.recalled` 事件同步；自己这端本地已更新。
      void engineForUser()?.applyRecall({
        message_id: messageId,
        conversation_id: conversationId,
        seq: message.seq ?? 0,
      });
    } catch {
      // 失败（超时/无权限/网络）：仅精准回滚该条消息，不覆盖撤回期间新收发/解密的其他消息
      setMessagesByConversation((prev) => {
        const current = prev[conversationId];
        if (current === undefined) return prev;
        return {
          ...prev,
          [conversationId]: current.map((item) =>
            item.id === messageId ? snapshotMessage : item,
          ),
        };
      });
      setRecallError('撤回失败，请稍后重试');
    }
  }

  function engineForUser(): SyncEngine | null {
    const userId = useAuthStore.getState().user?.id ?? null;
    return userId !== null ? getAppSyncEngine(userId) : null;
  }
  useEffect(() => {
    if (recallError === null) return;
    const timer = setTimeout(() => setRecallError(null), 3000);
    return () => clearTimeout(timer);
  }, [recallError]);

  function handleRetry(message: ChatMessage) {
    const clientMsgId = message.client_msg_id;
    if (clientMsgId == null || message.send_state !== 'failed') return;
    const conversationId = selectedConversationId;
    if (conversationId == null || user === null) return;
    // 文件消息：复用保留的 File 重新走上传/加密链路；原始文件已释放时提示重发
    if (message.kind === 'file') {
      const file = pendingFilesRef.current.get(clientMsgId);
      if (file == null) {
        setFileNotice('文件已失效，请重新选择文件发送');
        return;
      }
      setMessagesByConversation((prev) =>
        updateMessageSendState(prev, conversationId, clientMsgId, 'sending'),
      );
      startFileSend(file, conversationId, clientMsgId);
      return;
    }
    if (message.kind === 'image') {
      setFileNotice('图片发送失败，请重新选择图片发送');
      return;
    }
    if (retryingRef.current.has(clientMsgId)) return;
    retryingRef.current.add(clientMsgId);
    const gen = sessionGenerationRef.current;
    const userId = user.id;
    // 重试沿用原始明文重解析提及/指令，保证触发意图与首次发送一致（Bot 解绑后自然不触发）。
    const botMentions = resolveBotMentions(parseMentions(message.content), sessionBotsRef.current);

    setMessagesByConversation((prev) =>
      updateMessageSendState(prev, conversationId, clientMsgId, 'sending'),
    );

    void (async () => {
      try {
        // 1. 重置 outbox 中可能存在的 failed 项（若无则 no-op）
        await retryOutboxMessage(clientMsgId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 2. 重新加密（沿用原 client_msg_id，明文不入队）
        const envelope = await encryptMessageForSend(message.content, conversationId, userId);
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 3. 入队（dedup：已存在则复用，不存在则新入队）
        await enqueueMessage({
          client_msg_id: clientMsgId,
          conversation_id: conversationId,
          kind: 'text',
          content: envelope,
          mentions: botMentions,
        });
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        // 4. 冲刷（发送由 outboxSender 完成并回填 ACK 状态）
        await flushOutbox();
      } catch {
        if (gen !== sessionGenerationRef.current) return;
        if (useAuthStore.getState().user?.id !== userId) return;
        setMessagesByConversation((prev) =>
          updateMessageSendState(prev, conversationId, clientMsgId, 'failed'),
        );
      } finally {
        retryingRef.current.delete(clientMsgId);
      }
    })();
  }

  function handleRetryConversations() {
    startSync();
  }

  function handleCancelDraft(draft: StreamingDraft) {
    const runId = draft.run_id;
    if (draft.pendingAction != null) return; // 已有操作进行中，防止重复提交
    const eventId = createClientId();
    aiOpRef.current.set(eventId, { runId, type: 'cancel' });
    applySetPending(runId, 'cancel');
    const sent = sendRawEvent({ id: eventId, type: 'ai.cancel', data: { run_id: runId } });
    if (!sent) {
      // 未连接：回滚 pending，保留草稿
      applyClearPending(runId);
      aiOpRef.current.delete(eventId);
    }
  }

  function handleRetryDraft(draft: StreamingDraft) {
    const runId = draft.run_id;
    if (draft.pendingAction != null) return;
    const eventId = createClientId();
    aiOpRef.current.set(eventId, { runId, type: 'retry' });
    applySetPending(runId, 'retry');
    const sent = sendRawEvent({ id: eventId, type: 'ai.retry', data: { run_id: runId } });
    if (!sent) {
      applyClearPending(runId);
      aiOpRef.current.delete(eventId);
    }
  }

  // 群成员/群资料事件：重新同步会话列表；若成员面板正开着，刷新面板数据。
  /** 被移出/主动退群：退出当前会话、清理本地状态并给出提示（M3-GROUP-C6）。 */
  const handleConversationLeft = useCallback((conversationId: string, reason: 'removed' | 'left') => {
    setConversations((prev) => prev.filter((item) => item.id !== conversationId));
    setMessagesByConversation((prev) => {
      if (!(conversationId in prev)) return prev;
      const next = { ...prev };
      delete next[conversationId];
      return next;
    });
    if (selectedConversationIdRef.current === conversationId) {
      setSelectedConversationId(null);
      setDraft('');
    }
    setMemberDialog((prev) => (prev !== null && prev.id === conversationId ? null : prev));
    setBotDialog((prev) => (prev !== null && prev.id === conversationId ? null : prev));
    setConversationNotice(reason === 'removed' ? '你已被移出该群聊' : '你已退出该群聊');
  }, []);

  useEffect(() => {
    return subscribeServerEvents((event) => {
      const eventType = event.type;

      // 未读数变化（M3-NOTIFY-1）：服务端已算好"当前未读数"，直接覆盖本地值
      // 已读回执：对方把游标推进到 last_read_seq → 记录并发给消息列表（只前进）
      if (eventType === 'receipt.read') {
        const data = event.data as
          | { conversation_id?: string; last_read_seq?: number }
          | undefined;
        const readConversationId = data?.conversation_id;
        const readSeq = data?.last_read_seq;
        if (typeof readConversationId === 'string' && typeof readSeq === 'number') {
          setPeerReadSeqs((prev) => ({
            ...prev,
            [readConversationId]: Math.max(prev[readConversationId] ?? 0, readSeq),
          }));
        }
        return;
      }

      if (eventType === 'notification.unread') {
        const data = event.data as { conversation_id?: string; unread?: number } | undefined;
        if (typeof data?.conversation_id === 'string' && typeof data.unread === 'number') {
          const unread = data.unread;
          setConversations((prev) =>
            prev.map((item) => (item.id === data.conversation_id ? { ...item, unread } : item)),
          );
        }
        return;
      }

      // 新消息 → 非当前会话且不是自己发的 → 系统通知（偏好/免打扰/焦点在 shouldNotify 里判断）
      if (eventType === 'message.created') {
        const message = (
          event.data as
            | {
                message?: {
                  conversation_id?: string;
                  sender_id?: string;
                  sender?: { display_name?: string };
                  content?: unknown;
                };
              }
            | undefined
        )?.message;
        const conversationId = message?.conversation_id;
        const senderId = message?.sender_id;
        const selfId = useAuthStore.getState().user?.id;
        if (typeof conversationId !== 'string' || selfId === undefined || senderId === selfId) {
          return;
        }
        if (conversationId === selectedConversationIdRef.current) return;
        const conversation = conversationsRef.current.find((item) => item.id === conversationId);
        const prefs = useNotificationSettings.getState();
        const allowed = shouldNotify({
          enabled: prefs.enabled,
          dnd: prefs.dnd,
          muted: conversation?.muted === true,
          conversationId,
          activeConversationId: selectedConversationIdRef.current,
          windowFocused: typeof document !== 'undefined' && document.hasFocus(),
        });
        if (!allowed) return;

        // 解密只为生成摘要；失败/超时都回退通用文案，绝不影响通知本身。
        // 同会话连发由 coalescer 合并成一条，避免群聊刷屏。
        void (async () => {
          const ciphertext = message?.content;
          const plaintext =
            ciphertext == null
              ? null
              : await decryptMessageContent(ciphertext, selfId).catch(() => null);
          notificationCoalescer.push({
            title: conversation?.title ?? 'RoboChat',
            body: buildNotificationBody({
              plaintext,
              senderName: message?.sender?.display_name ?? '',
              isGroup: conversation?.type === 'group',
            }),
            conversationId,
            onClick: (id) => {
              setSelectedConversationId(id);
              focusAppWindow();
            },
          });
        })();
        return;
      }

      // 成员变更（M3-GROUP-C3）：本人被移出/退群时立刻退出会话，不等下一次同步
      if (
        eventType === 'conversation.member.removed' ||
        eventType === 'conversation.member.left'
      ) {
        const data = event.data as
          | { conversation_id?: string; member_ids?: string[] }
          | undefined;
        const selfId = useAuthStore.getState().user?.id;
        if (
          typeof data?.conversation_id === 'string' &&
          Array.isArray(data.member_ids) &&
          selfId !== undefined &&
          data.member_ids.includes(selfId)
        ) {
          handleConversationLeft(
            data.conversation_id,
            eventType === 'conversation.member.removed' ? 'removed' : 'left',
          );
          return;
        }
      }

      if (typeof eventType !== 'string' || !eventType.startsWith('conversation.')) return;
      startSync();
      const data = event.data as { conversation_id?: string } | undefined;
      const conversationId = data?.conversation_id;
      if (conversationId === undefined) return;
      void apiClient
        .getConversation(conversationId)
        .then((detail) => {
          setMemberDialog((prev) => (prev !== null && prev.id === conversationId ? detail : prev));
        })
        .catch(() => undefined);
    });
  }, [startSync, handleConversationLeft]);

  // 离线期间被移出/会话被删除：同步结果里不再有当前会话 → 退出并提示（M3-GROUP-C6）
  useEffect(() => {
    if (selectedConversationId === null) return;
    if (conversationStatus !== 'success') return;
    if (conversations.some((conversation) => conversation.id === selectedConversationId)) return;
    handleConversationLeft(selectedConversationId, 'removed');
  }, [conversations, conversationStatus, selectedConversationId, handleConversationLeft]);

  // Bot 流式草稿（M2-UI-3/4）：delta 追加、completed 移除、failed 标记；纯 UI 内存态，不进 sync/缓存。
  useEffect(() => {
    return subscribeServerEvents((event) => {
      if (event.type === 'message.delta') {
        const data = event.data as MessageDeltaData;
        if (data != null) {
          const identity = botIdentityRef.current.get(data.bot_id);
          applyDelta(
            data,
            identity != null
              ? { display_name: identity.display_name, avatar_url: identity.avatar_url }
              : undefined,
          );
        }
        return;
      }
      if (event.type === 'message.failed') {
        const data = event.data as MessageFailedData;
        if (data == null) return;
        if (data.error?.code === 'CANCELLED') {
          // 取消成功（无 partial）：清理对应草稿
          applyRemoveByRunId(data.run_id);
        } else {
          applyFailed(data);
        }
        return;
      }
      if (event.type === 'message.completed') {
        const data = event.data as MessageCompletedData;
        if (data != null && data.draft_id != null) applyCompleted(data.draft_id);
        return;
      }
      if (event.type === 'error') {
        const replyTo = event.reply_to;
        if (replyTo == null) return;
        const op = aiOpRef.current.get(replyTo);
        if (op == null) return;
        aiOpRef.current.delete(replyTo);
        if (op.type === 'retry') {
          // 重试被服务端拒绝：保留 failed 状态并展示错误码
          applyFailByRunId(op.runId, event.data.code, event.data.message);
        } else {
          // 取消失败：回滚 pending，保留 streaming 状态
          applyClearPending(op.runId);
        }
        return;
      }
    });
  }, []);

  // 刷新通讯联系人在线列表：进入页面、会话数量变化或重连恢复在线时同步一次最新状态。
  useEffect(() => {
    if (user?.id == null) return;
    void refreshPeers();
  }, [user?.id, conversations.length, runtimeStatus, refreshPeers]);

  // 选中会话时拉取该会话成员的在线状态（支撑群聊在线人数与单聊实时状态兜底）。
  useEffect(() => {
    if (user?.id == null || selectedConversationId === null) return;
    void refreshConversationPresence(selectedConversationId);
  }, [user?.id, selectedConversationId, refreshConversationPresence]);

  // 断线时清理临时草稿：草稿为纯内存态（不持久化），断线期间错过的 delta 无法补齐，
  // 重连后由 sync 恢复正式消息，避免残留「生成中…」的失效草稿。
  useEffect(() => {
    if (runtimeStatus === 'offline') clearDrafts();
  }, [runtimeStatus]);

  function handleConversationCreated(summary: ConversationSummary) {
    setConversations((prev) => upsertConversation(prev, summary));
    setSelectedConversationId(summary.id);
    setShowNewConversation(false);
    void refreshPeers();
  }

  async function handleOpenPeerChat(peer: PeerPresenceOut) {
    if (peer.direct_conversation_id) {
      setSelectedConversationId(peer.direct_conversation_id);
      return;
    }
    try {
      const created = await apiClient.createConversation({
        type: 'direct',
        member_ids: [peer.user_id],
      });
      const summary = toConversationSummary(created, peer.display_name || peer.username);
      setConversations((prev) => upsertConversation(prev, summary));
      setSelectedConversationId(summary.id);
      void refreshPeers();
    } catch {
      setConversationNotice('打开与该联系人的单聊失败，请稍后重试');
    }
  }

  const activeConversation =
    conversations.find((conversation) => conversation.id === selectedConversationId) ?? null;

  // 当前会话的对方 / 群成员在线状态计算
  const activeDirectPeer =
    activeConversation?.type === 'direct'
      ? (directPeerByConversationId[activeConversation.id] ?? null)
      : null;
  const activeDirectPresence =
    activeDirectPeer !== null
      ? (presenceByUserId[activeDirectPeer.user_id] ?? {
          user_id: activeDirectPeer.user_id,
          online: activeDirectPeer.online,
          last_seen_at: activeDirectPeer.last_seen_at ?? null,
        })
      : activeConversation?.type === 'direct'
      ? (() => {
          const members = conversationMemberIds[activeConversation.id] ?? [];
          const otherId = members.find((id) => id !== user?.id);
          return otherId !== undefined ? (presenceByUserId[otherId] ?? null) : null;
        })()
      : null;
  const activeGroupMemberIds =
    activeConversation?.type === 'group' ? (conversationMemberIds[activeConversation.id] ?? []) : [];
  const activeGroupOnlineCount = activeGroupMemberIds.filter((memberId) => {
    if (memberId === user?.id && (connectionStatus ?? runtimeStatus) === 'online') return true;
    return presenceByUserId[memberId]?.online === true;
  }).length;

  async function openMemberDialog() {
    if (selectedConversationId === null) return;
    try {
      const detail = await apiClient.getConversation(selectedConversationId);
      setMemberDialog(detail);
    } catch {
      // 拉取失败时保持关闭；用户可稍后重试
    }
  }

  async function openBotDialog() {
    if (selectedConversationId === null) return;
    try {
      const detail = await apiClient.getConversation(selectedConversationId);
      setBotDialog(detail);
    } catch {
      // 拉取失败时保持关闭；用户可稍后重试
    }
  }

  /** 被移出/主动退群：退出当前会话、清理本地状态并给出提示（M3-GROUP-C6）。 */
  const currentMessages = getMessagesForConversation(messagesByConversation, selectedConversationId);
  const currentDrafts = getDraftsForConversation(draftsByConversation, selectedConversationId);

  if (user === null) return null;

  return (
    <div className="rc-page flex h-full">
      <Sidebar
        user={user}
        conversations={conversations}
        conversationStatus={conversationStatus}
        selectedConversationId={selectedConversationId}
        onSelectConversation={setSelectedConversationId}
        onRetryConversations={handleRetryConversations}
        onNewConversation={() => setShowNewConversation(true)}
        onOpenPeerChat={handleOpenPeerChat}
      />
      <main
        onDragEnter={handleChatDragEnter}
        onDragOver={handleChatDragOver}
        onDragLeave={handleChatDragLeave}
        onDrop={handleChatDrop}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
      >
        {chatDragging && activeConversation !== null ? (
          <div
            data-testid="chat-drop-overlay"
            className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-sky-400/80 bg-slate-950/75 p-8 text-center shadow-[0_0_48px_-12px_rgba(56,189,248,0.6)] backdrop-blur-md"
          >
            <span className="grid size-14 place-items-center rounded-2xl border border-sky-400/40 bg-sky-500/15 text-2xl text-sky-200">
              📎
            </span>
            <p className="mt-4 text-base font-semibold text-slate-100">
              松开即可加密发送图片或文件
            </p>
            <p className="mt-1 text-xs text-slate-400">
              支持 JPG / PNG / GIF / WebP 图片与任意格式文件（端到端加密传输）
            </p>
          </div>
        ) : null}
        <header className="rc-topbar relative z-20 flex h-[4.5rem] shrink-0 items-center justify-between gap-4 px-6">
          <div className="min-w-0">
            {activeConversation !== null ? (
              <div className="flex items-center gap-3">
                <div className="relative grid size-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500/35 via-violet-500/30 to-sky-400/30 text-sm font-semibold text-white ring-1 ring-white/10">
                  {(activeConversation.title.charAt(0) || '?').toUpperCase()}
                  {activeConversation.type === 'direct' && activeDirectPresence !== null ? (
                    <span
                      title={activeDirectPresence.online ? '对方在线' : '对方离线'}
                      className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-slate-950 ${
                        activeDirectPresence.online
                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                          : 'bg-slate-500/80'
                      }`}
                    />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="truncate text-sm font-semibold text-slate-100">
                      {activeConversation.title}
                    </h1>
                    <span className="rc-pill text-[10px] text-slate-300">
                      {activeConversation.type === 'group' ? '群聊' : '单聊'}
                    </span>
                    {activeConversation.type === 'direct' && activeDirectPresence !== null ? (
                      <span
                        data-testid="peer-presence-badge"
                        title={
                          activeDirectPresence.online
                            ? '对方当前在线'
                            : formatLastSeen(activeDirectPresence.last_seen_at) !== null
                            ? `对方离线 · 最近在线 ${formatLastSeen(activeDirectPresence.last_seen_at)}`
                            : '对方当前离线'
                        }
                        className={`rc-pill text-[10px] ${
                          activeDirectPresence.online
                            ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                            : 'text-slate-400'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${
                            activeDirectPresence.online
                              ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                              : 'bg-slate-500'
                          }`}
                        />
                        {activeDirectPresence.online ? '对方在线' : '对方离线'}
                      </span>
                    ) : null}
                    {activeConversation.type === 'group' && activeGroupMemberIds.length > 0 ? (
                      <span
                        data-testid="group-presence-badge"
                        className="rc-pill border-emerald-400/25 bg-emerald-500/10 font-mono text-[10px] tabular-nums text-emerald-300"
                      >
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${
                            activeGroupOnlineCount > 0 ? 'bg-emerald-400' : 'bg-slate-500'
                          }`}
                        />
                        {activeGroupOnlineCount}/{activeGroupMemberIds.length} 人在线
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {activeConversation.type === 'group' ? '群聊会话' : '单聊会话'}
                    {activeConversation.type === 'direct' &&
                    activeDirectPresence !== null &&
                    !activeDirectPresence.online &&
                    formatLastSeen(activeDirectPresence.last_seen_at) !== null
                      ? ` · 最近在线 ${formatLastSeen(activeDirectPresence.last_seen_at)}`
                      : ''}
                    {activeConversation.unread > 0 ? ` · ${activeConversation.unread} 条未读` : ''}
                  </p>
                </div>
              </div>
            ) : (
              <div>
                <h1 className="text-sm font-semibold text-slate-100">聊天主界面</h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {getPlatform().kind} · v{platformVersion || '…'}
                </p>
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ConnectionBadge status={connectionStatus ?? runtimeStatus} rttMs={runtimeRttMs} />
            {activeConversation?.type === 'group' ? (
              <>
                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  onClick={() => void openBotDialog()}
                >
                  Bot
                </Button>
                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  onClick={() => void openMemberDialog()}
                >
                  成员
                </Button>
              </>
            ) : null}
            {activeConversation !== null ? (
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                onClick={() => void openStickerPanel()}
              >
                表情包
              </Button>
            ) : null}
          </div>
        </header>

        {recallError !== null ? (
          <p role="alert" className="relative z-20 border-b border-red-500/20 bg-red-500/10 px-6 py-2 text-xs text-red-300">
            {recallError}
          </p>
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 聊天主区常驻物理粒子互动背景：无会话时全亮度展现 Logo，对话中切换为通透轻柔水印 + 全场互动粒子 */}
          <div className="pointer-events-none absolute inset-0 z-0">
            <ParticleLogoCanvas
              compact
              globalPointer
              subtle={activeConversation !== null}
              title="RoboChat"
              subtitle=""
            />
          </div>

          {activeConversation !== null ? (
            <div className="relative z-10 flex min-h-0 flex-1 flex-col">
              <MessageList
                messages={currentMessages}
                currentUserId={user.id}
                onRetry={handleRetry}
                onRecall={(message) => void handleRecall(message)}
                peerReadSeq={selectedConversationId !== null ? (peerReadSeqs[selectedConversationId] ?? 0) : 0}
                onDownloadFile={(message) => void handleDownloadFile(message)}
                onSaveSticker={(message) => void handleSaveSticker(message)}
                onLoadOlder={loadOlderMessages}
                loadingOlder={historyStatus === 'loading'}
                historyError={historyStatus === 'error'}
                streamingDrafts={currentDrafts}
                onCancelDraft={handleCancelDraft}
                onRetryDraft={handleRetryDraft}
              />
            </div>
          ) : (
            <div className="relative z-10 flex flex-1 flex-col items-center justify-end overflow-hidden p-8 pb-14">
              <div className="relative z-10 flex flex-col items-center text-center">
                <p className="text-sm font-medium text-slate-200">暂无会话，选择一个会话开始聊天</p>
                <p className="mt-1 text-xs text-slate-400">
                  划过背景粒子徽标体验互动，或从左侧开启端到端加密对话
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <Button
                    variant="primary"
                    className="px-4 py-2 text-xs"
                    onClick={() => setShowNewConversation(true)}
                  >
                    新建会话
                  </Button>
                  <Button
                    variant="secondary"
                    className="px-4 py-2 text-xs"
                    onClick={() => navigate('/ai')}
                  >
                    AI 助手
                  </Button>
                  <Button
                    variant="secondary"
                    className="px-4 py-2 text-xs"
                    onClick={() => navigate('/files')}
                  >
                    文件传输
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeConversation !== null || fileNotice !== null || conversationNotice !== null ? (
            <div className="relative z-20 border-t border-slate-500/15 bg-slate-950/25 px-5 py-4 backdrop-blur-md">
            {fileNotice !== null ? (
              <div className="mb-2 flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                <span>{fileNotice}</span>
                <button type="button" onClick={() => setFileNotice(null)} aria-label="关闭提示">
                  ✕
                </button>
              </div>
            ) : null}
            {conversationNotice !== null ? (
              <div className="mb-2 flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <span>{conversationNotice}</span>
                <button
                  type="button"
                  onClick={() => setConversationNotice(null)}
                  aria-label="关闭提示"
                >
                  ✕
                </button>
              </div>
            ) : null}
            {activeConversation !== null ? (
              <>
                {stickerNotice !== null ? (
                  <div className="mb-2 flex items-center justify-between rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
                    <span>{stickerNotice}</span>
                    <button type="button" onClick={() => setStickerNotice(null)} aria-label="关闭提示">
                      ✕
                    </button>
                  </div>
                ) : null}
                {stickerPanelOpen ? (
                  <div className="mb-2 max-h-44 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900/70 p-2">
                    {stickers.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-500">还没有保存的表情包</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {stickers.map((sticker) => (
                          <div key={sticker.id} className="group relative">
                            <button
                              type="button"
                              onClick={() => void handleSendSticker(sticker)}
                              className="grid size-16 place-items-center rounded-lg border border-slate-700 bg-slate-800"
                              title={sticker.format?.toUpperCase() ?? '表情包'}
                            >
                              <StickerThumb meta={stickerMeta[sticker.id]} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSticker(sticker)}
                              className="absolute -right-1 -top-1 hidden size-5 place-items-center rounded-full bg-red-500/90 text-xs text-white group-hover:grid"
                              aria-label="删除表情包"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
                <Composer
                  value={draft}
                  onChange={setDraft}
                  onSend={handleSend}
                  onFiles={handleSendFiles}
                  mentionCandidates={mentionCandidates}
                  defaultBotName={
                    mentionCandidates.find((item) => item.type === 'bot')?.name ?? null
                  }
                  maxLength={2000}
                  disabled={activeConversation === null}
                  placeholder={activeConversation === null ? '选择一个会话开始聊天' : '输入消息，或输入 / 使用工具…'}
                />
              </>
            ) : null}
            </div>
          ) : null}
        </div>
      </main>
      {showNewConversation ? (
        <NewConversationDialog
          currentUserId={user.id}
          onCreated={handleConversationCreated}
          onClose={() => setShowNewConversation(false)}
        />
      ) : null}
      {memberDialog !== null ? (
        <MemberListDialog
          conversationId={memberDialog.id}
          currentUserId={user.id}
          myRole={memberDialog.my_role}
          title={memberDialog.title}
          announcement={memberDialog.announcement}
          avatarUrl={memberDialog.avatar_url}
          onClose={() => setMemberDialog(null)}
          onChanged={() => {
            setMembersVersion((v) => v + 1);
            startSync();
          }}
          onLeft={() => handleConversationLeft(memberDialog.id, 'left')}
        />
      ) : null}
      {botDialog !== null ? (
        <BotBindDialog
          conversationId={botDialog.id}
          myRole={botDialog.my_role}
          title={botDialog.title}
          onClose={() => setBotDialog(null)}
          onChanged={() => {
            setMembersVersion((v) => v + 1);
            startSync();
          }}
        />
      ) : null}
    </div>
  );
}
