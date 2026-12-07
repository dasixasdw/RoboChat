import { describe, expect, it } from 'vitest';

import {
  countBotExtensions,
  emptyBotExtensions,
  importLocalExtensionFiles,
  mergeBotParams,
  parseMcpJson,
  parseSkillMarkdown,
  splitBotParams,
} from './localExtensions';

function fakeFile(content: string, name: string, relativePath?: string): File {
  const file = new File([content], name, { type: 'text/plain' });
  if (relativePath) {
    Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  }
  return file;
}

describe('localExtensions：本地 Plugins / Skills / MCP 解析', () => {
  it('解析标准 SKILL.md frontmatter 与正文', () => {
    const skill = parseSkillMarkdown(
      `---\nname: Rust Reviewer\ndescription: 检查 Rust 安全性\ntags: [rust, safety]\n---\n\n请重点检查 unsafe 块。`,
      'rust-review',
    );
    expect(skill.id).toBe('Rust-Reviewer');
    expect(skill.name).toBe('Rust Reviewer');
    expect(skill.description).toBe('检查 Rust 安全性');
    expect(skill.tags).toEqual(['rust', 'safety']);
    expect(skill.content).toContain('unsafe');
  });

  it('解析 mcp.json（Claude mcpServers 格式）', () => {
    const { servers, warnings } = parseMcpJson({
      mcpServers: {
        git: { command: 'uvx', args: ['mcp-server-git'] },
        docs: { url: 'http://127.0.0.1:8088/mcp', transport: 'streamable_http' },
      },
    });
    expect(warnings).toEqual([]);
    expect(servers).toHaveLength(2);
    expect(servers.find((s) => s.id === 'git')?.transport).toBe('stdio');
    expect(servers.find((s) => s.id === 'docs')?.transport).toBe('streamable_http');
  });

  it('导入混合本机目录：自动把 plugin.json 同目录的 SKILL.md 和 mcp.json 归入插件包', async () => {
    const files = [
      fakeFile(
        JSON.stringify({
          id: 'ops-suite',
          name: 'Ops Suite',
          version: '1.0.0',
          prompt_append: '按步骤回复',
        }),
        'plugin.json',
        'extensions/plugins/ops-suite/plugin.json',
      ),
      fakeFile(
        '---\nname: Log Triage\n---\n优先检查 ERROR 日志。',
        'SKILL.md',
        'extensions/plugins/ops-suite/skills/log/SKILL.md',
      ),
      fakeFile(
        JSON.stringify({ mcpServers: { prom: { url: 'http://127.0.0.1:9090/mcp' } } }),
        'mcp.json',
        'extensions/plugins/ops-suite/mcp.json',
      ),
      fakeFile(
        '---\nname: SQL Guard\n---\n禁止拼接 SQL。',
        'SKILL.md',
        'extensions/skills/sql-guard/SKILL.md',
      ),
      fakeFile('# 说明文档', 'README.md', 'extensions/README.md'),
    ];

    const res = await importLocalExtensionFiles(files);
    expect(res.warnings).toEqual([]);
    expect(res.plugins).toHaveLength(1);
    expect(res.plugins[0]?.id).toBe('ops-suite');
    expect(res.plugins[0]?.skills).toHaveLength(1);
    expect(res.plugins[0]?.mcp_servers).toHaveLength(1);
    expect(res.skills).toHaveLength(1);
    expect(res.skills[0]?.id).toBe('SQL-Guard');
    expect(res.mcpServers).toHaveLength(0);
  });

  it('splitBotParams / mergeBotParams / countBotExtensions 保持采样参数与扩展独立', () => {
    const ext = {
      ...emptyBotExtensions(),
      server_skills: ['code-review'],
      local_mcp_servers: [
        {
          id: 'docs',
          name: 'Docs',
          transport: 'streamable_http' as const,
          url: 'http://127.0.0.1:8080/mcp',
          timeout_seconds: 15,
          source: 'local' as const,
          enabled: true,
        },
      ],
    };
    const merged = mergeBotParams({ temperature: 0.6 }, ext);
    expect(merged?.temperature).toBe(0.6);
    expect(merged?.extensions).toBeDefined();

    const split = splitBotParams(merged);
    expect(split.samplingParams).toEqual({ temperature: 0.6 });
    expect(split.extensions.server_skills).toEqual(['code-review']);
    expect(countBotExtensions(merged, ['calculator'])).toEqual({
      plugins: 0,
      skills: 1,
      mcpServers: 1,
      tools: 1,
    });
  });
});
