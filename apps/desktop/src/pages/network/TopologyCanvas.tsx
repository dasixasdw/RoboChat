import type { NetworkHostOut, NetworkOverviewOut, PeerPresenceOut } from '@robochat/api-client';

import { formatRate, ipScopeLabel, type SelectedNode } from './telemetry';

export interface TopologyCanvasProps {
  overview: NetworkOverviewOut;
  activeHosts: Set<string>;
  peers: readonly PeerPresenceOut[];
  rttMs: number | null;
  selectedNode: SelectedNode;
  onSelectNode: (node: SelectedNode) => void;
}

const VIEW_W = 860;
const VIEW_H = 380;

const COL_HOST_X = 108;
const COL_TRANSPORT_X = 312;
const COL_SERVER_X = 526;
const COL_PEER_X = 746;
const MID_Y = VIEW_H / 2 + 6;

function distributeY(count: number, minY: number, maxY: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [(minY + maxY) / 2];
  const step = (maxY - minY) / (count - 1);
  return Array.from({ length: count }, (_, idx) => minY + idx * step);
}

function cubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = (x2 - x1) * 0.48;
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function isNodeSelected(selected: SelectedNode, candidate: SelectedNode): boolean {
  if (selected.kind !== candidate.kind) return false;
  if (selected.kind === 'host' && candidate.kind === 'host') {
    return selected.peerIp === candidate.peerIp;
  }
  if (selected.kind === 'transport' && candidate.kind === 'transport') {
    return selected.protocol === candidate.protocol;
  }
  if (selected.kind === 'peer' && candidate.kind === 'peer') {
    return selected.userId === candidate.userId;
  }
  return true;
}

/**
 * 分层交互式网络拓扑画布（客户端主机 → 加密传输通道 → 核心服务端 → 已通讯联系人）：
 * - 贝塞尔流动链路 + 活跃数据脉冲动画；
 * - 严格遵守隐私边界：右侧联系人节点仅展示在线状态与加密通道，绝不展示对方 IP；
 * - 点击任意节点可在右侧检查器查看详情，并联动筛选下方连接明细。
 */
