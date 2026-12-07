// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConversationOut, PublicUser } from '@robochat/api-client';

import { NewConversationDialog } from './NewConversationDialog';
import type { ConversationSummary } from './types';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function user(partial: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u1',
    username: 'alice',
    display_name: 'Alice',
    avatar_url: null,
    bio: null,
    ...partial,
  };
}

function conversation(): ConversationOut {
  return {
    id: 'conv-new',
    type: 'direct',
    title: null,
    avatar_url: null,
    owner_id: null,
    last_seq: 0,
    last_read_seq: 0,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
    unread: 0,
    my_role: 'member',
    pinned: false,
    muted: false,
    last_message: null,
    last_message_at: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(
  props: Partial<Parameters<typeof NewConversationDialog>[0]> = {},
): { onCreated: ReturnType<typeof vi.fn>; onClose: ReturnType<typeof vi.fn> } {
  const onCreated = vi.fn();
  const onClose = vi.fn();
  render(
    <NewConversationDialog currentUserId="u0" onCreated={onCreated} onClose={onClose} {...props} />,
  );
  return { onCreated, onClose };
}

async function advanceDebounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const SEARCH_INPUT = '输入用户名或昵称搜索';

describe('NewConversationDialog 搜索', () => {
  it('搜索成功展示结果', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice', username: 'alice' })]);
    setup({ searchUsers });
    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('@alice')).toBeTruthy();
  });

  it('搜索无结果展示空状态', async () => {
    vi.useFakeTimers();
    setup({ searchUsers: vi.fn().mockResolvedValue([]) });
    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'zzz' } });
    await advanceDebounce();
    expect(screen.getByText('未找到用户')).toBeTruthy();
  });

  it('搜索失败展示错误提示', async () => {
    vi.useFakeTimers();
    setup({ searchUsers: vi.fn().mockRejectedValue(new Error('网络错误')) });
    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    expect(screen.getByText('网络错误')).toBeTruthy();
  });

  it('搜索期间显示加载状态', async () => {
    vi.useFakeTimers();
    const d = deferred<PublicUser[]>();
    setup({ searchUsers: vi.fn().mockReturnValue(d.promise) });
    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    expect(screen.getByText('搜索中…')).toBeTruthy();
    await act(async () => {
      d.resolve([user({})]);
      await Promise.resolve();
    });
    expect(screen.queryByText('搜索中…')).toBeNull();
  });

  it('快速连续搜索时旧请求不覆盖新结果', async () => {
    vi.useFakeTimers();
    const d1 = deferred<PublicUser[]>();
    const d2 = deferred<PublicUser[]>();
    const searchUsers = vi.fn().mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise);
    setup({ searchUsers });
    const input = screen.getByPlaceholderText(SEARCH_INPUT);

    fireEvent.change(input, { target: { value: 'al' } });
    await advanceDebounce();
    fireEvent.change(input, { target: { value: 'ali' } });
    await advanceDebounce();

    await act(async () => {
      d2.resolve([user({ id: 'u2', username: 'bob', display_name: 'Bob' })]);
      await Promise.resolve();
    });
    expect(screen.getByText('Bob')).toBeTruthy();

    await act(async () => {
      d1.resolve([user({ id: 'u1', username: 'alice', display_name: 'Alice' })]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Alice')).toBeNull();
    expect(screen.getByText('Bob')).toBeTruthy();
  });
});

