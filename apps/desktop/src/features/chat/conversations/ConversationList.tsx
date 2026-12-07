import { useMemo } from 'react';

import { Button } from '@robochat/ui';

import { ConversationItem } from './ConversationItem';
import { sortConversations } from './conversationSort';
import type { ConversationLoadStatus } from './mockConversations';
import type { ConversationSummary } from './types';

export interface ConversationListProps {
  /** 会话列表加载状态 */
  status: ConversationLoadStatus;
  conversations: readonly ConversationSummary[];
  /** 当前选中的会话 id，由父组件管理 */
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRetry: () => void;
  /** 单聊会话 ID → 对方在线状态映射（用于展示在线小绿点）。 */
  peerOnlineByConversationId?: Readonly<Record<string, boolean>>;
}

/**
 * 会话列表（受控）：按置顶/时间排序后渲染，回传选中回调。
 * 按 status 渲染 loading / error / empty / list 四种状态。
 */
export function ConversationList({
  status,
  conversations,
  selectedId,
  onSelect,
  onRetry,
  peerOnlineByConversationId,
}: ConversationListProps) {
  const sorted = useMemo(() => sortConversations(conversations), [conversations]);

  if (status === 'loading') {
    return (
      <div className="flex flex-1 items-center justify-center px-3 py-6 text-center text-xs text-slate-500">
        加载中…
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-6 text-center">
        <p className="text-xs text-slate-400">会话加载失败</p>
        <Button variant="secondary" onClick={onRetry} className="text-xs">
          重试
        </Button>
      </div>
    );
  }

  if (sorted.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-3 py-6 text-center text-xs text-slate-500">
        暂无会话
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
      {sorted.map((conversation) => (
        <ConversationItem
          key={conversation.id}
          conversation={conversation}
          selected={conversation.id === selectedId}
          onSelect={onSelect}
          peerOnline={
            conversation.type === 'direct' && peerOnlineByConversationId !== undefined
              ? (peerOnlineByConversationId[conversation.id] ?? null)
              : null
          }
        />
      ))}
    </div>
  );
}
