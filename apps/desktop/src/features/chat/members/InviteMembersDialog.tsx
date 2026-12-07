import type { PublicUser } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useEffect, useRef, useState } from 'react';

import { apiClient } from '../../auth/api';

export interface InviteMembersDialogProps {
  conversationId: string;
  existingMemberIds: string[];
  onClose: () => void;
  onInvited: () => void;
  /** 测试注入 */
  searchUsers?: (query: string) => Promise<PublicUser[]>;
  addMembers?: (conversationId: string, memberIds: string[]) => Promise<void>;
}

const SEARCH_DEBOUNCE_MS = 300;

/** 邀请成员：搜索用户 → 多选 → 一次提交（M3-GROUP-C2）。 */
export function InviteMembersDialog({
  conversationId,
  existingMemberIds,
  onClose,
  onInvited,
  searchUsers,
  addMembers,
}: InviteMembersDialogProps) {
  const doSearch = searchUsers ?? ((query: string) => apiClient.searchUsers(query));
  const doAdd =
    addMembers ??
    (async (cid: string, ids: string[]) => {
      await apiClient.addMembers(cid, { member_ids: ids });
    });

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicUser[]>([]);
  const [selected, setSelected] = useState<PublicUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  function handleQueryChange(value: string) {
    setQuery(value);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      setResults([]);
      setSearching(false);
      seqRef.current += 1;
      return;
    }
    timerRef.current = window.setTimeout(() => {
      const seq = (seqRef.current += 1);
      setSearching(true);
      setError(null);
      doSearch(trimmed)
        .then((users) => {
          if (seq !== seqRef.current) return;
          setResults(users.filter((user) => !existingMemberIds.includes(user.id)));
          setSearching(false);
        })
        .catch((cause: unknown) => {
          if (seq !== seqRef.current) return;
          setResults([]);
          setSearching(false);
          setError(cause instanceof Error ? cause.message : '搜索失败');
        });
    }, SEARCH_DEBOUNCE_MS);
  }

  function toggle(user: PublicUser) {
    setSelected((prev) =>
      prev.some((item) => item.id === user.id)
        ? prev.filter((item) => item.id !== user.id)
        : [...prev, user],
    );
  }

  async function handleSubmit() {
    if (selected.length === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await doAdd(conversationId, selected.map((user) => user.id));
      onInvited();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '邀请失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6">
      <div className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-100">邀请成员</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 transition hover:text-slate-300"
            aria-label="关闭"
          >
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          <input
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            placeholder="输入用户名或昵称搜索"
            aria-label="搜索用户"
            className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
          />

          {selected.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {selected.map((user) => (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggle(user)}
                  className="rounded-full bg-indigo-500/15 px-2.5 py-1 text-xs text-indigo-200 transition hover:bg-indigo-500/25"
                  title="点击移除"
                >
                  {user.display_name} ✕
                </button>
              ))}
            </div>
          ) : null}

          {searching ? <p className="text-xs text-slate-500">搜索中…</p> : null}
          {error !== null ? <p className="text-xs text-red-400">{error}</p> : null}
          {!searching && query.trim().length > 0 && results.length === 0 && error === null ? (
            <p className="text-xs text-slate-500">未找到可邀请的用户</p>
          ) : null}

          <ul className="space-y-1">
            {results.map((user) => {
              const picked = selected.some((item) => item.id === user.id);
              return (
                <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => toggle(user)}
                    aria-pressed={picked}
                    className={
                      picked
                        ? 'flex w-full items-center gap-3 rounded-lg bg-indigo-500/15 px-3 py-2 text-left'
                        : 'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-slate-800/60'
                    }
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-700 text-xs font-semibold text-slate-200">
                      {(user.display_name.charAt(0) || '?').toUpperCase()}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-slate-100">{user.display_name}</span>
                      <span className="block truncate text-xs text-slate-500">@{user.username}</span>
                    </span>
                    {picked ? <span className="ml-auto text-xs text-indigo-300">已选</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleSubmit()}
            disabled={selected.length === 0 || submitting}
          >
            邀请 {selected.length > 0 ? `(${selected.length})` : ''}
          </Button>
        </footer>
      </div>
    </div>
  );
}
