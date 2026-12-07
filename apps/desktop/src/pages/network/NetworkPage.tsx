import type { NetworkConnectionOut, NetworkOverviewOut } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import { useRuntimeStore } from '../../features/chat/connection/runtimeManager';
import { usePresenceStore } from '../../features/chat/presence/presenceStore';
import { TelemetryCharts } from './TelemetryCharts';
import { TopologyCanvas } from './TopologyCanvas';
import {
  formatBytes,
  formatDuration,
  formatRate,
  formatRelative,
  ipScopeLabel,
  isConnectionActive,
  type SelectedNode,
  type TelemetrySample,
} from './telemetry';

/** 默认自动刷新间隔（毫秒）。 */
const DEFAULT_REFRESH_MS = 2000;
const REFRESH_PRESETS = [2000, 5000, 10000] as const;
const MAX_HISTORY_SAMPLES = 30;

export interface NetworkPageProps {
  /** 测试注入：默认走真实 API。 */
  loadOverview?: () => Promise<NetworkOverviewOut>;
  refreshMs?: number;
}

type LoadStatus = 'loading' | 'ready' | 'error';
type ProtocolFilter = 'all' | 'tcp' | 'ws';
type ActivityFilter = 'all' | 'active' | 'idle';

/**
 * 精细化网络拓扑与实时遥测页面（M4-VIZ 升级版）：
 * - 四层交互式拓扑（客户端主机 → 加密传输通道 → 核心服务端 → 已通讯联系人）；
 * - 右侧节点检查器联动 + 实时 RTT 延迟曲线与入/出事件速率趋势；
 * - 连接明细支持协议、活跃状态、选中主机与关键字多维筛选，以及刷新频率/暂停控制。
 */
