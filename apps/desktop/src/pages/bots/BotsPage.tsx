import type { BotListOut, BotOut } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import { countBotExtensions } from '../../features/bots/localExtensions';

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
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">Bot 管理</h1>
            <span className="rc-pill text-[10px] text-sky-300">智能体目录</span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">管理你创建的 Bot 及其模型配置与会话触发策略</p>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/chat" className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200">
            返回聊天
          </Link>
          <Button
            variant="primary"
            className="px-3.5 py-1.5 text-xs"
            onClick={() => navigate('/bots/new')}
          >
            新建 Bot
          </Button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl p-6">
        <div className="rc-card rounded-3xl p-6">
          {status === 'loading' ? (
            <p className="py-12 text-center font-mono text-xs text-slate-500">加载中…</p>
          ) : null}
          {status === 'error' ? (
            <div className="space-y-3 py-10 text-center">
              <p className="text-xs text-red-400">{error ?? '加载 Bot 失败'}</p>
              <Button variant="secondary" onClick={() => void reload()}>
                重试
              </Button>
            </div>
          ) : null}
          {status === 'success' && bots.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-400">
              还没有 Bot，点击「新建 Bot」创建第一个。
            </p>
          ) : null}
          {status === 'success' && bots.length > 0 ? (
            <ul className="grid gap-3 md:grid-cols-2">
              {bots.map((bot) => {
                const busy = busyId === bot.id;
                const confirming = confirmingId === bot.id;
                const extCounts = countBotExtensions(bot.params, bot.tools);
                const badges = [
                  extCounts.plugins > 0 ? `${extCounts.plugins} Plugin` : null,
                  extCounts.skills > 0 ? `${extCounts.skills} Skill` : null,
                  extCounts.mcpServers > 0 ? `${extCounts.mcpServers} MCP` : null,
                  extCounts.tools > 0 ? `${extCounts.tools} 工具` : null,
                ].filter((item): item is string => item !== null);
                return (
                  <li
                    key={bot.id}
                    data-testid={`bot-${bot.id}`}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/55 p-4 transition hover:border-cyan-400/40"
                  >
                    <div className="flex items-center gap-3">
                      {bot.avatar_url ? (
                        <img
                          src={bot.avatar_url}
                          alt={bot.name}
                          className="size-10 shrink-0 rounded-xl object-cover ring-1 ring-slate-700"
                        />
                      ) : (
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-indigo-400/35 bg-indigo-500/15 font-mono text-xs font-semibold text-cyan-200">
                          {initial(bot.name)}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-100">{bot.name}</span>
                          <span
                            className={
                              bot.enabled
                                ? 'shrink-0 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300'
                                : 'shrink-0 rounded-md border border-slate-700 bg-slate-800/60 px-2 py-0.5 font-mono text-[10px] text-slate-400'
                            }
                          >
                            {bot.enabled ? '已启用' : '已停用'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                          {[bot.provider, bot.model].filter(Boolean).join(' · ') || '未配置模型'}
                        </p>
                        {badges.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {badges.map((badge) => (
                              <span
                                key={badge}
                                className="rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300"
                              >
                                {badge}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(bot.id)}
                              className="shrink-0 rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                            >
                              确认删除
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingId(null)}
                              className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-slate-500"
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => navigate(`/bots/${bot.id}/edit`)}
                              className="shrink-0 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-cyan-400/60 hover:text-cyan-200"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmingId(bot.id)}
                              className="shrink-0 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] text-red-300 transition hover:border-red-500/70 disabled:opacity-50"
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
    </div>
  );
}
