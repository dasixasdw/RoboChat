import type { DownloadedFile, FileUploadOut } from '@robochat/api-client';
import { base64ToBytes, bytesToBase64, decryptFile, encryptFile, sha256Hex } from '@robochat/crypto';
import type { ChatFileMeta, ChatImageMeta } from '../chat/messages/types';

import { apiClient } from '../auth/api';
import {
  isImageFormat,
  MIME_BY_FORMAT,
  readImageDimensions,
  SAFE_IMAGE_MIMES,
  validateImageFile,
  type ImageFormat,
} from './image';

/**
 * 会话内文件传输（M3-FILES-CHAT）客户端链路。
 *
 * 发送：
 * 1. 本地生成一次性 AES-256-GCM 密钥加密文件字节（AAD 绑定文件名）；
 * 2. 上传**密文**（带 conversation_id），服务端只做内容寻址缓存；
 * 3. 把 `file_id` + 文件名/大小/MIME + 文件密钥放进**消息信封的明文 JSON**，
 *    再用 E2EE 按会话成员逐人加密 —— 文件密钥永远不直接经过服务端。
 *
 * 接收：解密信封 → 解析出文件元数据 → 下载密文 → 校验 sha256 → 用文件密钥解密。
 */

export const FILE_PAYLOAD_TAG = 'botchat.file.v1';
export const IMAGE_PAYLOAD_TAG = 'botchat.image.v1';
export const STICKER_PAYLOAD_TAG = 'botchat.sticker.v1';

const MAX_IMAGE_PREVIEW_CACHE = 80;
const imagePreviewCache = new Map<string, string>();

function previewCacheKey(fileId: string, sha256?: string | null): string {
  return `${fileId}:${sha256 ?? ''}`;
}

/** 将解密后的安全位图字节转为内联 Data URL，规避 Tauri v2 Windows WebView2 下 `blob:` 图片加载失败与提前 revoke 问题。 */
export function bytesToImageDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/** 读取已解码图片的进程内预览缓存（命中时零网络往返、零闪烁）。 */
export function getCachedImageDataUrl(fileId: string, sha256?: string | null): string | null {
  if (!fileId) return null;
  const key = previewCacheKey(fileId, sha256);
  const hit = imagePreviewCache.get(key) ?? null;
  if (hit !== null) {
    // LRU 刷新
    imagePreviewCache.delete(key);
    imagePreviewCache.set(key, hit);
  }
  return hit;
}

/** 写入图片 Data URL 内存缓存（有上限，登出时由 clearImagePreviewCache 清空）。 */
export function cacheImageDataUrl(
  fileId: string,
  sha256: string | null | undefined,
  dataUrl: string,
): void {
  if (!fileId || !dataUrl) return;
  const key = previewCacheKey(fileId, sha256);
  if (imagePreviewCache.has(key)) imagePreviewCache.delete(key);
  imagePreviewCache.set(key, dataUrl);
  while (imagePreviewCache.size > MAX_IMAGE_PREVIEW_CACHE) {
    const oldest = imagePreviewCache.keys().next().value;
    if (oldest === undefined) break;
    imagePreviewCache.delete(oldest);
  }
}

/** 退出登录 / 切换账号时清空解密后的图片预览缓存。 */
export function clearImagePreviewCache(): void {
  imagePreviewCache.clear();
}

export interface ChatFilePayload {
  /** 载荷类型标记（区分普通文本消息）。 */
  t: typeof FILE_PAYLOAD_TAG;
  fileId: string;
  name: string;
  /** 明文字节数（展示用；服务端只知道密文大小）。 */
  size: number;
  mime: string;
  /** base64 文件密钥。 */
  k: string;
  /** base64 GCM IV。 */
  iv: string;
  /** 密文 sha256（下载后校验）。 */
  sha256: string;
}

/** 图片消息载荷：展示/保存表情包所需的元数据。 */
export interface ChatImagePayload {
  t: typeof IMAGE_PAYLOAD_TAG;
  fileId: string;
  name: string;
  size: number;
  mime: string;
  k: string;
  iv: string;
  sha256: string;
  width: number;
  height: number;
  format: ImageFormat;
}

export interface UploadFileDeps {
  uploadFile: (input: {
    filename: string;
    sha256: string;
    contentType?: string | null;
    data: Uint8Array;
    conversationId?: string;
    imageFormat?: string;
    imageWidth?: number;
    imageHeight?: number;
  }) => Promise<FileUploadOut>;
}

export interface DownloadFileDeps {
  downloadFile: (fileId: string) => Promise<DownloadedFile>;
}

