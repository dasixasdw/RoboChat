import type { PeerPresenceOut, PresenceOut } from '@robochat/api-client';
import { create } from 'zustand';

import { apiClient } from '../../auth/api';
import { useAuthStore } from '../../auth/store';

function sortPeers(items: readonly PeerPresenceOut[]): PeerPresenceOut[] {
  return [...items].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    const ta = a.last_seen_at ? Date.parse(a.last_seen_at) : 0;
    const tb = b.last_seen_at ? Date.parse(b.last_seen_at) : 0;
    if (tb !== ta) return tb - ta;
    const dn = a.display_name.toLowerCase().localeCompare(b.display_name.toLowerCase());
    if (dn !== 0) return dn;
    return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
  });
}

function buildDirectMap(items: readonly PeerPresenceOut[]): Record<string, PeerPresenceOut> {
  const map: Record<string, PeerPresenceOut> = {};
  for (const item of items) {
    if (item.direct_conversation_id) {
      map[item.direct_conversation_id] = item;
    }
  }
  return map;
}

export interface PresenceState {
  /** 与当前用户建立过通讯的联系人在线状态列表（按在线优先排序）。 */
  peers: PeerPresenceOut[];
  /** `user_id -> PresenceOut` 实时状态索引（同时服务单聊、群聊与在线联系人列表）。 */
  byUserId: Record<string, PresenceOut>;
  /** `direct_conversation_id -> PeerPresenceOut` 快速索引（单聊列表/标题栏展示对方在线状态）。 */
  directPeerByConversationId: Record<string, PeerPresenceOut>;
  /** `conversation_id -> user_id[]` 群聊成员 ID 快照（用于实时计算群内在线人数）。 */
  conversationMemberIds: Record<string, string[]>;
  loading: boolean;
  error: string | null;

  refreshPeers: () => Promise<void>;
  refreshConversationPresence: (conversationId: string) => Promise<void>;
  applyPresenceUpdate: (userId: string, online: boolean, lastSeenAt: string | null) => void;
  reset: () => void;
}

let peersFetchSeq = 0;

export const usePresenceStore = create<PresenceState>((set, get) => ({
  peers: [],
  byUserId: {},
  directPeerByConversationId: {},
  conversationMemberIds: {},
  loading: false,
  error: null,

  async refreshPeers() {
    const ownerId = useAuthStore.getState().user?.id ?? null;
    if (ownerId === null || typeof apiClient.getPeerPresences !== 'function') return;
    const seq = (peersFetchSeq += 1);
    set({ loading: true, error: null });
    try {
      const response = await apiClient.getPeerPresences();
      if (seq !== peersFetchSeq) return;
      if (useAuthStore.getState().user?.id !== ownerId) return;
      const sorted = sortPeers(response.items);
      const nextByUserId: Record<string, PresenceOut> = { ...get().byUserId };
      for (const peer of sorted) {
        nextByUserId[peer.user_id] = {
          user_id: peer.user_id,
          online: peer.online,
          last_seen_at: peer.last_seen_at ?? null,
        };
      }
      set({
        peers: sorted,
        byUserId: nextByUserId,
        directPeerByConversationId: buildDirectMap(sorted),
        loading: false,
        error: null,
      });
    } catch (cause) {
      if (seq !== peersFetchSeq) return;
      if (useAuthStore.getState().user?.id !== ownerId) return;
      set({
        loading: false,
        error: cause instanceof Error ? cause.message : '加载在线联系人失败',
      });
    }
  },

  async refreshConversationPresence(conversationId: string) {
    const ownerId = useAuthStore.getState().user?.id ?? null;
    if (ownerId === null || typeof apiClient.getConversationPresence !== 'function') return;
    try {
      const response = await apiClient.getConversationPresence(conversationId);
      if (useAuthStore.getState().user?.id !== ownerId) return;
      const state = get();
      const nextByUserId: Record<string, PresenceOut> = { ...state.byUserId };
      const memberIds: string[] = [];
      for (const item of response.items) {
        memberIds.push(item.user_id);
        nextByUserId[item.user_id] = {
          user_id: item.user_id,
          online: item.online,
          last_seen_at: item.last_seen_at ?? null,
        };
      }
      const nextPeers = sortPeers(
        state.peers.map((peer) => {
          const updated = nextByUserId[peer.user_id];
          if (updated === undefined) return peer;
          return {
            ...peer,
            online: updated.online,
            last_seen_at: updated.last_seen_at ?? peer.last_seen_at ?? null,
          };
        }),
      );
      set({
        peers: nextPeers,
        byUserId: nextByUserId,
        directPeerByConversationId: buildDirectMap(nextPeers),
        conversationMemberIds: {
          ...state.conversationMemberIds,
          [conversationId]: memberIds,
        },
      });
    } catch {
      // 忽略单次拉取失败，保留已有实时状态
    }
  },

  applyPresenceUpdate(userId: string, online: boolean, lastSeenAt: string | null) {
    const state = get();
    const prev = state.byUserId[userId];
    const resolvedLastSeen = lastSeenAt ?? prev?.last_seen_at ?? null;
    const nextByUserId: Record<string, PresenceOut> = {
      ...state.byUserId,
      [userId]: {
        user_id: userId,
        online,
        last_seen_at: resolvedLastSeen,
      },
    };
    const nextPeers = sortPeers(
      state.peers.map((peer) =>
        peer.user_id === userId
          ? { ...peer, online, last_seen_at: resolvedLastSeen }
          : peer,
      ),
    );
    set({
      peers: nextPeers,
      byUserId: nextByUserId,
      directPeerByConversationId: buildDirectMap(nextPeers),
    });
  },

  reset() {
    peersFetchSeq += 1;
    set({
      peers: [],
      byUserId: {},
      directPeerByConversationId: {},
      conversationMemberIds: {},
      loading: false,
      error: null,
    });
  },
}));