export function NetworkPage({
  loadOverview,
  refreshMs = DEFAULT_REFRESH_MS,
}: NetworkPageProps = {}) {
  const doLoad = useMemo(
    () => loadOverview ?? (() => apiClient.getNetworkOverview()),
    [loadOverview],
  );
  const runtimeRttMs = useRuntimeStore((state) => state.rttMs);
  const peers = usePresenceStore((state) => state.peers);
  const refreshPeers = usePresenceStore((state) => state.refreshPeers);

  const [overview, setOverview] = useState<NetworkOverviewOut | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [intervalMs, setIntervalMs] = useState<number>(refreshMs);
  const [paused, setPaused] = useState(false);
  const [history, setHistory] = useState<TelemetrySample[]>([]);

  const [selectedNode, setSelectedNode] = useState<SelectedNode>({ kind: 'server' });
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>('all');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const seqRef = useRef(0);
  const rttRef = useRef<number | null>(runtimeRttMs);
  rttRef.current = runtimeRttMs;

  const refresh = useCallback(async () => {
    const seq = (seqRef.current += 1);
    try {
      const data = await doLoad();
      if (seq !== seqRef.current) return;
      const sampleTime = Date.now();
      setOverview(data);
      setStatus('ready');
      setError(null);
      setNow(sampleTime);
      setHistory((prev) => [
        ...prev.slice(-(MAX_HISTORY_SAMPLES - 1)),
        {
          ts: sampleTime,
          rttMs: rttRef.current,
          inRate: data.events_in_per_sec ?? 0,
          outRate: data.events_out_per_sec ?? 0,
          activeConnections: data.active_connections ?? data.total_connections,
        },
      ]);
    } catch (cause) {
      if (seq !== seqRef.current) return;
      setError(cause instanceof Error ? cause.message : '网络拓扑加载失败');
      setStatus((previous) => (previous === 'ready' ? 'ready' : 'error'));
    }
  }, [doLoad]);

  useEffect(() => {
    void refresh();
    void refreshPeers();
  }, [refresh, refreshPeers]);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      void refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [refresh, intervalMs, paused]);

  const connections = useMemo(() => overview?.connections ?? [], [overview]);
  const activeHosts = useMemo(
    () =>
      new Set(
        connections
          .filter((connection) => isConnectionActive(connection, now))
          .map((connection) => connection.peer_ip ?? 'unknown'),
      ),
    [connections, now],
  );

  // 点击拓扑节点时联动更新协议筛选
  const handleSelectNode = useCallback((node: SelectedNode) => {
    setSelectedNode(node);
    if (node.kind === 'transport') {
      setProtocolFilter(node.protocol);
    } else if (node.kind === 'server') {
      setProtocolFilter('all');
    }
  }, []);

  const filteredConnections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return connections.filter((conn) => {
      if (selectedNode.kind === 'host' && (conn.peer_ip ?? 'unknown') !== selectedNode.peerIp) {
        return false;
      }
      if (protocolFilter !== 'all' && conn.transport !== protocolFilter) {
        return false;
      }
      if (activityFilter !== 'all') {
        const active = isConnectionActive(conn, now);
        if (activityFilter === 'active' && !active) return false;
        if (activityFilter === 'idle' && active) return false;
      }
      if (q.length > 0) {
        const haystack = [
          conn.display_name ?? '',
          conn.user_id,
          conn.peer_ip ?? '',
          conn.connection_id,
          conn.transport,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [connections, selectedNode, protocolFilter, activityFilter, searchQuery, now]);

  const onlinePeerCount = useMemo(() => peers.filter((p) => p.online).length, [peers]);
  const activeCount = overview?.active_connections ?? connections.filter((c) => isConnectionActive(c, now)).length;
  const idleCount = overview?.idle_connections ?? Math.max(0, connections.length - activeCount);

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-semibold text-slate-100">网络拓扑 · 主机与服务器连接</h1>
            <span className="rc-pill text-[10px] text-sky-300">实时遥测</span>
            {overview !== null ? (
              <span className="rc-pill text-[10px] text-indigo-200">
                {overview.viewer_scope === 'self' ? '隐私隔离视角' : '全站管理员视角'}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            分层展示客户端主机、加密传输通道、核心服务端与已通讯联系人状态（
            {paused ? '已暂停自动刷新' : `每 ${Math.round(intervalMs / 1000)} 秒刷新`}）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rc-pill font-mono text-[11px] ${
              status === 'error'
                ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                : paused
                ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {status === 'error' ? '连接异常' : paused ? '已暂停' : '实时'}
          </span>

          <div
            role="group"
            aria-label="刷新频率"
            className="flex items-center rounded-xl border border-slate-500/20 bg-slate-950/45 p-0.5 font-mono text-[10px]"
          >
            {REFRESH_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setIntervalMs(preset);
                  setPaused(false);
                }}
                className={`rounded-lg px-2 py-1 transition ${
                  !paused && intervalMs === preset
                    ? 'bg-sky-500/25 text-sky-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {preset / 1000}s
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            className="px-2.5 py-1.5 text-xs"
            onClick={() => setPaused((prev) => !prev)}
          >
            {paused ? '继续' : '暂停'}
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            onClick={() => {
              void refresh();
              void refreshPeers();
            }}
          >
            刷新
          </Button>
          <Link
            to="/chat"
            className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200"
          >
            返回聊天
          </Link>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-6">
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
            {/* 顶部四宫格核心指标 */}
            <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <ServerCard overview={overview} />
              <StatCard
                label="活动连接"
                value={String(overview.total_connections)}
                hint={`${overview.ws_connections} WS · ${overview.tcp_connections} TCP`}
                extra={`${activeCount} 活跃 · ${idleCount} 空闲`}
              />
              <StatCard
                label="实时吞吐"
                value={`${formatRate((overview.events_in_per_sec ?? 0) + (overview.events_out_per_sec ?? 0))}`}
                hint={`入 ${formatRate(overview.events_in_per_sec)} · 出 ${formatRate(overview.events_out_per_sec)}`}
                extra={`流量 ${formatBytes(overview.total_bytes_in)} / ${formatBytes(overview.total_bytes_out)}`}
              />
              <StatCard
                label="在线用户与联系人"
                value={String(overview.total_users)}
                hint={`通讯联系人在线 ${onlinePeerCount} / ${peers.length}`}
                extra={runtimeRttMs !== null ? `本机 RTT ${runtimeRttMs} ms` : '等待心跳延迟采样'}
              />
            </section>

            {/* 分层交互拓扑图 + 右侧节点检查器 */}
            <section className="grid gap-4 xl:grid-cols-12">
              <div className="rc-card relative overflow-hidden rounded-3xl p-5 xl:col-span-8">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-100">分层拓扑视图</h2>
                    <span className="rc-pill text-[10px] text-indigo-200">点击节点查看详情</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
                    <Legend colorClass="bg-emerald-400" label="活跃" />
                    <Legend colorClass="bg-amber-400" label="空闲" />
                    <Legend colorClass="bg-violet-400" label="联系人" />
                    <span>实线 TCP · 虚线 WS</span>
                  </div>
                </div>
                <TopologyCanvas
                  overview={overview}
                  activeHosts={activeHosts}
                  peers={peers}
                  rttMs={runtimeRttMs}
                  selectedNode={selectedNode}
                  onSelectNode={handleSelectNode}
                />
              </div>

              <NodeInspector
                overview={overview}
                selectedNode={selectedNode}
                connections={connections}
                peers={peers}
                now={now}
                onReset={() => {
                  setSelectedNode({ kind: 'server' });
                  setProtocolFilter('all');
                }}
              />
            </section>

            {/* 实时遥测曲线 */}
            <TelemetryCharts history={history} currentRttMs={runtimeRttMs} overview={overview} />

            {/* 可筛选连接明细表 */}
            <section className="rc-card overflow-hidden rounded-3xl">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-500/15 px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-100">连接明细</h2>
                  <span className="rc-pill font-mono text-[10px] tabular-nums text-slate-300">
                    {filteredConnections.length} / {connections.length} 条
                  </span>
                  {selectedNode.kind === 'host' ? (
                    <button
                      type="button"
                      onClick={() => setSelectedNode({ kind: 'server' })}
                      className="rc-pill border-sky-400/40 bg-sky-500/15 font-mono text-[10px] text-sky-200 transition hover:bg-sky-500/25"
                    >
                      主机：{selectedNode.peerIp} ✕
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="传输协议筛选"
                    className="flex items-center rounded-xl border border-slate-500/20 bg-slate-950/45 p-0.5 text-[11px]"
                  >
                    {(['all', 'tcp', 'ws'] as ProtocolFilter[]).map((proto) => (
                      <button
                        key={proto}
                        type="button"
                        onClick={() => setProtocolFilter(proto)}
                        className={`rounded-lg px-2.5 py-1 font-mono uppercase transition ${
                          protocolFilter === proto
                            ? 'bg-indigo-500/30 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {proto === 'all' ? '全部' : proto}
                      </button>
                    ))}
                  </div>

                  <div
                    role="group"
                    aria-label="活跃状态筛选"
                    className="flex items-center rounded-xl border border-slate-500/20 bg-slate-950/45 p-0.5 text-[11px]"
                  >
                    {(
                      [
                        ['all', '全部状态'],
                        ['active', '活跃'],
                        ['idle', '空闲'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setActivityFilter(value)}
                        className={`rounded-lg px-2.5 py-1 transition ${
                          activityFilter === value
                            ? 'bg-emerald-500/25 text-emerald-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="搜索用户、IP…"
                    aria-label="筛选连接"
                    className="rc-input w-44 rounded-xl px-3 py-1 text-xs placeholder:text-slate-400/80"
                  />
                </div>
              </div>

              {connections.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-slate-400">
                  当前没有实时连接。启动一个或多个客户端（浏览器标签 / 桌面端）后即可在这里看到
                  「主机 → 服务器」的连接。
                </p>
              ) : filteredConnections.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-400">
                  当前筛选条件下无匹配连接。
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNode({ kind: 'server' });
                      setProtocolFilter('all');
                      setActivityFilter('all');
                      setSearchQuery('');
                    }}
                    className="ml-2 text-sky-300 underline-offset-2 hover:underline"
                  >
                    重置筛选
                  </button>
                </div>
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
                        <th className="px-4 py-2.5 font-medium">事件（入/出 · 速率）</th>
                        <th className="px-4 py-2.5 font-medium">字节（入/出）</th>
                        <th className="px-4 py-2.5 font-medium">队列</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredConnections.map((connection) => {
                        const active = isConnectionActive(connection, now);
                        const queueDepth = connection.queue_depth ?? 0;
                        return (
                          <tr
                            key={connection.connection_id}
                            data-testid={`connection-${connection.connection_id}`}
                            onClick={() =>
                              setSelectedNode({
                                kind: 'host',
                                peerIp: connection.peer_ip ?? 'unknown',
                              })
                            }
                            className="cursor-pointer border-t border-slate-800/60 transition hover:bg-slate-800/35"
                          >
                            <td className="px-4 py-2.5 font-medium text-slate-200">
                              <span className="inline-flex items-center gap-2">
                                <span
                                  title={active ? '活跃' : '空闲'}
                                  className={`size-1.5 rounded-full ${
                                    active
                                      ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                                      : 'bg-amber-400'
                                  }`}
                                />
                                {connection.display_name ?? connection.user_id.slice(0, 8)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`rc-pill font-mono text-[10px] uppercase ${
                                  connection.transport === 'tcp'
                                    ? 'border-sky-400/35 text-sky-300'
                                    : 'border-emerald-400/35 text-emerald-300'
                                }`}
                              >
                                {connection.transport}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-300">
                              <span>
                                {connection.peer_ip ?? 'unknown'}
                                {connection.peer_port !== null ? `:${connection.peer_port}` : ''}
                              </span>
                              {connection.ip_scope && connection.ip_scope !== 'unknown' ? (
                                <span className="ml-1.5 rounded bg-slate-800/80 px-1.5 py-0.5 text-[9px] text-slate-400">
                                  {ipScopeLabel(connection.ip_scope)}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                              {new Date(connection.connected_at).toLocaleTimeString()}
                            </td>
                            <td className="px-4 py-2.5 text-slate-400">
                              {formatRelative(connection.last_seen_at, now)}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">
                              <div>
                                {connection.events_in} / {connection.events_out}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {formatRate(connection.events_in_per_sec)} ·{' '}
                                {formatRate(connection.events_out_per_sec)}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">
                              {formatBytes(connection.bytes_in)} / {formatBytes(connection.bytes_out)}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums">
                              <span
                                className={
                                  queueDepth > 3
                                    ? 'text-amber-300'
                                    : queueDepth > 0
                                    ? 'text-sky-300'
                                    : 'text-slate-500'
                                }
                              >
                                {queueDepth}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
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

function NodeInspector({
  overview,
  selectedNode,
  connections,
  peers,
  now,
  onReset,
}: {
  overview: NetworkOverviewOut;
  selectedNode: SelectedNode;
  connections: readonly NetworkConnectionOut[];
  peers: readonly {
    user_id: string;
    username: string;
    display_name: string;
    online: boolean;
    last_seen_at?: string | null;
  }[];
  now: number;
  onReset: () => void;
}) {
  if (selectedNode.kind === 'host') {
    const host = overview.hosts.find((item) => item.peer_ip === selectedNode.peerIp);
    const hostConns = connections.filter((c) => (c.peer_ip ?? 'unknown') === selectedNode.peerIp);
    return (
      <aside
        data-testid="node-inspector"
        className="rc-card flex flex-col justify-between rounded-3xl p-5 xl:col-span-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="rc-pill border-sky-400/35 bg-sky-500/12 text-[10px] text-sky-200">
              主机节点
            </span>
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-slate-400 transition hover:text-sky-300"
            >
              回到总览
            </button>
          </div>
          <h3 className="mt-3 font-mono text-base font-semibold text-slate-100">
            {selectedNode.peerIp}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            区域：{ipScopeLabel(host?.ip_scope)} · {hostConns.length} 条实时连接
          </p>

          <dl className="mt-4 space-y-2 rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-400">传输协议</dt>
              <dd className="font-mono uppercase text-sky-300">
                {host ? host.transports.join(' / ') : '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">事件速率（入/出）</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {formatRate(host?.events_in_per_sec)} / {formatRate(host?.events_out_per_sec)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">累计字节（入/出）</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {formatBytes(host?.bytes_in)} / {formatBytes(host?.bytes_out)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">最近活动</dt>
              <dd className="text-slate-200">{formatRelative(host?.last_seen_at, now)}</dd>
            </div>
          </dl>

          {hostConns.length > 0 ? (
            <div className="mt-4">
              <p className="mb-2 text-[11px] font-medium text-slate-400">该主机上的连接</p>
              <ul className="max-h-32 space-y-1.5 overflow-y-auto">
                {hostConns.map((conn) => (
                  <li
                    key={conn.connection_id}
                    className="flex items-center justify-between rounded-xl border border-slate-500/15 bg-slate-950/35 px-3 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-medium text-slate-200">
                      {conn.display_name ?? conn.user_id.slice(0, 8)}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-sky-300">
                      {conn.transport} · :{conn.peer_port ?? '—'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <p className="mt-4 text-[10px] text-slate-500">下方连接明细已自动按此主机筛选。</p>
      </aside>
    );
  }

  if (selectedNode.kind === 'transport') {
    const isTcp = selectedNode.protocol === 'tcp';
    const protoConns = connections.filter((c) => c.transport === selectedNode.protocol);
    const inRate = protoConns.reduce((sum, c) => sum + (c.events_in_per_sec ?? 0), 0);
    const outRate = protoConns.reduce((sum, c) => sum + (c.events_out_per_sec ?? 0), 0);
    return (
      <aside
        data-testid="node-inspector"
        className="rc-card flex flex-col justify-between rounded-3xl p-5 xl:col-span-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="rc-pill border-sky-400/35 bg-sky-500/12 text-[10px] text-sky-200">
              传输通道
            </span>
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-slate-400 transition hover:text-sky-300"
            >
              清除筛选
            </button>
          </div>
          <h3 className="mt-3 text-base font-semibold text-slate-100">
            {isTcp ? 'TCP 加密长连接通道' : 'WebSocket 实时通道'}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {isTcp
              ? overview.server.tcp_tls
                ? 'TLS 1.3 加密隧道 + 自定义长度前缀帧'
                : '原始 TCP 长度前缀帧'
              : 'HTTPS / WSS 反向代理实时双向通道'}
          </p>
          <dl className="mt-4 space-y-2 rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-400">当前连接数</dt>
              <dd className="font-mono text-slate-100">{protoConns.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">监听端口</dt>
              <dd className="font-mono text-slate-100">
                {isTcp ? overview.server.tcp_port : (overview.server.http_port ?? 443)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">吞吐速率（入/出）</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {formatRate(inRate)} / {formatRate(outRate)}
              </dd>
            </div>
          </dl>
        </div>
        <p className="mt-4 text-[10px] text-slate-500">
          下方连接明细已同步过滤为 {selectedNode.protocol.toUpperCase()} 连接。
        </p>
      </aside>
    );
  }

  if (selectedNode.kind === 'peer') {
    const peer = peers.find((item) => item.user_id === selectedNode.userId);
    return (
      <aside
        data-testid="node-inspector"
        className="rc-card flex flex-col justify-between rounded-3xl p-5 xl:col-span-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="rc-pill border-violet-400/35 bg-violet-500/12 text-[10px] text-violet-200">
              通讯联系人
            </span>
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-slate-400 transition hover:text-sky-300"
            >
              回到总览
            </button>
          </div>
          <h3 className="mt-3 text-base font-semibold text-slate-100">
            {peer?.display_name ?? '联系人'}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">@{peer?.username ?? '—'}</p>

          <dl className="mt-4 space-y-2 rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-400">实时在线状态</dt>
              <dd className={peer?.online ? 'font-medium text-emerald-300' : 'text-slate-400'}>
                {peer?.online ? '在线' : '离线'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">最近在线</dt>
              <dd className="text-slate-200">{formatRelative(peer?.last_seen_at, now)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">隐私保护</dt>
              <dd className="text-sky-300">隐藏对端 IP · 仅 E2EE 通道</dd>
            </div>
          </dl>
        </div>
        <Link
          to="/chat"
          className="mt-4 inline-flex items-center justify-center rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25"
        >
          返回聊天会话
        </Link>
      </aside>
    );
  }

  // 默认：核心服务端节点详情
  return (
    <aside
      data-testid="node-inspector"
      className="rc-card flex flex-col justify-between rounded-3xl p-5 xl:col-span-4"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="rc-pill border-indigo-400/35 bg-indigo-500/15 text-[10px] text-indigo-200">
            核心服务端
          </span>
          <span className="font-mono text-[10px] text-slate-400">v{overview.server.version}</span>
        </div>
        <h3 className="mt-3 text-base font-semibold text-slate-100">{overview.server.name}</h3>
        <p className="mt-0.5 text-xs text-slate-400">
          环境：{overview.server.environment} · 已连续运行{' '}
          {formatDuration(overview.server.uptime_seconds)}
        </p>

        <dl className="mt-4 space-y-2 rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5 text-xs">
          <div className="flex justify-between">
            <dt className="text-slate-400">主机聚合</dt>
            <dd className="font-mono text-slate-200">{overview.total_hosts} 台主机</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">TCP / WS 分布</dt>
            <dd className="font-mono text-slate-200">
              {overview.tcp_connections} TCP · {overview.ws_connections} WS
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">实时速率（入/出）</dt>
            <dd className="font-mono tabular-nums text-sky-300">
              {formatRate(overview.events_in_per_sec)} / {formatRate(overview.events_out_per_sec)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">累计字节（入/出）</dt>
            <dd className="font-mono tabular-nums text-slate-200">
              {formatBytes(overview.total_bytes_in)} / {formatBytes(overview.total_bytes_out)}
            </dd>
          </div>
        </dl>
      </div>
      <p className="mt-4 text-[10px] text-slate-500">
        点击左侧拓扑图中的任意主机、通道或联系人节点，可查看细分指标并联动筛选明细表。
      </p>
    </aside>
  );
}

function StatCard({
  label,
  value,
  hint,
  extra,
}: {
  label: string;
  value: string;
  hint: string;
  extra?: string;
}) {
  return (
    <div className="rc-card rounded-2xl p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-100">{value}</p>
      <p className="mt-1 text-[11px] text-slate-300/80">{hint}</p>
      {extra ? <p className="mt-0.5 font-mono text-[10px] text-slate-500">{extra}</p> : null}
    </div>
  );
}

function ServerCard({ overview }: { overview: NetworkOverviewOut }) {
  const server = overview.server;
  const tcpEndpoint = server.tcp_host
    ? `${server.tcp_host}:${server.tcp_port}`
    : `:${server.tcp_port}`;
  return (
    <div className="rc-card rounded-2xl border-sky-400/30 p-4">
      <p className="text-[11px] font-medium text-sky-300">服务器节点</p>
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
