import { useCallback, useEffect, useMemo, useRef } from 'react';

import { StreamingDraftBubble } from '../streaming/StreamingDraftBubble';
import type { StreamingDraft } from '../streaming/types';
import { MessageBubble } from './MessageBubble';
import { dedupeByIdAndClientMsgId, sortBySeq } from './sortDedupe';
import type { ChatMessage } from './types';

export interface MessageListProps {
  messages: readonly ChatMessage[];
  /** 当前登录用户 id，用于判断消息左右布局 */
  currentUserId: string;
  /** 重试回调，透传给消息气泡 */
  onRetry?: (message: ChatMessage) => void;
  /** 撤回回调，透传给消息气泡（仅自己、限时内的消息会显示入口） */
  onRecall?: (message: ChatMessage) => void;
  /** 对方已读到的 seq（已读回执），用于给「我最新那条」标「已读」 */
  peerReadSeq?: number;
  /** 下载文件，透传给消息气泡 */
  onDownloadFile?: (message: ChatMessage) => void;
  /** 保存为表情包，透传给消息气泡 */
  onSaveSticker?: (message: ChatMessage) => void;
  /** 滚动到顶部时触发加载更早历史消息 */
  onLoadOlder?: () => void;
  /** 是否正在加载更早历史消息 */
  loadingOlder?: boolean;
  /** 加载更早历史消息失败 */
  historyError?: boolean;
  /** Bot 流式草稿：独立于正式消息渲染，不参与排序/去重/持久化 */
  streamingDrafts?: readonly StreamingDraft[];
  /** 取消进行中的 Bot 草稿 */
  onCancelDraft?: (draft: StreamingDraft) => void;
  /** 重试失败的 Bot 草稿 */
  onRetryDraft?: (draft: StreamingDraft) => void;
}

/** 距底部小于该像素值视为「吸附底部」，新消息到达时才自动滚动。 */
const STICK_THRESHOLD_PX = 24;

const EMPTY_DRAFTS: readonly StreamingDraft[] = [];

function messageKey(message: ChatMessage): string {
  return message.id ?? message.client_msg_id ?? `t:${message.created_at}`;
}

/**
 * 消息流：按 seq 升序 + 按 id/client_msg_id 去重后渲染；流式草稿在正式消息之后独立渲染。
 * - 不修改父组件传入的数组（排序/去重都返回新数组）；
 * - 吸附底部时自动滚底，用户上翻查看历史时不打断滚动位置；
 * - 滚动到顶部触发 onLoadOlder，加载后保持用户当前查看位置。
 */
export function MessageList({
  messages,
  currentUserId,
  onRetry,
  onRecall,
  peerReadSeq = 0,
  onDownloadFile,
  onSaveSticker,
  onLoadOlder,
  loadingOlder = false,
  historyError = false,
  streamingDrafts = EMPTY_DRAFTS,
  onCancelDraft,
  onRetryDraft,
}: MessageListProps) {
  const displayMessages = useMemo(
    () => dedupeByIdAndClientMsgId(sortBySeq(messages)),
    [messages],
  );

  // 我发出的最后一条：只有它会展示「已读」，避免每条自己的消息都挂标记
  const lastOwnSeq = useMemo(() => {
    let max = 0;
    for (const message of displayMessages) {
      if (message.sender_id === currentUserId && typeof message.seq === 'number') {
        max = Math.max(max, message.seq);
      }
    }
    return max;
  }, [displayMessages, currentUserId]);

  const containerRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevFirstKeyRef = useRef<string | null>(null);
  const prevScrollHeightRef = useRef(0);

  const scrollToBottom = useCallback(() => {
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < STICK_THRESHOLD_PX;
    if (el.scrollTop <= 0 && onLoadOlder) {
      prevScrollHeightRef.current = el.scrollHeight;
      onLoadOlder();
    }
  }, [onLoadOlder]);

  // 顶部新增历史消息后保持滚动位置（只消费一次 prevScrollHeight）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const first = displayMessages[0];
    const firstKey = first ? messageKey(first) : null;
    if (
      prevFirstKeyRef.current !== null &&
      firstKey !== prevFirstKeyRef.current &&
      prevScrollHeightRef.current > 0
    ) {
      el.scrollTop = el.scrollHeight - prevScrollHeightRef.current;
    }
    prevFirstKeyRef.current = firstKey;
    prevScrollHeightRef.current = 0;
  }, [displayMessages]);

  // 新消息或流式草稿增长时，吸附底部则自动滚底
  useEffect(() => {
    if (stickToBottomRef.current) scrollToBottom();
  }, [displayMessages, streamingDrafts, scrollToBottom]);

  if (displayMessages.length === 0 && streamingDrafts.length === 0) {
    return (
      <div className="flex flex-1 items-end justify-center pb-14">
        <span className="rc-pill px-4 py-1.5 text-xs text-slate-300/90">
          暂无消息，发送第一条消息开始聊天吧
        </span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
    >
      {loadingOlder ? (
        <div className="text-center text-xs text-slate-500">加载更早消息…</div>
      ) : null}
      {historyError ? (
        <button
          type="button"
          onClick={onLoadOlder}
          className="w-full rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-center text-xs text-red-300"
        >
          加载更早消息失败，点击重试
        </button>
      ) : null}
      {displayMessages.map((message) => (
        <MessageBubble
          key={messageKey(message)}
          message={message}
          isMine={message.sender_id === currentUserId}
          onRetry={onRetry}
          onRecall={onRecall}
          readByPeer={
            message.sender_id === currentUserId &&
            message.seq === lastOwnSeq &&
            peerReadSeq >= (message.seq ?? 0)
          }
          onDownloadFile={onDownloadFile}
          onSaveSticker={onSaveSticker}
        />
      ))}
      {streamingDrafts.map((draft) => (
        <StreamingDraftBubble
          key={draft.draft_id}
          draft={draft}
          onCancel={onCancelDraft}
          onRetry={onRetryDraft}
        />
      ))}
    </div>
  );
}