describe('NewConversationDialog 创建', () => {
  it('点击搜索结果创建会话并回调摘要', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ id: 'u1', display_name: 'Alice' })]);
    const createConversation = vi.fn().mockResolvedValue(conversation());
    const { onCreated } = setup({ searchUsers, createConversation });

    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('Alice'));
    await flush();

    expect(createConversation).toHaveBeenCalledWith({ type: 'direct', member_ids: ['u1'] });
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv-new', title: 'Alice' }) as ConversationSummary,
    );
  });

  it('创建失败展示错误', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice' })]);
    const createConversation = vi.fn().mockRejectedValue(new Error('创建失败'));
    setup({ searchUsers, createConversation });

    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('Alice'));
    await flush();

    expect(screen.getByText('创建失败')).toBeTruthy();
  });

  it('防止重复创建', async () => {
    vi.useFakeTimers();
    const d = deferred<ConversationOut>();
    const createConversation = vi.fn().mockReturnValue(d.promise);
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice' })]);
    setup({ searchUsers, createConversation });

    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    const resultButton = screen.getByText('Alice');
    fireEvent.click(resultButton);
    fireEvent.click(resultButton);
    await act(async () => {
      d.resolve(conversation());
      await Promise.resolve();
    });

    expect(createConversation).toHaveBeenCalledTimes(1);
  });

  it('输入用户 ID 创建会话', async () => {
    const createConversation = vi.fn().mockResolvedValue(conversation());
    const { onCreated } = setup({ createConversation });

    fireEvent.change(screen.getByPlaceholderText('输入用户 ID'), { target: { value: 'u1' } });
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    await flush();

    expect(createConversation).toHaveBeenCalledWith({ type: 'direct', member_ids: ['u1'] });
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv-new', title: 'u1' }) as ConversationSummary,
    );
  });

  it('搜索结果创建失败时错误显示在搜索区域', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice' })]);
    const createConversation = vi.fn().mockRejectedValue(new Error('搜索创建失败'));
    setup({ searchUsers, createConversation });

    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('Alice'));
    await flush();

    expect(screen.getByTestId('search-create-error')).toHaveTextContent('搜索创建失败');
    expect(screen.queryByTestId('id-create-error')).toBeNull();
  });

  it('按用户 ID 创建失败时错误显示在 ID 区域', async () => {
    const createConversation = vi.fn().mockRejectedValue(new Error('ID 创建失败'));
    setup({ createConversation });

    fireEvent.change(screen.getByPlaceholderText('输入用户 ID'), { target: { value: 'u1' } });
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    await flush();

    expect(screen.getByTestId('id-create-error')).toHaveTextContent('ID 创建失败');
    expect(screen.queryByTestId('search-create-error')).toBeNull();
  });

  it('创建成功后清除旧错误', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice' })]);
    const createConversation = vi
      .fn()
      .mockRejectedValueOnce(new Error('第一次失败'))
      .mockResolvedValueOnce(conversation());
    setup({ searchUsers, createConversation });

    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('Alice'));
    await flush();
    expect(screen.getByTestId('search-create-error')).toHaveTextContent('第一次失败');

    // 再次创建成功
    fireEvent.click(screen.getByText('Alice'));
    await flush();
    expect(screen.queryByTestId('search-create-error')).toBeNull();
    expect(createConversation).toHaveBeenCalledTimes(2);
  });

  it('切换入口创建时清除对方错误', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([user({ display_name: 'Alice' })]);
    const createConversation = vi
      .fn()
      .mockRejectedValueOnce(new Error('搜索失败'))
      .mockResolvedValueOnce(conversation());
    const { onCreated } = setup({ searchUsers, createConversation });

    // 搜索创建失败
    fireEvent.change(screen.getByPlaceholderText(SEARCH_INPUT), { target: { value: 'alice' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('Alice'));
    await flush();
    expect(screen.getByTestId('search-create-error')).toBeTruthy();

    // 切到 ID 创建成功，搜索错误被清除
    fireEvent.change(screen.getByPlaceholderText('输入用户 ID'), { target: { value: 'u1' } });
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    await flush();
    expect(screen.queryByTestId('search-create-error')).toBeNull();
    expect(onCreated).toHaveBeenCalled();
  });
});

describe('NewConversationDialog：群聊模式（M3-GROUP-C2）', () => {
  it('切到群聊后未填群名/未选成员会给出提示且不创建', async () => {
    const createConversation = vi.fn();
    const searchUsers = vi.fn().mockResolvedValue([
      { id: 'u1', display_name: '小明', username: 'ming' },
    ]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={createConversation}
      />,
    );

    fireEvent.click(screen.getByText('群聊'));
    fireEvent.click(screen.getByText(/创建群聊/));
    await screen.findByText('请填写群名称');
    expect(createConversation).not.toHaveBeenCalled();
  });

  it('选择成员后以 group 类型创建，并带上群名与成员 ID', async () => {
    vi.useFakeTimers();
    const created = {
      id: 'c-group',
      type: 'group',
      title: '课设小组',
      last_seq: 0,
      unread: 0,
      pinned: false,
      last_message_at: null,
      last_read_seq: 0,
      my_role: 'owner',
      announcement: null,
    };
    const createConversation = vi.fn().mockResolvedValue(created);
    const onCreated = vi.fn();
    const searchUsers = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'u1', display_name: '小明', username: 'ming' }])
      .mockResolvedValueOnce([{ id: 'u2', display_name: '小红', username: 'hong' }]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={onCreated}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={createConversation}
      />,
    );

    fireEvent.click(screen.getByText('群聊'));
    fireEvent.change(screen.getByLabelText('群名称'), { target: { value: '课设小组' } });
    const input = screen.getByPlaceholderText('输入用户名或昵称搜索') as HTMLInputElement;

    // 第一次搜索并选择小明
    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小明'));

    // 选择后搜索框被清空，再次搜索并选择小红
    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小红'));

    fireEvent.click(screen.getByText(/创建群聊/));
    await flush();

    const payload = (
      createConversation.mock.calls[0] as unknown as [
        { type?: string; title?: string; member_ids?: string[] },
      ]
    )[0];
    expect(payload.type).toBe('group');
    expect(payload.title).toBe('课设小组');
    expect((payload.member_ids ?? []).slice().sort()).toEqual(['u0', 'u1', 'u2']);
    expect(onCreated).toHaveBeenCalled();
  });

  it('创建失败时展示服务端错误', async () => {
    const createConversation = vi.fn().mockRejectedValue(new Error('群成员上限 200 人'));
    const searchUsers = vi.fn().mockResolvedValue([
      { id: 'u1', display_name: '小明', username: 'ming' },
    ]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={createConversation}
      />,
    );
    fireEvent.click(screen.getByText('群聊'));
    fireEvent.change(screen.getByLabelText('群名称'), { target: { value: '群' } });
    fireEvent.change(screen.getByPlaceholderText('输入用户名或昵称搜索'), { target: { value: '小' } });
    fireEvent.click(await screen.findByText('小明'));
    fireEvent.click(screen.getByText(/创建群聊/));
    await screen.findByText('群成员上限 200 人');
  });
});

