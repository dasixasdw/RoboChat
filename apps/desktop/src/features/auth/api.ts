import { createApiClient, type AuthResponse, type UserOut } from '@robochat/api-client';

import { API_BASE_URL } from '../../shared/config';
import { getAccessToken, getRefreshToken, flushAuthPersistence, useAuthStore } from './store';

/** 全局唯一 REST 客户端（token 从 store 实时读取；401 自动 refresh + 重放）。 */
export const apiClient = createApiClient({
  baseUrl: API_BASE_URL,
  getAccessToken,
  getRefreshToken,
  onTokensRefreshed(tokens) {
    useAuthStore.getState().setTokens(tokens);
  },
  onSessionExpired() {
    useAuthStore.getState().markSessionExpired();
    void import('../chat/connection/appSessionRuntime').then(({ stopAppSessionRuntime }) => {
      stopAppSessionRuntime();
    });
  },
});

export async function login(username: string, password: string): Promise<UserOut> {
  const response: AuthResponse = await apiClient.login({ username, password });
  useAuthStore.getState().setSession(response.tokens, response.user);
  return response.user;
}

export async function register(
  username: string,
  password: string,
  displayName?: string,
): Promise<UserOut> {
  const response: AuthResponse = await apiClient.register({
    username,
    password,
    display_name: displayName ?? null,
  });
  useAuthStore.getState().setSession(response.tokens, response.user);
  return response.user;
}

export async function logout(): Promise<void> {
  try {
    if (getAccessToken() !== null) await apiClient.logout();
  } catch {
    // 服务端不可达也要清理本地登录态
  } finally {
    useAuthStore.getState().clear();
    // 登出后清理所有跨账号敏感内存态（连接、同步引擎、E2EE 客户端、文件密钥环、Query 缓存）
    const [
      { stopAppSessionRuntime },
      { resetE2ee },
      { resetFileKeyring },
      { clearImagePreviewCache },
      { clearQueryCache },
    ] = await Promise.all([
      import('../chat/connection/appSessionRuntime'),
      import('../e2ee/e2eeManager'),
      import('../files/keyring'),
      import('../files/chatFile'),
      import('../../app/queryClient'),
    ]);
    stopAppSessionRuntime();
    resetE2ee();
    resetFileKeyring();
    clearImagePreviewCache();
    clearQueryCache();
    // 隐私要求：登出后必须确认安全存储里的会话已删除，不能只改内存
    await flushAuthPersistence();
  }
}

export function fetchMe(): Promise<UserOut> {
  return apiClient.me();
}

const TOKEN_REFRESH_LEAD_SECONDS = 60;
let tokenRefreshPromise: Promise<string | null> | null = null;

function isAccessTokenExpiringSoon(token: string, leadSeconds = TOKEN_REFRESH_LEAD_SECONDS): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp <= Math.floor(Date.now() / 1000) + leadSeconds;
  } catch {
    return false;
  }
}

/**
 * 为长连接握手提供有效的 access_token：若已过期或即将在 60 秒内过期，
 * 自动使用 refresh_token 静默续期（单飞去重），避免休眠/重启后永久显示离线。
 */
export async function ensureFreshAccessToken(): Promise<string | null> {
  const current = getAccessToken();
  if (current !== null && !isAccessTokenExpiringSoon(current)) {
    return current;
  }
  const refreshToken = getRefreshToken();
  if (!refreshToken) return current;
  if (tokenRefreshPromise !== null) return tokenRefreshPromise;

  tokenRefreshPromise = apiClient
    .refresh(refreshToken)
    .then((tokens) => {
      useAuthStore.getState().setTokens(tokens);
      return tokens.access_token;
    })
    .catch(() => current)
    .finally(() => {
      tokenRefreshPromise = null;
    });
  return tokenRefreshPromise;
}
