import type { BotMcpServerSpec, BotPluginSpec, BotSkillSpec } from '@robochat/api-client';

export type McpTransport = 'streamable_http' | 'sse' | 'stdio';

export interface BotExtensionsConfig {
  server_plugins: string[];
  server_skills: string[];
  server_mcp_servers: string[];
  local_plugins: BotPluginSpec[];
  local_skills: BotSkillSpec[];
  local_mcp_servers: BotMcpServerSpec[];
}

export interface LocalImportResult {
  plugins: BotPluginSpec[];
  skills: BotSkillSpec[];
  mcpServers: BotMcpServerSpec[];
  warnings: string[];
}

export interface BotExtensionCounts {
  plugins: number;
  skills: number;
  mcpServers: number;
  tools: number;
}

export function emptyBotExtensions(): BotExtensionsConfig {
  return {
    server_plugins: [],
    server_skills: [],
    server_mcp_servers: [],
    local_plugins: [],
    local_skills: [],
    local_mcp_servers: [],
  };
}

export function isBotExtensionsEmpty(ext: BotExtensionsConfig): boolean {
  return (
    ext.server_plugins.length === 0 &&
    ext.server_skills.length === 0 &&
    ext.server_mcp_servers.length === 0 &&
    ext.local_plugins.length === 0 &&
    ext.local_skills.length === 0 &&
    ext.local_mcp_servers.length === 0
  );
}

/** 将 Bot.params 拆分为「采样参数」与「extensions 扩展配置」，避免编辑界面互相干扰。 */
export function splitBotParams(params: Record<string, unknown> | null | undefined): {
  samplingParams: Record<string, unknown>;
  extensions: BotExtensionsConfig;
} {
  const samplingParams: Record<string, unknown> = {};
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    for (const [key, value] of Object.entries(params)) {
      if (key !== 'extensions') samplingParams[key] = value;
    }
  }
  const rawExt =
    params && typeof params === 'object' && !Array.isArray(params) ? params.extensions : undefined;
  return {
    samplingParams,
    extensions: normalizeBotExtensions(rawExt),
  };
}

export function normalizeBotExtensions(raw: unknown): BotExtensionsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyBotExtensions();
  }
  const rec = raw as Record<string, unknown>;
  const strArr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
  const objArr = <T>(v: unknown): T[] =>
    Array.isArray(v)
      ? v.filter((x): x is T => typeof x === 'object' && x !== null && !Array.isArray(x))
      : [];

  return {
    server_plugins: strArr(rec.server_plugins),
    server_skills: strArr(rec.server_skills),
    server_mcp_servers: strArr(rec.server_mcp_servers),
    local_plugins: objArr<BotPluginSpec>(rec.local_plugins),
    local_skills: objArr<BotSkillSpec>(rec.local_skills),
    local_mcp_servers: objArr<BotMcpServerSpec>(rec.local_mcp_servers),
  };
}

/** 将采样参数与扩展配置重新合并为提交给服务端的 Bot.params。 */
export function mergeBotParams(
  samplingParams: Record<string, unknown> | undefined,
  extensions: BotExtensionsConfig,
): Record<string, unknown> | undefined {
  const hasSampling = samplingParams !== undefined && Object.keys(samplingParams).length > 0;
  const hasExt = !isBotExtensionsEmpty(extensions);
  if (!hasSampling && !hasExt) return undefined;
  const merged: Record<string, unknown> = { ...(samplingParams ?? {}) };
  if (hasExt) {
    merged.extensions = extensions;
  } else {
    delete merged.extensions;
  }
  return merged;
}

export function countBotExtensions(
  params: Record<string, unknown> | null | undefined,
  tools: string[] | null | undefined,
): BotExtensionCounts {
  const { extensions } = splitBotParams(params);
  return {
    plugins:
      extensions.server_plugins.length +
      extensions.local_plugins.filter((p) => p.enabled !== false).length,
    skills:
      extensions.server_skills.length +
      extensions.local_skills.filter((s) => s.enabled !== false).length,
    mcpServers:
      extensions.server_mcp_servers.length +
      extensions.local_mcp_servers.filter((m) => m.enabled !== false).length,
    tools: Array.isArray(tools) ? tools.length : 0,
  };
}

export function sanitizeSlug(raw: string, fallback = 'item', maxLen = 64): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return (cleaned || fallback).slice(0, maxLen);
}

