import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { Button } from '@robochat/ui';

import { parseMentions, type ParsedMention } from './mentionParser';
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
  disabled = false,
  maxLength,
  placeholder,
}: ComposerProps) {
  const [composing, setComposing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [height, setHeight] = useState(COMPOSER_MIN_HEIGHT);
  const [resizing, setResizing] = useState(false);
  const dragStartRef = useRef({ startY: 0, startHeight: COMPOSER_MIN_HEIGHT });
  const inputRef = useRef<HTMLInputElement | null>(null);

  const canSend = !disabled && value.trim().length > 0;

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
    onChange(next);
  }

  function send() {
    const content = value.trim();
    if (disabled || content.length === 0) return;
    onSend(content, parseMentions(content));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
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

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault();
      setDragging(true);
    }
  }

  function handleDragLeave() {
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (disabled || onFiles === undefined) return;
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) onFiles(files);
  }

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-dragging={dragging ? 'true' : 'false'}
      className={`flex items-end gap-2 rounded-xl border bg-slate-900/70 p-2 transition ${
        dragging ? 'border-indigo-400 bg-indigo-500/10' : 'border-slate-700'
      } focus-within:border-indigo-400`}
    >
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
            title="发送文件"
            className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-slate-700 text-lg leading-none text-slate-300 transition hover:border-indigo-400 hover:text-indigo-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            +
          </button>
        </>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div
          role="separator"
          aria-label="拖动调整输入框高度"
          title="上下拖动调整高度"
          onMouseDown={handleResizeStart}
          className="h-1.5 w-full shrink-0 cursor-ns-resize rounded-full bg-slate-700/50 transition hover:bg-slate-600"
        />
        <textarea
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          disabled={disabled}
          maxLength={maxLength}
          placeholder={placeholder}
          rows={1}
          style={{ height: `${height}px` }}
          className="w-full resize-none bg-transparent px-2 py-1.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 disabled:cursor-not-allowed disabled:text-slate-500"
        />
        {maxLength !== undefined ? (
          <span className="self-end px-1 text-[11px] tabular-nums text-slate-500">
            {value.length} / {maxLength}
          </span>
        ) : null}
      </div>
      <Button
        type="button"
        variant="primary"
        disabled={!canSend}
        onClick={send}
        className="shrink-0"
      >
        发送
      </Button>
    </div>
  );
}
