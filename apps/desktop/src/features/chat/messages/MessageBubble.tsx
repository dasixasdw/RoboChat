import { useEffect, useState } from 'react';

import { formatDateTime } from '@robochat/shared';

import {
  bytesToImageDataUrl,
  cacheImageDataUrl,
  downloadAndDecryptChatFile,
  formatFileSize,
  getCachedImageDataUrl,
} from '../../files/chatFile';
import { safeImageMimeForBytes } from '../../files/image';
import { isWithinRecallWindow } from './recallWindow';
import { BotBadge, SenderAvatar } from './SenderAvatar';
import type { ChatImageMeta, ChatMessage, MessageSendState } from './types';

export interface MessageBubbleProps {
  message: ChatMessage;
  /** 是否为当前登录用户发送（决定左右布局与配色） */
  isMine: boolean;
  /** 重试回调（仅自己的 failed 消息触发；文件消息不可重试） */
  onRetry?: (message: ChatMessage) => void;
  /** 撤回回调（仅自己已发送且未超时的消息） */
  onRecall?: (message: ChatMessage) => void;
  /** 对方已读到我发的这条（已读回执展示；只有「我最新的那条」会标） */
  readByPeer?: boolean;
  /** 下载文件（仅文件消息） */
  onDownloadFile?: (message: ChatMessage) => void;
  /** 把图片消息保存为个人表情包 */
  onSaveSticker?: (message: ChatMessage) => void;
}

