import { formatDateTime } from '@robochat/shared';

import { formatFileSize } from '../../files/chatFile';
import { isWithinRecallWindow } from './recallWindow';
import { BotBadge, SenderAvatar } from './SenderAvatar';
import type { ChatMessage, MessageSendState } from './types';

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
}: MessageBubbleProps) {
  const statusLabel = SEND_STATE_LABEL[message.send_state];
  const isFailed = message.send_state === 'failed';
  const isInterrupted = message.status === 'interrupted';
  const file = message.file ?? null;
  const isFile = message.kind === 'file' && file !== null && file.name.length > 0;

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
            isMine ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-100'
          } ${isFailed ? 'border border-red-500/40' : ''}`}
        >
          {isFile ? (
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
                  className="ml-2 shrink-0 rounded-md border border-white/30 px-2 py-1 text-[11px] transition hover:border-white/60"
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
          <div
            className={`mt-1 flex items-center gap-1.5 text-[11px] ${
              isMine ? 'text-indigo-200/80' : 'text-slate-400'
            }`}
          >
            {statusLabel !== null ? (
              <span className={isFailed ? 'font-medium text-red-300' : undefined}>{statusLabel}</span>
            ) : null}
            {isMine && isFailed && onRetry && !isFile ? (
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
