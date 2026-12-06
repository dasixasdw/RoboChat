import type { UsageSummaryOut } from '@robochat/api-client';
import { useEffect, useState } from 'react';

import { apiClient } from '../auth/api';

function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.trunc(value));
}

function periodLabel(start: string, end: string): string {
  const startDate = new Date(start);
  const endDate = new Date(end);
  const month = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, '0')}`;
  // 周期是半开区间 [start, end)，end 是下月 1 日
  return `${month}（至 ${endDate.toISOString().slice(0, 10)} 前）`;
}

/**
 * 用量与配额（M3-USAGE-3）：本自然月 AI token 用量、剩余额度与按 Bot 明细。
 *
 * 数据来自 `GET /api/v1/usage/summary`；计量本身由服务端在 AI 调用结束时写入，
 * 客户端只读，无法伪造。
 */
export function UsageSettings() {
  const [summary, setSummary] = useState<UsageSummaryOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiClient
      .getUsageSummary()
      .then((next) => {
        if (!cancelled) {
          setSummary(next);
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) setError('用量加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const quota = summary?.quota_tokens ?? 0;
  const used = summary?.used_tokens ?? 0;
  const unlimited = summary !== null && quota === 0;
  const percent = unlimited || quota <= 0 ? 0 : Math.min(100, (used / quota) * 100);

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-200">用量与配额</h2>

      {loading && summary === null ? (
        <p className="mt-2 text-xs text-slate-500">加载中…</p>
      ) : null}

      {error !== null ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}

      {summary !== null ? (
        <div className="mt-3 space-y-2 text-xs text-slate-400">
          <p className="text-slate-500">
            计费周期：{periodLabel(summary.period_start, summary.period_end)}
          </p>

          {unlimited ? (
            <p>
              本月已用 <span className="tabular-nums text-slate-200">{formatTokens(used)}</span> tokens
              <span className="ml-2 text-slate-500">（未设置配额上限）</span>
            </p>
          ) : (
            <>
              <p>
                本月已用 <span className="tabular-nums text-slate-200">{formatTokens(used)}</span>
                <span className="text-slate-500"> / {formatTokens(quota)} tokens</span>
                <span className="ml-2 text-slate-500">
                  剩余 {formatTokens(summary.remaining_tokens)}
                </span>
              </p>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
                role="progressbar"
                aria-label="本月 token 用量"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(percent)}
              >
                <div
                  className={`h-full rounded-full transition-all ${
                    percent >= 90 ? 'bg-red-400' : percent >= 70 ? 'bg-amber-400' : 'bg-indigo-400'
                  }`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </>
          )}

          {(summary.by_bot ?? []).length > 0 ? (
            <ul className="mt-2 space-y-1">
              {(summary.by_bot ?? []).map((item) => (
                <li key={item.bot_id ?? 'non-bot'} className="flex items-center justify-between">
                  <span className="truncate text-slate-500">
                    {item.bot_id == null ? '非 Bot 调用' : `Bot ${item.bot_id.slice(0, 8)}…`}
                  </span>
                  <span className="tabular-nums text-slate-300">{formatTokens(item.tokens)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-500">本月还没有 AI 调用记录。</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
