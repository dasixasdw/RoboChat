/**
 * 通知正文生成（M3-NOTIFY 增强）。
 *
 * 目标：让通知从"收到一条新消息"变成"张三：今晚 7 点开会"这种可扫读的信息，
 * 同时保证：
 * - 解密失败 / 内容为空时**回退通用文案**，通知绝不因为解密问题消失；
 * - 文件消息显示 `[文件] 文件名`，而不是一串密文；
 * - 正文做空白折叠与截断，避免通知里出现换行撑长或多行刷屏。
 */

import { parseFilePayload, parseImagePayload } from '../files/chatFile';

/** 摘要最大字符数（Windows/macOS 通知正文都会截断，主动截更可控）。 */
export const MAX_PREVIEW_CHARS = 60;

/** 通用兜底文案。 */
export const FALLBACK_BODY = '收到一条新消息';

/**
 * 把解密后的明文压成一行摘要：折叠空白、去首尾、超长截断加省略号。
 * 空白/纯空白返回 null。
 */
export function summarizePlaintext(text: string): string | null {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return null;
  if (collapsed.length <= MAX_PREVIEW_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_PREVIEW_CHARS)}…`;
}

export interface NotificationBodyOptions {
  /** 解密后的明文；`null` 表示未解密/解密失败。 */
  plaintext: string | null;
  /** 发送者展示名；为空时正文不带前缀。 */
  senderName: string;
  /** 群聊带「发送者：」前缀，单聊不带（标题已是对方名字）。 */
  isGroup: boolean;
}

/** 组合通知正文；任何异常输入都退化为 `FALLBACK_BODY`。 */
export function buildNotificationBody(options: NotificationBodyOptions): string {
  const { plaintext, senderName, isGroup } = options;
  if (plaintext === null) return FALLBACK_BODY;

  const image = parseImagePayload(plaintext);
  const file = image === null ? parseFilePayload(plaintext) : null;
  const summary =
    image !== null
      ? '[图片]'
      : file !== null
        ? `[文件] ${file.name}`
        : summarizePlaintext(plaintext);
  if (summary === null) return FALLBACK_BODY;

  const name = senderName.trim();
  if (isGroup && name.length > 0) return `${name}：${summary}`;
  return summary;
}

/** 同一会话连续多条时的合并正文（标题已经是会话名，正文只报数量）。 */
export function buildCoalescedBody(count: number): string {
  return count > 1 ? `收到 ${count} 条新消息` : FALLBACK_BODY;
}
