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
        connections: 2,
        users: ['u1', 'u2'],
        transports: ['tcp', 'ws'],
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
        connected_at: now,
        last_seen_at: now,
        events_in: 3,
        events_out: 5,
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
        connected_at: now,
        last_seen_at: now,
        events_in: 1,
        events_out: 2,
        bytes_in: null,
        bytes_out: null,
      },
    ],
    total_connections: 2,
    total_hosts: 1,
    total_users: 2,
    ws_connections: 1,
    tcp_connections: 1,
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
    expect(screen.getByText('v0.1.7')).toBeTruthy();
    expect(screen.getByText('0.0.0.0:8001 · TLS')).toBeTruthy();
    expect(screen.getByText('1 分 30 秒')).toBeTruthy();
    expect(screen.getByText('1 WS · 1 TCP')).toBeTruthy();
    expect(screen.getByText('2.0 KB / 4.0 KB')).toBeTruthy();

    // 主机 IP 同时出现在拓扑图与连接明细
    expect(screen.getAllByText(/10\.0\.0\.5/).length).toBeGreaterThan(1);

    // 两条连接分别渲染
    expect(screen.getByTestId('connection-c1')).toBeTruthy();
    expect(screen.getByTestId('connection-c2')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('bob')).toBeTruthy();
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
