import { formatDateTime } from '@robochat/shared';

import type { ConversationSummary } from './types';

export interface ConversationItemProps {
  conversation: ConversationSummary;
  selected: boolean;
  onSelect: (id: string) => void;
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
export function ConversationItem({ conversation, selected, onSelect }: ConversationItemProps) {
  const unreadLabel = formatUnread(conversation.unread);
  const preview = conversation.last_message_is_mine
    ? `你：${conversation.last_message_preview}`
    : conversation.last_message_preview;

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={selected ? 'true' : undefined}
      className={`group relative flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
        selected
          ? 'border-cyan-400/35 bg-gradient-to-r from-cyan-500/14 via-indigo-500/14 to-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
          : 'border-transparent hover:border-slate-700/60 hover:bg-slate-800/45'
      }`}
    >
      {selected ? (
        <span
          aria-hidden="true"
          className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-gradient-to-b from-cyan-300 to-indigo-400"
        />
      ) : null}

      <div
        className={`relative grid size-10 shrink-0 place-items-center rounded-xl border text-sm font-semibold ${
          selected
            ? 'border-cyan-400/40 bg-gradient-to-br from-indigo-500/40 to-cyan-500/25 text-white'
            : 'border-slate-700/70 bg-slate-800/80 text-slate-200 group-hover:border-slate-600'
        }`}
      >
        {(conversation.title.charAt(0) || '?').toUpperCase()}
        {conversation.type === 'group' ? (
          <span
            aria-hidden="true"
            className="absolute -bottom-1 -right-1 rounded bg-slate-950 px-1 font-mono text-[8px] font-bold text-cyan-300 ring-1 ring-slate-700"
          >
            G
          </span>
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
                className="rounded border border-amber-400/30 bg-amber-400/10 px-1 py-0.5 font-mono text-[9px] text-amber-300"
                title="置顶"
              >
                置顶
              </span>
            ) : null}
            <span className="font-mono text-[10px] tabular-nums text-slate-500">
              {formatTime(conversation.last_message_at)}
            </span>
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2">
          <span className={`min-w-0 truncate text-xs ${selected ? 'text-slate-300' : 'text-slate-400'}`}>
            {preview}
          </span>
          {unreadLabel !== null ? (
            <span className="shrink-0 rounded-md bg-gradient-to-r from-cyan-500 to-indigo-500 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-slate-950">
              {unreadLabel}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}