function unquote(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function parseSimpleFrontmatter(raw: string): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  let currentKey: string | null = null;
  let listBuf: string[] = [];

  const flush = () => {
    if (currentKey !== null && listBuf.length > 0) {
      result[currentKey] = [...listBuf];
    }
    currentKey = null;
    listBuf = [];
  };

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const stripped = line.trim();
    if (!stripped || stripped.startsWith('#')) continue;
    if (stripped.startsWith('- ') && currentKey !== null) {
      listBuf.push(unquote(stripped.slice(2).trim()));
      continue;
    }
    if (line.includes(':') && !line.startsWith(' ') && !line.startsWith('\t')) {
      flush();
      const idx = line.indexOf(':');
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      if (!key) continue;
      if (val === '') {
        currentKey = key;
        listBuf = [];
      } else if (val.startsWith('[') && val.endsWith(']')) {
        const inner = val.slice(1, -1).trim();
        result[key] = inner
          ? inner
              .split(',')
              .map((part) => unquote(part.trim()))
              .filter((part) => part.length > 0)
          : [];
      } else {
        result[key] = unquote(val);
      }
    }
  }
  flush();
  return result;
}

/** 解析标准 SKILL.md（YAML frontmatter + Markdown 正文）。 */
export function parseSkillMarkdown(
  text: string,
  fallbackId: string,
  source: 'local' | 'plugin' = 'local',
  pluginId: string | null = null,
): BotSkillSpec {
  const normalized = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  let frontmatter: Record<string, string | string[]> = {};
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---', 4);
    if (endIdx !== -1) {
      frontmatter = parseSimpleFrontmatter(normalized.slice(4, endIdx));
      body = normalized.slice(endIdx + 4).replace(/^\n+/, '');
    }
  }

  const rawName = (typeof frontmatter.name === 'string' && frontmatter.name.trim()) || fallbackId;
  const rawId = (typeof frontmatter.id === 'string' && frontmatter.id.trim()) || rawName;
  const id = sanitizeSlug(rawId, sanitizeSlug(fallbackId, 'skill'), 64);
  const content = body.trim().slice(0, 16_000);
  let description =
    typeof frontmatter.description === 'string' ? frontmatter.description.trim().slice(0, 512) : '';
  if (!description && content) {
    for (const line of content.split('\n')) {
      const cleaned = line.trim().replace(/^#+\s*/, '').trim();
      if (cleaned) {
        description = cleaned.slice(0, 200);
        break;
      }
    }
  }

  const tagsRaw = frontmatter.tags ?? frontmatter.triggers;
  let tags: string[] = [];
  if (Array.isArray(tagsRaw)) {
    tags = tagsRaw.map((t) => t.trim()).filter(Boolean).slice(0, 16);
  } else if (typeof tagsRaw === 'string') {
    tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 16);
  }

  return {
    id,
    name: rawName.slice(0, 64),
    description,
    content,
    tags,
    enabled: true,
    source,
    plugin_id: pluginId,
  };
}

