import type { NetworkOverviewOut } from '@robochat/api-client';

import { formatBytes, formatRate, rttQuality, type TelemetrySample } from './telemetry';

interface SparklineProps {
  values: number[];
  maxVal?: number;
  stroke: string;
  fillId: string;
}

const CHART_W = 320;
const CHART_H = 74;

function buildPoints(values: number[], maxScale: number): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    const y = CHART_H - Math.max(4, (values[0]! / maxScale) * (CHART_H - 12));
    return `0,${y.toFixed(1)} ${CHART_W},${y.toFixed(1)}`;
  }
  const stepX = CHART_W / (values.length - 1);
  return values
    .map((val, idx) => {
      const x = idx * stepX;
      const ratio = Math.max(0, Math.min(1, val / maxScale));
      const y = CHART_H - 6 - ratio * (CHART_H - 14);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function AreaSparkline({ values, maxVal, stroke, fillId }: SparklineProps) {
  const peak = Math.max(maxVal ?? 1, ...values, 1);
  const points = buildPoints(values, peak);
  const areaPoints = points.length > 0 ? `0,${CHART_H} ${points} ${CHART_W},${CHART_H}` : '';

  return (
    <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="h-[74px] w-full overflow-visible">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <line x1="0" y1={CHART_H - 6} x2={CHART_W} y2={CHART_H - 6} stroke="#334155" strokeOpacity="0.35" />
      <line
        x1="0"
        y1={CHART_H / 2}
        x2={CHART_W}
        y2={CHART_H / 2}
        stroke="#334155"
        strokeOpacity="0.22"
        strokeDasharray="3 4"
      />
      {areaPoints.length > 0 ? <polygon points={areaPoints} fill={`url(#${fillId})`} /> : null}
      {points.length > 0 ? (
        <polyline
          points={points}
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}

export interface TelemetryChartsProps {
  history: readonly TelemetrySample[];
  currentRttMs: number | null;
  overview: NetworkOverviewOut;
}

/** 实时遥测双图：客户端 RTT 延迟趋势 + 服务端入/出事件吞吐速率与累计流量。 */
export function TelemetryCharts({ history, currentRttMs, overview }: TelemetryChartsProps) {
  const rttSamples = history
    .map((item) => item.rttMs)
    .filter((v): v is number => v !== null && v >= 0);
  const avgRtt =
    rttSamples.length > 0
      ? Math.round(rttSamples.reduce((acc, v) => acc + v, 0) / rttSamples.length)
      : null;
  const maxRtt = rttSamples.length > 0 ? Math.max(...rttSamples) : null;
  const quality = rttQuality(currentRttMs);

  const inRates = history.map((item) => item.inRate);
  const outRates = history.map((item) => item.outRate);
  const peakRate = Math.max(1, ...inRates, ...outRates);
  const inPoints = buildPoints(inRates, peakRate);
  const outPoints = buildPoints(outRates, peakRate);

  return (
    <section className="grid gap-4 lg:grid-cols-2">
      {/* 1. RTT 延迟趋势 */}
      <div className="rc-card rounded-3xl p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">链路延迟趋势（RTT）</h2>
              <span className={`rc-pill text-[10px] ${quality.colorClass}`}>{quality.label}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              客户端心跳往返延迟（最近 {Math.max(1, history.length)} 次采样）
            </p>
          </div>
          <div className="text-right font-mono tabular-nums">
            <p className="text-lg font-semibold text-sky-300">
              {currentRttMs !== null ? `${currentRttMs} ms` : '—'}
            </p>
            <p className="text-[10px] text-slate-400">
              均值 {avgRtt !== null ? `${avgRtt}ms` : '—'} · 峰值 {maxRtt !== null ? `${maxRtt}ms` : '—'}
            </p>
          </div>
        </div>
        {rttSamples.length === 0 ? (
          <div className="grid h-[74px] place-items-center rounded-xl border border-dashed border-slate-700/60 text-xs text-slate-500">
            等待下一次心跳采样…
          </div>
        ) : (
          <AreaSparkline values={rttSamples} maxVal={Math.max(60, ...rttSamples)} stroke="#38bdf8" fillId="rtt-area-fill" />
        )}
      </div>

      {/* 2. 事件吞吐速率与累计字节 */}
      <div className="rc-card rounded-3xl p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-100">实时事件吞吐速率</h2>
              <span className="rc-pill font-mono text-[10px] text-indigo-200">10s 滑窗</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              累计流量：入 {formatBytes(overview.total_bytes_in)} · 出 {formatBytes(overview.total_bytes_out)}
            </p>
          </div>
          <div className="text-right font-mono tabular-nums">
            <p className="text-xs text-sky-300">入站 {formatRate(overview.events_in_per_sec)}</p>
            <p className="text-xs text-violet-300">出站 {formatRate(overview.events_out_per_sec)}</p>
          </div>
        </div>

        <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="h-[74px] w-full overflow-visible">
          <line x1="0" y1={CHART_H - 6} x2={CHART_W} y2={CHART_H - 6} stroke="#334155" strokeOpacity="0.35" />
          <line
            x1="0"
            y1={CHART_H / 2}
            x2={CHART_W}
            y2={CHART_H / 2}
            stroke="#334155"
            strokeOpacity="0.22"
            strokeDasharray="3 4"
          />
          {inPoints.length > 0 ? (
            <polyline
              points={inPoints}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {outPoints.length > 0 ? (
            <polyline
              points={outPoints}
              fill="none"
              stroke="#a78bfa"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="4 3"
            />
          ) : null}
        </svg>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 bg-sky-400" /> 入站 events/s
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 border-b border-dashed border-violet-400" /> 出站 events/s
          </span>
        </div>
      </div>
    </section>
  );
}
