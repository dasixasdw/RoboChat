/** 聊天输入框 `/` 工具指令弹窗纯逻辑。 */

export interface SlashCommandItem {
  /** 不含 `/` 的指令名，如 `summarize`、`find-skills` */
  command: string;
  /** 中文展示标题 */
  title: string;
  /** 用途简介 */
  description: string;
  /** 额外检索关键词（中文/别名） */
  keywords?: string[];
  /** 右侧分类徽章（Skill / 工具 / MCP） */
  badge?: string;
}

export interface ActiveSlashQuery {
  /** `/` 字符在文本中的下标 */
  start: number;
  /** 当前光标位置（不含） */
  end: number;
  /** `/` 之后到光标之间的搜索关键字 */
  query: string;
}

export const DEFAULT_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    command: 'summarize',
    title: '总结上文（全群发言）',
    description: '汇总当前群聊所有人的发言要点、核心结论与待办事项',
    keywords: ['summary', '总结', '总结上文', '群聊', '汇总'],
    badge: 'Skill',
  },
  {
    command: 'find-skills',
    title: '查找可用 Skills 与工具',
    description: '搜索服务端与本机已装载的 Skills、Plugins、MCP 与内置工具',
    keywords: ['skills', 'skill', 'find', '技能', '工具', '插件'],
    badge: 'Skill',
  },
  {
    command: 'todos',
    title: '群聊待办事项',
    description: '查看、创建或完成当前会话的待办清单',
    keywords: ['todo', '待办', '任务'],
    badge: '工具',
  },
  {
    command: 'history',
    title: '回顾历史记录',
    description: '拉取当前会话最近的聊天记录并回答问题',
    keywords: ['历史', '回顾', '记录'],
    badge: '工具',
  },
  {
    command: 'time',
    title: '查询当前时间',
    description: '获取当前 UTC 或指定时区时间',
    keywords: ['时间', 'clock'],
    badge: '工具',
  },
  {
    command: 'calc',
    title: '安全计算器',
    description: '计算数学表达式（如 /calc (128+64)*2）',
    keywords: ['计算', 'math', 'calculator'],
    badge: '工具',
  },
];

/**
 * 判断光标是否位于消息开头的 `/指令` 输入态。
 * 仅在消息起始处（允许前导空白）触发，避免 URL（`https://...`）或正文斜杠误触发。
 */
export function findActiveSlashQuery(text: string, caret: number): ActiveSlashQuery | null {
  const pos = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, pos);
  const match = /^(\s*)\/([^\s/]*)$/.exec(before);
  if (match === null) return null;
  const leading = match[1] ?? '';
  const query = match[2] ?? '';
  return { start: leading.length, end: pos, query };
}

/** 按关键字过滤 `/` 工具指令（匹配指令名、标题、简介与别名）。 */
export function filterSlashCommands(
  commands: readonly SlashCommandItem[],
  query: string,
): SlashCommandItem[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...commands];
  return commands.filter((item) => {
    if (item.command.toLowerCase().includes(needle)) return true;
    if (item.title.toLowerCase().includes(needle)) return true;
    if (item.description.toLowerCase().includes(needle)) return true;
    return item.keywords?.some((kw) => kw.toLowerCase().includes(needle)) ?? false;
  });
}

/**
 * 将激活的 `/关键字` 替换为 `/command `；
 * 若会话已绑定默认 Bot 且后续文本未包含 `@BotName`，自动补上 `@BotName ` 以兼容所有触发策略。
 */
export function applySlashCommandSelection(
  text: string,
  range: ActiveSlashQuery,
  item: SlashCommandItem,
  defaultBotName?: string | null,
): { nextValue: string; nextCaret: number } {
  const tail = text.slice(range.end);
  const cleanBot = defaultBotName?.trim() ?? '';
  const shouldAppendBot =
    cleanBot.length > 0 && !tail.includes(`@${cleanBot}`) && !/\s/.test(cleanBot);
  const inserted = shouldAppendBot
    ? `/${item.command} @${cleanBot} `
    : `/${item.command} `;
  const nextValue = `${text.slice(0, range.start)}${inserted}${tail}`;
  return { nextValue, nextCaret: range.start + inserted.length };
}