export function TopologyCanvas({
  overview,
  activeHosts,
  peers,
  rttMs,
  selectedNode,
  onSelectNode,
}: TopologyCanvasProps) {
  const visibleHosts: NetworkHostOut[] = overview.hosts.slice(0, 6);
  const extraHostCount = Math.max(0, overview.hosts.length - visibleHosts.length);
  const hostYs = distributeY(visibleHosts.length, 78, VIEW_H - 64);

  const visiblePeers = peers.slice(0, 5);
  const extraPeerCount = Math.max(0, peers.length - visiblePeers.length);
  const peerYs = distributeY(visiblePeers.length, 78, VIEW_H - 64);

  const tcpY = MID_Y - 70;
  const wsY = MID_Y + 70;
  const hasTcp = overview.tcp_connections > 0 || overview.server.tcp_enabled;
  const hasWs = overview.ws_connections > 0 || true;

  const isHostDimmed = (peerIp: string) =>
    selectedNode.kind === 'host' && selectedNode.peerIp !== peerIp;
  const isTransportDimmed = (protocol: 'tcp' | 'ws') =>
    selectedNode.kind === 'transport' && selectedNode.protocol !== protocol;

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label="主机与服务器连接拓扑"
      className="h-auto w-full select-none"
    >
      <defs>
        <linearGradient id="topo-server-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.92" />
          <stop offset="55%" stopColor="#3730a3" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#0e7490" stopOpacity="0.9" />
        </linearGradient>
        <linearGradient id="topo-node-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#172038" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#0b1120" stopOpacity="0.95" />
        </linearGradient>
        <filter id="topo-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 分层列头标注 */}
      <g fontSize="10" fill="#64748b" fontFamily="ui-monospace, monospace">
        <text x={COL_HOST_X} y={24} textAnchor="middle">
          客户端主机
        </text>
        <text x={COL_TRANSPORT_X} y={24} textAnchor="middle">
          加密传输层
        </text>
        <text x={COL_SERVER_X} y={24} textAnchor="middle">
          核心服务端
        </text>
        <text x={COL_PEER_X} y={24} textAnchor="middle">
          通讯联系人
        </text>
      </g>

      {/* 淡雅分层分隔虚线 */}
      {[210, 412, 646].map((x) => (
        <line
          key={x}
          x1={x}
          y1={36}
          x2={x}
          y2={VIEW_H - 18}
          stroke="#334155"
          strokeOpacity="0.28"
          strokeDasharray="3 5"
        />
      ))}

      {/* 1. 链路：主机 -> 传输层 */}
      {visibleHosts.map((host, idx) => {
        const hy = hostYs[idx] ?? MID_Y;
        const active = activeHosts.has(host.peer_ip);
        const dimmed = isHostDimmed(host.peer_ip);
        const targets: Array<{ protocol: 'tcp' | 'ws'; y: number }> = [];
        if (host.transports.includes('tcp')) targets.push({ protocol: 'tcp', y: tcpY });
        if (host.transports.includes('ws')) targets.push({ protocol: 'ws', y: wsY });
        if (targets.length === 0) targets.push({ protocol: 'ws', y: wsY });

        return targets.map(({ protocol, y }) => {
          const linkDimmed = dimmed || isTransportDimmed(protocol);
          const d = cubicPath(COL_HOST_X + 74, hy, COL_TRANSPORT_X - 64, y);
          const stroke = active ? (protocol === 'tcp' ? '#38bdf8' : '#34d399') : '#f59e0b';
          const pathId = `link-h-${idx}-${protocol}`;
          return (
            <g key={pathId} opacity={linkDimmed ? 0.2 : 1}>
              <path
                id={pathId}
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={Math.min(3.5, 1.4 + host.connections * 0.45)}
                strokeOpacity={active ? 0.78 : 0.42}
                strokeDasharray={protocol === 'ws' ? '6 4' : undefined}
              />
              {active && !linkDimmed ? (
                <circle r="3" fill={stroke} filter="url(#topo-glow)">
                  <animateMotion dur={protocol === 'tcp' ? '2.2s' : '2.8s'} repeatCount="indefinite" path={d} />
                </circle>
              ) : null}
            </g>
          );
        });
      })}

      {/* 2. 链路：传输层 -> 核心服务端 */}
      {hasTcp ? (
        <g opacity={isTransportDimmed('tcp') ? 0.25 : 1}>
          <path
            d={cubicPath(COL_TRANSPORT_X + 64, tcpY, COL_SERVER_X - 96, MID_Y - 14)}
            fill="none"
            stroke={overview.tcp_connections > 0 ? '#38bdf8' : '#475569'}
            strokeWidth={overview.tcp_connections > 0 ? 2.5 : 1.3}
            strokeOpacity={overview.tcp_connections > 0 ? 0.85 : 0.45}
          />
          {overview.tcp_connections > 0 ? (
            <circle r="3.2" fill="#7dd3fc" filter="url(#topo-glow)">
              <animateMotion
                dur="1.9s"
                repeatCount="indefinite"
                path={cubicPath(COL_TRANSPORT_X + 64, tcpY, COL_SERVER_X - 96, MID_Y - 14)}
              />
            </circle>
          ) : null}
        </g>
      ) : null}

      {hasWs ? (
        <g opacity={isTransportDimmed('ws') ? 0.25 : 1}>
          <path
            d={cubicPath(COL_TRANSPORT_X + 64, wsY, COL_SERVER_X - 96, MID_Y + 14)}
            fill="none"
            stroke={overview.ws_connections > 0 ? '#34d399' : '#475569'}
            strokeWidth={overview.ws_connections > 0 ? 2.5 : 1.3}
            strokeOpacity={overview.ws_connections > 0 ? 0.85 : 0.45}
            strokeDasharray="6 4"
          />
          {overview.ws_connections > 0 ? (
            <circle r="3.2" fill="#6ee7b7" filter="url(#topo-glow)">
              <animateMotion
                dur="2.3s"
                repeatCount="indefinite"
                path={cubicPath(COL_TRANSPORT_X + 64, wsY, COL_SERVER_X - 96, MID_Y + 14)}
              />
            </circle>
          ) : null}
        </g>
      ) : null}

      {/* 3. 链路：核心服务端 -> 已通讯联系人（隐私隔离：仅呈现加密通达性与在线态） */}
      {visiblePeers.map((peer, idx) => {
        const py = peerYs[idx] ?? MID_Y;
        const d = cubicPath(COL_SERVER_X + 96, MID_Y, COL_PEER_X - 72, py);
        const selectedPeer =
          selectedNode.kind === 'peer' && selectedNode.userId === peer.user_id;
        const peerDimmed = selectedNode.kind === 'peer' && !selectedPeer;
        const stroke = peer.online ? '#a78bfa' : '#475569';
        return (
          <g key={`link-peer-${peer.user_id}`} opacity={peerDimmed ? 0.22 : 1}>
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={peer.online ? 2 : 1.1}
              strokeOpacity={peer.online ? 0.72 : 0.35}
              strokeDasharray={peer.online ? '4 4' : '2 6'}
            />
            {peer.online && !peerDimmed ? (
              <circle r="2.6" fill="#c4b5fd">
                <animateMotion dur="3.1s" repeatCount="indefinite" path={d} />
              </circle>
            ) : null}
          </g>
        );
      })}

      {/* 节点列 1：客户端主机卡片 */}
      {visibleHosts.length === 0 ? (
        <g>
          <rect
            x={COL_HOST_X - 72}
            y={MID_Y - 26}
            width={144}
            height={52}
            rx={12}
            fill="url(#topo-node-fill)"
            stroke="#334155"
            strokeDasharray="4 4"
          />
          <text x={COL_HOST_X} y={MID_Y + 4} textAnchor="middle" fontSize="11" fill="#64748b">
            暂无活动主机
          </text>
        </g>
      ) : (
        visibleHosts.map((host, idx) => {
          const hy = hostYs[idx] ?? MID_Y;
          const active = activeHosts.has(host.peer_ip);
          const selected = isNodeSelected(selectedNode, { kind: 'host', peerIp: host.peer_ip });
          const dimmed = isHostDimmed(host.peer_ip);
          return (
            <g
              key={host.peer_ip}
              role="button"
              tabIndex={0}
              aria-label={`选择主机 ${host.peer_ip}`}
              onClick={() => onSelectNode({ kind: 'host', peerIp: host.peer_ip })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode({ kind: 'host', peerIp: host.peer_ip });
                }
              }}
              className="cursor-pointer outline-none"
              opacity={dimmed ? 0.45 : 1}
            >
              <rect
                x={COL_HOST_X - 74}
                y={hy - 24}
                width={148}
                height={48}
                rx={12}
                fill="url(#topo-node-fill)"
                stroke={selected ? '#38bdf8' : active ? '#34d399' : '#f59e0b'}
                strokeWidth={selected ? 2.2 : 1.3}
              />
              <circle
                cx={COL_HOST_X - 58}
                cy={hy - 6}
                r={4}
                fill={active ? '#34d399' : '#f59e0b'}
              />
              <text
                x={COL_HOST_X - 48}
                y={hy - 2}
                fontSize="11"
                fontWeight="600"
                fontFamily="ui-monospace, monospace"
                fill="#e2e8f0"
              >
                {host.peer_ip.length > 15 ? `${host.peer_ip.slice(0, 14)}…` : host.peer_ip}
              </text>
              <text x={COL_HOST_X - 58} y={hy + 14} fontSize="9.5" fill="#94a3b8">
                {ipScopeLabel(host.ip_scope)} · {host.connections} 连接 ·{' '}
                {host.transports.join('/').toUpperCase()}
              </text>
            </g>
          );
        })
      )}
      {extraHostCount > 0 ? (
        <text x={COL_HOST_X} y={VIEW_H - 12} textAnchor="middle" fontSize="10" fill="#64748b">
          另有 {extraHostCount} 台主机（见下方明细）
        </text>
      ) : null}

      {/* 节点列 2：加密传输通道节点（TCP & WS） */}
      <g
        role="button"
        tabIndex={0}
        aria-label="筛选 TCP 通道"
        onClick={() => onSelectNode({ kind: 'transport', protocol: 'tcp' })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectNode({ kind: 'transport', protocol: 'tcp' });
          }
        }}
        className="cursor-pointer outline-none"
        opacity={isTransportDimmed('tcp') ? 0.45 : 1}
      >
        <rect
          x={COL_TRANSPORT_X - 64}
          y={tcpY - 28}
          width={128}
          height={56}
          rx={13}
          fill="url(#topo-node-fill)"
          stroke={
            isNodeSelected(selectedNode, { kind: 'transport', protocol: 'tcp' })
              ? '#38bdf8'
              : overview.tcp_connections > 0
              ? '#38bdf8'
              : '#334155'
          }
          strokeWidth={
            isNodeSelected(selectedNode, { kind: 'transport', protocol: 'tcp' }) ? 2.2 : 1.3
          }
        />
        <text
          x={COL_TRANSPORT_X}
          y={tcpY - 6}
          textAnchor="middle"
          fontSize="11"
          fontWeight="600"
          fill="#bae6fd"
        >
          TCP{overview.server.tcp_tls ? ' · TLS 1.3' : ''}
        </text>
        <text
          x={COL_TRANSPORT_X}
          y={tcpY + 12}
          textAnchor="middle"
          fontSize="10"
          fontFamily="ui-monospace, monospace"
          fill="#94a3b8"
        >
          {overview.tcp_connections} 连接 · :{overview.server.tcp_port}
        </text>
      </g>

      <g
        role="button"
        tabIndex={0}
        aria-label="筛选 WebSocket 通道"
        onClick={() => onSelectNode({ kind: 'transport', protocol: 'ws' })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectNode({ kind: 'transport', protocol: 'ws' });
          }
        }}
        className="cursor-pointer outline-none"
        opacity={isTransportDimmed('ws') ? 0.45 : 1}
      >
        <rect
          x={COL_TRANSPORT_X - 64}
          y={wsY - 28}
          width={128}
          height={56}
          rx={13}
          fill="url(#topo-node-fill)"
          stroke={
            isNodeSelected(selectedNode, { kind: 'transport', protocol: 'ws' })
              ? '#34d399'
              : overview.ws_connections > 0
              ? '#34d399'
              : '#334155'
          }
          strokeWidth={
            isNodeSelected(selectedNode, { kind: 'transport', protocol: 'ws' }) ? 2.2 : 1.3
          }
        />
        <text
          x={COL_TRANSPORT_X}
          y={wsY - 6}
          textAnchor="middle"
          fontSize="11"
          fontWeight="600"
          fill="#a7f3d0"
        >
          WebSocket
        </text>
        <text
          x={COL_TRANSPORT_X}
          y={wsY + 12}
          textAnchor="middle"
          fontSize="10"
          fontFamily="ui-monospace, monospace"
          fill="#94a3b8"
        >
          {overview.ws_connections} 连接
          {rttMs !== null ? ` · ${rttMs}ms` : ''}
        </text>
      </g>

      {/* 节点列 3：核心服务端节点 */}
      <g
        role="button"
        tabIndex={0}
        aria-label="查看服务器节点详情"
        onClick={() => onSelectNode({ kind: 'server' })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectNode({ kind: 'server' });
          }
        }}
        className="cursor-pointer outline-none"
      >
        <rect
          x={COL_SERVER_X - 96}
          y={MID_Y - 54}
          width={192}
          height={108}
          rx={18}
          fill="url(#topo-server-fill)"
          stroke={selectedNode.kind === 'server' ? '#7dd3fc' : '#818cf8'}
          strokeWidth={selectedNode.kind === 'server' ? 2.4 : 1.5}
        />
        <text
          x={COL_SERVER_X}
          y={MID_Y - 24}
          textAnchor="middle"
          fontSize="13.5"
          fontWeight="700"
          fill="#f8fafc"
        >
          {overview.server.name}
        </text>
        <text
          x={COL_SERVER_X}
          y={MID_Y - 4}
          textAnchor="middle"
          fontSize="10"
          fontFamily="ui-monospace, monospace"
          fill="#c7d2fe"
        >
          v{overview.server.version} · {overview.server.environment}
        </text>
        <text
          x={COL_SERVER_X}
          y={MID_Y + 16}
          textAnchor="middle"
          fontSize="10"
          fill="#e0e7ff"
        >
          在线 {overview.total_connections} 连接 / {overview.total_hosts} 主机
        </text>
        <text
          x={COL_SERVER_X}
          y={MID_Y + 36}
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="ui-monospace, monospace"
          fill="#7dd3fc"
        >
          入 {formatRate(overview.events_in_per_sec)} · 出 {formatRate(overview.events_out_per_sec)}
        </text>
      </g>

      {/* 节点列 4：已通讯联系人节点（普通用户 & 管理员均可见，不泄露对方 IP） */}
      {visiblePeers.length === 0 ? (
        <g>
          <rect
            x={COL_PEER_X - 72}
            y={MID_Y - 28}
            width={144}
            height={56}
            rx={12}
            fill="url(#topo-node-fill)"
            stroke="#334155"
            strokeDasharray="4 4"
          />
          <text x={COL_PEER_X} y={MID_Y - 2} textAnchor="middle" fontSize="10.5" fill="#94a3b8">
            暂无通讯联系人
          </text>
          <text x={COL_PEER_X} y={MID_Y + 15} textAnchor="middle" fontSize="9" fill="#64748b">
            发起单聊/群聊后展示
          </text>
        </g>
      ) : (
        visiblePeers.map((peer, idx) => {
          const py = peerYs[idx] ?? MID_Y;
          const selected = isNodeSelected(selectedNode, { kind: 'peer', userId: peer.user_id });
          const dimmed = selectedNode.kind === 'peer' && !selected;
          const label =
            peer.display_name.length > 10
              ? `${peer.display_name.slice(0, 9)}…`
              : peer.display_name;
          return (
            <g
              key={peer.user_id}
              role="button"
              tabIndex={0}
              aria-label={`查看联系人 ${peer.display_name}`}
              onClick={() => onSelectNode({ kind: 'peer', userId: peer.user_id })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNode({ kind: 'peer', userId: peer.user_id });
                }
              }}
              className="cursor-pointer outline-none"
              opacity={dimmed ? 0.45 : 1}
            >
              <rect
                x={COL_PEER_X - 72}
                y={py - 22}
                width={144}
                height={44}
                rx={12}
                fill="url(#topo-node-fill)"
                stroke={selected ? '#c4b5fd' : peer.online ? '#a78bfa' : '#334155'}
                strokeWidth={selected ? 2.2 : 1.2}
              />
              <circle
                cx={COL_PEER_X - 56}
                cy={py}
                r={4}
                fill={peer.online ? '#34d399' : '#64748b'}
              />
              <text
                x={COL_PEER_X - 46}
                y={py - 3}
                fontSize="11"
                fontWeight="600"
                fill={peer.online ? '#f1f5f9' : '#94a3b8'}
              >
                {label}
              </text>
              <text x={COL_PEER_X - 46} y={py + 12} fontSize="9" fill="#94a3b8">
                {peer.online ? '在线 · E2EE' : '离线'}
              </text>
            </g>
          );
        })
      )}
      {extraPeerCount > 0 ? (
        <text x={COL_PEER_X} y={VIEW_H - 12} textAnchor="middle" fontSize="10" fill="#64748b">
          另有 {extraPeerCount} 位联系人
        </text>
      ) : null}
    </svg>
  );
}
