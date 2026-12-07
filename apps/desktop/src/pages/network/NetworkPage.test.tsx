// @vitest-environment jsdom
import type { NetworkOverviewOut } from '@robochat/api-client';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NetworkPage } from './NetworkPage';

afterEach(() => {
  cleanup();
});

function snapshot(overrides: Partial<NetworkOverviewOut> = {}): NetworkOverviewOut {
  const now = new Date().toISOString();
  return {
    server: {
      name: 'RoboChat Server',
      version: '0.1.7',
      environment: 'test',
      started_at: now,
      uptime_seconds: 90,
      http_port: 8000,
      tcp_enabled: true,
      tcp_host: '0.0.0.0',
      tcp_port: 8001,
      tcp_tls: true,
    },
    hosts: [
      {
        peer_ip: '10.0.0.5',
        ip_scope: 'private',
        connections: 2,
        users: ['u1', 'u2'],
        transports: ['tcp', 'ws'],
        events_in_per_sec: 1.5,
        events_out_per_sec: 2.0,
        bytes_in: 2048,
        bytes_out: 4096,
        last_seen_at: now,
      },
    ],
    connections: [
      {
        connection_id: 'c1',
        user_id: 'u1',
        display_name: 'alice',
        transport: 'tcp',
        peer_ip: '10.0.0.5',
        peer_port: 51234,
        ip_scope: 'private',
        connected_at: now,
        last_seen_at: now,
        idle_seconds: 2,
        events_in: 3,
        events_out: 5,
        events_in_per_sec: 1.0,
        events_out_per_sec: 1.5,
        queue_depth: 0,
        bytes_in: 2048,
        bytes_out: 4096,
      },
      {
        connection_id: 'c2',
        user_id: 'u2',
        display_name: 'bob',
        transport: 'ws',
        peer_ip: '10.0.0.5',
        peer_port: 51235,
        ip_scope: 'private',
        connected_at: now,
        last_seen_at: now,
        idle_seconds: 45,
        events_in: 1,
        events_out: 2,
        events_in_per_sec: 0.5,
        events_out_per_sec: 0.5,
        queue_depth: 0,
        bytes_in: null,
        bytes_out: null,
      },
    ],
    total_connections: 2,
    active_connections: 1,
    idle_connections: 1,
    total_hosts: 1,
    total_users: 2,
    ws_connections: 1,
    tcp_connections: 1,
    events_in_per_sec: 1.5,
    events_out_per_sec: 2.0,
    total_bytes_in: 2048,
    total_bytes_out: 4096,
    viewer_scope: 'global',
    generated_at: now,
    ...overrides,
  };
}

function renderPage(loadOverview: () => Promise<NetworkOverviewOut>) {
  return render(
    <MemoryRouter>
      <NetworkPage loadOverview={loadOverview} refreshMs={60_000} />
    </MemoryRouter>,
  );
}

describe('NetworkPage 网络拓扑', () => {
  it('展示服务器节点、主机聚合与连接明细', async () => {
    renderPage(vi.fn().mockResolvedValue(snapshot()));

    expect((await screen.findAllByText('RoboChat Server')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('v0.1.7').length).toBeGreaterThan(0);
    expect(screen.getByText('0.0.0.0:8001 · TLS')).toBeTruthy();
    expect(screen.getByText('1 分 30 秒')).toBeTruthy();
    expect(screen.getByText('1 WS · 1 TCP')).toBeTruthy();
    expect(screen.getAllByText('2.0 KB / 4.0 KB').length).toBeGreaterThan(0);

    // 主机 IP 同时出现在拓扑图与连接明细
    expect(screen.getAllByText(/10\.0\.0\.5/).length).toBeGreaterThan(1);

    // 两条连接分别渲染
    expect(screen.getByTestId('connection-c1')).toBeTruthy();
    expect(screen.getByTestId('connection-c2')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('bob')).toBeTruthy();
  });

  it('支持点击协议/活跃筛选、关键字搜索、点击节点检查器与暂停刷新', async () => {
    renderPage(vi.fn().mockResolvedValue(snapshot()));
    await screen.findByTestId('connection-c1');

    // 按 TCP 协议筛选
    const protoGroup = screen.getByRole('group', { name: '传输协议筛选' });
    fireEvent.click(protoGroup.querySelectorAll('button')[1]!);
    expect(screen.getByTestId('connection-c1')).toBeTruthy();
    expect(screen.queryByTestId('connection-c2')).toBeNull();

    // 切回全部，再按「空闲」筛选（c2 idle_seconds=45）
    fireEvent.click(protoGroup.querySelectorAll('button')[0]!);
    const actGroup = screen.getByRole('group', { name: '活跃状态筛选' });
    fireEvent.click(actGroup.querySelectorAll('button')[2]!);
    expect(screen.queryByTestId('connection-c1')).toBeNull();
    expect(screen.getByTestId('connection-c2')).toBeTruthy();

    // 点击拓扑图中的主机节点 → 右侧检查器切换到该主机
    fireEvent.click(actGroup.querySelectorAll('button')[0]!);
    fireEvent.click(screen.getByRole('button', { name: '选择主机 10.0.0.5' }));
    expect(screen.getByTestId('node-inspector').textContent).toContain('10.0.0.5');

    // 暂停自动刷新
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    expect(screen.getByText('已暂停')).toBeTruthy();
    expect(screen.getByRole('button', { name: '继续' })).toBeTruthy();
  });

  it('没有连接时显示空状态提示', async () => {
    renderPage(
      vi.fn().mockResolvedValue(
        snapshot({
          hosts: [],
          connections: [],
          total_connections: 0,
          total_hosts: 0,
          total_users: 0,
          ws_connections: 0,
          tcp_connections: 0,
        }),
      ),
    );

    expect(await screen.findByText(/当前没有实时连接/)).toBeTruthy();
  });

  it('加载失败时展示错误并可重试', async () => {
    const loadOverview = vi
      .fn<() => Promise<NetworkOverviewOut>>()
      .mockRejectedValueOnce(new Error('网络不可用'))
      .mockResolvedValue(snapshot());

    renderPage(loadOverview);

    expect(await screen.findByText(/网络不可用/)).toBeTruthy();
    expect(screen.getByText('无法加载网络拓扑')).toBeTruthy();

    fireEvent.click(screen.getByText('刷新'));
    await waitFor(() => expect(screen.getAllByText('RoboChat Server').length).toBeGreaterThan(0));
    expect(loadOverview).toHaveBeenCalledTimes(2);
  });
});
