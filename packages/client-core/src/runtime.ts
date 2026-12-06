import type { AnyWSEvent } from '@robochat/ws-protocol';

import type { ClientCache } from './cache';
import type {
  Outbox,
  OutboxEnqueueResult,
  OutboxFlushResult,
  OutboxMessageInput,
  OutboxSender,
} from './outbox';
import type { SyncEngine, SyncRunOptions, SyncRunResult, SyncTransport } from './sync';

export interface ClientCoreRuntimeOptions {
  sync: SyncEngine;
  outbox: Outbox;
  syncTransport: SyncTransport;
  outboxSender: OutboxSender;
  cache?: ClientCache;
  /** 实时消息出现 seq 缺口时自动触发一次增量同步，默认开启。 */
  autoSyncOnGap?: boolean;
}

export interface ResumeResult {
  sync: SyncRunResult;
  outbox: {
    sent: number;
    remaining: number;
    blocked: boolean;
  };
}

export type ClientCoreEventResult =
  | { handled: true; kind: 'message'; committed: number; buffered: number }
  | { handled: true; kind: 'ack'; applied: boolean }
  | { handled: true; kind: 'resync'; committed: number }
  | { handled: false };

/**
 * 连接恢复后的协调器：先拉齐服务端增量，再按原顺序冲刷离线消息，最后持久化。
 * ChatSocket 的 onStatusChange 在进入 connected 时调用 resume()。
 */
export class ClientCoreRuntime {
  private readonly options: ClientCoreRuntimeOptions;
  private restorePromise: Promise<void> | null = null;
  private persistTail: Promise<void> = Promise.resolve();
  private activeResume: Promise<ResumeResult> | null = null;

  constructor(options: ClientCoreRuntimeOptions) {
    this.options = options;
  }

  async restore(): Promise<void> {
    await this.ensureRestored();
  }

  resume(): Promise<ResumeResult> {
    if (this.activeResume !== null) return this.activeResume;
    const active = this.resumeInternal();
    this.activeResume = active.finally(() => {
      this.activeResume = null;
    });
    return this.activeResume;
  }

  async enqueue(input: OutboxMessageInput): Promise<OutboxEnqueueResult> {
    await this.ensureRestored();
    const result = await this.options.outbox.enqueue(input);
    await this.persist();
    return result;
  }

  async flushOutbox(): Promise<OutboxFlushResult> {
    await this.ensureRestored();
    const result = await this.options.outbox.flush(this.options.outboxSender);
    await this.persist();
    return result;
  }

  async syncNow(options: SyncRunOptions = {}): Promise<SyncRunResult> {
    await this.ensureRestored();
    const result = await this.options.sync.sync(this.options.syncTransport, options);
    await this.persist();
    return result;
  }

  async handleEvent(event: AnyWSEvent): Promise<ClientCoreEventResult> {
    await this.ensureRestored();
    switch (event.type) {
      case 'message.created':
      case 'message.updated':
      case 'message.completed': {
        const result = await this.options.sync.applyMessage(event.data.message);
        let committed = result.committed.length;
        let buffered = result.buffered;
        if (buffered > 0 && this.options.autoSyncOnGap !== false) {
          const healed = await this.options.sync.sync(this.options.syncTransport);
          committed += healed.committed.length;
          buffered = this.options.sync
            .snapshot()
            .conversations.reduce((total, conversation) => total + conversation.pending.length, 0);
        }
        await this.persist();
        return {
          handled: true,
          kind: 'message',
          committed,
          buffered,
        };
      }
      case 'message.recalled': {
        // 撤回不产生新 seq：服务端主动推，这里把本地消息改成「已撤回」并通知 UI。
        const applied = await this.options.sync.applyRecall(event.data);
        if (applied) await this.persist();
        return { handled: true, kind: 'message', committed: 0, buffered: 0 };
      }
      case 'message.ack': {
        const applied = await this.options.outbox.acknowledge(event.data);
        await this.persist();
        return { handled: true, kind: 'ack', applied };
      }
      case 'sync.required': {
        const result = await this.options.sync.sync(this.options.syncTransport, {
          forceState: true,
        });
        const outbox = await this.options.outbox.flush(this.options.outboxSender);
        await this.persist();
        return {
          handled: true,
          kind: 'resync',
          committed: result.committed.length + outbox.sent,
        };
      }
      default:
        return { handled: false };
    }
  }

  private async resumeInternal(): Promise<ResumeResult> {
    await this.ensureRestored();
    const sync = await this.options.sync.sync(this.options.syncTransport);
    const outbox = await this.flushOutbox();
    await this.persist();
    return { sync, outbox };
  }

  private ensureRestored(): Promise<void> {
    if (this.restorePromise === null) {
      this.restorePromise = this.restoreInternal();
    }
    return this.restorePromise;
  }

  private async restoreInternal(): Promise<void> {
    try {
      const cached = await this.options.cache?.load();
      await this.options.sync.restore(cached?.sync);
      await this.options.outbox.restore(cached?.outbox);
    } catch (error) {
      this.restorePromise = null;
      throw error;
    }
  }

  private persist(): Promise<void> {
    if (this.options.cache === undefined) return Promise.resolve();
    const result = this.persistTail.then(async () => {
      await this.options.cache?.save({
        version: 1,
        sync: this.options.sync.snapshot(),
        outbox: this.options.outbox.snapshot(),
      });
    });
    this.persistTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
