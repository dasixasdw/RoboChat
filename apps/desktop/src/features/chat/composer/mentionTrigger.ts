/** 聊天输入框 `@` 提及候选与光标替换纯逻辑（类似微信群聊 @ 弹窗）。 */

export interface MentionCandidate {
  id: string;
  type: 'bot' | 'user';
  name: string;
  subtitle?: string;
  avatarUrl?: string | null;
}

export interface ActiveMentionQuery {
  /** `@` 字符在文本中的下标 */
  start: number;
  /** 当前光标位置（不含） */
  end: number;
  /** `@` 之后到光标之间的搜索关键字 */
  query: string;
}

/**
 * 判断当前光标位置是否正处于 `@关键字` 输入态。
 *
 * - `@` 必须在行首或空白字符之后（避免邮箱 `foo@bar.com` 误触发）；
 * - `@` 与光标之间不能出现空白或另一个 `@`。
 */
export function findActiveMentionQuery(text: string, caret: number): ActiveMentionQuery | null {
  const pos = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, pos);
  const atIndex = before.lastIndexOf('@');
  if (atIndex === -1) return null;
  if (atIndex > 0 && !/\s/.test(before.charAt(atIndex - 1))) {
    return null;
  }
  const query = before.slice(atIndex + 1);
  if (/[\s@]/.test(query)) return null;
  return { start: atIndex, end: pos, query };
}

/** 按关键字过滤可 @ 成员（Bot 优先，支持名称与用户名模糊匹配）。 */
export function filterMentionCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
): MentionCandidate[] {
  const needle = query.trim().toLowerCase();
  const matched =
    needle.length === 0
      ? [...candidates]
      : candidates.filter((item) => {
          const nameHit = item.name.toLowerCase().includes(needle);
          const subHit = item.subtitle?.toLowerCase().includes(needle) ?? false;
          return nameHit || subHit;
        });

  return matched.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'bot' ? -1 : 1;
    return 0;
  });
}

/** 将激活的 `@关键字` 替换为 `@名称 ` 并返回新光标位置。 */
export function applyMentionSelection(
  text: string,
  range: ActiveMentionQuery,
  candidate: MentionCandidate,
): { nextValue: string; nextCaret: number } {
  const inserted = `@${candidate.name} `;
  const nextValue = `${text.slice(0, range.start)}${inserted}${text.slice(range.end)}`;
  return { nextValue, nextCaret: range.start + inserted.length };
}