describe('NewConversationDialog：群聊成员选择优化', () => {
  it('选择成员后清空搜索框与搜索结果，保留已选标签', async () => {
    vi.useFakeTimers();
    const searchUsers = vi.fn().mockResolvedValue([
      { id: 'u1', display_name: '小明', username: 'ming' },
    ]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('群聊'));

    const input = screen.getByPlaceholderText('输入用户名或昵称搜索') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小明'));

    // 搜索框已清空
    expect(input.value).toBe('');
    // 搜索结果清除（结果条目里的用户名不再展示）
    expect(screen.queryByText('@ming')).toBeNull();
    // 已选成员标签保留
    expect(screen.getByTitle('点击移除')).toBeTruthy();
  });

  it('连续搜索可添加多名成员，已选标签累积保留', async () => {
    vi.useFakeTimers();
    const searchUsers = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'u1', display_name: '小明', username: 'ming' }])
      .mockResolvedValueOnce([{ id: 'u2', display_name: '小红', username: 'hong' }]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('群聊'));
    const input = screen.getByPlaceholderText('输入用户名或昵称搜索') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小明'));
    expect(input.value).toBe('');

    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小红'));

    expect(screen.getByText('小明 ✕')).toBeTruthy();
    expect(screen.getByText('小红 ✕')).toBeTruthy();
  });

  it('创建按钮人数 = 已选成员 + 自己（1 人 → 2 人，2 人 → 3 人）', async () => {
    vi.useFakeTimers();
    const searchUsers = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'u1', display_name: '小明' }])
      .mockResolvedValueOnce([{ id: 'u2', display_name: '小红' }]);
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('群聊'));
    const input = screen.getByPlaceholderText('输入用户名或昵称搜索') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小明'));
    expect(screen.getByText('创建群聊（2 人）')).toBeTruthy();

    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小红'));
    expect(screen.getByText('创建群聊（3 人）')).toBeTruthy();
  });

  it('当前用户已在成员列表时不会被重复添加', async () => {
    vi.useFakeTimers();
    // 防御场景：搜索结果包含自己（正常搜索会排除自己）
    const searchUsers = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'u0', display_name: '我自己', username: 'me' }])
      .mockResolvedValueOnce([{ id: 'u1', display_name: '小明', username: 'ming' }]);
    const createConversation = vi.fn().mockResolvedValue(conversation());
    render(
      <NewConversationDialog
        currentUserId="u0"
        onCreated={() => undefined}
        onClose={() => undefined}
        searchUsers={searchUsers}
        createConversation={createConversation}
      />,
    );
    fireEvent.click(screen.getByText('群聊'));
    fireEvent.change(screen.getByLabelText('群名称'), { target: { value: '群' } });
    const input = screen.getByPlaceholderText('输入用户名或昵称搜索') as HTMLInputElement;

    // 先选中自己
    fireEvent.change(input, { target: { value: '我' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('我自己'));
    // 再选一位其他成员
    fireEvent.change(input, { target: { value: '小' } });
    await advanceDebounce();
    fireEvent.click(screen.getByText('小明'));

    fireEvent.click(screen.getByText(/创建群聊/));
    await flush();

    const payload = (
      createConversation.mock.calls[0] as unknown as [{ member_ids?: string[] }]
    )[0];
    // 自己只出现一次
    expect((payload.member_ids ?? []).filter((id) => id === 'u0')).toHaveLength(1);
    expect((payload.member_ids ?? []).slice().sort()).toEqual(['u0', 'u1']);
  });
});

