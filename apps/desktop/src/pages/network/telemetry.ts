import type { NetworkConnectionOut } from '@robochat/api-client';

/** 最近活动在该窗口内视为「活跃」连接（毫秒）。 */
export const ACTIVE_WINDOW_MS = 30_000;

export type IpScope = 'loopback' | 'private' | 'public' | 'unknown';

export interface TelemetrySample {
  ts: number;
  rttMs: number | null;
  inRate: number;
  outRate: number;
  activeConnections: number;
}

export type SelectedNode =
  | { kind: 'server' }
  | { kind: 'host'; peerIp: string }
  | { kind: 'transport'; protocol: 'tcp' | 'ws' }
  | { kind: 'peer'; userId: string };

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${seconds} 秒`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRate(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '0.0 /s';
  if (value >= 100) return `${Math.round(value)} /s`;
  return `${value.toFixed(1)} /s`;
}

export function formatRelative(iso: string | null | undefined, now: number): string {
  if (!iso) return '—';
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '—';
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 5) return '刚刚';
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  return `${Math.floor(seconds / 3600)} 小时前`;
}

export function isConnectionActive(connection: NetworkConnectionOut, now: number): boolean {
  if (typeof connection.idle_seconds === 'number') {
    return connection.idle_seconds <= ACTIVE_WINDOW_MS / 1000;
  }
  const lastSeen = Date.parse(connection.last_seen_at);
  return !Number.isNaN(lastSeen) && now - lastSeen <= ACTIVE_WINDOW_MS;
}

export function ipScopeLabel(scope: string | null | undefined): string {
  switch (scope) {
    case 'loopback':
      return '本机';
    case 'private':
      return '内网';
    case 'public':
      return '公网';
    default:
      return '未知';
  }
}

export function rttQuality(rttMs: number | null): { label: string; colorClass: string } {
  if (rttMs === null) {
    return { label: '待测', colorClass: 'text-slate-400 border-slate-600/35 bg-slate-800/50' };
  }
  if (rttMs < 50) {
    return { label: '极佳', colorClass: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/12' };
  }
  if (rttMs < 150) {
    return { label: '良好', colorClass: 'text-sky-300 border-sky-400/35 bg-sky-500/12' };
  }
  return { label: '偏高', colorClass: 'text-amber-300 border-amber-400/35 bg-amber-500/12' };
}
