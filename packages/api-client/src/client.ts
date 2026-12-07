import { ApiError, isApiErrorPayload } from '@robochat/shared';

import type { components } from './generated/schema';

export type Schemas = components['schemas'];
export type UserOut = Schemas['UserOut'];
export type AuthResponse = Schemas['AuthResponse'];
export type TokenPair = Schemas['TokenPair'];
export type RegisterRequest = Schemas['RegisterRequest'];
export type LoginRequest = Schemas['LoginRequest'];
export type RefreshRequest = Schemas['RefreshRequest'];
export type UpdatePublicKeyRequest = Schemas['UpdatePublicKeyRequest'];
export type PublicKeyOut = Schemas['PublicKeyOut'];
export type ConversationOut = Schemas['ConversationOut'];
export type ConversationListOut = Schemas['ConversationListOut'];
export type ConversationCreateRequest = Schemas['ConversationCreateRequest'];
export type ConversationUpdateRequest = Schemas['ConversationUpdateRequest'];
export type ConversationMemberAddRequest = Schemas['ConversationMemberAddRequest'];
export type ConversationMemberUpdateRequest = Schemas['ConversationMemberUpdateRequest'];
export type MemberOut = Schemas['MemberOut'];
export type MessageOut = Schemas['MessageOut'];
export type MessagePageOut = Schemas['MessagePageOut'];
export type MessageSendRequest = Schemas['MessageSendRequest'];
export type SyncStateOut = Schemas['SyncStateOut'];
export type NetworkOverviewOut = Schemas['NetworkOverviewOut'];
export type AdminPresenceOut = Schemas['AdminPresenceOut'];
export type AdminUserListOut = Schemas['AdminUserListOut'];
export type NetworkConnectionOut = Schemas['NetworkConnectionOut'];
export type NetworkHostOut = Schemas['NetworkHostOut'];
export type NetworkServerOut = Schemas['NetworkServerOut'];
export type PresenceOut = Schemas['PresenceOut'];
export type PresenceListOut = Schemas['PresenceListOut'];
export type PeerPresenceOut = Schemas['PeerPresenceOut'];
export type PeerPresenceListOut = Schemas['PeerPresenceListOut'];
export type SyncAfterOut = Schemas['SyncAfterOut'];
export type UsageSummaryOut = Schemas['UsageSummaryOut'];
export type UsageRecordOut = Schemas['UsageRecordOut'];
export type UsageRecordListOut = Schemas['UsageRecordListOut'];
export type PublicUser = Schemas['UserPublic'];
export type UserBatchRequest = Schemas['UserBatchRequest'];
export type ReadStateOut = Schemas['ReadStateOut'];
export type FileOut = Schemas['FileOut'];
export type FileUploadOut = Schemas['FileUploadOut'];
export type FileListOut = Schemas['FileListOut'];
export type FileShareOut = Schemas['FileShareOut'];
export type BotPublicKeyOut = Schemas['BotPublicKeyOut'];
export type BotOut = Schemas['BotOut'];
export type BotListOut = Schemas['BotListOut'];
export type BotCreateRequest = Schemas['BotCreateRequest'];
export type BotUpdateRequest = Schemas['BotUpdateRequest'];
export type BotBindRequest = Schemas['BotBindRequest'];
export type BotTrigger = BotBindRequest['trigger'];
export type BotExtensionCatalogOut = Schemas['BotExtensionCatalogOut'];
export type BotPluginSpec = Schemas['BotPluginSpec'];
export type BotSkillSpec = Schemas['BotSkillSpec'];
export type BotMcpServerSpec = Schemas['BotMcpServerSpec'];
export type BuiltinToolOut = Schemas['BuiltinToolOut'];
export type McpProbeRequest = Schemas['McpProbeRequest'];
export type McpProbeOut = Schemas['McpProbeOut'];
export type McpToolSummaryOut = Schemas['McpToolSummaryOut'];
export type AIChatRequest = Schemas['AIChatRequest'];
export type AIChatOut = Schemas['AIChatOut'];
export type AIConfigOut = Schemas['AIConfigOut'];
export type AIRunCreateRequest = Schemas['AIRunCreateRequest'];
export type AIRunFinalizeRequest = Schemas['AIRunFinalizeRequest'];
export type AIRunOut = Schemas['AIRunOut'];
export type AIRunListOut = Schemas['AIRunListOut'];

