import type { ConversationCreateRequest, ConversationOut, PublicUser } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';

import { apiClient } from '../../auth/api';
import { toConversationSummary } from './conversationMappers';
import type { ConversationSummary } from './types';

export interface NewConversationDialogProps {
  onCreated: (conversation: ConversationSummary) => void;
  onClose: () => void;
  /** 当前登录用户 ID：群聊创建时计入成员列表（作为 owner），并用于人数计算。 */
  currentUserId: string;
  /** 测试注入：搜索用户 */
  searchUsers?: (query: string) => Promise<PublicUser[]>;
  /** 测试注入：创建会话 */
  createConversation?: (payload: ConversationCreateRequest) => Promise<ConversationOut>;
}

type SearchStatus = 'idle' | 'loading' | 'success' | 'error';
type Mode = 'direct' | 'group';

const SEARCH_DEBOUNCE_MS = 300;

/** 联系人搜索 + 新建单聊 / 群聊（真实 API）。 */
export function NewConversationDialog({
  onCreated,
  onClose,
  currentUserId,
  searchUsers,
  createConversation,
}: NewConversationDialogProps) {
  const [mode, setMode] = useState<Mode>('direct');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicUser[]>([]);
  const [searchStatus, setSearchStatus] = useState<SearchStatus>('idle');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [idInput, setIdInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [searchCreateError, setSearchCreateError] = useState<string | null>(null);
  const [idCreateError, setIdCreateError] = useState<string | null>(null);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupMembers, setGroupMembers] = useState<PublicUser[]>([]);
  const [groupCreateError, setGroupCreateError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const creatingRef = useRef(false);

  const doSearch = searchUsers ?? ((q: string) => apiClient.searchUsers(q));
  const doCreate =
    createConversation ?? ((payload: ConversationCreateRequest) => apiClient.createConversation(payload));

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
    };
  }, []);

  function runSearch(value: string) {
    const seq = (searchSeqRef.current += 1);
    setSearchStatus('loading');
    setSearchError(null);
    doSearch(value)
      .then((users) => {
        if (seq !== searchSeqRef.current) return; // 忽略过期响应
        setResults(users);
        setSearchStatus('success');
      })
      .catch((cause: unknown) => {
        if (seq !== searchSeqRef.current) return; // 忽略过期响应
        setResults([]);
        setSearchStatus('error');
        setSearchError(cause instanceof Error ? cause.message : '搜索失败');
      });
  }

  function handleQueryChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setQuery(value);
    if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      setResults([]);
      setSearchStatus('idle');
      setSearchError(null);
      searchSeqRef.current += 1; // 使未完成的搜索失效
      return;
    }

    debounceTimerRef.current = window.setTimeout(() => runSearch(trimmed), SEARCH_DEBOUNCE_MS);
  }

  async function handleCreate(userId: string, title: string, source: 'search' | 'id') {
    if (creatingRef.current) return; // 防止重复创建（ref 同步守卫）
    creatingRef.current = true;
    setCreating(true);
    setSearchCreateError(null); // 新一次创建，清除旧错误
    setIdCreateError(null);
    try {
      const conversation = await doCreate({ type: 'direct', member_ids: [userId] });
      onCreated(toConversationSummary(conversation, title));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '创建会话失败';
      if (source === 'search') setSearchCreateError(message);
      else setIdCreateError(message);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  function handleIdCreate() {
    const id = idInput.trim();
    if (id.length === 0 || creating) return;
    void handleCreate(id, id, 'id');
  }

  function toggleGroupMember(user: PublicUser) {
    setGroupMembers((prev) =>
      prev.some((item) => item.id === user.id)
        ? prev.filter((item) => item.id !== user.id)
        : [...prev, user],
    );
  }

  function handleGroupResultClick(user: PublicUser) {
    const alreadyPicked = groupMembers.some((item) => item.id === user.id);
    toggleGroupMember(user);
    // 新增成员后清空搜索框与结果，方便继续搜索下一位；移除成员不额外清空
    if (!alreadyPicked) {
      setQuery('');
      setResults([]);
      setSearchStatus('idle');
      setSearchError(null);
      searchSeqRef.current += 1; // 使未完成的搜索失效
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    }
  }

  async function handleCreateGroup() {
    const title = groupTitle.trim();
    if (creatingRef.current) return;
    if (title.length === 0) {
      setGroupCreateError('请填写群名称');
      return;
    }
    if (groupMembers.length === 0) {
      setGroupCreateError('请至少选择一位成员');
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setGroupCreateError(null);
    try {
      const conversation = await doCreate({
        type: 'group',
        title,
        member_ids: groupMemberIds,
      });
      onCreated(toConversationSummary(conversation, title));
    } catch (cause) {
      setGroupCreateError(cause instanceof Error ? cause.message : '创建群聊失败');
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  const isGroup = mode === 'group';
  // 群聊成员列表：已选其他成员 + 当前登录用户（去重，避免重复添加自己）
  const groupMemberIds = Array.from(
    new Set([currentUserId, ...groupMembers.map((user) => user.id)]),
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-100">{isGroup ? '新建群聊' : '新建会话'}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 transition hover:text-slate-300"
            aria-label="关闭"
          >
            ✕
          </button>
        </header>

        <div className="flex gap-1 border-b border-slate-800 px-5 pt-3">
          {(['direct', 'group'] as Mode[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setMode(item);
                setResults([]);
                setSearchStatus('idle');
              }}
              aria-pressed={mode === item}
              className={
                mode === item
                  ? 'rounded-t-lg border-b-2 border-indigo-400 px-3 py-2 text-xs font-medium text-indigo-300'
                  : 'rounded-t-lg border-b-2 border-transparent px-3 py-2 text-xs text-slate-500 transition hover:text-slate-300'
              }
            >
              {item === 'direct' ? '单聊' : '群聊'}
            </button>
          ))}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          {isGroup ? (
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">群名称</span>
              <input
                value={groupTitle}
                onChange={(event) => setGroupTitle(event.target.value)}
                placeholder="给群聊起个名字"
                aria-label="群名称"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
              />
            </label>
          ) : null}

          {isGroup && groupMembers.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {groupMembers.map((user) => (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggleGroupMember(user)}
                  title="点击移除"
                  className="rounded-full bg-indigo-500/15 px-2.5 py-1 text-xs text-indigo-200 transition hover:bg-indigo-500/25"
                >
                  {user.display_name} ✕
                </button>
              ))}
            </div>
          ) : null}

          <div className="space-y-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">
                {isGroup ? '搜索并选择成员' : '搜索用户'}
              </span>
              <input
                value={query}
                onChange={handleQueryChange}
                placeholder="输入用户名或昵称搜索"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
              />
            </label>

            {searchStatus === 'loading' ? (
              <p className="px-1 text-xs text-slate-500">搜索中…</p>
            ) : null}
            {searchStatus === 'error' ? (
              <p className="px-1 text-xs text-red-400">{searchError ?? '搜索失败'}</p>
            ) : null}
            {searchStatus === 'success' && results.length === 0 ? (
              <p className="px-1 text-xs text-slate-500">未找到用户</p>
            ) : null}
            {searchStatus === 'success' && results.length > 0 ? (
              <ul className="space-y-1">
                {results.map((user) => {
                  const picked = groupMembers.some((item) => item.id === user.id);
                  return (
                    <li key={user.id}>
                      <button
                        type="button"
                        disabled={creating}
                        aria-pressed={isGroup ? picked : undefined}
                        onClick={() =>
                          isGroup
                            ? handleGroupResultClick(user)
                            : void handleCreate(user.id, user.display_name, 'search')
                        }
                        className={
                          isGroup && picked
                            ? 'flex w-full items-center gap-3 rounded-lg bg-indigo-500/15 px-3 py-2 text-left'
                            : 'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-slate-800/60 disabled:cursor-not-allowed'
                        }
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-700 text-xs font-semibold text-slate-200">
                          {(user.display_name.charAt(0) || '?').toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-slate-100">{user.display_name}</span>
                          <span className="block truncate text-xs text-slate-500">@{user.username}</span>
                        </span>
                        {isGroup && picked ? (
                          <span className="ml-auto text-xs text-indigo-300">已选</span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {searchCreateError !== null ? (
              <p data-testid="search-create-error" className="px-1 text-xs text-red-400">
                {searchCreateError}
              </p>
            ) : null}
          </div>

          {isGroup ? (
            <div className="border-t border-slate-800 pt-4">
              {groupCreateError !== null ? (
                <p data-testid="group-create-error" className="mb-2 text-xs text-red-400">
                  {groupCreateError}
                </p>
              ) : null}
              <Button
                variant="primary"
                className="w-full"
                onClick={() => void handleCreateGroup()}
                disabled={creating}
              >
                创建群聊{groupMembers.length > 0 ? `（${groupMemberIds.length} 人）` : ''}
              </Button>
            </div>
          ) : (
            <div className="border-t border-slate-800 pt-4">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">按用户 ID 创建</span>
              <div className="flex gap-2">
                <input
                  value={idInput}
                  onChange={(event) => setIdInput(event.target.value)}
                  placeholder="输入用户 ID"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                />
                <Button
                  variant="secondary"
                  onClick={handleIdCreate}
                  disabled={creating || idInput.trim().length === 0}
                  className="shrink-0"
                >
                  创建
                </Button>
              </div>
              {idCreateError !== null ? (
                <p data-testid="id-create-error" className="mt-1.5 text-xs text-red-400">
                  {idCreateError}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
