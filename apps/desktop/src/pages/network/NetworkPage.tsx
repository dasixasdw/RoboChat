import type { NetworkConnectionOut, NetworkHostOut, NetworkOverviewOut } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';

/** 自动刷新间隔（毫秒）。 */
const DEFAULT_REFRESH_MS = 2000;
/** 最近活动在该窗口内视为「活跃」连接（毫秒）。 */
const ACTIVE_WINDOW_MS = 30_000;

export interface NetworkPageProps {
  /** 测试注入：默认走真实 API。 */
  loadOverview?: () => Promise<NetworkOverviewOut>;
  refreshMs?: number;
}

type LoadStatus = 'loading' | 'ready' | 'error';

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${seconds} 秒`;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelative(iso: string, now: number): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return '—';
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 5) return '刚刚';
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  return `${Math.floor(seconds / 3600)} 小时前`;
}

function isActive(connection: NetworkConnectionOut, now: number): boolean {
  const lastSeen = Date.parse(connection.last_seen_at);
  return !Number.isNaN(lastSeen) && now - lastSeen <= ACTIVE_WINDOW_MS;
}

interface HostNode {
  host: NetworkHostOut;
  x: number;
  y: number;
}

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 380;
const CENTER = { x: VIEW_WIDTH / 2, y: VIEW_HEIGHT / 2 + 6 };
const RADIUS_X = 250;
const RADIUS_Y = 130;

function layoutHosts(hosts: NetworkHostOut[]): HostNode[] {
  const count = hosts.length;
  return hosts.map((host, index) => {
    const angle = count === 1 ? -Math.PI / 2 : (index / count) * Math.PI * 2 - Math.PI / 2;
    return {
      host,
      x: CENTER.x + Math.cos(angle) * RADIUS_X,
      y: CENTER.y + Math.sin(angle) * RADIUS_Y,
    };
  });
}

/**
 * 网络拓扑视图（M4-VIZ）：把服务端进程内的实时连接画成「主机 → 服务器」拓扑，
 * 同时展示每个服务端节点的监听/运行状况与逐连接明细。
 *
 * 数据来自 `GET /api/v1/network/overview`，每 2 秒轮询一次。
 */
export function NetworkPage({
  loadOverview,
  refreshMs = DEFAULT_REFRESH_MS,
}: NetworkPageProps = {}) {
  const doLoad = useMemo(
    () => loadOverview ?? (() => apiClient.getNetworkOverview()),
    [loadOverview],
  );
  const [overview, setOverview] = useState<NetworkOverviewOut | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seqRef = useRef(0);

  const refresh = useCallback(async () => {
    const seq = (seqRef.current += 1);
    try {
      const data = await doLoad();
      if (seq !== seqRef.current) return;
      setOverview(data);
      setStatus('ready');
      setError(null);
      setNow(Date.now());
    } catch (cause) {
      if (seq !== seqRef.current) return;
      setError(cause instanceof Error ? cause.message : '网络拓扑加载失败');
      setStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
    }
  }, [doLoad]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [refresh, refreshMs]);

  const hosts = useMemo(() => overview?.hosts ?? [], [overview]);
  const nodes = useMemo(() => layoutHosts(hosts), [hosts]);
  const connections = useMemo(() => overview?.connections ?? [], [overview]);
  const activeHosts = useMemo(
    () =>
      new Set(
        connections
          .filter((connection) => isActive(connection, now))
          .map((connection) => connection.peer_ip ?? 'unknown'),
      ),
    [connections, now],
  );

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto app-background">
      <header className="qlf-topbar sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="qlf-tag text-cyan-300">SEC-05 // TELEMETRY</span>
            <h1 className="text-base font-semibold text-slate-100">网络拓扑 · 主机与服务器连接</h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            实时展示服务端节点、客户端主机与两者之间的 TCP / WebSocket 连接（每{' '}
            {Math.round(refreshMs / 1000)} 秒刷新）
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
              status === 'error'
                ? 'border-red-500/35 bg-red-500/15 text-red-300'
                : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {status === 'error' ? '连接异常' : '实时'}
          </span>
          <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => void refresh()}>
            刷新
          </Button>
          <Link to="/chat" className="text-xs text-cyan-300 transition hover:text-cyan-200">
            返回聊天
          </Link>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-6">
        {error !== null ? (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            刷新失败：{error}
            {overview !== null ? '（展示的是最近一次成功的数据）' : null}
          </div>
        ) : null}

        {overview === null ? (
          <div className="rc-card rounded-2xl p-10 text-center text-sm text-slate-400">
            {status === 'error' ? '无法加载网络拓扑' : '正在加载网络拓扑…'}
          </div>
        ) : (
          <>
            <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <ServerCard overview={overview} />
              <StatCard label="活动连接" value={String(overview.total_connections)} hint={`${overview.ws_connections} WS · ${overview.tcp_connections} TCP`} />
              <StatCard label="客户端主机" value={String(overview.total_hosts)} hint="按对端 IP 聚合" />
              <StatCard label="在线用户" value={String(overview.total_users)} hint="独立账号数" />
            </section>

            <section className="rc-card qlf-corners qlf-grid-surface relative overflow-hidden rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="qlf-tag text-indigo-300">FIELD MAP</span>
                  <h2 className="text-sm font-medium text-slate-100">拓扑视图</h2>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
                  <Legend colorClass="bg-emerald-400" label="活跃" />
                  <Legend colorClass="bg-amber-400" label="空闲" />
                  <span>实线 TCP · 虚线 WS</span>
                </div>
              </div>
              <TopologySvg overview={overview} nodes={nodes} activeHosts={activeHosts} />
            </section>

            <section className="rc-card overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="qlf-tag text-cyan-300">LINKS</span>
                  <h2 className="text-sm font-medium text-slate-100">连接明细</h2>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-slate-400">
                  {connections.length} 条
                </span>
              </div>
              {connections.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-slate-400">
                  当前没有实时连接。启动一个或多个客户端（浏览器标签 / 桌面端）后即可在这里看到
                  「主机 → 服务器」的连接。
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950/50 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">用户</th>
                        <th className="px-4 py-2.5 font-medium">传输</th>
                        <th className="px-4 py-2.5 font-medium">对端主机</th>
                        <th className="px-4 py-2.5 font-medium">连接时间</th>
                        <th className="px-4 py-2.5 font-medium">最近活动</th>
                        <th className="px-4 py-2.5 font-medium">事件（入/出）</th>
                        <th className="px-4 py-2.5 font-medium">字节（入/出）</th>
                      </tr>
                    </thead>
                    <tbody>
                      {connections.map((connection) => (
                        <tr
                          key={connection.connection_id}
                          data-testid={`connection-${connection.connection_id}`}
                          className="border-t border-slate-800/60 transition hover:bg-slate-800/35"
                        >
                          <td className="px-4 py-2.5 font-medium text-slate-200">
                            {connection.display_name ?? connection.user_id.slice(0, 8)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="qlf-tag text-cyan-300 uppercase">{connection.transport}</span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-300">
                            {connection.peer_ip ?? 'unknown'}
                            {connection.peer_port !== null ? `:${connection.peer_port}` : ''}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                            {new Date(connection.connected_at).toLocaleTimeString()}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {formatRelative(connection.last_seen_at, now)}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">
                            {connection.events_in} / {connection.events_out}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">
                            {formatBytes(connection.bytes_in)} / {formatBytes(connection.bytes_out)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rc-card rounded-2xl p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] opacity-60">{hint}</p>
    </div>
  );
}

function ServerCard({ overview }: { overview: NetworkOverviewOut }) {
  const server = overview.server;
  const tcpEndpoint = server.tcp_host
    ? `${server.tcp_host}:${server.tcp_port}`
    : `:${server.tcp_port}`;
  return (
    <div className="rc-card qlf-corners rounded-2xl border-cyan-400/35 p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-300/90">服务器节点</p>
      <p className="mt-1 text-sm font-semibold text-slate-100">{server.name}</p>
      <dl className="mt-2.5 space-y-1 text-[11px] text-slate-300">
        <div className="flex justify-between">
          <dt className="text-slate-400">版本</dt>
          <dd className="font-mono">v{server.version}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">运行时长</dt>
          <dd className="font-mono tabular-nums">{formatDuration(server.uptime_seconds)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">TCP 监听</dt>
          <dd className="font-mono">
            {server.tcp_enabled ? tcpEndpoint : '未启用'}
            {server.tcp_enabled && server.tcp_tls ? ' · TLS' : ''}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">HTTP 端口</dt>
          <dd className="font-mono">{server.http_port ?? '—'}</dd>
        </div>
      </dl>
    </div>
  );
}

function Legend({ colorClass, label }: { colorClass: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`size-1.5 rounded-full ${colorClass}`} />
      {label}
    </span>
  );
}

function TopologySvg({
  overview,
  nodes,
  activeHosts,
}: {
  overview: NetworkOverviewOut;
  nodes: HostNode[];
  activeHosts: Set<string>;
}) {
  return (
    <svg
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label="主机与服务器连接拓扑"
      className="h-auto w-full"
    >
      <defs>
        <linearGradient id="network-server-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#1e1b4b" stopOpacity="0.95" />
        </linearGradient>
      </defs>

      {nodes.map(({ host, x, y }) => {
        const active = activeHosts.has(host.peer_ip);
        const transports = host.transports.join(' / ').toUpperCase();
        return (
          <g key={host.peer_ip}>
            <line
              x1={x}
              y1={y}
              x2={CENTER.x}
              y2={CENTER.y}
              stroke={active ? '#34d399' : '#f59e0b'}
              strokeWidth={Math.min(4, 1 + host.connections)}
              strokeOpacity={active ? 0.9 : 0.55}
              strokeDasharray={host.transports.includes('ws') ? '6 4' : undefined}
            />
            <circle cx={x} cy={y} r={26} fill="#0f172a" stroke={active ? '#34d399' : '#f59e0b'} strokeWidth={2} />
            <text x={x} y={y + 4} textAnchor="middle" fontSize="11" fill="#e2e8f0">
              {host.connections}
            </text>
            <text x={x} y={y + 44} textAnchor="middle" fontSize="11" fill="#94a3b8">
              {host.peer_ip}
            </text>
            <text x={x} y={y + 58} textAnchor="middle" fontSize="9" fill="#64748b">
              {transports} · {host.connections} 连接
            </text>
          </g>
        );
      })}

      <rect
        x={CENTER.x - 110}
        y={CENTER.y - 42}
        width={220}
        height={84}
        rx={14}
        fill="url(#network-server-fill)"
        stroke="#818cf8"
        strokeWidth={1.5}
      />
      <text x={CENTER.x} y={CENTER.y - 12} textAnchor="middle" fontSize="13" fontWeight="600" fill="#e0e7ff">
        {overview.server.name}
      </text>
      <text x={CENTER.x} y={CENTER.y + 8} textAnchor="middle" fontSize="10" fill="#c7d2fe">
        TCP {overview.server.tcp_enabled ? overview.server.tcp_port : '—'} · HTTP API
      </text>
      <text x={CENTER.x} y={CENTER.y + 26} textAnchor="middle" fontSize="10" fill="#a5b4fc">
        在线 {overview.total_connections} 连接 / {overview.total_hosts} 主机
      </text>
    </svg>
  );
}
