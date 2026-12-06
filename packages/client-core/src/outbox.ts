import type { MessageAck } from './models';

export type OutboxStatus = 'pending' | 'sending' | 'failed';

/** 消息中 @ 提及的主体（明文元数据，供服务端 Bot 触发判定；正文仍是密文）。 */
export interface OutboxMention {
  principal_type: 'user' | 'bot';
  principal_id: string;
  kind: 'mention' | 'command';
}

export interface OutboxMessageInput {
  client_msg_id: string;
  conversation_id: string;
  kind?: 'text' | 'file' | 'image';
  content: unknown;
  reply_to_message_id?: string | null;
  /** 明文输入阶段的提及/指令元数据；离线重试时随条目一起持久化并原样重发。 */
  mentions?: OutboxMention[];
}

export interface OutboxItem extends OutboxMessageInput {
  enqueued_at: number;
  attempts: number;
  status: OutboxStatus;
  last_error?: string;
}

export interface OutboxSnapshot {
  version: 1;
  items: OutboxItem[];
  acknowledged: string[];
}

export type OutboxEnqueueStatus = 'queued' | 'duplicate' | 'acknowledged';

export interface OutboxEnqueueResult {
  status: OutboxEnqueueStatus;
  item: OutboxItem;
}

export interface OutboxSender {
  send(item: OutboxItem): Promise<MessageAck>;
}

export interface OutboxFlushResult {
  sent: number;
  remaining: number;
  blocked: boolean;
}

export interface OutboxOptions {
  maxAttempts?: number;
  acknowledgedLimit?: number;
  now?: () => number;
  onChange?: (snapshot: OutboxSnapshot) => void;
}

interface RetryableErrorLike {
  retryable?: unknown;
  message?: unknown;
  code?: unknown;
}

/**
 * 离线 outbox。
 *
 * 队列以 client_msg_id 去重并持久化；flush 串行发送，前一条未成功前不会越过它。
 * 网络错误默认可重试，显式 `{ retryable: false }` 或达到 maxAttempts 后标记 failed。
 */
