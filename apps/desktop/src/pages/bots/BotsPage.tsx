import type { BotListOut, BotOut } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';

export interface BotsPageProps {
  /** 测试注入 */
  listBots?: () => Promise<BotListOut>;
  deleteBot?: (botId: string) => Promise<void>;
}

type LoadStatus = 'loading' | 'success' | 'error';

function initial(name: string): string {
  return (name.charAt(0) || '?').toUpperCase();
}

/** Bot 管理列表页（M2-UI-1）：展示名称、头像、模型与启用状态，支持创建/编辑/删除。 */
export function BotsPage({ listBots, deleteBot }: BotsPageProps = {}) {
  const navigate = useNavigate();
  const doList = useMemo(() => listBots ?? (() => apiClient.listBots()), [listBots]);
  const doDelete = useMemo(() => deleteBot ?? ((id: string) => apiClient.deleteBot(id)), [deleteBot]);

  const [status, setStatus] = useState<LoadStatus>('loading');
  const [bots, setBots] = useState<BotOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const result = await doList();
      setBots(result.items);
      setStatus('success');
    } catch (cause) {
      setStatus('error');
      setError(cause instanceof Error ? cause.message : '加载 Bot 失败');
    }
  }, [doList]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function handleDelete(botId: string) {
    setBusyId(botId);
    setError(null);
    try {
      await doDelete(botId);
      setConfirmingId(null);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '删除失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex h-full items-center justify-center app-background px-6">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl backdrop-blur">
        <header className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">Bot 管理</h1>
            <p className="mt-0.5 text-xs text-slate-500">管理你创建的 Bot 及其模型配置</p>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/chat" className="text-xs text-indigo-300 transition hover:text-indigo-200">
              返回聊天
            </Link>
            <Button
              variant="primary"
              className="px-3 py-1.5 text-xs"
              onClick={() => navigate('/bots/new')}
            >
              新建 Bot
            </Button>
          </div>
        </header>

        {status === 'loading' ? (
          <p className="py-10 text-center text-xs text-slate-500">加载中…</p>
        ) : null}
        {status === 'error' ? (
          <div className="space-y-2 py-8 text-center">
            <p className="text-xs text-red-400">{error ?? '加载 Bot 失败'}</p>
            <Button variant="secondary" onClick={() => void reload()}>
              重试
            </Button>
          </div>
        ) : null}
        {status === 'success' && bots.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500">
            还没有 Bot，点击「新建 Bot」创建第一个。
          </p>
        ) : null}
        {status === 'success' && bots.length > 0 ? (
          <ul className="space-y-2">
            {bots.map((bot) => {
              const busy = busyId === bot.id;
              const confirming = confirmingId === bot.id;
              return (
                <li
                  key={bot.id}
                  data-testid={`bot-${bot.id}`}
                  className="rounded-xl border border-slate-800 bg-slate-950/40 p-4"
                >
                  <div className="flex items-center gap-3">
                    {bot.avatar_url ? (
                      <img
                        src={bot.avatar_url}
                        alt={bot.name}
                        className="size-9 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-slate-700 text-xs font-semibold text-slate-200">
                        {initial(bot.name)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-100">{bot.name}</span>
                        <span
                          className={
                            bot.enabled
                              ? 'shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300'
                              : 'shrink-0 rounded-full bg-slate-700/40 px-2 py-0.5 text-[11px] text-slate-400'
                          }
                        >
                          {bot.enabled ? '已启用' : '已停用'}
                        </span>
                      </div>
                      <p className="truncate text-xs text-slate-500">
                        {[bot.provider, bot.model].filter(Boolean).join(' · ') || '未配置模型'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(bot.id)}
                            className="shrink-0 rounded-md border border-red-500/60 px-2 py-1 text-[11px] text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
                          >
                            确认删除
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingId(null)}
                            className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 transition hover:border-slate-500"
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => navigate(`/bots/${bot.id}/edit`)}
                            className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 transition hover:border-indigo-500 hover:text-indigo-300"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmingId(bot.id)}
                            className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-red-300 transition hover:border-red-500 disabled:opacity-50"
                          >
                            删除
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {error !== null && status === 'success' ? (
          <p data-testid="bots-error" className="mt-3 text-xs text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
