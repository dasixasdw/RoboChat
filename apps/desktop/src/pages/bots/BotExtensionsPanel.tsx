import type {
  BotExtensionCatalogOut,
  BotMcpServerSpec,
  BotSkillSpec,
  McpProbeOut,
  McpProbeRequest,
} from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useRef, useState, type ChangeEvent } from 'react';

import {
  importLocalExtensionFiles,
  sanitizeSlug,
  type BotExtensionsConfig,
  type McpTransport,
} from '../../features/bots/localExtensions';

type TabKey = 'plugins' | 'skills' | 'mcp' | 'tools';

export interface BotExtensionsPanelProps {
  extensions: BotExtensionsConfig;
  onChangeExtensions: (next: BotExtensionsConfig) => void;
  selectedTools: string[];
  onChangeTools: (next: string[]) => void;
  catalog: BotExtensionCatalogOut | null;
  catalogLoading: boolean;
  catalogError: string | null;
  onReloadCatalog: () => Promise<void>;
  onProbeMcp: (payload: McpProbeRequest) => Promise<McpProbeOut>;
}

const TRANSPORT_LABEL: Record<McpTransport, string> = {
  streamable_http: 'HTTP',
  sse: 'SSE',
  stdio: 'STDIO',
};

function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

export function BotExtensionsPanel({
  extensions,
  onChangeExtensions,
  selectedTools,
  onChangeTools,
  catalog,
  catalogLoading,
  catalogError,
  onReloadCatalog,
  onProbeMcp,
}: BotExtensionsPanelProps) {
  const [tab, setTab] = useState<TabKey>('plugins');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [probingKey, setProbingKey] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, McpProbeOut>>({});

  // 手动新增本地 Skill 表单
  const [addingSkill, setAddingSkill] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillDesc, setNewSkillDesc] = useState('');
  const [newSkillContent, setNewSkillContent] = useState('');

  // 手动新增本地 MCP 表单
  const [addingMcp, setAddingMcp] = useState(false);
  const [newMcpId, setNewMcpId] = useState('');
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpTransport, setNewMcpTransport] = useState<McpTransport>('streamable_http');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpCommand, setNewMcpCommand] = useState('npx');
  const [newMcpArgs, setNewMcpArgs] = useState('');
  const [newMcpTimeout, setNewMcpTimeout] = useState('15');

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activePluginsCount =
    extensions.server_plugins.length +
    extensions.local_plugins.filter((p) => p.enabled !== false).length;
  const activeSkillsCount =
    extensions.server_skills.length +
    extensions.local_skills.filter((s) => s.enabled !== false).length;
  const activeMcpCount =
    extensions.server_mcp_servers.length +
    extensions.local_mcp_servers.filter((m) => m.enabled !== false).length;

  async function handleImportChange(event: ChangeEvent<HTMLInputElement>) {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = '';

    const result = await importLocalExtensionFiles(files);
    const mergedPlugins = [...extensions.local_plugins];
    for (const plugin of result.plugins) {
      const idx = mergedPlugins.findIndex((p) => p.id === plugin.id);
      if (idx >= 0) mergedPlugins[idx] = plugin;
      else mergedPlugins.push(plugin);
    }

    const mergedSkills = [...extensions.local_skills];
    for (const skill of result.skills) {
      const idx = mergedSkills.findIndex((s) => s.id === skill.id);
      if (idx >= 0) mergedSkills[idx] = skill;
      else mergedSkills.push(skill);
    }

    const mergedMcps = [...extensions.local_mcp_servers];
    for (const srv of result.mcpServers) {
      const idx = mergedMcps.findIndex((m) => m.id === srv.id);
      if (idx >= 0) mergedMcps[idx] = srv;
      else mergedMcps.push(srv);
    }

    onChangeExtensions({
      ...extensions,
      local_plugins: mergedPlugins,
      local_skills: mergedSkills,
      local_mcp_servers: mergedMcps,
    });

    const summary = [
      result.plugins.length > 0 ? `${result.plugins.length} 个 Plugin` : null,
      result.skills.length > 0 ? `${result.skills.length} 个 Skill` : null,
      result.mcpServers.length > 0 ? `${result.mcpServers.length} 个 MCP` : null,
    ].filter(Boolean);
    setImportFeedback(
      summary.length > 0 ? `已从本机装载：${summary.join(' · ')}` : '未发现可装载的扩展文件',
    );
    setImportWarnings(result.warnings);

    if (result.plugins.length > 0) setTab('plugins');
    else if (result.mcpServers.length > 0) setTab('mcp');
    else if (result.skills.length > 0) setTab('skills');
  }

  async function runProbe(key: string, payload: McpProbeRequest) {
    setProbingKey(key);
    try {
      const out = await onProbeMcp(payload);
      setProbeResults((prev) => ({ ...prev, [key]: out }));
    } catch (cause) {
      setProbeResults((prev) => ({
        ...prev,
        [key]: {
          ok: false,
          server_id: payload.server_id ?? payload.server?.id ?? key,
          transport: payload.server?.transport ?? 'streamable_http',
          latency_ms: 0,
          tools: [],
          error: cause instanceof Error ? cause.message : '探测失败',
        },
      }));
    } finally {
      setProbingKey(null);
    }
  }

  function handleAddLocalSkill() {
    const trimmedName = newSkillName.trim();
    const trimmedContent = newSkillContent.trim();
    if (!trimmedName || !trimmedContent) return;
    const spec: BotSkillSpec = {
      id: sanitizeSlug(trimmedName, `skill-${Date.now().toString(36)}`, 64),
      name: trimmedName.slice(0, 64),
      description: newSkillDesc.trim().slice(0, 512),
      content: trimmedContent.slice(0, 16_000),
      tags: [],
      enabled: true,
      source: 'local',
      plugin_id: null,
    };
    const next = extensions.local_skills.filter((s) => s.id !== spec.id);
    onChangeExtensions({ ...extensions, local_skills: [...next, spec] });
    setNewSkillName('');
    setNewSkillDesc('');
    setNewSkillContent('');
    setAddingSkill(false);
  }

  function handleAddLocalMcp() {
    const id = sanitizeSlug(newMcpId || newMcpName, `mcp-${Date.now().toString(36)}`, 32);
    const name = (newMcpName.trim() || id).slice(0, 64);
    const timeoutVal = Math.max(1, Math.min(Number(newMcpTimeout) || 15, 60));
    if (newMcpTransport !== 'stdio' && !newMcpUrl.trim()) return;
    if (newMcpTransport === 'stdio' && !newMcpCommand.trim()) return;

    const spec: BotMcpServerSpec = {
      id,
      name,
      transport: newMcpTransport,
      enabled: true,
      url: newMcpTransport === 'stdio' ? null : newMcpUrl.trim(),
      headers: {},
      command: newMcpTransport === 'stdio' ? newMcpCommand.trim() : null,
      args:
        newMcpTransport === 'stdio'
          ? newMcpArgs
              .trim()
              .split(/\s+/)
              .filter(Boolean)
          : [],
      env: {},
      cwd: null,
      timeout_seconds: timeoutVal,
      allowed_tools: null,
      source: 'local',
      plugin_id: null,
    };
    const next = extensions.local_mcp_servers.filter((m) => m.id !== spec.id);
    onChangeExtensions({ ...extensions, local_mcp_servers: [...next, spec] });
    setNewMcpId('');
    setNewMcpName('');
    setNewMcpUrl('');
    setNewMcpArgs('');
    setAddingMcp(false);
  }

  const tabs: Array<{ key: TabKey; label: string; count: number }> = [
    { key: 'plugins', label: 'Plugins', count: activePluginsCount },
    { key: 'skills', label: 'Skills', count: activeSkillsCount },
    { key: 'mcp', label: 'MCP', count: activeMcpCount },
    { key: 'tools', label: '内置工具', count: selectedTools.length },
  ];

  return (
    <section
      data-testid="bot-extensions-panel"
      className="rounded-2xl border border-slate-800/90 bg-slate-950/55 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            本地扩展装载（Plugins / Skills / MCP）
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            支持从本机导入 <code className="text-cyan-300">plugin.json</code> /{' '}
            <code className="text-cyan-300">SKILL.md</code> /{' '}
            <code className="text-cyan-300">mcp.json</code>，或挂载服务端目录热装载的扩展。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            data-testid="bot-ext-folder-input"
            onChange={(e) => void handleImportChange(e)}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".md,.json"
            className="hidden"
            data-testid="bot-ext-file-input"
            onChange={(e) => void handleImportChange(e)}
          />
          <Button
            type="button"
            variant="secondary"
            className="px-2.5 py-1 text-[11px]"
            onClick={() => folderInputRef.current?.click()}
          >
            导入本机文件夹
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="px-2.5 py-1 text-[11px]"
            onClick={() => fileInputRef.current?.click()}
          >
            导入单文件
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="px-2.5 py-1 text-[11px]"
            disabled={catalogLoading}
            onClick={() => void onReloadCatalog()}
          >
            {catalogLoading ? '扫描中…' : '刷新服务端目录'}
          </Button>
        </div>
      </div>

      {/* 服务端目录状态提示 */}
      {catalog ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-800/80 bg-slate-900/50 px-3 py-1.5 font-mono text-[10px] text-slate-400">
          <span>
            服务端目录：<span className="text-slate-200">{catalog.extensions_dir}</span>
          </span>
          <span
            className={
              catalog.directory_exists ? 'text-emerald-300' : 'text-amber-300'
            }
          >
            {catalog.directory_exists ? '已就绪' : '目录尚未创建'}
          </span>
          <span>
            stdio MCP：{catalog.stdio_enabled ? '已开启' : '已关闭'}
            {catalog.stdio_enabled && !catalog.can_run_user_stdio ? '（仅服务端目录/管理员）' : ''}
          </span>
        </div>
      ) : null}

      {catalogError ? (
        <p className="mt-2 text-[11px] text-amber-300">服务端扩展目录暂不可用：{catalogError}</p>
      ) : null}

      {importFeedback ? (
        <p data-testid="bot-ext-import-feedback" className="mt-2 text-[11px] text-cyan-300">
          {importFeedback}
        </p>
      ) : null}

      {importWarnings.length > 0 || (catalog?.warnings?.length ?? 0) > 0 ? (
        <ul className="mt-2 space-y-0.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          {[...importWarnings, ...(catalog?.warnings ?? [])].map((w, idx) => (
            <li key={idx}>• {w}</li>
          ))}
        </ul>
      ) : null}

      {/* 分页 Tab */}
      <div className="mt-3 flex flex-wrap gap-1.5 border-b border-slate-800/80 pb-2.5">
        {tabs.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={
                active
                  ? 'rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-3 py-1 text-xs font-medium text-cyan-200'
                  : 'rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-1 text-xs text-slate-400 transition hover:border-slate-700 hover:text-slate-200'
              }
            >
              {item.label}
              <span className="ml-1.5 rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px]">
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Plugins */}
      {tab === 'plugins' ? (
        <div className="mt-3 space-y-3">
          <div>
            <p className="mb-1.5 text-[11px] font-medium text-slate-400">服务端目录插件</p>
            {(catalog?.plugins ?? []).length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-800 px-3 py-3 text-center text-[11px] text-slate-500">
                服务端目录暂无 plugin.json，可在服务端放置{' '}
                <code>extensions/plugins/&lt;name&gt;/plugin.json</code> 后点击「刷新服务端目录」。
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {(catalog?.plugins ?? []).map((plugin) => {
                  const checked = extensions.server_plugins.includes(plugin.id);
                  return (
                    <label
                      key={plugin.id}
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3 transition hover:border-cyan-400/40"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          onChangeExtensions({
                            ...extensions,
                            server_plugins: toggleId(extensions.server_plugins, plugin.id),
                          })
                        }
                        className="mt-0.5 size-4 accent-cyan-400"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-slate-100">
                            {plugin.name}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            v{plugin.version ?? '0.1.0'}
                          </span>
                        </div>
                        {plugin.description ? (
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                            {plugin.description}
                          </p>
                        ) : null}
                        <p className="mt-1 font-mono text-[10px] text-cyan-300/80">
                          {plugin.skills?.length ?? 0} Skills · {plugin.mcp_servers?.length ?? 0}{' '}
                          MCP
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-medium text-slate-400">本机导入插件</p>
            {extensions.local_plugins.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                点击右上角「导入本机文件夹」选择包含 plugin.json 的插件目录即可装载。
              </p>
            ) : (
              <ul className="space-y-2">
                {extensions.local_plugins.map((plugin) => (
                  <li
                    key={plugin.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={plugin.enabled !== false}
                        onChange={(e) =>
                          onChangeExtensions({
                            ...extensions,
                            local_plugins: extensions.local_plugins.map((item) =>
                              item.id === plugin.id
                                ? { ...item, enabled: e.target.checked }
                                : item,
                            ),
                          })
                        }
                        className="mt-0.5 size-4 accent-cyan-400"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-slate-100">
                            {plugin.name}
                          </span>
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                            local · v{plugin.version ?? '0.1.0'}
                          </span>
                        </div>
                        {plugin.description ? (
                          <p className="mt-0.5 text-[11px] text-slate-400">{plugin.description}</p>
                        ) : null}
                        <p className="mt-1 font-mono text-[10px] text-cyan-300/80">
                          {plugin.skills?.length ?? 0} Skills · {plugin.mcp_servers?.length ?? 0}{' '}
                          MCP
                        </p>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExtensions({
                          ...extensions,
                          local_plugins: extensions.local_plugins.filter((p) => p.id !== plugin.id),
                        })
                      }
                      className="text-[11px] text-slate-400 transition hover:text-red-300"
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* Tab 2: Skills */}
      {tab === 'skills' ? (
        <div className="mt-3 space-y-3">
          {(catalog?.skills ?? []).length > 0 ? (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-slate-400">服务端目录 Skills</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {(catalog?.skills ?? []).map((skill) => {
                  const checked = extensions.server_skills.includes(skill.id);
                  return (
                    <label
                      key={skill.id}
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3 transition hover:border-cyan-400/40"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          onChangeExtensions({
                            ...extensions,
                            server_skills: toggleId(extensions.server_skills, skill.id),
                          })
                        }
                        className="mt-0.5 size-4 accent-cyan-400"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-slate-100">
                          {skill.name}
                        </span>
                        {skill.description ? (
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                            {skill.description}
                          </p>
                        ) : null}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-[11px] font-medium text-slate-400">本机导入 / 自定义 Skills</p>
              <button
                type="button"
                onClick={() => setAddingSkill((v) => !v)}
                className="text-[11px] text-cyan-300 transition hover:text-cyan-200"
              >
                {addingSkill ? '收起' : '+ 手动新建 Skill'}
              </button>
            </div>

            {addingSkill ? (
              <div className="mb-3 space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={newSkillName}
                    onChange={(e) => setNewSkillName(e.target.value)}
                    placeholder="Skill 名称（如 代码审查）"
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <input
                    value={newSkillDesc}
                    onChange={(e) => setNewSkillDesc(e.target.value)}
                    placeholder="简短描述（可选）"
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                </div>
                <textarea
                  value={newSkillContent}
                  onChange={(e) => setNewSkillContent(e.target.value)}
                  rows={3}
                  placeholder="粘贴 SKILL.md 指令正文（运行时会自动注入系统提示词）"
                  className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-2.5 py-1 text-[11px]"
                    onClick={() => setAddingSkill(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    className="px-2.5 py-1 text-[11px]"
                    onClick={handleAddLocalSkill}
                  >
                    添加到 Bot
                  </Button>
                </div>
              </div>
            ) : null}

            {extensions.local_skills.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                还没有本机 Skill，可导入 SKILL.md 或点击「+ 手动新建 Skill」。
              </p>
            ) : (
              <ul className="space-y-2">
                {extensions.local_skills.map((skill) => (
                  <li
                    key={skill.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={skill.enabled !== false}
                        onChange={(e) =>
                          onChangeExtensions({
                            ...extensions,
                            local_skills: extensions.local_skills.map((item) =>
                              item.id === skill.id
                                ? { ...item, enabled: e.target.checked }
                                : item,
                            ),
                          })
                        }
                        className="mt-0.5 size-4 accent-cyan-400"
                      />
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-slate-100">{skill.name}</span>
                        {skill.description ? (
                          <p className="mt-0.5 text-[11px] text-slate-400">{skill.description}</p>
                        ) : null}
                        <p className="mt-1 line-clamp-2 font-mono text-[10px] text-slate-500">
                          {skill.content}
                        </p>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExtensions({
                          ...extensions,
                          local_skills: extensions.local_skills.filter((s) => s.id !== skill.id),
                        })
                      }
                      className="text-[11px] text-slate-400 transition hover:text-red-300"
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* Tab 3: MCP */}
      {tab === 'mcp' ? (
        <div className="mt-3 space-y-3">
          {(catalog?.mcp_servers ?? []).length > 0 ? (
            <div>
              <p className="mb-1.5 text-[11px] font-medium text-slate-400">服务端目录 MCP</p>
              <ul className="space-y-2">
                {(catalog?.mcp_servers ?? []).map((srv) => {
                  const checked = extensions.server_mcp_servers.includes(srv.id);
                  const probeKey = `server:${srv.id}`;
                  const probe = probeResults[probeKey];
                  const transport = (srv.transport ?? 'streamable_http') as McpTransport;
                  return (
                    <li
                      key={srv.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              onChangeExtensions({
                                ...extensions,
                                server_mcp_servers: toggleId(extensions.server_mcp_servers, srv.id),
                              })
                            }
                            className="size-4 accent-cyan-400"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-slate-100">
                                {srv.name}
                              </span>
                              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                {TRANSPORT_LABEL[transport]}
                              </span>
                            </div>
                            <p className="truncate font-mono text-[10px] text-slate-500">
                              {transport === 'stdio'
                                ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                                : srv.url ?? ''}
                            </p>
                          </div>
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          className="px-2 py-1 text-[11px]"
                          disabled={probingKey === probeKey}
                          onClick={() => void runProbe(probeKey, { server_id: srv.id })}
                        >
                          {probingKey === probeKey ? '探测中…' : '探测工具'}
                        </Button>
                      </div>
                      {probe ? <ProbeBadge probe={probe} /> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-[11px] font-medium text-slate-400">本机导入 / 自定义 MCP</p>
              <button
                type="button"
                onClick={() => setAddingMcp((v) => !v)}
                className="text-[11px] text-cyan-300 transition hover:text-cyan-200"
              >
                {addingMcp ? '收起' : '+ 添加 MCP Server'}
              </button>
            </div>

            {addingMcp ? (
              <div className="mb-3 space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    value={newMcpId}
                    onChange={(e) => setNewMcpId(e.target.value)}
                    placeholder="ID（如 github）"
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <input
                    value={newMcpName}
                    onChange={(e) => setNewMcpName(e.target.value)}
                    placeholder="展示名称"
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  />
                  <select
                    value={newMcpTransport}
                    onChange={(e) => setNewMcpTransport(e.target.value as McpTransport)}
                    aria-label="MCP 传输协议"
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  >
                    <option value="streamable_http">Streamable HTTP</option>
                    <option value="sse">SSE</option>
                    <option value="stdio">本地 stdio</option>
                  </select>
                </div>

                {newMcpTransport === 'stdio' ? (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input
                      value={newMcpCommand}
                      onChange={(e) => setNewMcpCommand(e.target.value)}
                      placeholder="命令（如 npx / uvx / python）"
                      className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-400"
                    />
                    <input
                      value={newMcpArgs}
                      onChange={(e) => setNewMcpArgs(e.target.value)}
                      placeholder="参数（空格分隔，如 -y @modelcontextprotocol/server-memory）"
                      className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-4">
                    <input
                      value={newMcpUrl}
                      onChange={(e) => setNewMcpUrl(e.target.value)}
                      placeholder="http://127.0.0.1:3001/mcp 或 https://..."
                      className="sm:col-span-3 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-400"
                    />
                    <input
                      value={newMcpTimeout}
                      onChange={(e) => setNewMcpTimeout(e.target.value)}
                      placeholder="超时(秒)"
                      className="rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-400"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="px-2.5 py-1 text-[11px]"
                    onClick={() => setAddingMcp(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    className="px-2.5 py-1 text-[11px]"
                    onClick={handleAddLocalMcp}
                  >
                    添加 MCP
                  </Button>
                </div>
              </div>
            ) : null}

            {extensions.local_mcp_servers.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                还没有自定义 MCP，可导入 mcp.json 或点击「+ 添加 MCP Server」。
              </p>
            ) : (
              <ul className="space-y-2">
                {extensions.local_mcp_servers.map((srv) => {
                  const probeKey = `local:${srv.id}`;
                  const probe = probeResults[probeKey];
                  const transport = (srv.transport ?? 'streamable_http') as McpTransport;
                  return (
                    <li
                      key={srv.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={srv.enabled !== false}
                            onChange={(e) =>
                              onChangeExtensions({
                                ...extensions,
                                local_mcp_servers: extensions.local_mcp_servers.map((item) =>
                                  item.id === srv.id
                                    ? { ...item, enabled: e.target.checked }
                                    : item,
                                ),
                              })
                            }
                            className="size-4 accent-cyan-400"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-slate-100">
                                {srv.name}
                              </span>
                              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                {TRANSPORT_LABEL[transport]}
                              </span>
                            </div>
                            <p className="truncate font-mono text-[10px] text-slate-500">
                              {transport === 'stdio'
                                ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                                : srv.url ?? ''}
                            </p>
                          </div>
                        </label>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            className="px-2 py-1 text-[11px]"
                            disabled={probingKey === probeKey}
                            onClick={() => void runProbe(probeKey, { server: srv })}
                          >
                            {probingKey === probeKey ? '探测中…' : '探测工具'}
                          </Button>
                          <button
                            type="button"
                            onClick={() =>
                              onChangeExtensions({
                                ...extensions,
                                local_mcp_servers: extensions.local_mcp_servers.filter(
                                  (m) => m.id !== srv.id,
                                ),
                              })
                            }
                            className="text-[11px] text-slate-400 transition hover:text-red-300"
                          >
                            移除
                          </button>
                        </div>
                      </div>
                      {probe ? <ProbeBadge probe={probe} /> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* Tab 4: 内置工具 */}
      {tab === 'tools' ? (
        <div className="mt-3">
          {(catalog?.builtin_tools ?? []).length === 0 ? (
            <p className="text-[11px] text-slate-500">正在加载服务端内置工具目录…</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {(catalog?.builtin_tools ?? []).map((tool) => {
                const checked = selectedTools.includes(tool.name);
                return (
                  <label
                    key={tool.name}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3 transition hover:border-cyan-400/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onChangeTools(toggleId(selectedTools, tool.name))}
                      className="mt-0.5 size-4 accent-cyan-400"
                    />
                    <div className="min-w-0">
                      <span className="block truncate font-mono text-xs text-slate-100">
                        {tool.name}
                      </span>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                        {tool.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ProbeBadge({ probe }: { probe: McpProbeOut }) {
  if (!probe.ok) {
    return (
      <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300">
        探测失败：{probe.error ?? '无法连接'}
      </p>
    );
  }
  const tools = probe.tools ?? [];
  return (
    <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          连接成功{probe.server_name ? ` · ${probe.server_name}` : ''}
          {probe.latency_ms ? ` · ${probe.latency_ms}ms` : ''}
        </span>
        <span className="font-mono text-[10px] text-emerald-300">
          发现 {tools.length} 个工具
        </span>
      </div>
      {tools.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {tools.map((t) => (
            <span
              key={t.registered_name}
              title={t.description || t.name}
              className="rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200"
            >
              {t.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