/** 上传入参：`data` 必须是客户端加密后的密文。 */
export interface UploadFileInput {
  filename: string;
  /** 密文 sha256（hex），服务端用它做内容寻址与完整性校验。 */
  sha256: string;
  contentType?: string | null;
  data: Uint8Array | ArrayBuffer;
  /** 所属会话（会话内文件；独立传输不传）。 */
  conversationId?: string;
  /** 图片宽度（像素；仅图片消息）。 */
  imageWidth?: number;
  /** 图片高度（像素；仅图片消息）。 */
  imageHeight?: number;
  /** 图片格式（小写扩展名；仅图片消息）。 */
  imageFormat?: string;
}

/** 下载结果：密文 + 服务端摘要/文件名响应头。 */
export interface DownloadedFile {
  data: Uint8Array;
  sha256: string | null;
  filename: string | null;
}

export interface StickerCreateRequest {
  source_file_id: string;
  source_message_id?: string | null;
}

export interface StickerOut {
  id: string;
  account_id: string;
  source_file_id: string | null;
  file_id: string | null;
  source_message_id: string | null;
  width: number | null;
  height: number | null;
  format: string | null;
  size: number;
  created_at: string;
}

export interface StickerListOut {
  items: StickerOut[];
  total: number;
  limit: number;
}

export interface ApiClientOptions {
  /** 服务端地址，例如 http://127.0.0.1:8000 */
  baseUrl: string;
  /** 注入 fetch（测试 mock / 特殊运行时） */
  fetchImpl?: typeof fetch;
  /** 获取当前 access token（未登录返回 null） */
  getAccessToken?: () => string | null;
  /** 获取 refresh token（配置后 401 会自动静默续期并重放请求） */
  getRefreshToken?: () => string | null;
  /** 续期成功：上层持久化新 token */
  onTokensRefreshed?: (tokens: TokenPair) => void;
  /** refresh 也失败 / 未配置 refresh 时的 401：上层清登录态 */
  onSessionExpired?: () => void;
  /** @deprecated 兼容旧调用，等价于 onSessionExpired（未提供时使用） */
  onUnauthorized?: () => void;
}

interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
  /** 认证端点的刷新重试关闭（例如 refresh 自己） */
  allowRefresh?: boolean;
}

type FetchImpl = typeof fetch;

/**
 * RoboChat REST 客户端：类型全部来自 contracts/openapi.json 生成物。
 * 只封装传输、错误归一化与 401 自动续期；业务逻辑放 features/ 层。
 */
