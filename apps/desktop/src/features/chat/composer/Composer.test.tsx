// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Composer, type ComposerProps } from './Composer';

afterEach(cleanup);

function setup(props: Partial<ComposerProps> = {}) {
  const onChange = vi.fn();
  const onSend = vi.fn();
  render(<Composer value="" onChange={onChange} onSend={onSend} {...props} />);
  const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
  const button = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement;
  return { onChange, onSend, textarea, button };
}

describe('Composer', () => {
  it('正常输入时调用 onChange', () => {
    const { onChange, textarea } = setup();
    fireEvent.change(textarea, { target: { value: 'hello' } });
    expect(onChange).toHaveBeenCalledWith('hello');
  });

  it('点击发送按钮发送并 trim 内容', () => {
    const { onSend, button } = setup({ value: '  你好  ' });
    fireEvent.click(button);
    expect(onSend).toHaveBeenCalledWith('你好', []);
  });

  it('Enter 发送', () => {
    const { onSend, textarea } = setup({ value: '你好' });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('你好', []);
  });

  it('Shift+Enter 换行不发送', () => {
    const { onSend, textarea } = setup({ value: '你好' });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('空字符串与纯空白不发送', () => {
    const { onSend, button } = setup({ value: '   ' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('disabled 时输入框与按钮禁用且不触发 onSend', () => {
    const { onSend, textarea, button } = setup({ value: '你好', disabled: true });
    expect(textarea.disabled).toBe(true);
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('达到 maxLength 后禁止继续输入', () => {
    const { onChange, textarea } = setup({ value: 'abc', maxLength: 3 });
    fireEvent.change(textarea, { target: { value: 'abcd' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('显示当前字数', () => {
    setup({ value: 'ab', maxLength: 10 });
    expect(screen.getByText('2 / 10')).toBeTruthy();
  });

  it('中文输入法 composition 期间 Enter 不发送', () => {
    const { onSend, textarea } = setup({ value: '你好' });
    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('composition 结束后 Enter 可以发送', () => {
    const { onSend, textarea } = setup({ value: '你好' });
    fireEvent.compositionStart(textarea);
    fireEvent.compositionEnd(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('你好', []);
  });
});

describe('Composer：文件入口（M3-FILES-CHAT-6/7）', () => {
  it('「+」选择文件后回调 onFiles（支持多选）', () => {
    const onFiles = vi.fn();
    render(
      <Composer value="" onChange={() => undefined} onSend={() => undefined} onFiles={onFiles} />,
    );

    const input = screen.getByTestId('composer-file-input') as HTMLInputElement;
    const files = [new File(['a'], 'a.txt', { type: 'text/plain' }), new File(['b'], 'b.png', { type: 'image/png' })];
    fireEvent.change(input, { target: { files } });

    expect(onFiles).toHaveBeenCalledTimes(1);
    const picked = (onFiles.mock.calls[0] as unknown as [File[]])[0];
    expect(picked).toHaveLength(2);
  });

  it('拖入文件触发 onFiles 并高亮', () => {
    const onFiles = vi.fn();
    const { container } = render(
      <Composer value="" onChange={() => undefined} onSend={() => undefined} onFiles={onFiles} />,
    );
    const dropzone = container.firstElementChild as HTMLElement;
    expect(dropzone).toBeTruthy();

    fireEvent.dragOver(dropzone, { dataTransfer: { types: ['Files'], files: [] } });
    expect(dropzone.getAttribute('data-dragging')).toBe('true');

    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    expect(onFiles).toHaveBeenCalledTimes(1);
    const dropped = (onFiles.mock.calls[0] as unknown as [File[]])[0];
    expect(dropped[0]?.name).toBe('hello.txt');
    expect(dropzone.getAttribute('data-dragging')).toBe('false');
  });

  it('未传 onFiles 时不渲染文件入口', () => {
    render(<Composer value="" onChange={() => undefined} onSend={() => undefined} />);
    expect(screen.queryByTestId('composer-file-input')).toBeNull();
  });

  it('直接粘贴截图或文件触发 onFiles 并规范化无名截图', () => {
    const onFiles = vi.fn();
    render(
      <Composer value="" onChange={() => undefined} onSend={() => undefined} onFiles={onFiles} />,
    );
    const textarea = screen.getByRole('textbox');
    const screenshot = new File([new Uint8Array([0x89, 0x50])], '', { type: 'image/png' });
    const doc = new File(['hello'], 'notes.pdf', { type: 'application/pdf' });

    fireEvent.paste(textarea, {
      clipboardData: {
        items: [
          { kind: 'file', getAsFile: () => screenshot },
          { kind: 'file', getAsFile: () => doc },
        ],
        files: [],
      },
    });

    expect(onFiles).toHaveBeenCalledTimes(1);
    const pasted = (onFiles.mock.calls[0] as unknown as [File[]])[0];
    expect(pasted).toHaveLength(2);
    expect(pasted[0]?.name).toMatch(/^pasted-image-\d{8}-\d{6}\.png$/);
    expect(pasted[1]?.name).toBe('notes.pdf');
  });

  it('粘贴纯文本时不触发 onFiles', () => {
    const onFiles = vi.fn();
    render(
      <Composer value="" onChange={() => undefined} onSend={() => undefined} onFiles={onFiles} />,
    );
    const textarea = screen.getByRole('textbox');

    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: 'string', getAsFile: () => null }],
        files: [],
      },
    });

    expect(onFiles).not.toHaveBeenCalled();
  });
});

describe('Composer：提及/指令解析（M2-BOT）', () => {
  it('发送时把 @mention 元数据交给 onSend', () => {
    const onSend = vi.fn();
    render(<Composer value="@bot 你好" onChange={() => undefined} onSend={onSend} />);
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledWith('@bot 你好', [{ kind: 'mention', name: 'bot' }]);
  });

  it('发送时把 /command 元数据交给 onSend', () => {
    const onSend = vi.fn();
    render(<Composer value="/help" onChange={() => undefined} onSend={onSend} />);
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledWith('/help', [{ kind: 'command', name: 'help' }]);
  });

  it('普通消息不带任何提及元数据', () => {
    const onSend = vi.fn();
    render(<Composer value="你好" onChange={() => undefined} onSend={onSend} />);
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledWith('你好', []);
  });
});

describe('Composer：拖动调整高度', () => {
  it('上下拖动调整输入框高度', () => {
    render(<Composer value="" onChange={() => undefined} onSend={() => undefined} />);
    const handle = screen.getByLabelText('拖动调整输入框高度');
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    expect(textarea.style.height).toBe('44px');

    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 60 });
    fireEvent.mouseUp(window);

    expect(textarea.style.height).toBe('84px');
  });

  it('拖动超出上限时被夹到最大值', () => {
    render(<Composer value="" onChange={() => undefined} onSend={() => undefined} />);
    const handle = screen.getByLabelText('拖动调整输入框高度');
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: -500 });
    fireEvent.mouseUp(window);

    expect(textarea.style.height).toBe('320px');
  });
});


describe('Composer：群聊 @ 成员弹窗', () => {
  const candidates = [
    { id: 'u1', type: 'user' as const, name: 'Alice', subtitle: '@alice' },
    { id: 'b1', type: 'bot' as const, name: 'DeepSeek', avatarUrl: null },
  ];

  function renderControlled(initial = '') {
    const onSend = vi.fn();
    let current = initial;
    const onChange = vi.fn((next: string) => {
      current = next;
      rerender(
        <Composer
          value={current}
          onChange={onChange}
          onSend={onSend}
          mentionCandidates={candidates}
        />,
      );
    });
    const { rerender } = render(
      <Composer
        value={current}
        onChange={onChange}
        onSend={onSend}
        mentionCandidates={candidates}
      />,
    );
    return { onChange, onSend, getValue: () => current };
  }

  it('输入 @ 显示候选列表（Bot 排在最前），支持键盘上下切换与 Enter 插入且不发送', () => {
    const { onSend, getValue } = renderControlled();
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '@', selectionStart: 1 } });
    const menu = screen.getByTestId('composer-mention-menu');
    expect(menu).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options[0]?.textContent).toContain('DeepSeek');
    expect(options[1]?.textContent).toContain('Alice');

    // 下移选中 Alice，Enter 插入而不触发 onSend
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
    expect(getValue()).toBe('@Alice ');
    expect(screen.queryByTestId('composer-mention-menu')).toBeNull();
  });

  it('按关键字过滤、点击插入并支持 Esc 关闭；邮箱中的 @ 不触发弹窗', () => {
    const { getValue } = renderControlled();
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    // 邮箱不触发
    fireEvent.change(textarea, { target: { value: 'foo@bar', selectionStart: 7 } });
    expect(screen.queryByTestId('composer-mention-menu')).toBeNull();

    // 按关键字过滤 DeepSeek 并点击插入
    fireEvent.change(textarea, { target: { value: '你好 @deep', selectionStart: 8 } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.mouseDown(screen.getByTestId('mention-option-b1'));
    expect(getValue()).toBe('你好 @DeepSeek ');

    // Esc 关闭弹窗
    fireEvent.change(textarea, { target: { value: '@', selectionStart: 1 } });
    expect(screen.getByTestId('composer-mention-menu')).toBeTruthy();
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByTestId('composer-mention-menu')).toBeNull();
  });
});

describe('Composer：/ 工具指令弹窗', () => {
  function renderWithBot(initial = '') {
    const onSend = vi.fn();
    let current = initial;
    const onChange = vi.fn((next: string) => {
      current = next;
      rerender(
        <Composer
          value={current}
          onChange={onChange}
          onSend={onSend}
          defaultBotName="DeepSeek"
        />,
      );
    });
    const { rerender } = render(
      <Composer value={current} onChange={onChange} onSend={onSend} defaultBotName="DeepSeek" />,
    );
    return { onSend, getValue: () => current };
  }

  it('输入 / 弹出工具菜单，支持中文关键字筛选与 Enter 插入且自动带 @Bot', () => {
    const { onSend, getValue } = renderWithBot();
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '/', selectionStart: 1 } });
    expect(screen.getByTestId('composer-slash-menu')).toBeTruthy();
    expect(screen.getByTestId('slash-option-summarize')).toBeTruthy();
    expect(screen.getByTestId('slash-option-find-skills')).toBeTruthy();

    // 输入中文关键字过滤
    fireEvent.change(textarea, { target: { value: '/总结', selectionStart: 3 } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
    expect(getValue()).toBe('/summarize @DeepSeek ');
    expect(screen.queryByTestId('composer-slash-menu')).toBeNull();
  });

  it('正文中的斜杠或 URL 不误触发 / 弹窗，支持 Esc 关闭', () => {
    const { getValue } = renderWithBot();
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: 'https://example.com', selectionStart: 19 } });
    expect(screen.queryByTestId('composer-slash-menu')).toBeNull();

    fireEvent.change(textarea, { target: { value: '/find', selectionStart: 5 } });
    expect(screen.getByTestId('slash-option-find-skills')).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId('slash-option-find-skills'));
    expect(getValue()).toBe('/find-skills @DeepSeek ');

    fireEvent.change(textarea, { target: { value: '/', selectionStart: 1 } });
    expect(screen.getByTestId('composer-slash-menu')).toBeTruthy();
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByTestId('composer-slash-menu')).toBeNull();
  });
});