/** 解析 mcp.json（支持 Claude/Cursor 的 `mcpServers` 对象与 `servers` 数组）。 */
export function parseMcpJson(
  rawData: unknown,
  source: 'local' | 'plugin' = 'local',
  pluginId: string | null = null,
): { servers: BotMcpServerSpec[]; warnings: string[] } {
  const servers: BotMcpServerSpec[] = [];
  const warnings: string[] = [];
  const entries: Array<[string, Record<string, unknown>]> = [];

  if (rawData && typeof rawData === 'object' && !Array.isArray(rawData)) {
    const obj = rawData as Record<string, unknown>;
    if (obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)) {
      for (const [k, v] of Object.entries(obj.mcpServers as Record<string, unknown>)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          entries.push([k, v as Record<string, unknown>]);
        } else {
          warnings.push(`mcpServers.${k} 不是合法对象，已跳过`);
        }
      }
    } else if (Array.isArray(obj.servers)) {
      obj.servers.forEach((item, idx) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          const key = String(rec.id ?? rec.name ?? `mcp-${idx + 1}`);
          entries.push([key, rec]);
        }
      });
    } else if ('url' in obj || 'command' in obj) {
      entries.push([String(obj.id ?? obj.name ?? 'mcp-server'), obj]);
    } else {
      warnings.push('mcp.json 缺少 mcpServers / servers 字段');
    }
  } else if (Array.isArray(rawData)) {
    rawData.forEach((item, idx) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        entries.push([String(rec.id ?? rec.name ?? `mcp-${idx + 1}`), rec]);
      }
    });
  } else {
    warnings.push('mcp.json 必须是 JSON 对象或数组');
  }

  for (const [rawKey, item] of entries) {
    const id = sanitizeSlug(String(item.id ?? rawKey), 'mcp', 32);
    const name = String(item.name ?? rawKey ?? id).trim().slice(0, 64) || id;
    const url = typeof item.url === 'string' && item.url.trim() ? item.url.trim() : null;
    const command =
      typeof item.command === 'string' && item.command.trim() ? item.command.trim() : null;
    const rawTransport = String(item.transport ?? item.type ?? '')
      .trim()
      .toLowerCase();

    let transport: McpTransport = 'streamable_http';
    if (rawTransport === 'stdio') transport = 'stdio';
    else if (rawTransport === 'sse') transport = 'sse';
    else if (
      rawTransport === 'http' ||
      rawTransport === 'streamable_http' ||
      rawTransport === 'streamable-http'
    ) {
      transport = 'streamable_http';
    } else if (command && !url) {
      transport = 'stdio';
    }

    const args = Array.isArray(item.args)
      ? item.args.map((a) => String(a)).slice(0, 32)
      : [];
    const env: Record<string, string> = {};
    if (item.env && typeof item.env === 'object' && !Array.isArray(item.env)) {
      for (const [ek, ev] of Object.entries(item.env as Record<string, unknown>)) {
        env[ek] = String(ev);
      }
    }
    const headers: Record<string, string> = {};
    if (item.headers && typeof item.headers === 'object' && !Array.isArray(item.headers)) {
      for (const [hk, hv] of Object.entries(item.headers as Record<string, unknown>)) {
        headers[hk] = String(hv);
      }
    }
    const allowedTools = Array.isArray(item.allowed_tools)
      ? item.allowed_tools.map((t) => String(t).trim()).filter(Boolean).slice(0, 64)
      : null;
    const rawTimeout = Number(item.timeout_seconds ?? item.timeout ?? 15);
    const timeoutSeconds = Number.isFinite(rawTimeout)
      ? Math.max(1, Math.min(rawTimeout, 60))
      : 15;

    servers.push({
      id,
      name,
      transport,
      enabled: item.enabled !== false,
      url,
      headers,
      command,
      args,
      env,
      cwd: typeof item.cwd === 'string' && item.cwd.trim() ? item.cwd.trim() : null,
      timeout_seconds: timeoutSeconds,
      allowed_tools: allowedTools,
      source,
      plugin_id: pluginId,
    });
  }

  return { servers, warnings };
}

function relativePathOf(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return (rel && rel.length > 0 ? rel : file.name).replace(/\\/g, '/');
}

function dirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

function baseNameOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

function parentFolderName(path: string): string {
  const dir = dirOf(path);
  if (!dir) return '';
  return baseNameOf(dir);
}

/**
 * 解析从本机选择的文件/目录（支持 plugin.json 包、SKILL.md、mcp.json 及混合扩展目录）。
 */
