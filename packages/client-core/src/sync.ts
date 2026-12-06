import type { SyncAfterResponse, SyncConversation, SyncMessage, SyncStateResponse } from './models';

export interface SyncTransport {
  state(): Promise<SyncStateResponse>;
  after(cursor: string, limit?: number): Promise<SyncAfterResponse>;
}

export interface ConversationSyncSnapshot {
  conversation: SyncConversation;
  synced_seq: number;
  messages: SyncMessage[];
  pending: SyncMessage[];
}

export interface SyncEngineSnapshot {
  version: 1;
  cursor: string | null;
  conversations: ConversationSyncSnapshot[];
}

export interface SyncRunOptions {
  /** 丢弃当前游标，重新以 /sync/state 建基线。 */
  forceState?: boolean;
  /** 增量补拉每页条数。 */
  limit?: number;
}

export interface SyncRunResult {
  baselined: boolean;
  pages: number;
  has_more: boolean;
  full_resync: boolean;
  committed: SyncMessage[];
}

export interface SyncApplyResult {
  committed: SyncMessage[];
  buffered: number;
}

/** 服务端 `message.recalled` 事件的载荷（撤回只带定位信息，不带正文）。 */
export interface SyncRecallUpdate {
  message_id: string;
  conversation_id: string;
  seq: number;
  status?: string;
}

export interface SyncEngineOptions {
  /** 每会话最多在内存中保留的消息数，默认 1000。 */
  maxMessagesPerConversation?: number;
  /** 一次 sync 最多连续拉取的页数，防止异常服务端导致无限循环。 */
  maxPagesPerSync?: number;
  onMessagesCommitted?: (messages: SyncMessage[]) => void;
  onGap?: (conversationId: string, expectedSeq: number, receivedSeq: number) => void;
  onChange?: (snapshot: SyncEngineSnapshot) => void;
}

interface ConversationState {
  conversation: SyncConversation;
  syncedSeq: number;
  committed: Map<number, SyncMessage>;
  pending: Map<number, SyncMessage>;
}

/**
 * 串行同步引擎。
 *
 * - `sync()` 是新会话/重连入口：首次调用建立 state 基线，之后通过 after 游标收敛；
 * - `applyMessage()` 接收实时事件，按会话 seq 排序、缓冲乱序、过滤重复；
 * - 所有公开操作通过单条 Promise 队列串行执行，避免增量页与实时事件交错破坏游标。
 */
