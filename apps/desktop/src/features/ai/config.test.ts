import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as AIConfigModule from './config';

interface MockPlatformState {
  secure: Map<string, string>;
  storage: Map<string, string>;
}

vi.mock('../../shared/platform', () => {
  const globalState = globalThis as unknown as { __aiPlatformMock?: MockPlatformState };
  globalState.__aiPlatformMock ??= {
    secure: new Map<string, string>(),
    storage: new Map<string, string>(),
  };
  const state = globalState.__aiPlatformMock;
  return {
    isTauriRuntime: () => false,
    getPlatform: () => ({
      kind: 'web' as const,
      secure: {
        kind: 'vault' as const,
        get: async (key: string) => state.secure.get(key) ?? null,
        set: async (key: string, value: string) => {
          state.secure.set(key, value);
        },
        remove: async (key: string) => {
          state.secure.delete(key);
        },
        clear: async () => state.secure.clear(),
        isAvailable: async () => true,
      },
      storage: {
        get: (key: string) => state.storage.get(key) ?? null,
        set: (key: string, value: string) => state.storage.set(key, value),
        remove: (key: string) => state.storage.delete(key),
      },
    }),
  };
});

function state(): MockPlatformState {
  const value = (globalThis as unknown as { __aiPlatformMock?: MockPlatformState })
    .__aiPlatformMock;
  if (value === undefined) throw new Error('mock platform 未初始化');
  return value;
}

async function freshModule(): Promise<typeof AIConfigModule> {
  vi.resetModules();
  return import('./config');
}

describe('AI 接入配置', () => {
  beforeEach(() => {
    const current = (globalThis as unknown as { __aiPlatformMock?: MockPlatformState })
      .__aiPlatformMock;
    current?.secure.clear();
    current?.storage.clear();
    localStorage.clear();
  });

  it('SK 只写安全存储，不写普通 localStorage', async () => {
    const aiConfig = await freshModule();
    await aiConfig.saveAIConfig({ apiKey: '  sk-test  ', model: ' demo-model ' });

    expect(state().secure.get(aiConfig.AI_CONFIG_STORAGE_KEY)).toBe(
      JSON.stringify({ apiKey: 'sk-test', model: 'demo-model' }),
    );
    expect(localStorage.length).toBe(0);
  });

  it('可恢复并清除已保存配置', async () => {
    const aiConfig = await freshModule();
    await aiConfig.saveAIConfig({ apiKey: 'sk-test', model: '' });

    await expect(aiConfig.loadAIConfig()).resolves.toEqual({
      apiKey: 'sk-test',
      model: '',
    });
    await aiConfig.clearAIConfig();
    await expect(aiConfig.loadAIConfig()).resolves.toEqual({ apiKey: '', model: '' });
  });

  it('空 SK 被拒绝，损坏数据安全回退为空配置', async () => {
    const aiConfig = await freshModule();
    await expect(aiConfig.saveAIConfig({ apiKey: '   ', model: '' })).rejects.toThrow(
      '请先输入 AI API Key',
    );
    expect(aiConfig.parseAIConfig('{broken')).toEqual({ apiKey: '', model: '' });
  });
});
