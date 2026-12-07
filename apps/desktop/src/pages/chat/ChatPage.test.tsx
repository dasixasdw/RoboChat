// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stopAppSessionRuntime } from '../../features/chat/connection/appSessionRuntime';
import { ChatPage } from './ChatPage';

const CACHE_KEY = 'botchat.client-core.v1.u1';

const hoisted = vi.hoisted(() => ({
  storageMap: new Map<string, string>(),
  throwOnGet: false,
  currentUserId: 'u1',
  syncState: vi.fn(),
  syncAfter: vi.fn(),
  fetchMe: vi.fn(),
  logout: vi.fn(),
  sendEncryptedMessage: vi.fn(),
  decryptMessageContent: vi.fn(),
  getE2eeClient: vi.fn(),
  markRead: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('../../features/auth/store', () => {
  const baseUser = {
    id: 'u1',
    username: 'alice',
    display_name: 'Alice',
    avatar_url: null,
    bio: null,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
  };
  const state = {
    get user() {
      return { ...baseUser, id: hoisted.currentUserId };
    },
    tokens: null,
    setUser: vi.fn(),
    setTokens: vi.fn(),
    clear: vi.fn(),
  };
  const useAuthStore = (selector: (s: typeof state) => unknown) => selector(state);
  return {
    useAuthStore: Object.assign(useAuthStore, {
      getState: () => ({ ...state, user: { ...baseUser, id: hoisted.currentUserId } }),
    }),
  };
});

vi.mock('../../shared/platform', () => ({
  isTauriRuntime: () => false,
  getPlatform: () => ({
    kind: 'web',
    storage: {
      get: (key: string) => {
        if (hoisted.throwOnGet) throw new Error('storage corrupted');
        return hoisted.storageMap.get(key) ?? null;
      },
      set: (key: string, value: string) => {
        hoisted.storageMap.set(key, value);
      },
      remove: (key: string) => {
        hoisted.storageMap.delete(key);
      },
    },
    notifications: { notify: () => new Promise(() => {}) },
    getVersion: () => new Promise(() => {}),
    openExternal: () => new Promise(() => {}),
  }),
}));

vi.mock('../../features/auth/api', () => ({
  apiClient: {
    syncState: (...args: unknown[]) => hoisted.syncState(...args),
    syncAfter: (...args: unknown[]) => hoisted.syncAfter(...args),
    listMembers: () => Promise.resolve([]),
    markRead: (...args: unknown[]) => hoisted.markRead(...args),
  },
  fetchMe: (...args: unknown[]) => hoisted.fetchMe(...args),
  logout: (...args: unknown[]) => hoisted.logout(...args),
  ensureFreshAccessToken: () => Promise.resolve('access-token'),
}));

vi.mock('../../features/e2ee/messageEncryption', () => ({
  sendEncryptedMessage: (...args: unknown[]) => hoisted.sendEncryptedMessage(...args),
  decryptMessageContent: (...args: unknown[]) => hoisted.decryptMessageContent(...args),
}));

vi.mock('../../features/e2ee/e2eeManager', () => ({
  getE2eeClient: (...args: unknown[]) => hoisted.getE2eeClient(...args),
  useE2eeStore: (selector: (s: unknown) => unknown) => selector({ status: 'initialized' }),
}));

beforeEach(() => {
  stopAppSessionRuntime();
  hoisted.storageMap.clear();
  hoisted.throwOnGet = false;
  hoisted.currentUserId = 'u1';
  hoisted.syncState.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.syncAfter.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.fetchMe.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.logout.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.sendEncryptedMessage.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.decryptMessageContent.mockReset().mockImplementation(() => new Promise(() => {}));
  hoisted.getE2eeClient.mockReset().mockReturnValue({ decrypt: vi.fn() });
  hoisted.markRead.mockReset().mockImplementation((_id: unknown, seq: unknown) =>
    Promise.resolve({ last_read_seq: seq }),
  );
});

afterEach(() => cleanup());

function cachedClientState(options: { unread?: number; lastSeq?: number } = {}): string {
  const lastSeq = options.lastSeq ?? 1;
  const unread = options.unread ?? 0;
  return JSON.stringify({
    version: 1,
    sync: {
      version: 1,
      cursor: 'cached-cursor',
      conversations: [
        {
          conversation: { id: 'c1', last_seq: lastSeq, unread, title: null, type: 'direct' },
          synced_seq: 1,
          messages: [
            {
              id: 'm1',
              conversation_id: 'c1',
              seq: 1,
              sender_id: 'u1',
              created_at: '2026-12-02T10:00:00.000Z',
              content: { v: 2, alg: 'ML-KEM-768+HKDF-SHA256+AES-256-GCM', body: { iv: 'a', ct: 'b' }, keys: {} },
            },
          ],
          pending: [],
        },
      ],
    },
  });
}

function conversationOut(partial: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'c2',
    type: 'group',
    title: null,
    last_seq: 1,
    last_read_seq: 0,
    unread: 0,
    pinned: false,
    muted: false,
    last_message: null,
    last_message_at: null,
    my_role: 'member',
    owner_id: null,
    avatar_url: null,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
    ...partial,
  };
}

function syncStateOut(conversations: unknown[] = []): Record<string, unknown> {
  return {
    server_time: '2026-12-02T10:00:00.000Z',
    cursor: 'remote-cursor',
    total: conversations.length,
    conversations,
  };
}

function syncAfterOut(conversations: unknown[] = []): Record<string, unknown> {
  return {
    server_time: '2026-12-02T10:00:00.000Z',
    cursor: 'remote-cursor',
    full_resync_required: false,
    has_more: false,
    conversations,
    messages: [],
  };
}

describe('ChatPage 连接状态徽标', () => {
  it('未传入 connectionStatus 时显示运行时离线状态', () => {
    render(<ChatPage />);
    expect(screen.getByText('离线')).toBeTruthy();
  });

  it('传入 offline 显示「离线」', () => {
    render(<ChatPage connectionStatus="offline" />);
    expect(screen.getByText('离线')).toBeTruthy();
  });

  it('传入 reconnecting 显示「重连中」', () => {
    render(<ChatPage connectionStatus="reconnecting" />);
    expect(screen.getByText('重连中')).toBeTruthy();
  });

  it('传入 online 显示「在线」', () => {
    render(<ChatPage connectionStatus="online" />);
    expect(screen.getByText('在线')).toBeTruthy();
  });
});

describe('ChatPage 缓存冷启动', () => {
  it('启动时先展示缓存会话，点击会话后显示缓存消息', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState());
    render(<ChatPage />);

    // 缓存中的 direct 会话标题（type=direct → 单聊）
    expect(await screen.findByText('单聊')).toBeTruthy();
    // 未自动选中：消息列表为空
    expect(screen.queryByText('[加密消息]')).toBeNull();

    // 点击会话选中，消息显示（未解密 → 加密占位）
    fireEvent.click(screen.getByText('单聊'));
    expect(await screen.findByText('[加密消息]')).toBeTruthy();

    // 远程同步已发起，但尚未完成（cursor 非空 → 走增量 after）
    await vi.waitFor(() => {
      expect(hoisted.syncAfter).toHaveBeenCalled();
    });
  });

  it('远程同步完成后展示远程数据并与缓存合并', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState());
    // 缓存 cursor 非空 → 走增量 after，返回新会话 c2
    hoisted.syncAfter.mockResolvedValue(syncAfterOut([conversationOut({ id: 'c2', type: 'group' })]));
    render(<ChatPage />);

    // 缓存先展示（direct → 单聊）
    expect(await screen.findByText('单聊')).toBeTruthy();
    // 远程增量返回新会话，与缓存 upsert 合并
    expect(await screen.findByText('群聊')).toBeTruthy();
    expect(screen.getByText('单聊')).toBeTruthy();
  });

  it('缓存读取失败时降级执行远程同步，页面不崩溃', async () => {
    hoisted.throwOnGet = true; // cache.load() 抛错
    hoisted.syncState.mockResolvedValue(syncStateOut([conversationOut({ id: 'c2', type: 'group' })]));
    hoisted.syncAfter.mockResolvedValue(syncAfterOut());
    render(<ChatPage />);

    // 页面不崩溃，远程同步仍执行并展示数据（cursor 为空 → 走 state 基线）
    expect(await screen.findByText('群聊')).toBeTruthy();
    expect(hoisted.syncState).toHaveBeenCalled();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('ChatPage 并发安全', () => {
  it('账号切换后旧账号同步结果被丢弃', async () => {
    hoisted.currentUserId = 'u1';
    const d = deferred<Record<string, unknown>>();
    hoisted.syncState.mockImplementation(() => d.promise);
    hoisted.syncAfter.mockResolvedValue(syncAfterOut());
    render(<ChatPage />);

    // 组件仍挂载，但账号已切换
    hoisted.currentUserId = 'u2';

    await act(async () => {
      d.resolve(syncStateOut([conversationOut({ id: 'c2', type: 'group' })]));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // 旧账号的会话与 success 状态都被丢弃（onChange ownerId + then userId 双守卫）
    expect(screen.queryByText('群聊')).toBeNull();
    expect(screen.getByText('加载中…')).toBeTruthy();
  });

  it('A→B→A 后第一次 A 的旧解密结果被丢弃', async () => {
    hoisted.currentUserId = 'u1';
    hoisted.storageMap.set(CACHE_KEY, cachedClientState());
    const d = deferred<string>();
    hoisted.decryptMessageContent.mockImplementation(() => d.promise);
    const { rerender } = render(<ChatPage />);

    // 缓存会话显示，但未自动选中
    expect(await screen.findByText('单聊')).toBeTruthy();

    // 点击会话选中 → 消息显示 + 解密发起
    fireEvent.click(screen.getByText('单聊'));
    expect(await screen.findByText('[加密消息]')).toBeTruthy();
    expect(hoisted.decryptMessageContent).toHaveBeenCalled();

    // A→B→A（组件仍挂载，会话代次递增）
    hoisted.currentUserId = 'u2';
    rerender(<ChatPage />);
    hoisted.currentUserId = 'u1';
    rerender(<ChatPage />);

    // 第一次 A 的旧解密返回
    await act(async () => {
      d.resolve('should-be-discarded');
      await Promise.resolve();
    });

    // 旧结果被丢弃：仍显示占位，不显示明文
    expect(screen.queryByText('should-be-discarded')).toBeNull();
    expect(screen.getByText('[加密消息]')).toBeTruthy();
  });
});

describe('ChatPage 未读语义（未读 = 没打开窗口看到）', () => {
  it('选中带未读的会话后立即标记已读', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState({ unread: 2, lastSeq: 2 }));
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('单聊'));

    await waitFor(() => expect(hoisted.markRead).toHaveBeenCalledWith('c1', 2));
  });

  it('窗口不在前台时不标记已读，回到前台后补标', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState({ unread: 2, lastSeq: 2 }));
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('单聊'));
    // 后台时收到的消息不算「看过」，不推进游标
    await act(async () => {
      await Promise.resolve();
    });
    expect(hoisted.markRead).not.toHaveBeenCalled();

    // 回到前台：补一次已读
    hasFocus.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(hoisted.markRead).toHaveBeenCalledWith('c1', 2));

    hasFocus.mockRestore();
  });
});