export class SyncEngine {
  private readonly options: SyncEngineOptions;
  private readonly conversations = new Map<string, ConversationState>();
  private cursor: string | null = null;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: SyncEngineOptions = {}) {
    this.options = options;
  }

  get currentCursor(): string | null {
    return this.cursor;
  }

  snapshot(): SyncEngineSnapshot {
    return {
      version: 1,
      cursor: this.cursor,
      conversations: [...this.conversations.values()].map((state) => ({
        conversation: { ...state.conversation },
        synced_seq: state.syncedSeq,
        messages: sortedMessages(state.committed),
        pending: sortedMessages(state.pending),
      })),
    };
  }

  messages(conversationId: string): SyncMessage[] {
    return sortedMessages(this.conversations.get(conversationId)?.committed);
  }

  conversation(conversationId: string): SyncConversation | null {
    const conversation = this.conversations.get(conversationId)?.conversation;
    return conversation === undefined ? null : { ...conversation };
  }

  restore(snapshot: SyncEngineSnapshot | null | undefined): Promise<void> {
    return this.exclusive(() => {
      this.conversations.clear();
      this.cursor = snapshot?.cursor ?? null;
      if (snapshot?.version !== 1) return;

      for (const entry of snapshot.conversations) {
        const conversation = normalizeConversation(entry.conversation);
        const committed = new Map<number, SyncMessage>();
        const pending = new Map<number, SyncMessage>();
        for (const message of entry.messages) {
          if (message.conversation_id === conversation.id && message.seq > 0) {
            committed.set(message.seq, message);
          }
        }
        for (const message of entry.pending) {
          if (message.conversation_id === conversation.id && message.seq > entry.synced_seq) {
            pending.set(message.seq, message);
          }
        }
        this.conversations.set(conversation.id, {
          conversation,
          syncedSeq: Math.max(0, Math.min(entry.synced_seq, conversation.last_seq)),
          committed,
          pending,
        });
      }
      this.trimAll();
      this.notifyChange();
    });
  }

  clear(): Promise<void> {
    return this.exclusive(() => {
      this.conversations.clear();
      this.cursor = null;
      this.notifyChange();
    });
  }

  async sync(transport: SyncTransport, options: SyncRunOptions = {}): Promise<SyncRunResult> {
    return this.exclusive(async () => {
      const committed: SyncMessage[] = [];
      let baselined = false;
      let pages = 0;
      let hasMore = false;
      let fullResync = false;

      if (options.forceState === true || this.cursor === null) {
        const baseline = await transport.state();
        this.applyStateNow(baseline, committed);
        baselined = true;
      }

      const maxPages = Math.max(1, this.options.maxPagesPerSync ?? 20);
      while (this.cursor !== null && pages < maxPages) {
        const delta = await transport.after(this.cursor, options.limit);
        pages += 1;

        if (delta.full_resync_required === true) {
          const baseline = await transport.state();
          this.applyStateNow(baseline, committed);
          baselined = true;
          fullResync = true;
          hasMore = false;
          break;
        }

        this.applyDeltaNow(delta, committed);
        hasMore = delta.has_more === true;
        if (!hasMore) break;
      }

      this.trimAll();
      this.emitCommitted(committed);
      this.notifyChange();
      return { baselined, pages, has_more: hasMore, full_resync: fullResync, committed };
    });
  }

  applyState(state: SyncStateResponse): Promise<void> {
    return this.exclusive(() => {
      const committed: SyncMessage[] = [];
      this.applyStateNow(state, committed);
      this.trimAll();
      this.emitCommitted(committed);
      this.notifyChange();
    });
  }

  applyDelta(delta: SyncAfterResponse): Promise<SyncApplyResult> {
    return this.exclusive(() => {
      const committed: SyncMessage[] = [];
      this.applyDeltaNow(delta, committed);
      this.trimAll();
      this.emitCommitted(committed);
      this.notifyChange();
      return {
        committed,
        buffered: this.pendingCount(),
      };
    });
  }

  applyMessage(message: SyncMessage): Promise<SyncApplyResult> {
    return this.exclusive(() => {
      const committed: SyncMessage[] = [];
      const state = this.ensureConversation(message.conversation_id);
      state.conversation.last_seq = Math.max(state.conversation.last_seq, message.seq);
      this.applyMessageNow(state, message, committed);
      this.trimConversation(state);
      this.emitCommitted(committed);
      this.notifyChange();
      return {
        committed,
        buffered: state.pending.size,
      };
    });
  }

  /**
   * 应用「消息已撤回」的实时通知。
   *
   * 撤回不产生新 seq、`/sync/after` 补不到，所以必须由服务端主动推 `message.recalled`。
   * 这里只改本地已有的那条消息（committed 或 pending）：清空内容、置 `status=recalled`，
   * 然后 `notifyChange()` 让 UI 立刻重渲染成「已撤回」。
   *
   * 本地还没有这条消息时返回 false（例如离线期间被撤回、且尚未补拉）；
   * 这种情况由后续重新拉历史时拿到 `status=recalled` 的消息来收敛。
   */
  applyRecall(update: SyncRecallUpdate): Promise<boolean> {
    return this.exclusive(() => {
      const state = this.conversations.get(update.conversation_id);
      if (state === undefined) return false;
      const inCommitted = state.committed.get(update.seq);
      const existing = inCommitted ?? state.pending.get(update.seq);
      if (existing === undefined) return false;
      if (existing.status === 'recalled') return false;
      const next: SyncMessage = { ...existing, status: 'recalled', content: {} };
      if (inCommitted !== undefined) state.committed.set(update.seq, next);
      else state.pending.set(update.seq, next);
      this.notifyChange();
      return true;
    });
  }

  /**
   * 本地应用已读游标（markRead 成功后调用），使缓存持久化最新已读状态。
   *
   * 服务端只前进游标，这里同样只前进 `last_read_seq`，并据此重算 `unread`；
   * 不改变 `last_seq`（可能比服务端滞后，由下一次 sync 收敛）。
   */
  markRead(conversationId: string, lastReadSeq: number): Promise<void> {
    return this.exclusive(() => {
      const state = this.conversations.get(conversationId);
      if (state === undefined) return;
      state.conversation.last_read_seq = Math.max(
        state.conversation.last_read_seq ?? 0,
        Math.max(0, lastReadSeq),
      );
      state.conversation.unread = Math.max(
        0,
        state.conversation.last_seq - state.conversation.last_read_seq,
      );
      this.notifyChange();
    });
  }

  private applyStateNow(state: SyncStateResponse, committed: SyncMessage[]): void {
    const next = new Map<string, ConversationState>();
    for (const raw of state.conversations) {
      const conversation = normalizeConversation(raw);
      const previous = this.conversations.get(conversation.id);
      const committed = previous?.committed ?? new Map<number, SyncMessage>();
      const pending = previous?.pending ?? new Map<number, SyncMessage>();
      for (const seq of committed.keys()) {
        if (seq > conversation.last_seq) committed.delete(seq);
      }
      for (const seq of pending.keys()) {
        if (seq <= conversation.last_seq) pending.delete(seq);
      }
      next.set(conversation.id, {
        conversation,
        syncedSeq: conversation.last_seq,
        committed,
        pending,
      });
    }
    this.conversations.clear();
    for (const [id, conversation] of next) this.conversations.set(id, conversation);
    this.cursor = state.cursor;
    for (const conversation of this.conversations.values()) {
      this.drainPending(conversation, committed);
    }
  }

  private applyDeltaNow(delta: SyncAfterResponse, committed: SyncMessage[]): void {
    for (const conversation of delta.conversations ?? []) {
      const state = this.ensureConversation(conversation.id);
      state.conversation = { ...state.conversation, ...conversation };
    }
    for (const batch of delta.messages ?? []) {
      const state = this.ensureConversation(batch.conversation_id);
      state.conversation.last_seq = Math.max(
        state.conversation.last_seq,
        batch.latest_seq,
        ...(batch.items ?? []).map((message) => message.seq),
      );
      const items = [...(batch.items ?? [])].sort((left, right) => left.seq - right.seq);
      for (const message of items) this.applyMessageNow(state, message, committed);
    }
    this.cursor = delta.cursor;
  }

  private applyMessageNow(
    state: ConversationState,
    message: SyncMessage,
    committed: SyncMessage[],
  ): void {
    const existing = state.committed.get(message.seq);
    if (existing !== undefined) {
      if (messagesEqual(existing, message)) return;
      // 同一 seq 的后续事件是更新（例如 edited/recalled），不应再次计为新增消息。
      // 合并可保留 WS 消息的 sender 信息，同时吸收 REST 补拉带来的完整字段。
      state.committed.set(message.seq, { ...existing, ...message });
      return;
    }

    if (message.seq <= state.syncedSeq) return;
    const expected = state.syncedSeq + 1;
    if (message.seq > expected) {
      const pending = state.pending.get(message.seq);
      if (pending !== undefined && messagesEqual(pending, message)) return;
      state.pending.set(message.seq, message);
      this.options.onGap?.(state.conversation.id, expected, message.seq);
      return;
    }
    state.pending.set(message.seq, message);
    this.drainPending(state, committed);
  }

  private drainPending(state: ConversationState, committed: SyncMessage[]): void {
    let next = state.committed.get(state.syncedSeq + 1) ?? state.pending.get(state.syncedSeq + 1);
    while (next !== undefined) {
      state.pending.delete(next.seq);
      state.committed.set(next.seq, next);
      state.syncedSeq = next.seq;
      committed.push(next);
      next = state.committed.get(state.syncedSeq + 1) ?? state.pending.get(state.syncedSeq + 1);
    }
  }

  private ensureConversation(id: string): ConversationState {
    const existing = this.conversations.get(id);
    if (existing !== undefined) return existing;
    const created: ConversationState = {
      conversation: { id, last_seq: 0, last_read_seq: 0, unread: 0 },
      syncedSeq: 0,
      committed: new Map(),
      pending: new Map(),
    };
    this.conversations.set(id, created);
    return created;
  }

  private trimAll(): void {
    for (const state of this.conversations.values()) this.trimConversation(state);
  }

  private trimConversation(state: ConversationState): void {
    const limit = Math.max(1, this.options.maxMessagesPerConversation ?? 1000);
    while (state.committed.size > limit) {
      const oldest = sortedMessages(state.committed)[0];
      if (oldest === undefined) break;
      state.committed.delete(oldest.seq);
    }
  }

  private pendingCount(): number {
    let count = 0;
    for (const state of this.conversations.values()) count += state.pending.size;
    return count;
  }

  private emitCommitted(messages: SyncMessage[]): void {
    if (messages.length > 0) this.options.onMessagesCommitted?.(messages);
  }

  private notifyChange(): void {
    this.options.onChange?.(this.snapshot());
  }

  private exclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function normalizeConversation(conversation: SyncConversation): SyncConversation {
  return {
    ...conversation,
    last_seq: Math.max(0, conversation.last_seq),
    last_read_seq: Math.max(0, conversation.last_read_seq ?? 0),
    unread: Math.max(0, conversation.unread ?? 0),
  };
}

function sortedMessages(messages: Map<number, SyncMessage> | undefined): SyncMessage[] {
  if (messages === undefined) return [];
  return [...messages.values()].sort((left, right) => left.seq - right.seq);
}

function messagesEqual(left: SyncMessage, right: SyncMessage): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