export async function importLocalExtensionFiles(files: File[]): Promise<LocalImportResult> {
  const plugins: BotPluginSpec[] = [];
  const skills: BotSkillSpec[] = [];
  const mcpServers: BotMcpServerSpec[] = [];
  const warnings: string[] = [];

  const entries = await Promise.all(
    files
      .filter((f) => {
        const lower = baseNameOf(relativePathOf(f)).toLowerCase();
        return lower.endsWith('.md') || lower.endsWith('.json');
      })
      .map(async (file) => ({
        file,
        path: relativePathOf(file),
        base: baseNameOf(relativePathOf(file)).toLowerCase(),
        text: await file.text(),
      })),
  );

  // 1. 先识别所有 plugin.json，按其所在目录归集同插件内的 skills/ 和 mcp.json
  const pluginRoots = new Map<string, BotPluginSpec>();
  for (const entry of entries) {
    if (entry.base !== 'plugin.json') continue;
    try {
      const parsed: unknown = JSON.parse(entry.text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        warnings.push(`${entry.path}: plugin.json 必须是 JSON 对象`);
        continue;
      }
      const raw = parsed as Record<string, unknown>;
      const dir = dirOf(entry.path);
      const fallbackName = parentFolderName(entry.path) || 'local-plugin';
      const pluginId = sanitizeSlug(String(raw.id ?? fallbackName), 'plugin', 64);
      const pluginSkills: BotSkillSpec[] = [];
      if (Array.isArray(raw.skills)) {
        raw.skills.forEach((item, idx) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const s = item as Record<string, unknown>;
            pluginSkills.push({
              id: sanitizeSlug(String(s.id ?? `${pluginId}-skill-${idx + 1}`), 'skill', 64),
              name: String(s.name ?? s.id ?? `Skill ${idx + 1}`).slice(0, 64),
              description: String(s.description ?? '').slice(0, 512),
              content: String(s.content ?? '').slice(0, 16_000),
              tags: Array.isArray(s.tags) ? s.tags.map(String).slice(0, 16) : [],
              enabled: s.enabled !== false,
              source: 'plugin',
              plugin_id: pluginId,
            });
          }
        });
      }
      const pluginMcps: BotMcpServerSpec[] = [];
      if (raw.mcpServers || raw.mcp_servers) {
        const mcpInput = raw.mcpServers
          ? { mcpServers: raw.mcpServers }
          : { servers: raw.mcp_servers };
        const parsedMcp = parseMcpJson(mcpInput, 'plugin', pluginId);
        pluginMcps.push(...parsedMcp.servers);
        warnings.push(...parsedMcp.warnings.map((w) => `${entry.path}: ${w}`));
      }
      const recTools = Array.isArray(raw.recommended_tools ?? raw.tools)
        ? ((raw.recommended_tools ?? raw.tools) as unknown[])
            .map((t) => String(t).trim())
            .filter(Boolean)
            .slice(0, 32)
        : [];

      const plugin: BotPluginSpec = {
        id: pluginId,
        name: String(raw.name ?? pluginId).trim().slice(0, 64) || pluginId,
        version: String(raw.version ?? '0.1.0').trim().slice(0, 32),
        description: String(raw.description ?? '').trim().slice(0, 512),
        enabled: raw.enabled !== false,
        prompt_append:
          typeof raw.prompt_append === 'string' && raw.prompt_append.trim()
            ? raw.prompt_append.trim().slice(0, 8_000)
            : null,
        skills: pluginSkills,
        mcp_servers: pluginMcps,
        recommended_tools: recTools,
        source: 'local',
      };
      pluginRoots.set(dir, plugin);
      plugins.push(plugin);
    } catch (cause) {
      warnings.push(
        `${entry.path}: 解析失败 (${cause instanceof Error ? cause.message : String(cause)})`,
      );
    }
  }

  const findOwnerPlugin = (filePath: string): BotPluginSpec | null => {
    let bestDir = '';
    let owner: BotPluginSpec | null = null;
    for (const [rootDir, plugin] of pluginRoots.entries()) {
      const matches = rootDir === '' || filePath.startsWith(`${rootDir}/`);
      if (matches && rootDir.length >= bestDir.length) {
        bestDir = rootDir;
        owner = plugin;
      }
    }
    return owner;
  };

  // 2. 解析 SKILL.md / *.md 与 mcp.json / mcp/*.json
  for (const entry of entries) {
    if (entry.base === 'plugin.json') continue;
    const ownerPlugin = findOwnerPlugin(entry.path);

    if (entry.base === 'skill.md' || entry.base.endsWith('.md')) {
      // 跳过普通 README.md，避免误导入说明文档
      if (entry.base === 'readme.md') continue;
      const fallback =
        entry.base === 'skill.md'
          ? parentFolderName(entry.path) || 'skill'
          : baseNameOf(entry.path).replace(/\.md$/i, '');
      const spec = parseSkillMarkdown(
        entry.text,
        fallback,
        ownerPlugin ? 'plugin' : 'local',
        ownerPlugin ? ownerPlugin.id : null,
      );
      if (ownerPlugin) {
        const list = ownerPlugin.skills ?? [];
        if (!list.some((s) => s.id === spec.id)) {
          ownerPlugin.skills = [...list, spec];
        }
      } else if (!skills.some((s) => s.id === spec.id)) {
        skills.push(spec);
      }
      continue;
    }

    if (entry.base === 'mcp.json' || entry.path.toLowerCase().includes('/mcp/') || entry.base.endsWith('.mcp.json')) {
      try {
        const parsed: unknown = JSON.parse(entry.text);
        const res = parseMcpJson(
          parsed,
          ownerPlugin ? 'plugin' : 'local',
          ownerPlugin ? ownerPlugin.id : null,
        );
        warnings.push(...res.warnings.map((w) => `${entry.path}: ${w}`));
        if (ownerPlugin) {
          const list = ownerPlugin.mcp_servers ?? [];
          for (const srv of res.servers) {
            if (!list.some((m) => m.id === srv.id)) list.push(srv);
          }
          ownerPlugin.mcp_servers = list;
        } else {
          for (const srv of res.servers) {
            if (!mcpServers.some((m) => m.id === srv.id)) mcpServers.push(srv);
          }
        }
      } catch (cause) {
        warnings.push(
          `${entry.path}: JSON 解析失败 (${cause instanceof Error ? cause.message : String(cause)})`,
        );
      }
    }
  }

  if (plugins.length === 0 && skills.length === 0 && mcpServers.length === 0 && warnings.length === 0) {
    warnings.push('未发现可装载的 plugin.json、SKILL.md 或 mcp.json 文件');
  }

  return { plugins, skills, mcpServers, warnings };
}
