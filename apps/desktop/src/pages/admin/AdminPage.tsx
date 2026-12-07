import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import type { AdminUserListOut, BotListOut } from '@robochat/api-client';

type OnlineFilter = 'all' | 'online' | 'offline';

export function AdminPage() {
  const [users, setUsers] = useState<AdminUserListOut | null>(null);
  const [bots, setBots] = useState<BotListOut | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OnlineFilter>('all');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      setLoading(true);
      apiClient
        .adminUsers({
          q: query.trim() || undefined,
          online: filter === 'all' ? undefined : filter === 'online',
          limit: 100,
        })
        .then((next) => {
          if (alive) {
            setUsers(next);
            setError(null);
          }
        })
        .catch((e) => {
          if (alive) setError(e instanceof Error ? e.message : '用户列表加载失败');
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, filter]);

  useEffect(() => {
    let alive = true;
    apiClient
      .listBots()
      .then((next) => {
        if (alive) setBots(next);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">管理中心（root）</h1>
            <span className="rc-pill text-[10px] text-amber-300">超级管理员</span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">全部用户、在线筛选与全部 Bot 运维总览</p>
        </div>
        <Link to="/chat" className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200">
          返回聊天
        </Link>
      </header>
      <div className="mx-auto w-full max-w-6xl space-y-5 p-6">

        {error !== null ? <p className="text-sm text-red-400">{error}</p> : null}

        <section className="rc-card rc-fade-up rounded-3xl p-6">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-sm font-semibold text-slate-100">
              用户（{users?.total ?? 0}{loading ? ' · 加载中' : ''}）
            </h2>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索用户名 / 昵称"
              className="w-56 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500/60"
            />
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value as OnlineFilter)}
              className="rounded-lg border border-slate-800 bg-slate-950/50 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500/60"
            >
              <option value="all">全部</option>
              <option value="online">仅在线</option>
              <option value="offline">仅离线</option>
            </select>
          </div>

          {users?.items.length ? (
            <ul className="divide-y divide-slate-800">
              {users.items.map((item) => (
                <li key={item.user.id} className="flex items-center justify-between py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate text-slate-200">
                      {item.user.display_name}
                      <span className="ml-2 text-xs text-slate-500">@{item.user.username}</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {item.last_seen_at
                        ? `最近在线 ${new Date(item.last_seen_at).toLocaleString()}`
                        : '暂无在线记录'}
                    </p>
                  </div>
                  <span className={item.online ? 'text-xs text-emerald-300' : 'text-xs text-slate-500'}>
                    {item.online ? '在线' : '离线'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">{loading ? '加载中…' : '没有匹配的用户'}</p>
          )}
        </section>

        <section className="rc-card rc-fade-up rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-100">全部 Bot（{bots?.total ?? 0}）</h2>
          {bots?.items.length ? (
            <ul className="divide-y divide-slate-800">
              {bots.items.map((bot) => (
                <li key={bot.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="text-slate-200">{bot.name}</span>
                  <span className="text-xs text-slate-500">
                    owner {bot.owner_id.slice(0, 8)} · {bot.enabled ? '启用' : '停用'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">暂无 Bot</p>
          )}
        </section>
      </div>
    </div>
  );
}
