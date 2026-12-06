/**
 * 撤回时限的客户端判断（与服务端 `message_recall_window_seconds` 保持一致的量级）。
 *
 * 单独成文件而不是放在 `MessageBubble.tsx` 里：组件文件只导出组件，
 * 避免 React Fast Refresh 因「混合导出」失效。
 */

/** 服务端默认撤回时限：120 秒。 */
export const RECALL_WINDOW_MS = 120_000;

/** 是否仍在可撤回时限内（客户端先拦一次，最终以服务端校验为准）。 */
export function isWithinRecallWindow(createdAt: string, now: number = Date.now()): boolean {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return now - created <= RECALL_WINDOW_MS;
}
