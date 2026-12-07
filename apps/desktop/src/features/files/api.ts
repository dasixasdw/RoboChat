/**
 * 文件传输的客户端流程：先加密再上传，下载后校验摘要再解密。
 *
 * 服务端只接触密文；明文与文件密钥始终留在客户端。
 */

import type { FileOut } from '@robochat/api-client';
import { decryptFile, encryptFile, sha256Hex } from '@robochat/crypto/file';

import { apiClient } from '../auth/api';
import { buildFileAddress, parseFileAddress } from './address';
import { loadFileAddress, saveFileAddress } from './keyring';

export interface UploadedFile {
  file: FileOut;
  /** 分享地址（含解密密钥片段，不要发给不可信的人）。 */
  address: string;
  /** 服务端已缓存同一份密文（未重复落盘）。 */
  cached: boolean;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

/** 加密并上传单个文件（同文件确定性加密命中服务端同一份缓存，不重复落盘也不重复建记录）。 */
export async function uploadFileEncrypted(file: File): Promise<UploadedFile> {
  const plaintext = new Uint8Array(await file.arrayBuffer());
  const encrypted = await encryptFile(plaintext, { name: file.name, deterministic: true });

  const uploaded = await apiClient.uploadFile({
    filename: file.name,
    contentType: file.type.length > 0 ? file.type : null,
    sha256: encrypted.sha256,
    data: encrypted.ciphertext,
  });

  // 服务端复用同用户已有的同名同密文缓存行时 share_token 可能为空（保留旧分享链接不失效）：
  // 优先复用本机密钥环中已保存的地址；若为新设备则轮换一次令牌生成可用分享地址。
  let address: string;
  if (uploaded.share_token.length > 0) {
    address = buildFileAddress({
      fileId: uploaded.file.id,
      shareToken: uploaded.share_token,
      key: encrypted.key,
      iv: encrypted.iv,
      name: file.name,
      contentType: file.type.length > 0 ? file.type : null,
    });
    saveFileAddress(uploaded.file.id, address);
  } else {
    const existingAddress = loadFileAddress(uploaded.file.id);
    if (existingAddress !== null) {
      address = existingAddress;
    } else {
      const rotated = await apiClient.rotateFileShare(uploaded.file.id);
      address = buildFileAddress({
        fileId: uploaded.file.id,
        shareToken: rotated.share_token,
        key: encrypted.key,
        iv: encrypted.iv,
        name: file.name,
        contentType: file.type.length > 0 ? file.type : null,
      });
      saveFileAddress(uploaded.file.id, address);
    }
  }

  return { file: uploaded.file, address, cached: uploaded.cached };
}

/** 按分享地址下载密文 → 校验 sha256 → 解密。 */
export async function downloadFileByAddress(addressText: string): Promise<DownloadedFile> {
  const address = parseFileAddress(addressText);
  const downloaded = await apiClient.downloadFile(address.fileId, { share: address.shareToken });

  const actualSha256 = await sha256Hex(downloaded.data);
  if (downloaded.sha256 !== null && actualSha256 !== downloaded.sha256) {
    throw new Error('密文完整性校验失败（响应可能被篡改）');
  }

  const plaintext = await decryptFile(downloaded.data, address.key, address.iv, {
    name: address.name,
  });
  return {
    blob: new Blob([plaintext.buffer as ArrayBuffer], {
      // 强制使用 octet-stream，不信任未进 AAD 的 URL #t= 片段 MIME
      type: 'application/octet-stream',
    }),
    filename: address.name,
  };
}

/** 用轮换后的新令牌重建地址（保留原密钥与文件名）。 */
export function rebuildAddressWithToken(oldAddress: string, shareToken: string): string {
  const parsed = parseFileAddress(oldAddress);
  return buildFileAddress({
    fileId: parsed.fileId,
    shareToken,
    key: parsed.key,
    iv: parsed.iv,
    name: parsed.name,
    contentType: parsed.contentType,
  });
}

/** 触发浏览器/WebView 下载（Tauri 桌面端同样走 WebView 的下载通道）。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return '操作失败，请重试';
}

/** 人类可读的字节数。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}
