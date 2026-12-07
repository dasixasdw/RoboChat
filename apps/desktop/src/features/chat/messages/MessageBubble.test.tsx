// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bytesToImageDataUrl,
  cacheImageDataUrl,
  clearImagePreviewCache,
} from '../../files/chatFile';
import { MessageBubble } from './MessageBubble';
import type { ChatMessage } from './types';

afterEach(() => {
  clearImagePreviewCache();
  cleanup();
});

function msg(partial: Partial<ChatMessage>): ChatMessage {
  return {
    content: '你好',
    sender_id: 'me',
    send_state: 'sent',
    created_at: '2026-12-01T10:00:00.000Z',
    ...partial,
  };
}

describe('MessageBubble 重试按钮', () => {
  it('自己的 failed 消息显示重试按钮', () => {
    render(<MessageBubble message={msg({ send_state: 'failed' })} isMine onRetry={vi.fn()} />);
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  });

  it('点击重试按钮调用 onRetry 并传入正确消息', () => {
    const failed = msg({ send_state: 'failed', client_msg_id: 'c1' });
    const onRetry = vi.fn();
    render(<MessageBubble message={failed} isMine onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledWith(failed);
  });

  it('对方的 failed 消息不显示重试按钮', () => {
    render(<MessageBubble message={msg({ send_state: 'failed' })} isMine={false} onRetry={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });

  it('sending 状态不显示重试按钮', () => {
    render(<MessageBubble message={msg({ send_state: 'sending' })} isMine onRetry={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });

  it('sent 状态不显示重试按钮', () => {
    render(<MessageBubble message={msg({ send_state: 'sent' })} isMine onRetry={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });
});

describe('MessageBubble：Bot 身份展示（M2-UI）', () => {
  it('Bot 消息显示名称、头像与 Bot 标识', () => {
    render(
      <MessageBubble
        message={msg({
          sender_type: 'bot',
          sender_display_name: '会议助手',
          sender_avatar_url: 'https://x/a.png',
        })}
        isMine={false}
      />,
    );
    expect(screen.getByText('会议助手')).toBeTruthy();
    expect(screen.getByText('Bot')).toBeTruthy();
    expect(screen.getByAltText('会议助手')).toBeTruthy();
  });

  it('Bot 消息缺少名称时仅显示 Bot 标识，不伪造名称', () => {
    render(<MessageBubble message={msg({ sender_type: 'bot' })} isMine={false} />);
    expect(screen.getByText('Bot')).toBeTruthy();
    expect(screen.getByText('你好')).toBeTruthy();
  });

  it('isMine 的消息不显示发送者头部（即使带 Bot 身份）', () => {
    render(
      <MessageBubble
        message={msg({ sender_type: 'bot', sender_display_name: '会议助手' })}
        isMine
      />,
    );
    expect(screen.queryByText('Bot')).toBeNull();
    expect(screen.queryByText('会议助手')).toBeNull();
  });

  it('历史消息（无身份字段）不显示发送者头部，不影响普通消息', () => {
    render(<MessageBubble message={msg({})} isMine={false} />);
    expect(screen.queryByText('Bot')).toBeNull();
    expect(screen.getByText('你好')).toBeTruthy();
  });

  it('普通用户消息（非 Bot）带名称时不显示 Bot 标识', () => {
    render(
      <MessageBubble
        message={msg({ sender_type: 'user', sender_display_name: '小明' })}
        isMine={false}
      />,
    );
    expect(screen.getByText('小明')).toBeTruthy();
    expect(screen.queryByText('Bot')).toBeNull();
  });
});

describe('MessageBubble：文件消息（M3-FILES-CHAT-9）', () => {
  const fileMessage: ChatMessage = {
    id: 'm-file',
    client_msg_id: 'c-file',
    seq: 7,
    sender_id: 'u1',
    send_state: 'sent',
    content: '报告.pdf',
    created_at: '2026-01-01T00:00:00Z',
    kind: 'file',
    file: {
      fileId: 'f1',
      name: '报告.pdf',
      size: 2048,
      mime: 'application/pdf',
      keyB64: 'a2V5',
      ivB64: 'aXY=',
      sha256: 'abc',
    },
  };

  it('展示文件名、体积与下载按钮，点击触发下载', () => {
    const onDownloadFile = vi.fn();
    render(
      <MessageBubble message={fileMessage} isMine={false} onDownloadFile={onDownloadFile} />,
    );

    expect(screen.getByText('报告.pdf')).toBeTruthy();
    expect(screen.getByText('2.0 KB')).toBeTruthy();

    fireEvent.click(screen.getByText('下载'));
    expect(onDownloadFile).toHaveBeenCalledWith(fileMessage);
  });

  it('文件消息发送失败时不提供文本重试（需重新选择文件）', () => {
    const onRetry = vi.fn();
    render(
      <MessageBubble
        message={{ ...fileMessage, send_state: 'failed' }}
        isMine
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('发送失败')).toBeTruthy();
    expect(screen.queryByText('重试')).toBeNull();
  });

  it('发送中的文件消息不显示下载按钮', () => {
    render(
      <MessageBubble message={{ ...fileMessage, send_state: 'sending' }} isMine onDownloadFile={() => undefined} />,
    );
    expect(screen.queryByText('下载')).toBeNull();
  });
});
describe('MessageBubble 撤回（M1-MSG）', () => {
  function recentIso(): string {
    return new Date().toISOString();
  }

  it('自己 2 分钟内的消息显示撤回按钮', () => {
    const onRecall = vi.fn();
    render(
      <MessageBubble
        message={msg({ created_at: recentIso() })}
        isMine
        onRecall={onRecall}
      />,
    );
    expect(screen.getByRole('button', { name: '撤回' })).toBeTruthy();
  });

  it('点击撤回调用 onRecall 并传入消息', () => {
    const onRecall = vi.fn();
    const message = msg({ created_at: recentIso() });
    render(<MessageBubble message={message} isMine onRecall={onRecall} />);
    fireEvent.click(screen.getByRole('button', { name: '撤回' }));
    expect(onRecall).toHaveBeenCalledWith(message);
  });

  it('超过时限不显示撤回按钮（服务端 120s 限制）', () => {
    const onRecall = vi.fn();
    render(
      <MessageBubble
        message={msg({ created_at: '2026-12-01T10:00:00.000Z' })}
        isMine
        onRecall={onRecall}
      />,
    );
    expect(screen.queryByRole('button', { name: '撤回' })).toBeNull();
  });

  it('对方的、已撤回的、发送中的消息都不显示撤回', () => {
    const onRecall = vi.fn();
    const { rerender } = render(
      <MessageBubble message={msg({ created_at: recentIso() })} isMine={false} onRecall={onRecall} />,
    );
    expect(screen.queryByRole('button', { name: '撤回' })).toBeNull();

    rerender(
      <MessageBubble
        message={msg({ created_at: recentIso(), status: 'recalled', content: '[消息已撤回]' })}
        isMine
        onRecall={onRecall}
      />,
    );
    expect(screen.queryByRole('button', { name: '撤回' })).toBeNull();

    rerender(
      <MessageBubble message={msg({ created_at: recentIso(), send_state: 'sending' })} isMine onRecall={onRecall} />,
    );
    expect(screen.queryByRole('button', { name: '撤回' })).toBeNull();
  });
});

describe('MessageBubble 已读回执', () => {
  it('对方已读时显示「已读」', () => {
    render(<MessageBubble message={msg({})} isMine readByPeer />);
    expect(screen.getByText('已读')).toBeTruthy();
  });

  it('未读时不显示「已读」', () => {
    render(<MessageBubble message={msg({})} isMine readByPeer={false} />);
    expect(screen.queryByText('已读')).toBeNull();
  });
});

describe('MessageBubble 图片渲染（Data URL，规避 WebView2 blob 裂图）', () => {
  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const imageMsg: ChatMessage = {
    id: 'm-img',
    client_msg_id: 'c-img',
    seq: 8,
    sender_id: 'me',
    send_state: 'sent',
    content: 'OIP-C.webp',
    created_at: '2026-12-07T14:04:57Z',
    kind: 'image',
    image: {
      fileId: 'img-file-1',
      name: 'OIP-C.webp',
      size: 12,
      mime: 'image/webp',
      keyB64: 'a2V5',
      ivB64: 'aXY=',
      sha256: 'deadbeef',
      width: 474,
      height: 434,
      format: 'webp',
    },
  };

  it('通过 data: URL 直接渲染图片且不使用 blob: 协议，解码错误时显示重试按钮', () => {
    const dataUrl = bytesToImageDataUrl(webpBytes, 'image/webp');
    cacheImageDataUrl('img-file-1', 'deadbeef', dataUrl);

    render(<MessageBubble message={imageMsg} isMine />);

    const img = screen.getByAltText('OIP-C.webp') as HTMLImageElement;
    expect(img.src.startsWith('data:image/webp;base64,')).toBe(true);
    expect(img.src.startsWith('blob:')).toBe(false);

    fireEvent.error(img);
    expect(screen.getByText('图片加载失败，点击重试')).toBeTruthy();
  });
});
