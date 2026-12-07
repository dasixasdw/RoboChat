import {
  useEffect,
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
  const dragDepthRef = useRef(0);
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
            data-no-focus-ring="true"
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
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
