// @vitest-environment jsdom
import type { BotExtensionCatalogOut, BotOut, McpProbeOut } from '@robochat/api-client';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BotEditorPage } from './BotEditorPage';

const hoisted = vi.hoisted(() => ({ navigate: vi.fn(), params: {} as Record<string, string> }));

vi.mock('react-router-dom', () => ({
  useNavigate: () => hoisted.navigate,
  useParams: () => hoisted.params,
  Link: ({ children }: { to: string; children: ReactNode }) => <a>{children}</a>,
}));

afterEach(() => {
  cleanup();
  hoisted.navigate.mockReset();
  hoisted.params = {};
});

function catalog(partial: Partial<BotExtensionCatalogOut> = {}): BotExtensionCatalogOut {
  return {
    extensions_dir: '/data/extensions',
    directory_exists: true,
    loaded_at: '2026-12-07T00:00:00Z',
    stdio_enabled: true,
    can_run_user_stdio: true,
    stdio_allowlist: ['npx', 'python'],
    builtin_tools: [
      { name: 'calculator', description: '安全四则运算', parameters: {} },
      { name: 'get_current_time', description: '获取当前时间', parameters: {} },
    ],
    plugins: [
      {
        id: 'ops-kit',
        name: 'Ops Kit',
        version: '1.0.0',
        description: '运维助手插件',
        enabled: true,
        skills: [],
        mcp_servers: [],
        recommended_tools: [],
        source: 'server',
      },
    ],
    skills: [
      {
        id: 'code-review',
        name: '代码审查',
        description: '审查代码质量',
        content: '检查边界条件',
        tags: ['review'],
        enabled: true,
        source: 'server',
      },
    ],
    mcp_servers: [
      {
        id: 'docs',
        name: 'Docs MCP',
        transport: 'streamable_http',
        enabled: true,
        url: 'http://127.0.0.1:9000/mcp',
        timeout_seconds: 15,
        source: 'server',
      },
    ],
    warnings: [],
    ...partial,
  };
}

function bot(partial: Record<string, unknown> = {}): BotOut {
  return {
    id: 'b1',
    owner_id: 'u1',
    name: '助手',
    avatar_url: null,
    provider: 'deepseek',
    model: 'deepseek-chat',
    system_prompt: '你是一个助手',
    params: { temperature: 0.7 },
    tools: [],
    enabled: true,
    description: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...partial,
  } as BotOut;
}

function setup(overrides: Record<string, unknown> = {}) {
  const getBot = vi.fn().mockResolvedValue(bot());
  const createBot = vi.fn().mockResolvedValue(bot());
  const updateBot = vi.fn().mockResolvedValue(bot());
  const getExtensionCatalog = vi.fn().mockResolvedValue(catalog());
  const reloadExtensionCatalog = vi.fn().mockResolvedValue(catalog());
  const probeMcp = vi.fn().mockResolvedValue({
    ok: true,
    server_id: 'docs',
    transport: 'streamable_http',
    server_name: 'docs-mcp',
    latency_ms: 12,
    tools: [{ name: 'search_docs', registered_name: 'mcp__docs__search_docs', description: '搜索文档', input_schema: {} }],
  } as McpProbeOut);
  render(
    <BotEditorPage
      getBot={getBot}
      createBot={createBot}
      updateBot={updateBot}
      getExtensionCatalog={getExtensionCatalog}
      reloadExtensionCatalog={reloadExtensionCatalog}
      probeMcp={probeMcp}
      {...overrides}
    />,
  );
  return { getBot, createBot, updateBot, getExtensionCatalog, reloadExtensionCatalog, probeMcp };
}

