/**
 * AI 接入配置。
 *
 * API Key 属于敏感数据，只通过平台安全存储落盘：
 * - Tauri / Windows：DPAPI；
 * - Web：WebCrypto 加密仓库；
 * - 安全存储不可用时由适配器降级为内存，不写 localStorage。
 */

import { getPlatform } from '../../shared/platform';
import { useAuthStore } from '../auth/store';

export const AI_CONFIG_STORAGE_KEY = 'botchat.ai.config.v1';

function storageKey(userId?: string | null): string {
  const uid = (userId ?? useAuthStore.getState().user?.id ?? '').trim();
  return uid.length > 0 ? `${AI_CONFIG_STORAGE_KEY}.${uid}` : AI_CONFIG_STORAGE_KEY;
}

export interface AIClientConfig {
  apiKey: string;
  /** 空字符串表示使用服务端 AI_DEFAULT_MODEL。 */
  model: string;
}

const EMPTY_CONFIG: AIClientConfig = { apiKey: '', model: '' };

export function parseAIConfig(raw: string | null): AIClientConfig {
  if (raw === null || raw.trim().length === 0) return { ...EMPTY_CONFIG };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return { ...EMPTY_CONFIG };
    const value = parsed as Record<string, unknown>;
    return {
      apiKey: typeof value.apiKey === 'string' ? value.apiKey.trim() : '',
      model: typeof value.model === 'string' ? value.model.trim().slice(0, 128) : '',
    };
  } catch {
    return { ...EMPTY_CONFIG };
  }
}

export async function loadAIConfig(userId?: string | null): Promise<AIClientConfig> {
  try {
    return parseAIConfig(await getPlatform().secure.get(storageKey(userId)));
  } catch {
    return { ...EMPTY_CONFIG };
  }
}

export async function saveAIConfig(
  config: AIClientConfig,
  userId?: string | null,
): Promise<AIClientConfig> {
  const normalized: AIClientConfig = {
    apiKey: config.apiKey.trim(),
    model: config.model.trim().slice(0, 128),
  };
  if (normalized.apiKey.length === 0) throw new Error('请先输入 AI API Key');
  await getPlatform().secure.set(storageKey(userId), JSON.stringify(normalized));
  return normalized;
}

export async function clearAIConfig(userId?: string | null): Promise<void> {
  await getPlatform().secure.remove(storageKey(userId));
}