export class Outbox {
  private readonly maxAttempts: number;
  private readonly acknowledgedLimit: number;
  private readonly now: () => number;
  private readonly onChange: ((snapshot: OutboxSnapshot) => void) | undefined;
  private items: OutboxItem[] = [];
  private acknowledged = new Set<string>();
  private activeFlush: Promise<OutboxFlushResult> | null = null;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: OutboxOptions = {}) {
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.acknowledgedLimit = Math.max(1, options.acknowledgedLimit ?? 1000);
    this.now = options.now ?? Date.now;
    this.onChange = options.onChange;
  }

  snapshot(): OutboxSnapshot {
    return {
      version: 1,
      items: this.items.map((item) => ({ ...item })),
      acknowledged: [...this.acknowledged],
    };
  }

  entries(): OutboxItem[] {
    return this.items.map((item) => ({ ...item }));
  }

  restore(snapshot: OutboxSnapshot | null | undefined): Promise<void> {
    return this.exclusive(() => {
      const restoredItems = new Map<string, OutboxItem>();
      this.acknowledged.clear();
      if (snapshot?.version !== 1) {
        this.items = [];
        this.notifyChange();
        return;
      }
      for (const acknowledged of snapshot.acknowledged) this.acknowledged.add(acknowledged);
      for (const item of snapshot.items) {
        if (item.client_msg_id.length === 0 || this.acknowledged.has(item.client_msg_id)) continue;
        restoredItems.set(item.client_msg_id, {
          ...item,
          attempts: Math.max(0, item.attempts),
          // 进程崩溃时可能停在 sending，恢复后必须重新进入可发送状态。
          status: item.status === 'failed' ? 'failed' : 'pending',
        });
      }
      this.items = [...restoredItems.values()];
      this.trimAcknowledged();
      this.notifyChange();
    });
  }

  enqueue(input: OutboxMessageInput): Promise<OutboxEnqueueResult> {
    return this.exclusive(() => {
      const existing = this.items.find((item) => item.client_msg_id === input.client_msg_id);
      if (existing !== undefined) return { status: 'duplicate', item: { ...existing } };
      if (this.acknowledged.has(input.client_msg_id)) {
        return {
          status: 'acknowledged',
          item: {
            ...input,
            enqueued_at: this.now(),
            attempts: 1,
            status: 'pending',
          },
        };
      }

      const item: OutboxItem = {
        ...input,
        enqueued_at: this.now(),
        attempts: 0,
        status: 'pending',
      };
      this.items.push(item);
      this.notifyChange();
      return { status: 'queued', item: { ...item } };
    });
  }

  retryFailed(clientMsgId?: string): Promise<void> {
    return this.exclusive(() => {
      for (const item of this.items) {
        if (
          item.status === 'failed' &&
          (clientMsgId === undefined || item.client_msg_id === clientMsgId)
        ) {
          item.status = 'pending';
          item.attempts = 0;
          delete item.last_error;
        }
      }
      this.notifyChange();
    });
  }

  acknowledge(ack: MessageAck): Promise<boolean> {
    return this.exclusive(() => this.acknowledgeNow(ack));
  }

  flush(sender: OutboxSender): Promise<OutboxFlushResult> {
    if (this.activeFlush !== null) return this.activeFlush;
    // 不在 flush 期间持有 outbox 总锁：ack 事件可能通过上层回调进来，
    // sender 也可能等待该 ack，持锁等待会造成死锁。
    const active = this.flushInternal(sender);
    this.activeFlush = active.finally(() => {
      this.activeFlush = null;
    });
    return this.activeFlush;
  }

  private async flushInternal(sender: OutboxSender): Promise<OutboxFlushResult> {
    let sent = 0;
    let blocked = false;

    while (this.items.length > 0) {
      const item = this.items[0];
      if (item === undefined) break;
      if (item.status === 'failed') break;
      item.status = 'sending';
      item.attempts += 1;
      delete item.last_error;
      this.notifyChange();

      try {
        const ack = await sender.send({ ...item });
        if (ack.client_msg_id !== item.client_msg_id) {
          throw new Error(
            `消息回执 client_msg_id 不匹配：期望 ${item.client_msg_id}，收到 ${ack.client_msg_id}`,
          );
        }
        this.acknowledgeNow(ack);
        sent += 1;
      } catch (error) {
        item.status = isRetryable(error) && item.attempts < this.maxAttempts ? 'pending' : 'failed';
        item.last_error = describeError(error);
        blocked = true;
        this.notifyChange();
        break;
      }
    }

    this.notifyChange();
    return { sent, remaining: this.items.length, blocked };
  }

  private acknowledgeNow(ack: MessageAck): boolean {
    const index = this.items.findIndex((item) => item.client_msg_id === ack.client_msg_id);
    const known = this.acknowledged.has(ack.client_msg_id);
    if (index >= 0) this.items.splice(index, 1);
    this.acknowledged.add(ack.client_msg_id);
    this.trimAcknowledged();
    if (index >= 0 || !known) this.notifyChange();
    return index >= 0 || !known;
  }

  private trimAcknowledged(): void {
    while (this.acknowledged.size > this.acknowledgedLimit) {
      const first = this.acknowledged.values().next().value;
      if (first === undefined) break;
      this.acknowledged.delete(first);
    }
  }

  private notifyChange(): void {
    this.onChange?.(this.snapshot());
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

function isRetryable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return true;
  const retryable = (error as RetryableErrorLike).retryable;
  return typeof retryable === 'boolean' ? retryable : true;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null) {
    const candidate = error as RetryableErrorLike;
    if (typeof candidate.message === 'string') return candidate.message;
    if (typeof candidate.code === 'string') return candidate.code;
  }
  return String(error);
}
