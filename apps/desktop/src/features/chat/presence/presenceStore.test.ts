// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  getPeerPresences: vi.fn(),
  getConversationPresence: vi.fn(),
  currentUserId: 'u1',
}));

vi.mock('../../auth/api', () => ({
  apiClient: {
    getPeerPresences: (...args: unknown[]) => hoisted.getPeerPresences(...args),
    getConversationPresence: (...args: unknown[]) => hoisted.getConversationPresence(...args),
  },
}));

vi.mock('../../auth/store', () => ({
  useAuthStore: {
    getState: () => ({ user: { id: hoisted.currentUserId } }),
  },
}));

import { usePresenceStore } from './presenceStore';

describe('presenceStore', () => {
  beforeEach(() => {
    hoisted.currentUserId = 'u1';
    hoisted.getPeerPresences.mockReset();
    hoisted.getConversationPresence.mockReset();
    usePresenceStore.getState().reset();
  });

  it('拉取建立过通讯的联系人列表并建立单聊会话映射，在线优先排序', async () => {
    hoisted.getPeerPresences.mockResolvedValue({
      items: [
        {
          user_id: 'u3',
          username: 'carol',
          display_name: 'Carol',
          avatar_url: null,
          online: false,
          last_seen_at: '2026-12-07T10:00:00Z',
          direct_conversation_id: null,
        },
        {
          user_id: 'u2',
          username: 'bob',
          display_name: 'Bob',
          avatar_url: null,
          online: true,
          last_seen_at: '2026-12-07T12:00:00Z',
          direct_conversation_id: 'c-direct-bob',
        },
      ],
      online_count: 1,
      total_count: 2,
    });

    await usePresenceStore.getState().refreshPeers();
    const state = usePresenceStore.getState();

    expect(state.peers.map((p) => p.user_id)).toEqual(['u2', 'u3']);
    expect(state.directPeerByConversationId['c-direct-bob']?.online).toBe(true);
    expect(state.byUserId.u2?.online).toBe(true);
    expect(state.byUserId.u3?.online).toBe(false);
  });

  it('收到 presence.update 实时推送后立即更新状态并重排在线优先', async () => {
    hoisted.getPeerPresences.mockResolvedValue({
      items: [
        {
          user_id: 'u2',
          username: 'bob',
          display_name: 'Bob',
          avatar_url: null,
          online: true,
          last_seen_at: '2026-12-07T12:00:00Z',
          direct_conversation_id: 'c-direct-bob',
        },
        {
          user_id: 'u3',
          username: 'carol',
          display_name: 'Carol',
          avatar_url: null,
          online: false,
          last_seen_at: '2026-12-07T11:00:00Z',
          direct_conversation_id: 'c-direct-carol',
        },
      ],
      online_count: 1,
      total_count: 2,
    });

    await usePresenceStore.getState().refreshPeers();

    // bob 下线，carol 上线
    usePresenceStore.getState().applyPresenceUpdate('u2', false, '2026-12-07T12:05:00Z');
    usePresenceStore.getState().applyPresenceUpdate('u3', true, '2026-12-07T12:06:00Z');

    const state = usePresenceStore.getState();
    expect(state.peers.map((p) => p.user_id)).toEqual(['u3', 'u2']);
    expect(state.directPeerByConversationId['c-direct-bob']?.online).toBe(false);
    expect(state.directPeerByConversationId['c-direct-carol']?.online).toBe(true);
  });

  it('拉取群聊成员在线状态并记录成员列表', async () => {
    hoisted.getConversationPresence.mockResolvedValue({
      items: [
        { user_id: 'u1', online: true, last_seen_at: '2026-12-07T12:00:00Z' },
        { user_id: 'u2', online: true, last_seen_at: '2026-12-07T12:00:00Z' },
        { user_id: 'u3', online: false, last_seen_at: null },
      ],
    });

    await usePresenceStore.getState().refreshConversationPresence('g1');
    const state = usePresenceStore.getState();

    expect(state.conversationMemberIds.g1).toEqual(['u1', 'u2', 'u3']);
    expect(state.byUserId.u2?.online).toBe(true);
    expect(state.byUserId.u3?.online).toBe(false);
  });
});