function ImageBubble({
  meta,
  onSave,
}: {
  meta: ChatImageMeta;
  onSave?: () => void;
}) {
  const [url, setUrl] = useState<string | null>(() =>
    getCachedImageDataUrl(meta.fileId, meta.sha256),
  );
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const { fileId, keyB64, ivB64, sha256, name } = meta;

  useEffect(() => {
    let cancelled = false;
    const cached = retryTick === 0 ? getCachedImageDataUrl(fileId, sha256) : null;
    if (cached !== null) {
      setUrl(cached);
      setError(false);
      return;
    }
    void downloadAndDecryptChatFile({
      fileId,
      name,
      size: meta.size,
      mime: meta.mime,
      keyB64,
      ivB64,
      sha256,
    })
      .then((bytes) => {
        if (cancelled) return;
        const safeMime = safeImageMimeForBytes(bytes);
        if (safeMime === null) {
          setError(true);
          return;
        }
        const dataUrl = bytesToImageDataUrl(bytes, safeMime);
        cacheImageDataUrl(fileId, sha256, dataUrl);
        setUrl(dataUrl);
        setError(false);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fileId, keyB64, ivB64, sha256, name, meta.size, meta.mime, retryTick]);

  if (error) {
    return (
      <button
        type="button"
        onClick={() => {
          setError(false);
          setUrl(null);
          setRetryTick((tick) => tick + 1);
        }}
        className="grid h-40 w-48 place-items-center rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-200"
      >
        图片加载失败，点击重试
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {url === null ? (
        <div className="grid h-40 w-48 place-items-center rounded-lg bg-slate-700/30 text-xs text-slate-400">
          加载中…
        </div>
      ) : (
        <button type="button" onClick={() => setPreview(true)} className="block">
          <img
            src={url}
            alt={meta.name}
            onError={() => setError(true)}
            className="max-h-64 max-w-[16rem] rounded-lg object-contain"
          />
        </button>
      )}
      <div className="flex items-center justify-between text-[11px] opacity-80">
        <span>
          {meta.width}×{meta.height} · {meta.format.toUpperCase()}
        </span>
        {onSave !== undefined ? (
          <button
            type="button"
            onClick={onSave}
            className="ml-2 text-indigo-300 underline-offset-2 hover:underline"
          >
            保存为表情包
          </button>
        ) : null}
      </div>
      {preview && url !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4"
          onClick={() => setPreview(false)}
        >
          <img src={url} alt={meta.name} className="max-h-full max-w-full object-contain" />
        </div>
      ) : null}
    </div>
  );
}

/** 非默认态的发送状态文案；sent 为默认态，不额外标注。 */
const SEND_STATE_LABEL: Record<MessageSendState, string | null> = {
  sending: '发送中…',
  sent: null,
  failed: '发送失败',
};


/** 单条聊天消息气泡。 */
export function MessageBubble({
  message,
  isMine,
  onRetry,
  onRecall,
  readByPeer = false,
  onDownloadFile,
  onSaveSticker,
}: MessageBubbleProps) {
  const statusLabel = SEND_STATE_LABEL[message.send_state];
  const isFailed = message.send_state === 'failed';
  const isInterrupted = message.status === 'interrupted';
  const isRecalled = message.status === 'recalled';
  const file = message.file ?? null;
  const isFile = !isRecalled && message.kind === 'file' && file !== null && file.name.length > 0;
  const image = message.image ?? null;
  const isImage = !isRecalled && message.kind === 'image' && image !== null && image.fileId.length > 0;

  const isBot = message.sender_type === 'bot';
  const senderName = message.sender_display_name?.trim() ?? '';
  const avatarName = senderName || (isBot ? 'Bot' : '?');
  const hasIdentity =
    isBot ||
    senderName.length > 0 ||
    (message.sender_avatar_url != null && message.sender_avatar_url.length > 0);
  const showSender = !isMine && hasIdentity;
  const canRecall =
    isMine &&
    onRecall !== undefined &&
    message.send_state === 'sent' &&
    message.status !== 'recalled' &&
    isWithinRecallWindow(message.created_at);

  return (
    <div className={`flex items-start gap-2 ${isMine ? 'justify-end' : 'justify-start'}`}>
      {showSender ? <SenderAvatar name={avatarName} avatarUrl={message.sender_avatar_url} /> : null}
      <div className="min-w-0 max-w-[75%]">
        {showSender ? (
          <div className="mb-1 flex items-center gap-1.5">
            {senderName.length > 0 ? (
              <span className="text-xs font-medium text-slate-300">{senderName}</span>
            ) : null}
            {isBot ? <BotBadge /> : null}
          </div>
        ) : null}
        <div
          className={`rounded-2xl px-3 py-2 ${
            isMine ? 'bubble-own' : 'bubble-received'
          } ${isFailed ? 'border border-red-500/40' : ''}`}
        >
          {isImage ? (
            <ImageBubble
              meta={image}
              onSave={onSaveSticker !== undefined ? () => onSaveSticker(message) : undefined}
            />
          ) : isFile ? (
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="text-lg">
                📎
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{file.name}</p>
                <p className="text-[11px] opacity-80">{formatFileSize(file.size)}</p>
              </div>
              {onDownloadFile && message.send_state === 'sent' ? (
                <button
                  type="button"
                  onClick={() => onDownloadFile(message)}
                  className="ml-2 shrink-0 rounded-md border border-current/30 px-2 py-1 text-[11px] transition hover:border-current/60"
                >
                  下载
                </button>
              ) : null}
            </div>
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
              {message.content.trim().length === 0 ? '（空消息）' : message.content}
            </p>
          )}
          <div className="mt-1 flex items-center gap-1.5 text-[11px] opacity-80">
            {statusLabel !== null ? (
              <span className={isFailed ? 'font-medium text-red-300' : undefined}>{statusLabel}</span>
            ) : null}
            {isMine && isFailed && onRetry && !isFile && !isImage ? (
              <button
                type="button"
                onClick={() => onRetry(message)}
                className="text-indigo-300 underline-offset-2 hover:underline"
              >
                重试
              </button>
            ) : null}
            {canRecall ? (
              <button
                type="button"
                onClick={() => onRecall?.(message)}
                className="text-indigo-200/80 underline-offset-2 hover:underline"
              >
                撤回
              </button>
            ) : null}
            {isMine && readByPeer ? <span className="text-indigo-200/80">已读</span> : null}
            {isInterrupted ? <span className="text-amber-300">已中断</span> : null}
            <span>{formatDateTime(message.created_at)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
