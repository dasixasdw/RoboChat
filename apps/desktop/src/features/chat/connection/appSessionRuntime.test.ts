// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const startRuntime = vi.fn(async () => {});
  const stopRuntime = vi.fn();
  const reconnectRuntimeIfNeeded = vi.fn();
  const subscribeServerEvents = vi.fn(() => vi.fn());
  const sendMessage = vi.fn();
  const linkFile = vi.fn(async () => ({}));
  const ensureFreshAccessToken = vi.fn(async () => 'fresh-token');
  return {
    startRuntime,
    stopRuntime,
    reconnectRuntimeIfNeeded,
    subscribeServerEvents,
    sendMessage,
    linkFile,
    ensureFreshAccessToken,
  };
});

vi.mock('./runtimeManager', () => ({
  startRuntime: mocks.startRuntime,
  stopRuntime: mocks.stopRuntime,
  reconnectRuntimeIfNeeded: mocks.reconnectRuntimeIfNeeded,
  subscribeServerEvents: mocks.subscribeServerEvents,
}));

vi.mock('../../auth/api', () => ({
  apiClient: {
    sendMessage: mocks.sendMessage,
    linkFile: mocks.linkFile,
  },
  ensureFreshAccessToken: mocks.ensureFreshAccessToken,
}));

vi.mock('../sync/adapters', () => ({
  createSyncTransport: () => ({}),
  createUserScopedCache: () => ({ load: async () => null, save: async () => {} }),
  toKeyValueStorage: () => ({
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  }),
}));

import { useAuthStore } from '../../auth/store';
import {
  ensureAppSessionRuntime,
  getAppSyncEngine,
  setOutboxUiHandlers,
  stopAppSessionRuntime,
  subscribeSyncSnapshot,
} from './appSessionRuntime';

beforeEach(() => {
  mocks.startRuntime.mockClear();
  mocks.stopRuntime.mockClear();
  mocks.sendMessage.mockClear();
  mocks.linkFile.mockClear();
  stopAppSessionRuntime();
  mocks.stopRuntime.mockClear();
  useAuthStore.setState({
    user: {
      id: 'user-a',
      username: 'alice',
      display_name: 'Alice',
      avatar_url: null,
      bio: null,
      status: 'active',
      is_superuser: false,
      created_at: '2026-01-01T00:00:00Z',
    },
    tokens: {
      access_token: 'token-a',
      refresh_token: 'refresh-a',
      token_type: 'bearer',
      expires_in: 900,
    },
    sessionExpired: false,
  });
});

describe('appSessionRuntime（跨页面保持持续在线）', () => {
  it('切离聊天页解绑 UI 回调不会调用 stopRuntime，保持持续在线', () => {
    ensureAppSessionRuntime('user-a');
    expect(mocks.startRuntime).toHaveBeenCalledTimes(1);

    const unsubSnapshot = subscribeSyncSnapshot('user-a', vi.fn());
    const unsubOutbox = setOutboxUiHandlers({ onAck: vi.fn(), onFailed: vi.fn() });

    // 模拟切换到设置/网络/AI 等其它页面导致 ChatPage 卸载
    unsubSnapshot();
    unsubOutbox();

    expect(mocks.stopRuntime).not.toHaveBeenCalled();
  });

  it('同账号复用同一个 SyncEngine，切回聊天页不重建连接', () => {
    const engine1 = getAppSyncEngine('user-a');
    ensureAppSessionRuntime('user-a');
    const engine2 = getAppSyncEngine('user-a');
    expect(engine2).toBe(engine1);
    expect(mocks.stopRuntime).not.toHaveBeenCalled();
  });

  it('仅在退出登录（stopAppSessionRuntime）或切换账号时停止旧连接', () => {
    ensureAppSessionRuntime('user-a');
    stopAppSessionRuntime();
    expect(mocks.stopRuntime).toHaveBeenCalledTimes(1);

    mocks.stopRuntime.mockClear();
    ensureAppSessionRuntime('user-a');
    getAppSyncEngine('user-b');
    expect(mocks.stopRuntime).toHaveBeenCalledTimes(1);
  });
});
