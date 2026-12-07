import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { Button } from '@robochat/ui';

import { extractFilesFromDataTransfer, hasFileTransfer } from '../../files/transferInput';
import { parseMentions, type ParsedMention } from './mentionParser';
import {
  applyMentionSelection,
  filterMentionCandidates,
  findActiveMentionQuery,
  type MentionCandidate,
} from './mentionTrigger';
import {
  applySlashCommandSelection,
  DEFAULT_SLASH_COMMANDS,
  filterSlashCommands,
  findActiveSlashQuery,
  type SlashCommandItem,
} from './slashCommandTrigger';
import { COMPOSER_MIN_HEIGHT, resizeHeightFromDrag } from './resize';

export interface ComposerProps {
  /** 输入内容（受控，由父组件管理，组件不负责清空） */
  value: string;
  /** 内容变化时回调 */
  onChange: (value: string) => void;
  /** 发送回调：内容已 trim 且保证非空；`mentions` 为从明文识别出的提及/指令元数据 */
  onSend: (content: string, mentions: ParsedMention[]) => void;
  /** 选中或拖入文件（M3-FILES-CHAT：多选、多文件） */
  onFiles?: (files: File[]) => void;
  /** 群聊/会话内可 @ 的候选列表（Bot 与成员）；输入 `@` 时弹出选择菜单 */
  mentionCandidates?: MentionCandidate[];
  /** 输入 `/` 时展示的工具指令列表（默认使用内置 `/summarize`、`/find-skills` 等） */
  slashCommands?: readonly SlashCommandItem[];
  /** 当前会话默认响应 `/` 指令的 Bot 名称（有值时自动附带 `@BotName` 兼容所有触发策略） */
  defaultBotName?: string | null;
  disabled?: boolean;
  /** 字数上限；不传则不限制、不显示计数 */
  maxLength?: number;
  placeholder?: string;
}

/**
 * 聊天消息输入框。
 *
 * - Enter 发送，Shift+Enter 换行；
 * - 中文输入法组合（composition）期间 Enter 不触发发送；
 * - 「+」按钮 / 拖拽文件 → `onFiles`（文件发送链路由父组件处理）；
 * - 只做展示与回调，不包含网络请求或业务状态，value 由父组件管理。
 */