describe('ChatPage 主区域三种状态（未选中 / 空会话 / 有消息）', () => {
  it('未选中会话：显示空状态，隐藏整个输入区', () => {
    render(<ChatPage />);

    // 主聊天区域显示「暂无会话」空状态
    expect(screen.getByText('暂无会话，选择一个会话开始聊天')).toBeTruthy();
    // 输入区（附件按钮 / 输入框 / 字数统计 / 发送按钮）整体隐藏
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    expect(screen.queryByLabelText('添加文件')).toBeNull();
    expect(screen.queryByText('0 / 2000')).toBeNull();
  });

  it('选中会话但无消息：显示空消息状态，正常显示输入区', async () => {
    hoisted.syncState.mockResolvedValue(syncStateOut([conversationOut({ id: 'c2', type: 'group' })]));
    hoisted.syncAfter.mockResolvedValue(syncAfterOut());
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('群聊'));

    expect(await screen.findByText('暂无消息，发送第一条消息开始聊天吧')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
    expect(screen.getByLabelText('添加文件')).toBeTruthy();
  });

  it('选中会话且有消息：显示消息，正常显示输入区', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState());
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('单聊'));

    expect(await screen.findByText('[加密消息]')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
  });
});

describe('ChatPage 顶部会话信息', () => {
  it('未选中会话时显示默认标题与版本副标题', () => {
    render(<ChatPage />);

    expect(screen.getByRole('heading', { name: '聊天主界面' })).toBeTruthy();
    expect(screen.getByText('web · v…')).toBeTruthy();
    // 未选中时不显示会话属性副标题
    expect(screen.queryByText('单聊会话')).toBeNull();
    expect(screen.queryByText('群聊会话')).toBeNull();
  });

  it('选中单聊会话时标题显示会话名、副标题显示「单聊会话」', async () => {
    hoisted.storageMap.set(CACHE_KEY, cachedClientState());
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('单聊'));

    expect(await screen.findByRole('heading', { name: '单聊' })).toBeTruthy();
    expect(screen.getByText('单聊会话')).toBeTruthy();
    // 默认标题与版本副标题被替换
    expect(screen.queryByRole('heading', { name: '聊天主界面' })).toBeNull();
    expect(screen.queryByText('web · v…')).toBeNull();
  });

  it('选中群聊会话时标题显示会话名、副标题显示「群聊会话」并出现群操作按钮', async () => {
    hoisted.syncState.mockResolvedValue(syncStateOut([conversationOut({ id: 'c2', type: 'group' })]));
    hoisted.syncAfter.mockResolvedValue(syncAfterOut());
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('群聊'));

    expect(await screen.findByRole('heading', { name: '群聊' })).toBeTruthy();
    expect(screen.getByText('群聊会话')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '聊天主界面' })).toBeNull();
    // 群聊专属操作按钮（Bot / 成员）保留
    expect(screen.getByRole('button', { name: 'Bot' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '成员' })).toBeTruthy();
  });

  it('切换会话时顶部标题同步更新', async () => {
    hoisted.syncState.mockResolvedValue(
      syncStateOut([
        conversationOut({ id: 'c2', type: 'group', title: '群A' }),
        conversationOut({ id: 'c3', type: 'group', title: '群B' }),
      ]),
    );
    hoisted.syncAfter.mockResolvedValue(syncAfterOut());
    render(<ChatPage />);

    fireEvent.click(await screen.findByText('群A'));
    expect(await screen.findByRole('heading', { name: '群A' })).toBeTruthy();

    fireEvent.click(screen.getByText('群B'));
    expect(await screen.findByRole('heading', { name: '群B' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '群A' })).toBeNull();
  });
});