export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchImpl;
  private readonly options: ApiClientOptions;
  private refreshPromise: Promise<boolean> | null = null;

  constructor(options: ApiClientOptions) {
    this.options = options;
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  /** 单飞刷新：并发的 401 只触发一次 refresh。 */
  private async refreshAccessToken(): Promise<boolean> {
    const getRefreshToken = this.options.getRefreshToken;
    if (getRefreshToken === undefined) return false;
    if (this.refreshPromise === null) {
      this.refreshPromise = this.performRefresh(getRefreshToken).finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  private async performRefresh(getRefreshToken: () => string | null): Promise<boolean> {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    try {
      const tokens = await this.refresh(refreshToken);
      this.options.onTokensRefreshed?.(tokens);
      return true;
    } catch {
      return false;
    }
  }

  private expireSession(): void {
    (this.options.onSessionExpired ?? this.options.onUnauthorized)?.();
  }

  private async send(path: string, options: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { ...options.headers };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    return this.execute(
      path,
      {
        method: options.method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      },
      { auth: options.auth, allowRefresh: options.allowRefresh },
    );
  }

  /**
   * 底层请求：注入鉴权头、网络错误归一化、401 单飞刷新后重放。
   * JSON 与二进制（文件密文）接口共用，避免两套重试逻辑。
   */
  private async execute(
    path: string,
    init: { method: string; body?: BodyInit; headers?: Record<string, string> },
    options: { auth?: boolean; allowRefresh?: boolean } = {},
  ): Promise<Response> {
    const buildHeaders = (): Record<string, string> => {
      const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
      if (options.auth !== false) {
        const token = this.options.getAccessToken?.() ?? null;
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      return headers;
    };
    const url = `${this.baseUrl}${path}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: init.method,
        headers: buildHeaders(),
        body: init.body,
      });
    } catch (cause) {
      throw new ApiError('无法连接服务器，请检查网络或服务端是否启动', {
        code: 'NETWORK_ERROR',
        retryable: true,
        detail: { cause: String(cause) },
      });
    }

    if (
      response.status === 401 &&
      options.auth !== false &&
      options.allowRefresh !== false &&
      (await this.refreshAccessToken())
    ) {
      response = await this.fetchImpl(url, {
        method: init.method,
        headers: buildHeaders(),
        body: init.body,
      });
    }
    return response;
  }

  /** 二进制接口的错误归一化（响应体是错误 JSON 或空）。 */
  private async ensureOk(response: Response): Promise<void> {
    if (response.ok) return;
    if (response.status === 401) this.expireSession();
    const text = await response.text();
    let payload: unknown;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = undefined;
      }
    }
    if (isApiErrorPayload(payload)) throw ApiError.fromPayload(payload, response.status);
    throw new ApiError(`请求失败（HTTP ${response.status}）`, {
      status: response.status,
      code: 'UNKNOWN_ERROR',
    });
  }

  private async request<T>(path: string, options: RequestOptions): Promise<T> {
    const allowRefresh = options.auth !== false && options.allowRefresh !== false;
    let response = await this.send(path, options);

    if (response.status === 401 && allowRefresh) {
      const refreshed = await this.refreshAccessToken();
      if (refreshed) response = await this.send(path, options);
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    let payload: unknown = undefined;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = undefined;
      }
    }

    if (!response.ok) {
      if (response.status === 401 && options.auth !== false) this.expireSession();
      if (isApiErrorPayload(payload)) throw ApiError.fromPayload(payload, response.status);
      throw new ApiError(`请求失败（HTTP ${response.status}）`, {
        status: response.status,
        code: 'UNKNOWN_ERROR',
      });
    }

    return payload as T;
  }

  register(payload: RegisterRequest): Promise<AuthResponse> {
    return this.request<AuthResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: payload,
      auth: false,
    });
  }

  login(payload: LoginRequest): Promise<AuthResponse> {
    return this.request<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: payload,
      auth: false,
    });
  }

  refresh(refreshToken: string): Promise<TokenPair> {
    return this.request<TokenPair>('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refresh_token: refreshToken },
      auth: false,
      allowRefresh: false,
    });
  }

  logout(): Promise<void> {
    return this.request<void>('/api/v1/auth/logout', { method: 'POST' });
  }

  me(): Promise<UserOut> {
    return this.request<UserOut>('/api/v1/me', { method: 'GET' });
  }

  /** 上报 E2EE 公钥 / 多算法公钥包（algorithm 可为 P-256 / ML-KEM-768 / MULTI）。 */
  updatePublicKey(payload: UpdatePublicKeyRequest): Promise<PublicKeyOut> {
    return this.request<PublicKeyOut>('/api/v1/me/public-key', {
      method: 'PUT',
      body: payload,
    });
  }

  /** 查询某用户公钥（发送加密消息前取对方公钥）。 */
  getPublicKey(userId: string): Promise<PublicKeyOut> {
    return this.request<PublicKeyOut>(`/api/v1/users/${userId}/public-key`, {
      method: 'GET',
    });
  }

  /** 用户公开资料（会话成员 / 消息发送者展示）。 */
  getUser(userId: string): Promise<PublicUser> {
    return this.request<PublicUser>(`/api/v1/users/${userId}`, { method: 'GET' });
  }

  /** 按用户名搜索用户（新建会话 / 联系人）。 */
  searchUsers(query: string, limit = 20): Promise<PublicUser[]> {
    const search = new URLSearchParams({ q: query, limit: String(limit) });
    return this.request<PublicUser[]>(`/api/v1/users/search?${search.toString()}`, {
      method: 'GET',
    });
  }

  /** 批量获取用户公开资料（UI 渲染成员/发送者，缺失 ID 会被忽略）。 */
  getUsersBatch(userIds: string[]): Promise<PublicUser[]> {
    const payload: UserBatchRequest = { user_ids: userIds };
    return this.request<PublicUser[]>('/api/v1/users/batch', {
      method: 'POST',
      body: payload,
    });
  }

  /** 查询 Bot 公钥包（给 Bot 发加密消息前拉取）。 */
  getBotPublicKey(botId: string): Promise<BotPublicKeyOut> {
    return this.request<BotPublicKeyOut>(`/api/v1/bots/${botId}/public-key`, {
      method: 'GET',
    });
  }

  // ------------------------------------------------------------ Bot（M2-BOT）
  /** 列出我的 Bot。 */
  listBots(): Promise<BotListOut> {
    return this.request<BotListOut>('/api/v1/bots', { method: 'GET' });
  }

  /** 查询单个 Bot（仅 owner）。 */
  getBot(botId: string): Promise<BotOut> {
    return this.request<BotOut>(`/api/v1/bots/${botId}`, { method: 'GET' });
  }

  /** 创建 Bot（服务端生成并托管 ML-KEM 密钥）。 */
  createBot(payload: BotCreateRequest): Promise<BotOut> {
    return this.request<BotOut>('/api/v1/bots', { method: 'POST', body: payload });
  }

  /** 更新 Bot 配置（仅 owner）。 */
  updateBot(botId: string, payload: BotUpdateRequest): Promise<BotOut> {
    return this.request<BotOut>(`/api/v1/bots/${botId}`, {
      method: 'PATCH',
      body: payload,
    });
  }

  /** 删除 Bot（软删除，仅 owner）。 */
  deleteBot(botId: string): Promise<void> {
    return this.request<void>(`/api/v1/bots/${botId}`, { method: 'DELETE' });
  }

  /**
   * 把 Bot 绑定到会话（幂等）。
   * `trigger` 触发策略：`mention`（@bot，默认）/ `all`（全量）/ `command`（指令）。
   */
  bindBot(conversationId: string, botId: string, trigger?: BotTrigger): Promise<BotOut> {
    return this.request<BotOut>(`/api/v1/conversations/${conversationId}/bots/${botId}`, {
      method: 'POST',
      body: trigger === undefined ? undefined : { trigger },
    });
  }

  /** 把 Bot 从会话解绑（幂等）。 */
  unbindBot(conversationId: string, botId: string): Promise<void> {
    return this.request<void>(`/api/v1/conversations/${conversationId}/bots/${botId}`, {
      method: 'DELETE',
    });
  }

  /** 查询服务端本地扩展目录（Plugins / Skills / MCP）与内置工具目录。 */
  getBotExtensionCatalog(): Promise<BotExtensionCatalogOut> {
    return this.request<BotExtensionCatalogOut>('/api/v1/bots/extensions/catalog', {
      method: 'GET',
    });
  }

  /** 热重载服务端本地扩展目录（重新扫描 skills/plugins/mcp.json）。 */
  reloadBotExtensionCatalog(): Promise<BotExtensionCatalogOut> {
    return this.request<BotExtensionCatalogOut>('/api/v1/bots/extensions/reload', {
      method: 'POST',
    });
  }

  /** 探测 MCP Server 连通性与可用工具列表。 */
  probeBotMcp(payload: McpProbeRequest): Promise<McpProbeOut> {
    return this.request<McpProbeOut>('/api/v1/bots/extensions/mcp/probe', {
      method: 'POST',
      body: payload,
    });
  }

  // ------------------------------------------------------------ 会话 / 消息
  listConversations(): Promise<ConversationListOut> {
    return this.request<ConversationListOut>('/api/v1/conversations', { method: 'GET' });
  }

  createConversation(payload: ConversationCreateRequest): Promise<ConversationOut> {
    return this.request<ConversationOut>('/api/v1/conversations', {
      method: 'POST',
      body: payload,
    });
  }

  /** 会话详情（含 my_role / announcement，权限门控与群公告展示用）。 */
  getConversation(conversationId: string): Promise<ConversationOut> {
    return this.request<ConversationOut>(`/api/v1/conversations/${conversationId}`, {
      method: 'GET',
    });
  }

  listMembers(conversationId: string): Promise<MemberOut[]> {
    return this.request<MemberOut[]>(`/api/v1/conversations/${conversationId}/members`, {
      method: 'GET',
    });
  }

  /** 更新会话（群名 / 头像 / 群公告）。 */
  updateConversation(
    conversationId: string,
    payload: ConversationUpdateRequest,
  ): Promise<ConversationOut> {
    return this.request<ConversationOut>(`/api/v1/conversations/${conversationId}`, {
      method: 'PATCH',
      body: payload,
    });
  }

  /** 邀请成员（群主 / 管理员）。 */
  addMembers(
    conversationId: string,
    payload: ConversationMemberAddRequest,
  ): Promise<ConversationOut> {
    return this.request<ConversationOut>(`/api/v1/conversations/${conversationId}/members`, {
      method: 'POST',
      body: payload,
    });
  }

  /** 移除成员（群主 / 管理员踢人）或本人退群。 */
  removeMember(conversationId: string, memberId: string): Promise<void> {
    return this.request<void>(`/api/v1/conversations/${conversationId}/members/${memberId}`, {
      method: 'DELETE',
    });
  }

  /** 调整成员角色（仅群主，admin ↔ member）。 */
  updateMemberRole(
    conversationId: string,
    memberId: string,
    payload: ConversationMemberUpdateRequest,
  ): Promise<MemberOut> {
    return this.request<MemberOut>(
      `/api/v1/conversations/${conversationId}/members/${memberId}`,
      { method: 'PATCH', body: payload },
    );
  }

  sendMessage(conversationId: string, payload: MessageSendRequest): Promise<MessageOut> {
    return this.request<MessageOut>(`/api/v1/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: payload,
    });
  }

  listMessages(
    conversationId: string,
    params: { before_seq?: number; after_seq?: number; limit?: number } = {},
  ): Promise<MessagePageOut> {
    const search = new URLSearchParams();
    if (params.before_seq !== undefined) search.set('before_seq', String(params.before_seq));
    if (params.after_seq !== undefined) search.set('after_seq', String(params.after_seq));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    const query = search.toString();
    return this.request<MessagePageOut>(
      `/api/v1/conversations/${conversationId}/messages${query ? `?${query}` : ''}`,
      { method: 'GET' },
    );
  }

  /** 更新当前用户在某会话的已读游标（只前进），返回最新未读数。 */
  markRead(conversationId: string, seq: number): Promise<ReadStateOut> {
    return this.request<ReadStateOut>(`/api/v1/conversations/${conversationId}/read`, {
      method: 'POST',
      body: { seq },
    });
  }
  /**
   * 撤回消息（仅发送者，服务端限时 120s；owner/admin 可撤他人）。
   * 成功后服务端清空密文并广播 `message.recalled` 给其他成员。
   */
  recallMessage(messageId: string): Promise<MessageOut> {
    return this.request<MessageOut>(`/api/v1/messages/${messageId}/recall`, {
      method: 'POST',
    });
  }

  // ------------------------------------------------------------ 网络可视化
  /** 网络拓扑快照：服务器节点 + 主机聚合 + 连接明细（M4-VIZ）。 */
  getNetworkOverview(): Promise<NetworkOverviewOut> {
    return this.request<NetworkOverviewOut>('/api/v1/network/overview', { method: 'GET' });
  }

  adminPresence(): Promise<AdminPresenceOut> {
    return this.request<AdminPresenceOut>('/api/v1/admin/presence', { method: 'GET' });
  }

  adminUsers(params: {
    q?: string;
    online?: boolean;
    limit?: number;
    offset?: number;
  } = {}): Promise<AdminUserListOut> {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.online !== undefined) search.set('online', String(params.online));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.offset !== undefined) search.set('offset', String(params.offset));
    const suffix = search.size > 0 ? `?${search.toString()}` : '';
    return this.request<AdminUserListOut>(`/api/v1/admin/users${suffix}`, { method: 'GET' });
  }

  // ------------------------------------------------------------ 增量同步
  syncState(): Promise<SyncStateOut> {
    return this.request<SyncStateOut>('/api/v1/sync/state', { method: 'GET' });
  }

  syncAfter(cursor: string, limit?: number): Promise<SyncAfterOut> {
    const search = new URLSearchParams({ cursor });
    if (limit !== undefined) search.set('limit', String(limit));
    return this.request<SyncAfterOut>(`/api/v1/sync/after?${search.toString()}`, {
      method: 'GET',
    });
  }

  // ------------------------------------------------------------ 用量（M3-USAGE）
  /** 本月 token 用量与配额（按 Bot 维度汇总）。 */
  getUsageSummary(): Promise<UsageSummaryOut> {
    return this.request<UsageSummaryOut>('/api/v1/usage/summary', { method: 'GET' });
  }

  /** token 计量明细（可按 Bot / 会话过滤）。 */
  listUsageRecords(options: {
    botId?: string;
    conversationId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<UsageRecordListOut> {
    const search = new URLSearchParams();
    if (options.botId !== undefined) search.set('bot_id', options.botId);
    if (options.conversationId !== undefined) search.set('conversation_id', options.conversationId);
    if (options.limit !== undefined) search.set('limit', String(options.limit));
    if (options.offset !== undefined) search.set('offset', String(options.offset));
    const query = search.toString();
    return this.request<UsageRecordListOut>(`/api/v1/usage/records${query ? `?${query}` : ''}`, {
      method: 'GET',
    });
  }

  // ------------------------------------------------------------ AI
  /** 获取服务端 AI Provider 的非敏感配置（地址与默认模型）。 */
  getAIConfig(): Promise<AIConfigOut> {
    return this.request<AIConfigOut>('/api/v1/ai/config', { method: 'GET' });
  }

  /** 非流式 AI 对话。API Key 只放在请求头中。 */
  aiChat(apiKey: string, payload: Omit<AIChatRequest, 'stream'>): Promise<AIChatOut> {
    return this.request<AIChatOut>('/api/v1/ai/chat', {
      method: 'POST',
      headers: { 'X-AI-API-Key': apiKey },
      body: { ...payload, stream: false },
    });
  }

  /**
   * 建立 SSE 流并返回原始 Response，由调用方解析事件。
   * HTTP 错误会先归一化为 ApiError，不会把上游错误当作流交给 UI。
   */
  async streamAIChat(apiKey: string, payload: Omit<AIChatRequest, 'stream'>): Promise<Response> {
    const response = await this.execute(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Content-Type': 'application/json',
          'X-AI-API-Key': apiKey,
        },
        body: JSON.stringify({ ...payload, stream: true }),
      },
      { auth: true },
    );
    await this.ensureOk(response);
    return response;
  }

  /** 创建会话内 AI 运行；API 立即返回，Provider 由后台 Worker 执行。 */
  createAIRun(
    conversationId: string,
    apiKey: string,
    payload: AIRunCreateRequest,
  ): Promise<AIRunOut> {
    return this.request<AIRunOut>(`/api/v1/conversations/${conversationId}/ai-runs`, {
      method: 'POST',
      headers: { 'X-AI-API-Key': apiKey },
      body: payload,
    });
  }

  listAIRuns(conversationId: string, limit = 50): Promise<AIRunListOut> {
    const search = new URLSearchParams({ limit: String(limit) });
    return this.request<AIRunListOut>(
      `/api/v1/conversations/${conversationId}/ai-runs?${search.toString()}`,
      { method: 'GET' },
    );
  }

  getAIRun(runId: string): Promise<AIRunOut> {
    return this.request<AIRunOut>(`/api/v1/ai/runs/${runId}`, { method: 'GET' });
  }

  cancelAIRun(runId: string): Promise<AIRunOut> {
    return this.request<AIRunOut>(`/api/v1/ai/runs/${runId}/cancel`, { method: 'POST' });
  }

  retryAIRun(runId: string, apiKey?: string): Promise<AIRunOut> {
    return this.request<AIRunOut>(`/api/v1/ai/runs/${runId}/retry`, {
      method: 'POST',
      headers:
        apiKey === undefined || apiKey.length === 0 ? undefined : { 'X-AI-API-Key': apiKey },
    });
  }

  finalizeAIRun(runId: string, payload: AIRunFinalizeRequest): Promise<AIRunOut> {
    return this.request<AIRunOut>(`/api/v1/ai/runs/${runId}/finalize`, {
      method: 'POST',
      body: payload,
    });
  }

  // ------------------------------------------------------------ 文件传输
  /**
   * 上传客户端加密后的文件密文。
   * `data` 是密文字节；调用方负责用 `@robochat/crypto` 的 `encryptFile` 先加密。
   */
  async uploadFile(input: UploadFileInput): Promise<FileUploadOut> {
    const search = new URLSearchParams({ filename: input.filename, sha256: input.sha256 });
    if (input.contentType !== undefined && input.contentType !== null) {
      search.set('content_type', input.contentType);
    }
    if (input.conversationId !== undefined && input.conversationId.length > 0) {
      search.set('conversation_id', input.conversationId);
    }
    if (input.imageWidth !== undefined) search.set('image_width', String(input.imageWidth));
    if (input.imageHeight !== undefined) search.set('image_height', String(input.imageHeight));
    if (input.imageFormat !== undefined) search.set('image_format', input.imageFormat);
    const response = await this.execute(`/api/v1/files?${search.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: toBodyInit(input.data),
    });
    await this.ensureOk(response);
    return (await response.json()) as FileUploadOut;
  }

  /** 我的文件列表（含配额用量）。 */
  listFiles(): Promise<FileListOut> {
    return this.request<FileListOut>('/api/v1/files', { method: 'GET' });
  }

  /** 下载文件密文；`share` 为分享令牌（本人下载可省略）。 */
  /** 把文件关联到消息（发送成功后回填 message_id，可空操作）。 */
  linkFile(fileId: string, messageId: string): Promise<FileOut> {
    return this.request<FileOut>(`/api/v1/files/${fileId}/link`, {
      method: 'POST',
      body: { message_id: messageId },
    });
  }

  async downloadFile(
    fileId: string,
    options: { share?: string | null } = {},
  ): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    if (options.share) search.set('share', options.share);
    const query = search.toString();
    const response = await this.execute(`/api/v1/files/${fileId}${query ? `?${query}` : ''}`, {
      method: 'GET',
      headers: { Accept: 'application/octet-stream' },
    });
    await this.ensureOk(response);
    const buffer = await response.arrayBuffer();
    const encodedName = response.headers.get('X-Robochat-File-Name');
    return {
      data: new Uint8Array(buffer),
      sha256: response.headers.get('X-Robochat-File-Sha256'),
      filename: encodedName === null ? null : decodeURIComponent(encodedName),
    };
  }

  /** 删除文件（引用计数归零时服务端回收密文）。 */
  deleteFile(fileId: string): Promise<void> {
    return this.request<void>(`/api/v1/files/${fileId}`, { method: 'DELETE' });
  }

  /** 轮换分享令牌：旧分享地址立即失效，返回新的令牌。 */
  rotateFileShare(fileId: string): Promise<FileShareOut> {
    return this.request<FileShareOut>(`/api/v1/files/${fileId}/share`, { method: 'POST' });
  }

  // ------------------------------------------------------------ 在线状态（Presence）
  /** 查询与自己建立过通讯的联系人在线状态列表（按在线优先排序）。 */
  getPeerPresences(options: { onlineOnly?: boolean } = {}): Promise<PeerPresenceListOut> {
    const query = options.onlineOnly ? '?online_only=true' : '';
    return this.request<PeerPresenceListOut>(`/api/v1/presence/peers${query}`, { method: 'GET' });
  }

  /** 查询单个会话内成员的在线状态。 */
  getConversationPresence(conversationId: string): Promise<PresenceListOut> {
    return this.request<PresenceListOut>(`/api/v1/conversations/${conversationId}/presence`, {
      method: 'GET',
    });
  }

  /** 查询单个用户的在线状态（仅限本人或有共同会话的用户）。 */
  getUserPresence(userId: string): Promise<PresenceOut> {
    return this.request<PresenceOut>(`/api/v1/users/${userId}/presence`, { method: 'GET' });
  }

  // ------------------------------------------------------------ 个人表情包
  saveSticker(payload: StickerCreateRequest): Promise<StickerOut> {
    return this.request<StickerOut>('/api/v1/stickers', { method: 'POST', body: payload });
  }

  listStickers(): Promise<StickerListOut> {
    return this.request<StickerListOut>('/api/v1/stickers', { method: 'GET' });
  }

  deleteSticker(stickerId: string): Promise<void> {
    return this.request<void>(`/api/v1/stickers/${stickerId}`, { method: 'DELETE' });
  }
}

/** 把字节转成 fetch 可用的 body（复制成独立 ArrayBuffer，避免视图偏移问题）。 */
function toBodyInit(data: Uint8Array | ArrayBuffer): BodyInit {
  if (data instanceof ArrayBuffer) return data;
  return data.slice().buffer;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  return new ApiClient(options);
}
