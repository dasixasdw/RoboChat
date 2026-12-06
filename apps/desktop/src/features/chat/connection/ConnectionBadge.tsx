export type ConnectionStatus = 'online' | 'offline' | 'reconnecting';

export interface ConnectionBadgeProps {
  status: ConnectionStatus;
  /** 最近一次心跳 RTT（毫秒）；null/undefined 表示还没测到（M1-UI 网络延迟监测）。 */
  rttMs?: number | null;
}

const STATUS_META: Record<
  ConnectionStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  online: { label: '在线', dotClass: 'bg-emerald-400', textClass: 'text-emerald-300' },
  offline: { label: '离线', dotClass: 'bg-slate-500', textClass: 'text-slate-400' },
  reconnecting: { label: '重连中', dotClass: 'bg-amber-400 animate-pulse', textClass: 'text-amber-300' },
};

/** 延迟配色：<100ms 绿、<300ms 琥珀、≥300ms 红。 */
function rttClass(rttMs: number): string {
  if (rttMs < 100) return 'text-emerald-300';
  if (rttMs < 300) return 'text-amber-300';
  return 'text-red-300';
}

/**
 * 连接状态徽标（含网络延迟）。
 * 只负责展示，不读取网络状态、不调用 API、不触发重连；
 * 状态与 RTT 由父组件通过 Props 注入（未注入时不渲染延迟）。
 */
export function ConnectionBadge({ status, rttMs }: ConnectionBadgeProps) {
  const meta = STATUS_META[status];
  const rtt = status === 'online' && typeof rttMs === 'number' ? Math.round(rttMs) : null;
  const label = rtt === null ? meta.label : `${meta.label} · ${rtt}ms`;
  const textClass = rtt === null ? meta.textClass : rttClass(rtt);
  const ariaLabel =
    rtt === null ? `连接状态：${meta.label}` : `连接状态：${meta.label}，延迟 ${rtt} 毫秒`;

  return (
    <span
      role="status"
      aria-label={ariaLabel}
      title={rtt === null ? undefined : `当前网络延迟约 ${rtt} ms（心跳往返）`}
      className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-900/75 px-2.5 py-1 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <span
        aria-hidden="true"
        className={`qlf-signal qlf-signal--${status} ${status === 'online' ? 'qlf-signal-live' : ''}`}
      >
        <span className={`h-[4px] w-[1.5px] ${meta.dotClass}`} />
        <span className={`h-[7px] w-[2px] ${meta.dotClass}`} />
        <span className={`h-[10px] w-[2px] ${status === 'offline' ? 'bg-slate-700' : meta.dotClass}`} />
        <span className={`h-[12px] w-[2.5px] ${status === 'online' ? meta.dotClass : 'bg-slate-700'}`} />
      </span>
      <span className={`${textClass} font-mono text-[11px] font-medium tabular-nums`}>{label}</span>
    </span>
  );
}
