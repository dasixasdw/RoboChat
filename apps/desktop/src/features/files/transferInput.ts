import {
  extensionToFormat,
  SAFE_IMAGE_MIMES,
  type ImageFormat,
} from './image';

const FORMAT_BY_MIME: Record<string, ImageFormat> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

function formatTimestamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
}

/** 将常见图片 MIME 映射为受支持的扩展名格式。 */
export function mimeToImageFormat(mime: string): ImageFormat | null {
  return FORMAT_BY_MIME[mime.trim().toLowerCase()] ?? null;
}

/**
 * 判断文件是否应走会话内联图片传输链路（仅 JPG / PNG / GIF / WebP）：
 * 其它图片格式（如 SVG / BMP / HEIC）自动降级为普通端到端加密文件发送，避免因格式白名单报错。
 */
export function isSupportedChatImage(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (SAFE_IMAGE_MIMES.has(mime)) return true;
  if (mime.length === 0) return extensionToFormat(file.name) !== null;
  return false;
}

/**
 * 归一化拖入 / 粘贴得到的文件对象：
 * - 剪贴板截图常无文件名或命名为 `blob` / 无后缀，自动补齐与 MIME 匹配的标准文件名（如 `pasted-image-20261207-130000.png`），
 *   确保本地图片校验与对端保存都能正确识别扩展名；
 * - 无名普通文件补齐兜底文件名 `pasted-file-...bin`；
 * - 已有合法名称与扩展名的文件保持原样返回。
 */
export function normalizeTransferFile(file: File, index = 0, now: Date = new Date()): File {
  const trimmedName = file.name.trim();
  const mimeFormat = mimeToImageFormat(file.type);
  const extFormat = extensionToFormat(trimmedName);
  const suffix = index > 0 ? `-${index + 1}` : '';

  if (mimeFormat !== null) {
    const needsRename =
      trimmedName.length === 0 ||
      trimmedName.toLowerCase() === 'blob' ||
      extFormat === null;
    if (needsRename) {
      const nextName = `pasted-image-${formatTimestamp(now)}${suffix}.${mimeFormat}`;
      return new File([file], nextName, {
        type: file.type,
        lastModified: file.lastModified || now.getTime(),
      });
    }
    return file;
  }

  if (trimmedName.length === 0) {
    const nextName = `pasted-file-${formatTimestamp(now)}${suffix}.bin`;
    return new File([file], nextName, {
      type: file.type || 'application/octet-stream',
      lastModified: file.lastModified || now.getTime(),
    });
  }

  return file;
}

/** 判断拖拽 / 剪贴板事件是否包含可传输的图片或文件。 */
export function hasFileTransfer(dt: DataTransfer | null | undefined): boolean {
  if (dt === null || dt === undefined) return false;
  if (dt.types && Array.from(dt.types).includes('Files')) return true;
  if (dt.items && Array.from(dt.items).some((item) => item.kind === 'file')) return true;
  if (dt.files && dt.files.length > 0) return true;
  return false;
}

/**
 * 从拖拽（`event.dataTransfer`）或粘贴（`event.clipboardData`）对象中提取全部图片与文件：
 * - 优先从 `items`（`kind === 'file'`）读取，兼容剪贴板截图与网页复制图片；
 * - 若 `items` 为空则回退到 `files`（兼容部分 WebView 与资源管理器拖放）；
 * - 所有文件统一经 `normalizeTransferFile` 规范化命名。
 */
export function extractFilesFromDataTransfer(
  dt: DataTransfer | null | undefined,
  now: Date = new Date(),
): File[] {
  if (dt === null || dt === undefined) return [];

  const collected: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file !== null) collected.push(file);
    }
  }

  if (collected.length === 0 && dt.files && dt.files.length > 0) {
    for (const file of Array.from(dt.files)) {
      collected.push(file);
    }
  }

  return collected.map((file, idx) => normalizeTransferFile(file, idx, now));
}

/** 判断事件源是否位于独立文本输入控件内（避免在搜索框/表单粘贴文本时干扰）。 */
export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}
