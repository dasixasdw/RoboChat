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
  online: {
    label: '在线',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]',
    textClass: 'text-emerald-300',
  },
  offline: {
    label: '离线',
    dotClass: 'bg-slate-500',
    textClass: 'text-slate-400',
  },
  reconnecting: {
    label: '重连中',
    dotClass: 'bg-amber-400 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.8)]',
    textClass: 'text-amber-300',
  },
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
      className="rc-pill shrink-0 py-1 pr-3 pl-2.5 text-xs"
    >
      <span
        aria-hidden="true"
        className={`inline-block size-2 rounded-full ${meta.dotClass}`}
      />
      <span className={`${textClass} font-mono text-[11px] font-medium tabular-nums`}>{label}</span>
    </span>
  );
}
