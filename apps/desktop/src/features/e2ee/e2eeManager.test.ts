// @vitest-environment jsdom
import { E2eeClient } from '@robochat/crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initializeE2ee, resetE2ee, useE2eeStore } from './e2eeManager';
import { loadIdentity, saveIdentity } from './storage';

const apiMock = vi.hoisted(() => ({
  updatePublicKey: vi.fn(),
}));

const platformMock = vi.hoisted(() => ({
  store: new Map<string, string>(),
  secureStore: new Map<string, string>(),
  setShouldThrow: false,
}));

vi.mock('../auth/api', () => ({
  apiClient: { updatePublicKey: (...args: unknown[]) => apiMock.updatePublicKey(...args) },
}));

vi.mock('../../shared/platform', () => ({
  isTauriRuntime: () => false,
  getPlatform: () => ({
    kind: 'web',
    storage: {
      get: (key: string) => platformMock.store.get(key) ?? null,
      set: (key: string, value: string) => {
        if (platformMock.setShouldThrow) throw new Error('storage full');
        platformMock.store.set(key, value);
      },
      remove: (key: string) => {
        platformMock.store.delete(key);
      },
    },
    secure: {
      kind: 'vault' as const,
      get: async (key: string) => platformMock.secureStore.get(key) ?? null,
      set: async (key: string, value: string) => {
        if (platformMock.setShouldThrow) throw new Error('storage full');
        platformMock.secureStore.set(key, value);
      },
      remove: async (key: string) => {
        platformMock.secureStore.delete(key);
      },
      clear: async () => {
        platformMock.secureStore.clear();
      },
      isAvailable: async () => true,
    },
    notifications: { notify: async () => {} },
    getVersion: async () => '0.1.0',
    openExternal: async () => {},
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function publicKeyOut(): { algorithm: string; public_key: string; user_id: string } {
  return { algorithm: 'MULTI', public_key: 'bundle', user_id: 'u1' };
}

const KEY = (userId: string) => `botchat.e2ee.identity.v1.${userId}`;

beforeEach(() => {
  platformMock.store.clear();
  platformMock.secureStore.clear();
  platformMock.setShouldThrow = false;
  apiMock.updatePublicKey.mockReset().mockResolvedValue(publicKeyOut());
  resetE2ee();
});

describe('E2EE 身份初始化与恢复', () => {
  it('首次初始化创建并持久化身份，且上报公钥', async () => {
    await initializeE2ee('u1');
    expect(useE2eeStore.getState().status).toBe('initialized');
    expect(platformMock.secureStore.get(KEY('u1'))).toBeTruthy();
    expect(apiMock.updatePublicKey).toHaveBeenCalledTimes(1);
    expect(useE2eeStore.getState().publicKeySynced).toBe(true);
  });

  it('已有 identity 时正确恢复，不重复生成', async () => {
    await initializeE2ee('u1');
    const first = platformMock.secureStore.get(KEY('u1'));
    resetE2ee();
    await initializeE2ee('u1');
    expect(platformMock.secureStore.get(KEY('u1'))).toBe(first);
  });

  it('同一 userId 重复初始化不会重复创建或重复上报', async () => {
    await initializeE2ee('u1');
    const first = platformMock.secureStore.get(KEY('u1'));
    const calls = apiMock.updatePublicKey.mock.calls.length;
    await initializeE2ee('u1');
    expect(platformMock.secureStore.get(KEY('u1'))).toBe(first);
    expect(apiMock.updatePublicKey.mock.calls.length).toBe(calls);
  });

  it('不同 userId 使用不同 identity', async () => {
    await initializeE2ee('u1');
    await initializeE2ee('u2');
    const a = platformMock.secureStore.get(KEY('u1'));
    const b = platformMock.secureStore.get(KEY('u2'));
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it('空 userId 被拒绝', async () => {
    await initializeE2ee('');
    expect(useE2eeStore.getState().status).toBe('error');
  });

  it('identity 损坏时返回错误，不覆盖原数据', async () => {
    platformMock.secureStore.set(KEY('u1'), 'not-json');
    await initializeE2ee('u1');
    expect(useE2eeStore.getState().status).toBe('error');
    expect(platformMock.secureStore.get(KEY('u1'))).toBe('not-json');
  });

  it('持久化失败时不能报告成功', async () => {
    platformMock.setShouldThrow = true;
    await initializeE2ee('u1');
    expect(useE2eeStore.getState().status).toBe('error');
    expect(useE2eeStore.getState().error).toBeTruthy();
  });
});

describe('并发与账号隔离', () => {
  it('同一 userId 并发初始化只创建一次', async () => {
    await Promise.all([initializeE2ee('u1'), initializeE2ee('u1')]);
    expect(apiMock.updatePublicKey).toHaveBeenCalledTimes(1);
  });

  it('A 初始化期间切换到 B，A 的旧结果被丢弃', async () => {
    const d = deferred<ReturnType<typeof publicKeyOut>>();
    apiMock.updatePublicKey.mockReturnValue(d.promise);
    const initA = initializeE2ee('u1');
    await vi.waitFor(() => {
      expect(useE2eeStore.getState().status).toBe('initialized');
    });

    // 切到 B
    apiMock.updatePublicKey.mockResolvedValue(publicKeyOut());
    await initializeE2ee('u2');
    expect(useE2eeStore.getState().userId).toBe('u2');

    // A 的旧上报返回
    d.resolve(publicKeyOut());
    await initA;
    expect(useE2eeStore.getState().userId).toBe('u2');
    expect(useE2eeStore.getState().status).toBe('initialized');
  });

  it('退出登录后旧初始化结果被丢弃', async () => {
    const d = deferred<ReturnType<typeof publicKeyOut>>();
    apiMock.updatePublicKey.mockReturnValue(d.promise);
    const initA = initializeE2ee('u1');
    await vi.waitFor(() => {
      expect(useE2eeStore.getState().status).toBe('initialized');
    });

    resetE2ee();
    expect(useE2eeStore.getState().status).toBe('uninitialized');

    d.resolve(publicKeyOut());
    await initA;
    expect(useE2eeStore.getState().status).toBe('uninitialized');
    expect(useE2eeStore.getState().publicKeySynced).toBe(false);
  });

  it('同一账号重新登录能够恢复原 identity', async () => {
    await initializeE2ee('u1');
    const first = platformMock.secureStore.get(KEY('u1'));
    resetE2ee();
    await initializeE2ee('u1');
    expect(platformMock.secureStore.get(KEY('u1'))).toBe(first);
    expect(useE2eeStore.getState().status).toBe('initialized');
  });
});

describe('公钥上报', () => {
  it('上报失败有独立错误状态（本地身份已就绪）', async () => {
    apiMock.updatePublicKey.mockRejectedValue(new Error('network'));
    await initializeE2ee('u1');
    expect(useE2eeStore.getState().status).toBe('initialized');
    expect(useE2eeStore.getState().publicKeySynced).toBe(false);
    expect(useE2eeStore.getState().error).toBeTruthy();
  });

  it('上报成功后更新状态', async () => {
    await initializeE2ee('u1');
    expect(useE2eeStore.getState().publicKeySynced).toBe(true);
    expect(useE2eeStore.getState().error).toBeNull();
  });
});

describe('老账号补齐 PolarLAC', () => {
  it('只有 ML-KEM 的旧 identity 恢复后自动补齐 PolarLAC，且 ML-KEM 密钥不变', async () => {
    // 模拟旧账号：仅 ml-kem-768
    const oldClient = await E2eeClient.create({ selfId: 'u1', algorithms: ['ml-kem-768'] });
    const oldIdentity = oldClient.exportIdentity();
    const oldMlKemSecret = oldIdentity.secretKeys['ml-kem-768'];
    await saveIdentity('u1', oldIdentity);

    await initializeE2ee('u1');
    expect(useE2eeStore.getState().status).toBe('initialized');

    const migrated = await loadIdentity('u1');
    expect(migrated).not.toBeNull();
    // PolarLAC 已补齐
    expect(migrated?.secretKeys['polar-lac-256']).toBeTruthy();
    // ML-KEM 密钥保持不变（未被覆盖）
    expect(migrated?.secretKeys['ml-kem-768']).toBe(oldMlKemSecret);
    // 公钥包已重新上报
    expect(apiMock.updatePublicKey).toHaveBeenCalled();
  });

  it('补齐是幂等的：重复初始化不重复生成 PolarLAC 密钥', async () => {
    const oldClient = await E2eeClient.create({ selfId: 'u1', algorithms: ['ml-kem-768'] });
    await saveIdentity('u1', oldClient.exportIdentity());

    await initializeE2ee('u1');
    const first = await loadIdentity('u1');
    const firstLac = first?.secretKeys['polar-lac-256'];
    resetE2ee();
    await initializeE2ee('u1');
    const second = await loadIdentity('u1');
    expect(second?.secretKeys['polar-lac-256']).toBe(firstLac);
  });
});
