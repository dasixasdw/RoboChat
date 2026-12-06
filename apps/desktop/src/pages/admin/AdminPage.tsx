import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import type { AdminPresenceOut } from '@robochat/api-client';
import type { BotListOut } from '@robochat/api-client';

export function AdminPage() {
  const [presence, setPresence] = useState<AdminPresenceOut | null>(null);
  const [bots, setBots] = useState<BotListOut | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([apiClient.adminPresence(), apiClient.listBots()])
      .then(([p, b]) => {
        if (!alive) return;
        setPresence(p);
        setBots(b);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : '加载失败');
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="h-full overflow-y-auto app-background p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-100">管理中心（root）</h1>
        <Link to="/chat" className="text-xs text-indigo-300">返回聊天</Link>
      </header>
      {error !== null ? <p className="text-sm text-red-400">{error}</p> : null}

      <section className="mb-6 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="mb-3 text-sm font-medium text-slate-200">在线用户（{presence?.total ?? 0}）</h2>
        {presence?.items.length ? (
          <ul className="space-y-2">
            {presence.items.map((item) => (
              <li key={item.user.id} className="flex items-center justify-between text-sm">
                <span className="text-slate-200">{item.user.display_name}（@{item.user.username}）</span>
                <span className="text-xs text-emerald-300">在线</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">暂无在线用户</p>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="mb-3 text-sm font-medium text-slate-200">全部 Bot（{bots?.total ?? 0}）</h2>
        {bots?.items.length ? (
          <ul className="space-y-2">
            {bots.items.map((bot) => (
              <li key={bot.id} className="flex items-center justify-between text-sm">
                <span className="text-slate-200">{bot.name}</span>
                <span className="text-xs text-slate-500">{bot.enabled ? '启用' : '停用'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">暂无 Bot</p>
        )}
      </section>
    </div>
  );
}
