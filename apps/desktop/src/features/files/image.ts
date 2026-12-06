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
}

/** 校验大小、扩展名、MIME 与文件头；失败抛带中文提示的 Error。 */
export async function validateImageFile(file: File): Promise<ValidatedImage> {
  if (file.size > IMAGE_MAX_BYTES) {
    throw new Error(`图片超过 ${Math.floor(IMAGE_MAX_BYTES / 1024 / 1024)}MB 上限`);
  }
  const extFormat = extensionToFormat(file.name);
  if (extFormat === null) {
    throw new Error('仅支持 JPG/PNG/GIF/WebP 图片');
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffFormat(head);
  if (sniffed === null) {
    throw new Error('文件头不是受支持的图片格式');
  }
  if (MIME_BY_FORMAT[sniffed] !== MIME_BY_FORMAT[extFormat]) {
    throw new Error('图片内容格式与扩展名不一致');
  }
  const mime = file.type.length > 0 ? file.type : MIME_BY_FORMAT[extFormat];
  if (MIME_BY_FORMAT[extFormat] !== mime) {
    throw new Error('图片 MIME 与扩展名不一致');
  }
  return { format: extFormat, mime };
}

/** 解码图片取得像素尺寸（浏览器/WebView 环境）。 */
export async function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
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
