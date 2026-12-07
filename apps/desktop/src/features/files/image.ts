import { bytesToBase64 } from '@robochat/crypto';

/**
 * 图片文件本地校验：格式白名单、文件头（magic bytes）、大小与尺寸。
 *
 * 服务端因 E2EE 只接触密文，无法读取文件头，因此文件头与像素尺寸由客户端在
 * 加密前校验；服务端再按白名单校验客户端声明的 MIME/扩展名/宽高。
 */

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export type ImageFormat = 'jpg' | 'jpeg' | 'png' | 'gif' | 'webp';

export const MIME_BY_FORMAT: Record<ImageFormat, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

export const SAFE_IMAGE_MIMES = new Set<string>(Object.values(MIME_BY_FORMAT));

export function isImageFormat(value: string): value is ImageFormat {
  return value === 'jpg' || value === 'jpeg' || value === 'png' || value === 'gif' || value === 'webp';
}

export function extensionToFormat(filename: string): ImageFormat | null {
  const suffix = filename.split('.').pop()?.toLowerCase();
  if (suffix === 'jpg' || suffix === 'jpeg' || suffix === 'png' || suffix === 'gif' || suffix === 'webp') {
    return suffix;
  }
  return null;
}

export function sniffFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/** 对解密后的图片字节二次嗅探魔数并返回安全的位图 MIME；非法字节（如 SVG/HTML）返回 null。 */
export function safeImageMimeForBytes(bytes: Uint8Array): string | null {
  const detected = sniffFormat(bytes);
  return detected === null ? null : MIME_BY_FORMAT[detected];
}

export interface ValidatedImage {
  format: ImageFormat;
  mime: string;
  /** 已按真实文件头格式对齐扩展名后的文件名（确保与服务端校验和本地保存一致）。 */
  filename: string;
}

/** 将文件名扩展名对齐到真实图片格式（保留原主文件名；无扩展名时自动追加）。 */
export function alignImageFilename(filename: string, format: ImageFormat): string {
  const trimmed = filename.trim();
  const base = trimmed.length > 0 ? trimmed : 'image';
  const extFormat = extensionToFormat(base);
  if (extFormat !== null && MIME_BY_FORMAT[extFormat] === MIME_BY_FORMAT[format]) {
    return base;
  }
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  return `${stem}.${format}`;
}

/**
 * 校验图片大小与真实文件头（magic bytes）：
 * - 以真实二进制文件头为唯一权威来源，防止伪装成图片的恶意文件；
 * - 兼容微信/网页/截图工具常见的「扩展名或 MIME 与实际编码不一致」（如 WebP/PNG 存成 .jpg），
 *   自动将格式、MIME 与上传文件名扩展名对齐到真实文件头格式，避免误报拒绝传输。
 */
export async function validateImageFile(file: File): Promise<ValidatedImage> {
  if (file.size > IMAGE_MAX_BYTES) {
    throw new Error(`图片超过 ${Math.floor(IMAGE_MAX_BYTES / 1024 / 1024)}MB 上限`);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffFormat(head);
  if (sniffed === null) {
    throw new Error('仅支持 JPG/PNG/GIF/WebP 图片（文件头校验未通过）');
  }
  const mime = MIME_BY_FORMAT[sniffed];
  const filename = alignImageFilename(file.name, sniffed);
  return { format: sniffed, mime, filename };
}

/**
 * 直接从二进制文件头解析图片像素尺寸（支持 PNG / GIF / WebP(VP8/VP8L/VP8X) / JPEG）：
 * 不依赖 DOM `Image` 或 `blob:` URL，彻底规避 Tauri WebView2 下 `blob:` 解码失败导致的「无法解析图片尺寸」。
 */
export function parseImageDimensionsFromBytes(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const format = sniffFormat(bytes);
  if (format === null) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (format === 'png') {
    if (bytes.length < 24) return null;
    // IHDR 紧跟在 8 字节 PNG 签名 + 4 字节长度之后
    if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
      return null;
    }
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (format === 'gif') {
    if (bytes.length < 10) return null;
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (format === 'webp') {
    if (bytes.length < 26) return null;
    const c0 = bytes[12];
    const c1 = bytes[13];
    const c2 = bytes[14];
    const c3 = bytes[15];
    // VP8X（扩展 WebP：透明通道/动图/EXIF/ICC）
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
      if (bytes.length < 30) return null;
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    // VP8 （有损简单 WebP）
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x20) {
      if (bytes.length < 30) return null;
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    // VP8L（无损 WebP）
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x4c) {
      if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    return null;
  }

  // JPEG：顺序扫描段标记直至 SOF0..SOF15（跳过 DHT 0xC4 / JPG 0xC8 / DAC 0xCC）
  let offset = 2;
  while (offset + 1 < bytes.length) {
    while (offset < bytes.length && bytes[offset] !== 0xff) {
      offset += 1;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;
    const marker = bytes[offset]!;
    offset += 1;

    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // 无长度段

    if (offset + 2 > bytes.length) break;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) break;

    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (offset + 7 > bytes.length) break;
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return width > 0 && height > 0 ? { width, height } : null;
    }

    offset += segmentLength;
  }

  return null;
}

/** 解码图片取得像素尺寸：优先直接解析二进制头，失败再依次回退 createImageBitmap 与 DOM Image。 */
export async function readImageDimensions(
  file: Blob,
  bytes?: Uint8Array,
): Promise<{ width: number; height: number }> {
  const raw = bytes ?? new Uint8Array(await file.arrayBuffer());
  const parsed = parseImageDimensionsFromBytes(raw);
  if (parsed !== null) return parsed;

  if (typeof globalThis.createImageBitmap === 'function') {
    try {
      const bitmap = await globalThis.createImageBitmap(file);
      try {
        if (bitmap.width > 0 && bitmap.height > 0) {
          return { width: bitmap.width, height: bitmap.height };
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // 继续尝试 Image 兜底
    }
  }

  const mime = file.type || safeImageMimeForBytes(raw) || 'image/png';
  const dataUrl = `data:${mime};base64,${bytesToBase64(raw)}`;
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('无法解析图片尺寸'));
    image.src = dataUrl;
  });
  if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    throw new Error('无法解析图片尺寸');
  }
  return { width: image.naturalWidth, height: image.naturalHeight };
}
