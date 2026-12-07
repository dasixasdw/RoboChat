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

/** 解码图片取得像素尺寸（浏览器/WebView 环境）。 */
export async function readImageDimensions(file: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('无法解析图片尺寸'));
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