export function Composer({
  value,
  onChange,
  onSend,
  onFiles,
  mentionCandidates = [],
  slashCommands = DEFAULT_SLASH_COMMANDS,
  defaultBotName = null,
  disabled = false,
  maxLength,
  placeholder,
}: ComposerProps) {
  const [composing, setComposing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [height, setHeight] = useState(COMPOSER_MIN_HEIGHT);
  const [resizing, setResizing] = useState(false);
  const [caret, setCaret] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [dismissedSlashAt, setDismissedSlashAt] = useState<number | null>(null);
  const [activeMentionIndex, setActiveMentionIndex] = useState(0);
  const [activeSlashIndex, setActiveSlashIndex] = useState(0);
  const dragStartRef = useRef({ startY: 0, startHeight: COMPOSER_MIN_HEIGHT });
  const dragDepthRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const canSend = !disabled && value.trim().length > 0;

  const activeMentionQuery = useMemo(() => {
    if (disabled || mentionCandidates.length === 0) return null;
    const found = findActiveMentionQuery(value, caret);
    if (found !== null && dismissedAt === found.start) return null;
    return found;
  }, [disabled, mentionCandidates.length, value, caret, dismissedAt]);

  const filteredMentions = useMemo(() => {
    if (activeMentionQuery === null) return [];
    return filterMentionCandidates(mentionCandidates, activeMentionQuery.query);
  }, [activeMentionQuery, mentionCandidates]);

  const mentionMenuOpen = activeMentionQuery !== null && filteredMentions.length > 0;
  const safeMentionIndex =
    filteredMentions.length > 0 ? activeMentionIndex % filteredMentions.length : 0;

  const activeSlashQuery = useMemo(() => {
    if (disabled || mentionMenuOpen || slashCommands.length === 0) return null;
    const found = findActiveSlashQuery(value, caret);
    if (found !== null && dismissedSlashAt === found.start) return null;
    return found;
  }, [disabled, mentionMenuOpen, slashCommands.length, value, caret, dismissedSlashAt]);

  const filteredSlashCommands = useMemo(() => {
    if (activeSlashQuery === null) return [];
    return filterSlashCommands(slashCommands, activeSlashQuery.query);
  }, [activeSlashQuery, slashCommands]);

  const slashMenuOpen = activeSlashQuery !== null && filteredSlashCommands.length > 0;
  const safeSlashIndex =
    filteredSlashCommands.length > 0 ? activeSlashIndex % filteredSlashCommands.length : 0;

  // 拖动调整高度：按下时记录起点，拖动期间在 window 上跟踪移动/释放。
  useEffect(() => {
    if (!resizing) return;
    const handleMouseMove = (event: globalThis.MouseEvent) => {
      const { startY, startHeight } = dragStartRef.current;
      setHeight(resizeHeightFromDrag(startHeight, startY, event.clientY));
    };
    const handleMouseUp = () => setResizing(false);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizing]);

  function handleResizeStart(event: MouseEvent<HTMLDivElement>) {
    dragStartRef.current = { startY: event.clientY, startHeight: height };
    setResizing(true);
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const next = event.target.value;
    // 受控输入 + maxLength 兜底：超出上限不向上传递（原生 maxLength 之外的第二层保护）
    if (maxLength !== undefined && next.length > maxLength) return;
    setDismissedAt(null);
    setDismissedSlashAt(null);
    setActiveMentionIndex(0);
    setActiveSlashIndex(0);
    setCaret(event.target.selectionStart ?? next.length);
    onChange(next);
  }

  function syncCaret(target: HTMLTextAreaElement) {
    setCaret(target.selectionStart ?? target.value.length);
  }

  function selectMentionCandidate(candidate: MentionCandidate) {
    if (activeMentionQuery === null) return;
    const { nextValue, nextCaret } = applyMentionSelection(value, activeMentionQuery, candidate);
    if (maxLength !== undefined && nextValue.length > maxLength) return;
    setDismissedAt(null);
    setActiveMentionIndex(0);
    setCaret(nextCaret);
    onChange(nextValue);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function selectSlashCommand(item: SlashCommandItem) {
    if (activeSlashQuery === null) return;
    const { nextValue, nextCaret } = applySlashCommandSelection(
      value,
      activeSlashQuery,
      item,
      defaultBotName,
    );
    if (maxLength !== undefined && nextValue.length > maxLength) return;
    setDismissedSlashAt(null);
    setActiveSlashIndex(0);
    setCaret(nextCaret);
    onChange(nextValue);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function send() {
    const content = value.trim();
    if (disabled || content.length === 0) return;
    setDismissedAt(null);
    setDismissedSlashAt(null);
    onSend(content, parseMentions(content));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 群聊 @ 弹窗打开时优先响应上下键、Enter/Tab 确认与 Esc 关闭
    if (mentionMenuOpen && !composing && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveMentionIndex((prev) => (prev + 1) % filteredMentions.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveMentionIndex(
          (prev) => (prev - 1 + filteredMentions.length) % filteredMentions.length,
        );
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const chosen = filteredMentions[safeMentionIndex];
        if (chosen !== undefined) {
          event.preventDefault();
          selectMentionCandidate(chosen);
          return;
        }
      }
      if (event.key === 'Escape' && activeMentionQuery !== null) {
        event.preventDefault();
        setDismissedAt(activeMentionQuery.start);
        return;
      }
    }

    // `/` 工具指令弹窗打开时优先响应上下键、Enter/Tab 确认与 Esc 关闭
    if (slashMenuOpen && !composing && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveSlashIndex((prev) => (prev + 1) % filteredSlashCommands.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveSlashIndex(
          (prev) => (prev - 1 + filteredSlashCommands.length) % filteredSlashCommands.length,
        );
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const chosen = filteredSlashCommands[safeSlashIndex];
        if (chosen !== undefined) {
          event.preventDefault();
          selectSlashCommand(chosen);
          return;
        }
      }
      if (event.key === 'Escape' && activeSlashQuery !== null) {
        event.preventDefault();
        setDismissedSlashAt(activeSlashQuery.start);
        return;
      }
    }

    if (event.key !== 'Enter') return;
    if (event.shiftKey) return; // Shift+Enter：换行
    // IME 组合中不发送；nativeEvent.isComposing 兜底 compositionend 晚于 keydown 的浏览器
    if (composing || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  function pickFiles() {
    if (disabled) return;
    inputRef.current?.click();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ''; // 允许重复选择同一文件
    if (files.length > 0) onFiles?.(files);
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    if (hasFileTransfer(event.dataTransfer)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragging(false);
    const files = extractFilesFromDataTransfer(event.dataTransfer);
    if (files.length > 0) onFiles(files);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (disabled || onFiles === undefined) return;
    const files = extractFilesFromDataTransfer(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    onFiles(files);
  }

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-dragging={dragging ? 'true' : 'false'}
      className={`relative flex flex-col gap-1.5 rounded-2xl border bg-slate-900/55 p-3 shadow-[0_14px_34px_-22px_rgba(2,6,23,0.9),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl transition ${
        dragging
          ? 'border-dashed border-sky-400 bg-sky-500/12 shadow-[0_0_28px_-8px_rgba(56,189,248,0.55)]'
          : 'border-slate-500/20 focus-within:border-sky-400/60 focus-within:shadow-[0_0_0_3px_rgba(56,189,248,0.14)]'
      }`}
    >
      {mentionMenuOpen ? (
        <div
          role="listbox"
          aria-label="选择要提醒的人"
          data-testid="composer-mention-menu"
          className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-1.5 text-[11px] text-slate-400">
            <span>选择要 @ 的成员</span>
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
              ↑↓ 选择 · Enter 确认 · Esc 关闭
            </span>
          </div>
          <ul className="max-h-56 overflow-y-auto p-1.5">
            {filteredMentions.map((item, idx) => {
              const selected = idx === safeMentionIndex;
              return (
                <li key={`${item.type}:${item.id}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`mention-option-${item.id}`}
                    onMouseEnter={() => setActiveMentionIndex(idx)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      selectMentionCandidate(item);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                      selected
                        ? 'bg-sky-500/20 text-slate-50 ring-1 ring-sky-400/40'
                        : 'text-slate-200 hover:bg-slate-800/70'
                    }`}
                  >
                    {item.avatarUrl ? (
                      <img
                        src={item.avatarUrl}
                        alt={item.name}
                        className="size-7 shrink-0 rounded-lg object-cover ring-1 ring-slate-700"
                      />
                    ) : (
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-lg font-mono text-xs font-semibold ${
                          item.type === 'bot'
                            ? 'border border-indigo-400/35 bg-indigo-500/20 text-cyan-200'
                            : 'border border-slate-700 bg-slate-800 text-slate-200'
                        }`}
                      >
                        {(item.name.charAt(0) || '?').toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium">{item.name}</span>
                        {item.type === 'bot' ? (
                          <span className="shrink-0 rounded border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.2 font-mono text-[9px] text-cyan-200">
                            Bot
                          </span>
                        ) : null}
                      </div>
                      {item.subtitle ? (
                        <p className="truncate font-mono text-[10px] text-slate-400">
                          {item.subtitle}
                        </p>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {slashMenuOpen ? (
        <div
          role="listbox"
          aria-label="选择工具指令"
          data-testid="composer-slash-menu"
          className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-1.5 text-[11px] text-slate-400">
            <span>
              使用 `/` 工具与 Skills
              {defaultBotName ? (
                <span className="ml-1.5 text-cyan-300">· 将由 @{defaultBotName} 执行</span>
              ) : null}
            </span>
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
              ↑↓ 选择 · Enter 确认 · Esc 关闭
            </span>
          </div>
          <ul className="max-h-60 overflow-y-auto p-1.5">
            {filteredSlashCommands.map((item, idx) => {
              const selected = idx === safeSlashIndex;
              return (
                <li key={item.command}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`slash-option-${item.command}`}
                    onMouseEnter={() => setActiveSlashIndex(idx)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      selectSlashCommand(item);
                    }}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition ${
                      selected
                        ? 'bg-sky-500/20 text-slate-50 ring-1 ring-sky-400/40'
                        : 'text-slate-200 hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-cyan-300">
                          /{item.command}
                        </span>
                        <span className="truncate text-xs font-medium text-slate-100">
                          {item.title}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {item.description}
                      </p>
                    </div>
                    {item.badge ? (
                      <span className="mt-0.5 shrink-0 rounded border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[9px] text-indigo-200">
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div
        role="separator"
        aria-label="拖动调整输入框高度"
        title="上下拖动调整高度"
        onMouseDown={handleResizeStart}
        className="group flex h-2 w-full shrink-0 cursor-ns-resize items-center justify-center"
      >
        <span className="h-1 w-12 rounded-full bg-slate-600/60 transition group-hover:w-20 group-hover:bg-sky-400/75" />
      </div>

      <div className="flex items-end gap-2.5">
        {onFiles !== undefined ? (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="composer-file-input"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={pickFiles}
              disabled={disabled}
              aria-label="添加文件"
              title="发送加密文件或图片"
              className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-slate-500/25 bg-slate-800/60 text-lg leading-none text-slate-300 transition hover:border-sky-400/55 hover:bg-sky-500/15 hover:text-sky-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              +
            </button>
          </>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <textarea
            ref={textareaRef}
            data-no-focus-ring="true"
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onClick={(event) => syncCaret(event.currentTarget)}
            onKeyUp={(event) => syncCaret(event.currentTarget)}
            onSelect={(event) => syncCaret(event.currentTarget)}
            onPaste={handlePaste}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            disabled={disabled}
            maxLength={maxLength}
            placeholder={placeholder}
            rows={1}
            style={{ height: `${height}px` }}
            className="w-full resize-none border-0 bg-transparent px-1.5 py-1 text-sm leading-relaxed text-slate-100 outline-none placeholder:text-slate-400/80 focus:outline-none focus:ring-0 focus:shadow-none disabled:cursor-not-allowed disabled:text-slate-500"
          />
          <div className="flex items-center justify-between px-1.5">
            <span className="hidden items-center gap-1.5 text-[10px] text-slate-400 sm:inline-flex">
              <span className="rc-kbd">Enter</span> 发送
              <span className="text-slate-600">·</span>
              <span className="rc-kbd">Shift+Enter</span> 换行
              <span className="text-slate-600">·</span>
              <span className="rc-kbd">/</span> 工具
              {onFiles !== undefined ? (
                <span className="hidden items-center gap-1.5 md:inline-flex">
                  <span className="text-slate-600">·</span>
                  <span>支持拖入或粘贴图片 / 文件</span>
                </span>
              ) : null}
            </span>
            {maxLength !== undefined ? (
              <span
                className={`ml-auto font-mono text-[10px] tabular-nums ${
                  value.length >= maxLength * 0.9 ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {value.length} / {maxLength}
              </span>
            ) : null}
          </div>
        </div>

        <Button
          type="button"
          variant="primary"
          disabled={!canSend}
          onClick={send}
          className="mb-0.5 shrink-0 px-4 py-2 text-xs font-semibold tracking-wide"
        >
          发送
        </Button>
      </div>
    </div>
  );
}
