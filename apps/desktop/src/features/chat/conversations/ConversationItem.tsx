import { formatDateTime } from '@robochat/shared';

import type { ConversationSummary } from './types';

export interface ConversationItemProps {
  conversation: ConversationSummary;
  selected: boolean;
  onSelect: (id: string) => void;
  /** 单聊对方的在线状态（在线 true / 离线 false / 未知 null 或 undefined）。 */
  peerOnline?: boolean | null;
}

const EMPTY_TIME_PLACEHOLDER = '—';

/** 复用 formatDateTime，但先对空/无效时间做安全兜底。 */
function formatTime(iso: string | null): string {
  if (iso == null || iso === '') return EMPTY_TIME_PLACEHOLDER;
  return Number.isNaN(new Date(iso).getTime()) ? EMPTY_TIME_PLACEHOLDER : formatDateTime(iso);
}

/** 未读数展示：0 不显示，超过 99 显示 99+。 */
function formatUnread(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 99 ? '99+' : String(unread);
}

/** 单条会话列表项。 */
export function ConversationItem({
  conversation,
  selected,
  onSelect,
  peerOnline = null,
}: ConversationItemProps) {
  const unreadLabel = formatUnread(conversation.unread);
  const preview = conversation.last_message_is_mine
    ? `你：${conversation.last_message_preview}`
    : conversation.last_message_preview;

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={selected ? 'true' : undefined}
      className={`group relative flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition ${
        selected
          ? 'border-sky-300/30 bg-gradient-to-r from-indigo-500/22 via-violet-500/16 to-sky-400/14 shadow-[0_10px_24px_-16px_rgba(99,102,241,0.85),inset_0_1px_0_rgba(255,255,255,0.12)]'
          : 'border-transparent hover:border-slate-500/20 hover:bg-white/[0.045]'
      }`}
    >
      <div
        className={`relative grid size-10 shrink-0 place-items-center rounded-2xl border text-sm font-semibold transition ${
          selected
            ? 'border-sky-300/40 bg-gradient-to-br from-indigo-500 via-violet-500 to-sky-400 text-white shadow-[0_8px_18px_-8px_rgba(99,102,241,0.9)]'
            : 'border-slate-500/25 bg-gradient-to-br from-slate-800/85 to-slate-900/85 text-slate-200 group-hover:border-indigo-400/35'
        }`}
      >
        {(conversation.title.charAt(0) || '?').toUpperCase()}
        {conversation.type === 'group' ? (
          <span
            aria-hidden="true"
            className="absolute -bottom-1 -right-1 rounded-full bg-slate-950/90 px-1.5 py-px text-[8px] font-semibold text-sky-300 ring-1 ring-slate-600/70"
          >
            群
          </span>
        ) : peerOnline !== null ? (
          <span
            title={peerOnline ? '对方在线' : '对方离线'}
            aria-label={peerOnline ? '对方在线' : '对方离线'}
            className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-slate-950 ${
              peerOnline
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                : 'bg-slate-500/80'
            }`}
          />
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`min-w-0 truncate text-sm font-medium ${
              selected ? 'text-white' : 'text-slate-100'
            }`}
          >
            {conversation.title}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {conversation.pinned ? (
              <span
                className="rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-300"
                title="置顶"
              >
                置顶
              </span>
            ) : null}
            <span className="font-mono text-[10px] tabular-nums text-slate-400">
              {formatTime(conversation.last_message_at)}
            </span>
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2">
          <span className={`min-w-0 truncate text-xs ${selected ? 'text-slate-200/90' : 'text-slate-400'}`}>
            {preview}
          </span>
          {unreadLabel !== null ? (
            <span className="shrink-0 rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 px-2 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-white shadow-[0_4px_12px_-4px_rgba(56,189,248,0.85)]">
              {unreadLabel}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}