/** 解析解密后的文本：是文件载荷则返回，否则 null。 */
export function parseFilePayload(text: string): ChatFilePayload | null {
  if (!text.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const candidate = parsed as Record<string, unknown>;
  if (candidate.t !== FILE_PAYLOAD_TAG) return null;
  if (
    typeof candidate.fileId !== 'string' ||
    typeof candidate.name !== 'string' ||
    typeof candidate.k !== 'string' ||
    typeof candidate.iv !== 'string'
  ) {
    return null;
  }
  return {
    t: FILE_PAYLOAD_TAG,
    fileId: candidate.fileId,
    name: candidate.name,
    size: typeof candidate.size === 'number' ? candidate.size : 0,
    mime: typeof candidate.mime === 'string' ? candidate.mime : 'application/octet-stream',
    k: candidate.k,
    iv: candidate.iv,
    sha256: typeof candidate.sha256 === 'string' ? candidate.sha256 : '',
  };
}

/** 解析图片消息载荷；普通文件或文本返回 null。 */
export function parseImagePayload(text: string): ChatImagePayload | null {
  if (!text.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const candidate = parsed as Record<string, unknown>;
  if (candidate.t !== IMAGE_PAYLOAD_TAG && candidate.t !== STICKER_PAYLOAD_TAG) return null;
  if (
    typeof candidate.fileId !== 'string' ||
    typeof candidate.name !== 'string' ||
    typeof candidate.k !== 'string' ||
    typeof candidate.iv !== 'string' ||
    typeof candidate.width !== 'number' ||
    typeof candidate.height !== 'number' ||
    typeof candidate.format !== 'string'
  ) {
    return null;
  }
  const normalizedFormat = candidate.format.toLowerCase();
  if (!isImageFormat(normalizedFormat)) return null;
  const candidateMime = typeof candidate.mime === 'string' ? candidate.mime.toLowerCase() : '';
  const safeMime = SAFE_IMAGE_MIMES.has(candidateMime)
    ? candidateMime
    : MIME_BY_FORMAT[normalizedFormat];
  return {
    t: IMAGE_PAYLOAD_TAG,
    fileId: candidate.fileId,
    name: candidate.name,
    size: typeof candidate.size === 'number' ? candidate.size : 0,
    mime: safeMime,
    k: candidate.k,
    iv: candidate.iv,
    sha256: typeof candidate.sha256 === 'string' ? candidate.sha256 : '',
    width: candidate.width,
    height: candidate.height,
    format: normalizedFormat,
  };
}

/** 载荷 → UI 元数据。 */
export function payloadToMeta(payload: ChatFilePayload): ChatFileMeta {
  return {
    fileId: payload.fileId,
    name: payload.name,
    size: payload.size,
    mime: payload.mime,
    keyB64: payload.k,
    ivB64: payload.iv,
    sha256: payload.sha256,
  };
}

/** 图片载荷 → UI 元数据（保留宽高与格式）。 */
export function payloadToImageMeta(payload: ChatImagePayload): ChatImageMeta {
  return {
    ...payloadToMeta({ ...payload, t: FILE_PAYLOAD_TAG }),
    width: payload.width,
    height: payload.height,
    format: payload.format,
  };
}

/** 文件 → 加密 → 上传；返回可放进消息信封的载荷（JSON 字符串）。 */
export async function uploadEncryptedFileForChat(
  file: File,
  conversationId: string,
  deps: UploadFileDeps = { uploadFile: (input) => apiClient.uploadFile(input) },
): Promise<{ envelopeText: string; payload: ChatFilePayload; cached: boolean }> {
  const plaintext = new Uint8Array(await file.arrayBuffer());
  const encrypted = await encryptFile(plaintext, { name: file.name, deterministic: true });
  const uploaded = await deps.uploadFile({
    filename: file.name,
    sha256: encrypted.sha256,
    contentType: file.type || 'application/octet-stream',
    data: encrypted.ciphertext,
    conversationId,
  });

  const payload: ChatFilePayload = {
    t: FILE_PAYLOAD_TAG,
    fileId: uploaded.file.id,
    name: file.name,
    size: plaintext.length,
    mime: file.type || 'application/octet-stream',
    k: bytesToBase64(encrypted.key),
    iv: bytesToBase64(encrypted.iv),
    sha256: encrypted.sha256,
  };
  return { envelopeText: JSON.stringify(payload), payload, cached: uploaded.cached };
}

/** 图片 → 本地校验（自动按真实文件头对齐扩展名与 MIME）→ 加密 → 上传；返回可放进消息信封的图片载荷 JSON。 */
export async function uploadEncryptedImageForChat(
  file: File,
  conversationId: string,
  deps: UploadFileDeps = { uploadFile: (input) => apiClient.uploadFile(input) },
): Promise<{ envelopeText: string; payload: ChatImagePayload; cached: boolean }> {
  const validated = await validateImageFile(file);
  const plaintext = new Uint8Array(await file.arrayBuffer());
  const { width, height } = await readImageDimensions(
    new Blob([plaintext], { type: validated.mime }),
    plaintext,
  );
  const encrypted = await encryptFile(plaintext, {
    name: validated.filename,
    deterministic: true,
  });
  const uploaded = await deps.uploadFile({
    filename: validated.filename,
    sha256: encrypted.sha256,
    contentType: validated.mime,
    data: encrypted.ciphertext,
    conversationId,
    imageFormat: validated.format,
    imageWidth: width,
    imageHeight: height,
  });

  const payload: ChatImagePayload = {
    t: IMAGE_PAYLOAD_TAG,
    fileId: uploaded.file.id,
    name: validated.filename,
    size: plaintext.length,
    mime: validated.mime,
    k: bytesToBase64(encrypted.key),
    iv: bytesToBase64(encrypted.iv),
    sha256: encrypted.sha256,
    width,
    height,
    format: validated.format,
  };
  // 发送端立即写入内存预览缓存：发送成功后 0ms 直接展示原图，无需再往返下载
  cacheImageDataUrl(
    uploaded.file.id,
    encrypted.sha256,
    bytesToImageDataUrl(plaintext, validated.mime),
  );
  return { envelopeText: JSON.stringify(payload), payload, cached: uploaded.cached };
}

/** 把已保存的表情包重新加密上传为会话内图片（接收方同样有权解密）。 */
export async function uploadStickerForChat(
  meta: ChatImageMeta,
  conversationId: string,
): Promise<{ envelopeText: string; image: ChatImageMeta }> {
  const plaintext = await downloadAndDecryptChatFile(meta);
  const encrypted = await encryptFile(plaintext, { name: meta.name });
  const uploaded = await apiClient.uploadFile({
    filename: meta.name,
    sha256: encrypted.sha256,
    contentType: meta.mime,
    data: encrypted.ciphertext,
    conversationId,
    imageFormat: meta.format,
    imageWidth: meta.width,
    imageHeight: meta.height,
  });
  const image: ChatImageMeta = {
    fileId: uploaded.file.id,
    name: meta.name,
    size: plaintext.length,
    mime: meta.mime,
    keyB64: bytesToBase64(encrypted.key),
    ivB64: bytesToBase64(encrypted.iv),
    sha256: encrypted.sha256,
    width: meta.width,
    height: meta.height,
    format: meta.format,
  };
  const payload = {
    t: STICKER_PAYLOAD_TAG,
    fileId: image.fileId,
    name: image.name,
    size: image.size,
    mime: image.mime,
    k: image.keyB64,
    iv: image.ivB64,
    sha256: image.sha256,
    width: image.width,
    height: image.height,
    format: image.format,
  };
  return { envelopeText: JSON.stringify(payload), image };
}

/** 下载密文 → 校验 sha256 → 用文件密钥解密，返回明文字节。 */
export async function downloadAndDecryptChatFile(
  meta: ChatFileMeta,
  deps: DownloadFileDeps = { downloadFile: (fileId) => apiClient.downloadFile(fileId) },
): Promise<Uint8Array> {
  const downloaded = await deps.downloadFile(meta.fileId);
  const hasServerSha = downloaded.sha256 !== null && downloaded.sha256.length > 0;
  const hasMetaSha = meta.sha256 !== undefined && meta.sha256 !== null && meta.sha256.length > 0;
  if (hasServerSha || hasMetaSha) {
    const actual = await sha256Hex(downloaded.data);
    // 强制校验 E2EE 信封内的 meta.sha256，防止不可信服务端用自造响应头绕过完整性校验
    if (hasMetaSha && actual !== meta.sha256) {
      throw new Error('文件密文校验失败（可能被篡改）');
    }
    if (hasServerSha && actual !== downloaded.sha256) {
      throw new Error('文件密文校验失败（可能被篡改）');
    }
  }
  return decryptFile(downloaded.data, base64ToBytes(meta.keyB64), base64ToBytes(meta.ivB64), {
    name: meta.name,
  });
}

/** 把明文字节保存为本地文件（浏览器下载）。 */
export function saveFileBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** 人类可读体积。 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
