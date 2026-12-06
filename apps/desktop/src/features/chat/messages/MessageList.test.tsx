// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MessageList } from './MessageList';
import type { ChatMessage } from './types';
import type { StreamingDraft } from '../streaming/types';

afterEach(cleanup);

function msg(partial: Partial<ChatMessage>): ChatMessage {
  return {
    id: null,
    client_msg_id: null,
    seq: null,
    sender_id: 'me',
    send_state: 'sent',
    content: '正式消息',
    created_at: '2026-12-01T10:00:00.000Z',
    ...partial,
  };
}

function draft(partial: Partial<StreamingDraft> = {}): StreamingDraft {
  return {
    draft_id: 'draft-1',
    run_id: 'run-1',
    conversation_id: 'conv-1',
    bot_id: 'bot-1',
    chunks: ['你', '好'],
    status: 'streaming',
    ...partial,
  };
}

describe('MessageList：流式草稿渲染（独立于正式消息）', () => {
  it('草稿渲染在正式消息之后', () => {
    render(
      <MessageList
        messages={[msg({ id: 'm1', seq: 1, content: '正式消息' })]}
        currentUserId="me"
        streamingDrafts={[draft({ chunks: ['流式', '内容'] })]}
      />,
    );
    expect(screen.getByText('正式消息')).toBeTruthy();
    expect(screen.getByText('流式内容')).toBeTruthy();
  });

  it('草稿不参与正式消息的 seq 排序/去重', () => {
    render(
      <MessageList
        messages={[msg({ id: 'm1', seq: 1, content: '第一条' }), msg({ id: 'm2', seq: 2, content: '第二条' })]}
        currentUserId="me"
        streamingDrafts={[draft({ chunks: ['草稿'] })]}
      />,
    );
    expect(screen.getByText('第一条')).toBeTruthy();
    expect(screen.getByText('第二条')).toBeTruthy();
    expect(screen.getByText('草稿')).toBeTruthy();
  });

  it('多个草稿按 draft_id 分别渲染，不互相去重', () => {
    render(
      <MessageList
        messages={[]}
        currentUserId="me"
        streamingDrafts={[draft({ draft_id: 'd1', chunks: ['甲'] }), draft({ draft_id: 'd2', chunks: ['乙'] })]}
      />,
    );
    expect(screen.getByText('甲')).toBeTruthy();
    expect(screen.getByText('乙')).toBeTruthy();
  });

  it('仅有草稿、无正式消息时仍渲染草稿（不显示空状态）', () => {
    render(<MessageList messages={[]} currentUserId="me" streamingDrafts={[draft({ chunks: ['生成中'] })]} />);
    expect(screen.getByText('生成中')).toBeTruthy();
    expect(screen.queryByText(/暂无消息/)).toBeNull();
  });

  it('草稿从 props 移除后不再渲染（对应 completed 后草稿移除）', () => {
    const { rerender } = render(
      <MessageList messages={[]} currentUserId="me" streamingDrafts={[draft({ chunks: ['草稿'] })]} />,
    );
    expect(screen.getByText('草稿')).toBeTruthy();

    rerender(<MessageList messages={[]} currentUserId="me" streamingDrafts={[]} />);
    expect(screen.queryByText('草稿')).toBeNull();
  });
});
describe('MessageList：已读回执（只标我最新那条）', () => {
  it('对方已读到 seq=2 时，只给我 seq=2 的消息标「已读」', () => {
    render(
      <MessageList
        messages={[
          msg({ id: 'm1', seq: 1, content: '第一条' }),
          msg({ id: 'm2', seq: 2, content: '第二条' }),
        ]}
        currentUserId="me"
        peerReadSeq={2}
      />,
    );
    expect(screen.getAllByText('已读')).toHaveLength(1);
  });

  it('对方只读到 seq=1 时，我最新那条不标已读', () => {
    render(
      <MessageList
        messages={[
          msg({ id: 'm1', seq: 1, content: '第一条' }),
          msg({ id: 'm2', seq: 2, content: '第二条' }),
        ]}
        currentUserId="me"
        peerReadSeq={1}
      />,
    );
    expect(screen.queryByText('已读')).toBeNull();
  });

  it('对方的最后一条消息不会被标已读', () => {
    render(
      <MessageList
        messages={[msg({ id: 'm1', seq: 3, sender_id: 'peer', content: '对方消息' })]}
        currentUserId="me"
        peerReadSeq={3}
      />,
    );
    expect(screen.queryByText('已读')).toBeNull();
  });
});
