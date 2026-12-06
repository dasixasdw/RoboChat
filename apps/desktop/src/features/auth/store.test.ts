import type { TokenPair, UserOut } from '@robochat/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface MockPlatformState {
  secure: Map<string, string>;
  storage: Map<string, string>;
}

vi.mock('../../shared/platform', () => {
  const secure = new Map<string, string>();
  const storage = new Map<string, string>();
  (globalThis as unknown as { __platformMock: MockPlatformState }).__platformMock = {
    secure,
    storage,
  };
  return {
    isTauriRuntime: () => false,
    getPlatform: () => ({
      kind: 'web' as const,
      storage: {
        get: (key: string) => storage.get(key) ?? null,
        set: (key: string, value: string) => {
          storage.set(key, value);
        },
        remove: (key: string) => {
          storage.delete(key);
        },
      },
      secure: {
        kind: 'vault' as const,
        get: async (key: string) => secure.get(key) ?? null,
        set: async (key: string, value: string) => {
          secure.set(key, value);
        },
        remove: async (key: string) => {
          secure.delete(key);
        },
        clear: async () => {
          secure.clear();
        },
        isAvailable: async () => true,
      },
      notifications: { notify: async () => undefined },
      getVersion: async () => 'test',
      openExternal: async () => undefined,
    }),
  };
});

import {
  bootstrapAuth,
  flushAuthPersistence,
  getAccessToken,
  getRefreshToken,
  isAuthenticated,
  useAuthStore,
} from './store';

const SESSION_KEY = 'botchat.session.v1';

const TOKENS: TokenPair = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  token_type: 'bearer',
  expires_in: 900,
};

const USER: UserOut = {
  id: '00000000-0000-0000-0000-000000000001',
  username: 'alice',
  display_name: 'Alice',
  avatar_url: null,
  bio: null,
  status: 'active',
  is_superuser: false,
  created_at: '2026-01-01T00:00:00Z',
};

function platformState(): MockPlatformState {
  return (globalThis as unknown as { __platformMock: MockPlatformState }).__platformMock;
}

describe('auth store', () => {
  beforeEach(() => {
    platformState().secure.clear();
    platformState().storage.clear();
    localStorage.clear();
    useAuthStore.getState().hydrate({ tokens: null, user: null });
    useAuthStore.getState().clearSessionExpiredFlag();
  });

  it('setSession 更新内存状态并写入安全存储（不落 localStorage 明文）', async () => {
    useAuthStore.getState().setSession(TOKENS, USER);
    await flushAuthPersistence();

    expect(isAuthenticated()).toBe(true);
    expect(getAccessToken()).toBe('access-1');
    expect(getRefreshToken()).toBe('refresh-1');
    expect(useAuthStore.getState().user?.display_name).toBe('Alice');

    expect(platformState().secure.get(SESSION_KEY)).toContain('refresh-1');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(platformState().storage.has(SESSION_KEY)).toBe(false);
  });

  it('setTokens 只更新 token，保留用户（401 refresh 用）', async () => {
    useAuthStore.getState().setSession(TOKENS, USER);
    useAuthStore.getState().setTokens({ ...TOKENS, access_token: 'access-2' });
    await flushAuthPersistence();

    expect(getAccessToken()).toBe('access-2');
    expect(useAuthStore.getState().user?.username).toBe('alice');
  });

  it('bootstrapAuth 从安全存储恢复登录态', async () => {
    platformState().secure.set(SESSION_KEY, JSON.stringify({ tokens: TOKENS, user: USER }));
    await bootstrapAuth();

    expect(isAuthenticated()).toBe(true);
    expect(getRefreshToken()).toBe('refresh-1');
  });

  it('bootstrapAuth 迁移旧版 localStorage 明文会话并删除明文', async () => {
    platformState().storage.set(SESSION_KEY, JSON.stringify({ tokens: TOKENS, user: USER }));
    await bootstrapAuth();

    expect(isAuthenticated()).toBe(true);
    expect(platformState().secure.get(SESSION_KEY)).toContain('refresh-1');
    expect(platformState().storage.has(SESSION_KEY)).toBe(false);
  });

  it('clear 清空状态并从安全存储删除会话', async () => {
    useAuthStore.getState().setSession(TOKENS, USER);
    await flushAuthPersistence();
    useAuthStore.getState().clear();
    await flushAuthPersistence();

    expect(isAuthenticated()).toBe(false);
    expect(getAccessToken()).toBeNull();
    expect(platformState().secure.has(SESSION_KEY)).toBe(false);
  });

  it('markSessionExpired 清理登录态并置 sessionExpired 标记', async () => {
    useAuthStore.getState().setSession(TOKENS, USER);
    await flushAuthPersistence();
    useAuthStore.getState().markSessionExpired();
    await flushAuthPersistence();

    expect(isAuthenticated()).toBe(false);
    expect(getAccessToken()).toBeNull();
    expect(useAuthStore.getState().sessionExpired).toBe(true);
    expect(platformState().secure.has(SESSION_KEY)).toBe(false);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('clear 不保留 sessionExpired 标记', () => {
    useAuthStore.getState().markSessionExpired();
    useAuthStore.getState().clear();
    expect(useAuthStore.getState().sessionExpired).toBe(false);
  });

  it('setSession 重置 sessionExpired 标记', () => {
    useAuthStore.getState().markSessionExpired();
    useAuthStore.getState().setSession(TOKENS, USER);
    expect(useAuthStore.getState().sessionExpired).toBe(false);
  });
});
