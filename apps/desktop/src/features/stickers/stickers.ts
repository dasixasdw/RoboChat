/**
 * 个人表情包：服务端只存「账号 → 密文文件」绑定；解密密钥仍按 E2EE 约定
 * 只落在本机安全存储里，并按 accountId 分区，切换账号时不串号。
 */

import type { StickerListOut, StickerOut } from '@robochat/api-client';

import { apiClient } from '../auth/api';
import { getPlatform } from '../../shared/platform';
import type { ChatImageMeta } from '../chat/messages/types';

const CACHE_KEY_PREFIX = 'botchat.stickers.cache.';

export type { StickerListOut, StickerOut };

export function stickerCacheKey(accountId: string): string {
  return `${CACHE_KEY_PREFIX}${accountId}`;
}

export async function loadStickerMetaCache(accountId: string): Promise<Record<string, ChatImageMeta>> {
  try {
    const raw = await getPlatform().secure.get(stickerCacheKey(accountId));
    if (raw === null) return {};
    return JSON.parse(raw) as Record<string, ChatImageMeta>;
  } catch {
    return {};
  }
}

export async function saveStickerMeta(
  accountId: string,
  stickerId: string,
  meta: ChatImageMeta,
): Promise<void> {
  const cache = await loadStickerMetaCache(accountId);
  cache[stickerId] = meta;
  await getPlatform().secure.set(stickerCacheKey(accountId), JSON.stringify(cache));
}

export async function clearStickerCache(accountId: string): Promise<void> {
  try {
    await getPlatform().secure.remove(stickerCacheKey(accountId));
  } catch {
    // 清理失败不影响登录/登出
  }
}

export async function saveImageAsSticker(
  accountId: string,
  sourceFileId: string,
  sourceMessageId: string | null,
  meta: ChatImageMeta,
): Promise<StickerOut> {
  const sticker = await apiClient.saveSticker({
    source_file_id: sourceFileId,
    source_message_id: sourceMessageId,
  });
  await saveStickerMeta(accountId, sticker.id, {
    ...meta,
    fileId: sticker.file_id ?? meta.fileId,
  });
  return sticker;
}

export function listStickers(): Promise<StickerListOut> {
  return apiClient.listStickers();
}

export function deleteSticker(stickerId: string): Promise<void> {
  return apiClient.deleteSticker(stickerId);
}
