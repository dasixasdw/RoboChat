import { bytesToBase64 } from '@robochat/crypto';

import { MIME_BY_FORMAT, sniffFormat } from '../files/image';

const AVATAR_SIZE = 128;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = 120_000;

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('图片解码超时')), 3000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('无法解码图片内容'));
    };
    img.src = dataUrl;
  });
}

function hasCanvas2D(): boolean {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return false;
  try {
    return document.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}

function encodeSquareCanvas(img: HTMLImageElement, size: number, quality: number): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const sx = Math.max(0, Math.floor(((img.naturalWidth || img.width) - side) / 2));
  const sy = Math.max(0, Math.floor(((img.naturalHeight || img.height) - side) / 2));
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp;base64,')) return webp;
  const jpeg = canvas.toDataURL('image/jpeg', quality);
  if (jpeg.startsWith('data:image/jpeg;base64,')) return jpeg;
  return canvas.toDataURL('image/png');
}

/**
 * 将本地选择的图片文件校验、居中裁剪并压缩为适合 Bot 头像存储的 `data:image/...` URL。
 *
 * - 支持 PNG / JPEG / WebP / GIF，原始文件最大 10 MB；
 * - 浏览器/WebView2 下通过 canvas 居中裁剪为 128×128 WebP/JPEG（通常 4–15 KB）；
 * - 若运行环境不支持 canvas（如测试环境）且原图足够小，直接返回原图 data URL。
 */
export async function processLocalAvatarFile(file: File): Promise<string> {
  if (file.size === 0) {
    throw new Error('所选图片为空文件');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('图片体积超过 10 MB 限制');
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const format = sniffFormat(bytes);
  if (format === null) {
    throw new Error('仅支持 PNG、JPG、WebP 或 GIF 格式的图片');
  }

  const rawDataUrl = `data:${MIME_BY_FORMAT[format]};base64,${bytesToBase64(bytes)}`;

  if (hasCanvas2D()) {
    try {
      const img = await loadImageFromDataUrl(rawDataUrl);
      for (const quality of [0.85, 0.72, 0.55]) {
        const encoded = encodeSquareCanvas(img, AVATAR_SIZE, quality);
        if (encoded && encoded.length <= MAX_DATA_URL_LENGTH) {
          return encoded;
        }
      }
      const small = encodeSquareCanvas(img, 96, 0.6);
      if (small && small.length <= MAX_DATA_URL_LENGTH) {
        return small;
      }
    } catch {
      // canvas 压缩失败时，小图直接回退为原图 data URL
    }
  }

  if (rawDataUrl.length <= MAX_DATA_URL_LENGTH) {
    return rawDataUrl;
  }
  throw new Error('头像图片压缩后仍超出大小限制，请换一张较小的图片');
}