describe('BotEditorPage：创建 / 编辑与本地扩展装载', () => {
  it('创建时显式传入 enabled 并保存', async () => {
    const { createBot } = setup();
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '我的Bot' } });
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'qwen-max' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => expect(createBot).toHaveBeenCalled());
    expect(createBot).toHaveBeenCalledWith(
      expect.objectContaining({ name: '我的Bot', model: 'qwen-max', enabled: true }),
    );
    expect(hoisted.navigate).toHaveBeenCalledWith('/bots');
  });

  it('名称为空时提示并阻止提交', async () => {
    const { createBot } = setup();
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(screen.getByText('请填写名称')).toBeTruthy());
    expect(createBot).not.toHaveBeenCalled();
  });

  it('采样参数 JSON 非法时提示', async () => {
    setup();
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Bot' } });
    fireEvent.change(screen.getByLabelText('采样参数'), { target: { value: '{bad json' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(screen.getByText('采样参数 JSON 格式错误')).toBeTruthy());
  });

  it('编辑模式预填数据并提交 updateBot', async () => {
    hoisted.params = { botId: 'b1' };
    const { getBot, updateBot } = setup();
    await waitFor(() => expect(screen.getByDisplayValue('助手')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新名字' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => expect(updateBot).toHaveBeenCalled());
    expect(updateBot).toHaveBeenCalledWith('b1', expect.objectContaining({ name: '新名字' }));
    expect(getBot).toHaveBeenCalledWith('b1');
    expect(hoisted.navigate).toHaveBeenCalledWith('/bots');
  });

  it('编辑加载失败展示错误与返回链接', async () => {
    hoisted.params = { botId: 'b1' };
    setup({ getBot: vi.fn().mockRejectedValue(new Error('加载失败')) });
    await waitFor(() => expect(screen.getByText('加载失败')).toBeTruthy());
    expect(screen.getByText('返回 Bot 管理')).toBeTruthy();
  });

  it('挂载服务端 Plugin / MCP 并探测工具，同时支持导入本机 SKILL.md 后保存', async () => {
    const { createBot, probeMcp } = setup();
    await waitFor(() => expect(screen.getByText('Ops Kit')).toBeTruthy());

    // 勾选服务端插件
    fireEvent.click(screen.getByText('Ops Kit'));

    // 切到 MCP Tab，勾选并探测
    fireEvent.click(screen.getByRole('button', { name: /MCP/ }));
    await waitFor(() => expect(screen.getByText('Docs MCP')).toBeTruthy());
    fireEvent.click(screen.getByText('Docs MCP'));
    fireEvent.click(screen.getByText('探测工具'));
    await waitFor(() => expect(probeMcp).toHaveBeenCalledWith({ server_id: 'docs' }));
    await waitFor(() => expect(screen.getByText('search_docs')).toBeTruthy());

    // 切到内置工具 Tab 并勾选 calculator
    fireEvent.click(screen.getByRole('button', { name: /内置工具/ }));
    fireEvent.click(screen.getByText('calculator'));

    // 导入本机 SKILL.md 文件
    const skillFile = new File(['---\nname: Local Skill\n---\n总是给出结论。'], 'SKILL.md', {
      type: 'text/markdown',
    });
    const fileInput = screen.getByTestId('bot-ext-file-input');
    fireEvent.change(fileInput, { target: { files: [skillFile] } });
    await waitFor(() => expect(screen.getByTestId('bot-ext-import-feedback')).toBeTruthy());

    // 保存
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '全能 Bot' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => expect(createBot).toHaveBeenCalled());
    const submitted = createBot.mock.calls[0]?.[0];
    expect(submitted.tools).toEqual(['calculator']);
    expect(submitted.params.extensions.server_plugins).toEqual(['ops-kit']);
    expect(submitted.params.extensions.server_mcp_servers).toEqual(['docs']);
    expect(submitted.params.extensions.local_skills[0].name).toBe('Local Skill');
  });

  it('支持选择本地 PNG 图片作为 Bot 头像并预览提交', async () => {
    const { createBot } = setup();
    const tinyPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
      0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
      0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const file = new File([tinyPng], 'bot-avatar.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('bot-avatar-file-input'), { target: { files: [file] } });

    await waitFor(() => expect(screen.getByTestId('bot-avatar-preview')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '带头像 Bot' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => expect(createBot).toHaveBeenCalled());
    const submitted = createBot.mock.calls[0]?.[0];
    expect(submitted.avatar_url).toMatch(/^data:image\/.+;base64,/);
  });
});
