import type * as KeyringModule from './keyring';

import { beforeEach, describe, expect, it, vi } from 'vitest';

interface MockPlatformState {
  secure: Map<string, string>;
  storage: Map<string, string>;
}

vi.mock('../../shared/platform', () => {
  const globalState = globalThis as unknown as { __platformMock?: MockPlatformState };
  globalState.__platformMock ??= {
    secure: new Map<string, string>(),
    storage: new Map<string, string>(),
  };
  const state = globalState.__platformMock;
  return {
    isTauriRuntime: () => false,
    getPlatform: () => ({
      kind: 'web' as const,
      storage: {
        get: (key: string) => state.storage.get(key) ?? null,
        set: (key: string, value: string) => {
          state.storage.set(key, value);
        },
        remove: (key: string) => {
          state.storage.delete(key);
        },
      },
      secure: {
        kind: 'vault' as const,
        get: async (key: string) => state.secure.get(key) ?? null,
        set: async (key: string, value: string) => {
          state.secure.set(key, value);
        },
        remove: async (key: string) => {
          state.secure.delete(key);
        },
        clear: async () => {
          state.secure.clear();
        },
        isAvailable: async () => true,
      },
      notifications: { notify: async () => undefined },
      getVersion: async () => 'test',
      openExternal: async () => undefined,
    }),
  };
});

const VAULT_KEY = 'botchat.files.keyring.v1';
const LEGACY_PREFIX = 'botchat.files.address.';
const FILE_ID = '1f0f8f2e-0d4b-4b2c-9d1e-2c3a4b5c6d7e';
const ADDRESS = `robochat://file/${FILE_ID}?s=share#k=key&i=iv&n=a.txt`;

function platformState(): MockPlatformState | undefined {
  return (globalThis as unknown as { __platformMock?: MockPlatformState }).__platformMock;
}

function state(): MockPlatformState {
  const value = platformState();
  if (value === undefined) throw new Error('mock platform 未初始化');
  return value;
}

async function freshKeyring(): Promise<typeof KeyringModule> {
  vi.resetModules();
  return await import('./keyring');
}

describe('文件密钥环（安全存储）', () => {
  beforeEach(() => {
    localStorage.clear();
    const state = platformState();
    state?.secure.clear();
    state?.storage.clear();
  });

  it('启动时把旧版明文地址迁移进加密仓库并删除明文', async () => {
    localStorage.setItem(`${LEGACY_PREFIX}${FILE_ID}`, ADDRESS);

    const keyring = await freshKeyring();
    await keyring.bootstrapFileKeyring();

    expect(keyring.loadFileAddress(FILE_ID)).toBe(ADDRESS);
    expect(localStorage.getItem(`${LEGACY_PREFIX}${FILE_ID}`)).toBeNull();
    expect(state().secure.get(VAULT_KEY)).toContain(FILE_ID);
  });

  it('save/remove 只写安全存储，并可跨实例恢复', async () => {
    const keyring = await freshKeyring();
    await keyring.bootstrapFileKeyring();

    keyring.saveFileAddress(FILE_ID, ADDRESS);
    await keyring.flushFileKeyringPersistence();
    expect(state().secure.get(VAULT_KEY)).toContain(FILE_ID);

    // 模拟重启：新模块实例从同一份安全存储恢复
    const reopened = await freshKeyring();
    await reopened.bootstrapFileKeyring();
    expect(reopened.loadFileAddress(FILE_ID)).toBe(ADDRESS);

    reopened.removeFileAddress(FILE_ID);
    await reopened.flushFileKeyringPersistence();
    expect(state().secure.get(VAULT_KEY) ?? '').not.toContain(FILE_ID);
  });

  it('已有加密仓库内容时直接加载', async () => {
    state().secure.set(VAULT_KEY, JSON.stringify({ [FILE_ID]: ADDRESS }));

    const keyring = await freshKeyring();
    await keyring.bootstrapFileKeyring();

    expect(keyring.loadFileAddress(FILE_ID)).toBe(ADDRESS);
    expect(localStorage.length).toBe(0);
  });
});
