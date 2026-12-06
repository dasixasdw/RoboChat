/* eslint-disable */
/**
 * ⚠️ 自动生成文件，请勿手动修改。
 * 来源：contracts/ws-events.v1.json（服务端 Pydantic 模型导出，唯一事实源）
 * 重新生成：pnpm contracts
 */

// WS v1 事件联合类型（信封 + 全部事件负载）
export type AnyWSEvent = WSEventV1;
/**
 * v1 全量事件联合：契约导出与前端运行时校验的根模型。
 */
export type WSEventV1 =
  | AuthClientEvent
  | PingClientEvent
  | MessageSendClientEvent
  | MessageReadClientEvent
  | TypingStartClientEvent
  | TypingStopClientEvent
  | AICancelClientEvent
  | AIRetryClientEvent
  | AuthOkServerEvent
  | PongServerEvent
  | MessageAckServerEvent
  | MessageCreatedServerEvent
  | MessageUpdatedServerEvent
  | MessageRecalledServerEvent
  | MessageDeltaServerEvent
  | MessageCompletedServerEvent
  | MessageFailedServerEvent
  | AIFinalizeRequiredServerEvent
  | ReceiptReadServerEvent
  | TypingServerEvent
  | PresenceUpdateServerEvent
  | SyncRequiredServerEvent
  | ConversationMemberJoinedServerEvent
  | ConversationMemberLeftServerEvent
  | ConversationMemberRemovedServerEvent
  | ConversationMemberRoleChangedServerEvent
  | ConversationUpdatedServerEvent
  | NotificationUnreadServerEvent
  | ErrorServerEvent;
export type Token = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts = number;
export type Type = 'auth';
/**
 * 协议版本（当前 1）
 */
export type V = number;
export type Nonce = string | null;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id1 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo1 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts1 = number;
export type Type1 = 'ping';
/**
 * 协议版本（当前 1）
 */
export type V1 = number;
export type ClientMsgId = string;
/**
 * 加密算法标识
 */
export type Alg = string;
/**
 * 信封版本（1=ECDH，2=KEM）
 */
export type V2 = 1 | 2;
export type ConversationId = string;
export type Kind = 'text';
export type Kind1 = 'mention' | 'command';
export type PrincipalId = string;
export type PrincipalType = 'user' | 'bot';
export type Mentions = Mention[];
export type ReplyToMessageId = string | null;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id2 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo2 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts2 = number;
export type Type2 = 'message.send';
/**
 * 协议版本（当前 1）
 */
export type V3 = number;
export type ConversationId1 = string;
export type LastReadSeq = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id3 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo3 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts3 = number;
export type Type3 = 'message.read';
/**
 * 协议版本（当前 1）
 */
export type V4 = number;
export type ConversationId2 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id4 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo4 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts4 = number;
export type Type4 = 'typing.start';
/**
 * 协议版本（当前 1）
 */
export type V5 = number;
export type ConversationId3 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id5 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo5 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts5 = number;
export type Type5 = 'typing.stop';
/**
 * 协议版本（当前 1）
 */
export type V6 = number;
export type RunId = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id6 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo6 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts6 = number;
export type Type6 = 'ai.cancel';
/**
 * 协议版本（当前 1）
 */
export type V7 = number;
export type RunId1 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id7 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo7 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts7 = number;
export type Type7 = 'ai.retry';
/**
 * 协议版本（当前 1）
 */
export type V8 = number;
export type MaxMessageBytes = number;
export type WsOutbox = number;
export type ServerTime = string;
export type AvatarUrl = string | null;
export type Bio = string | null;
export type CreatedAt = string;
export type DisplayName = string;
export type Id8 = string;
export type IsSuperuser = boolean;
export type Status = string;
export type Username = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id9 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo8 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts8 = number;
export type Type8 = 'auth.ok';
/**
 * 协议版本（当前 1）
 */
export type V9 = number;
export type Nonce1 = string | null;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id10 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo9 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts9 = number;
export type Type9 = 'pong';
/**
 * 协议版本（当前 1）
 */
export type V10 = number;
export type ClientMsgId1 = string;
export type CreatedAt1 = string;
export type Duplicate = boolean;
export type MessageId = string;
export type Seq = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id11 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo10 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts10 = number;
export type Type10 = 'message.ack';
/**
 * 协议版本（当前 1）
 */
export type V11 = number;
export type Model = string | null;
export type Provider = string | null;
export type RunId2 = string | null;
export type TokensIn = number | null;
export type TokensOut = number | null;
export type ClientMsgId2 = string | null;
export type ConversationId4 = string;
export type CreatedAt2 = string;
export type EditedAt = string | null;
export type Id12 = string;
export type Kind2 = 'text';
export type ReplyToMessageId1 = string | null;
export type AvatarUrl1 = string | null;
export type DisplayName1 = string;
export type Id13 = string;
export type Type11 = 'user' | 'bot' | 'system';
export type Seq1 = number;
export type Status1 = 'active' | 'edited' | 'recalled' | 'interrupted' | 'deleted';
/**
 * 事件 ID（ULID/UUID）
 */
export type Id14 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo11 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts11 = number;
export type Type12 = 'message.created';
/**
 * 协议版本（当前 1）
 */
export type V12 = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id15 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo12 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts12 = number;
export type Type13 = 'message.updated';
/**
 * 协议版本（当前 1）
 */
export type V13 = number;
export type ConversationId5 = string;
export type MessageId1 = string;
export type Seq2 = number;
export type Status2 = 'recalled';
/**
 * 事件 ID（ULID/UUID）
 */
export type Id16 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo13 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts13 = number;
export type Type14 = 'message.recalled';
/**
 * 协议版本（当前 1）
 */
export type V14 = number;
export type BotId = string;
export type Chunk = string;
export type ConversationId6 = string;
export type DraftId = string;
export type Index = number;
export type RunId3 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id17 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo14 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts14 = number;
export type Type15 = 'message.delta';
/**
 * 协议版本（当前 1）
 */
export type V15 = number;
export type DraftId1 = string;
export type RunId4 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id18 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo15 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts15 = number;
export type Type16 = 'message.completed';
/**
 * 协议版本（当前 1）
 */
export type V16 = number;
export type Attempt = number;
export type ConversationId7 = string;
export type DraftId2 = string | null;
export type Code = string;
export type Detail = {
  [k: string]: unknown;
} | null;
export type Message = string;
export type RetryAfterMs = number | null;
export type Retryable = boolean;
export type Partial = string | null;
export type RunId5 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id19 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo16 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts16 = number;
export type Type17 = 'message.failed';
/**
 * 协议版本（当前 1）
 */
export type V17 = number;
export type ActorType = string;
export type BotId1 = string | null;
export type BotName = string | null;
export type Content = string;
export type ConversationId8 = string;
export type DraftId3 = string;
export type Interrupted = boolean;
export type Model1 = string;
export type Provider1 = string;
export type RunId6 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id20 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo17 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts17 = number;
export type Type18 = 'ai.finalize_required';
/**
 * 协议版本（当前 1）
 */
export type V18 = number;
export type ConversationId9 = string;
export type LastReadSeq1 = number;
export type UserId = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id21 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo18 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts18 = number;
export type Type19 = 'receipt.read';
/**
 * 协议版本（当前 1）
 */
export type V19 = number;
export type ConversationId10 = string;
export type State = 'start' | 'stop';
export type UserId1 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id22 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo19 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts19 = number;
export type Type20 = 'typing';
/**
 * 协议版本（当前 1）
 */
export type V20 = number;
export type LastSeenAt = string | null;
export type Online = boolean;
export type UserId2 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id23 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo20 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts20 = number;
export type Type21 = 'presence.update';
/**
 * 协议版本（当前 1）
 */
export type V21 = number;
export type Reason = 'reconnect' | 'gap' | 'server_restart';
/**
 * 事件 ID（ULID/UUID）
 */
export type Id24 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo21 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts21 = number;
export type Type22 = 'sync.required';
/**
 * 协议版本（当前 1）
 */
export type V22 = number;
export type ActorId = string;
export type ConversationId11 = string;
export type MemberIds = string[];
export type Role = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id25 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo22 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts22 = number;
export type Type23 = 'conversation.member.joined';
/**
 * 协议版本（当前 1）
 */
export type V23 = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id26 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo23 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts23 = number;
export type Type24 = 'conversation.member.left';
/**
 * 协议版本（当前 1）
 */
export type V24 = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id27 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo24 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts24 = number;
export type Type25 = 'conversation.member.removed';
/**
 * 协议版本（当前 1）
 */
export type V25 = number;
export type ActorId1 = string;
export type ConversationId12 = string;
export type MemberId = string;
export type Role1 = string;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id28 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo25 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts25 = number;
export type Type26 = 'conversation.member.role_changed';
/**
 * 协议版本（当前 1）
 */
export type V26 = number;
export type ActorId2 = string;
export type Announcement = string | null;
export type AvatarUrl2 = string | null;
export type ConversationId13 = string;
export type Title = string | null;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id29 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo26 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts26 = number;
export type Type27 = 'conversation.updated';
/**
 * 协议版本（当前 1）
 */
export type V27 = number;
export type ConversationId14 = string;
/**
 * 该会话当前未读数
 */
export type Unread = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id30 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo27 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts27 = number;
export type Type28 = 'notification.unread';
/**
 * 协议版本（当前 1）
 */
export type V28 = number;
/**
 * 事件 ID（ULID/UUID）
 */
export type Id31 = string;
/**
 * 服务端下行时回指客户端事件 id
 */
export type ReplyTo28 = string | null;
/**
 * 发送方毫秒时间戳（仅观测，排序用 seq）
 */
export type Ts28 = number;
export type Type29 = 'error';
/**
 * 协议版本（当前 1）
 */
export type V29 = number;

export interface AuthClientEvent {
  data: AuthData;
  id: Id;
  reply_to?: ReplyTo;
  ts: Ts;
  type?: Type;
  v?: V;
}
export interface AuthData {
  token: Token;
}
export interface PingClientEvent {
  data?: PingData;
  id: Id1;
  reply_to?: ReplyTo1;
  ts: Ts1;
  type?: Type1;
  v?: V1;
}
export interface PingData {
  nonce?: Nonce;
}
export interface MessageSendClientEvent {
  data: MessageSendData;
  id: Id2;
  reply_to?: ReplyTo2;
  ts: Ts2;
  type?: Type2;
  v?: V3;
}
export interface MessageSendData {
  client_msg_id: ClientMsgId;
  content: CipherEnvelope;
  conversation_id: ConversationId;
  kind?: Kind;
  mentions?: Mentions;
  reply_to_message_id?: ReplyToMessageId;
}
/**
 * 客户端加密信封：服务端只校验结构，不具备解密能力。
 *
 * - `v=1`：经典 P-256 ECDH 信封（每个接收者带 `epk`）；
 * - `v=2`：KEM 信封（ML-KEM / PolarLAC 等，每个接收者带 `kem_ct`）。
 */
export interface CipherEnvelope {
  alg: Alg;
  body: Body;
  keys: Keys;
  v?: V2;
}
/**
 * 密文正文 {iv, ct}（base64）
 */
export interface Body {
  [k: string]: string;
}
/**
 * 按接收者分发的被包装密钥；v1 使用 epk，v2 使用 kem_ct
 */
export interface Keys {
  [k: string]: {
    [k: string]: string;
  };
}
/**
 * 消息中 @ 提及的主体（明文元数据，供服务端 Bot 触发判定；正文仍是密文）。
 *
 * `kind` 区分「普通提及」与「指令」：二者都是明文元数据、与密文正文无关；
 * 客户端在加密前从明文输入识别（`@` 或 `/`），服务端不解密、不解析正文。
 */
export interface Mention {
  kind?: Kind1;
  principal_id: PrincipalId;
  principal_type: PrincipalType;
}
export interface MessageReadClientEvent {
  data: MessageReadData;
  id: Id3;
  reply_to?: ReplyTo3;
  ts: Ts3;
  type?: Type3;
  v?: V4;
}
export interface MessageReadData {
  conversation_id: ConversationId1;
  last_read_seq: LastReadSeq;
}
export interface TypingStartClientEvent {
  data: TypingStartData;
  id: Id4;
  reply_to?: ReplyTo4;
  ts: Ts4;
  type?: Type4;
  v?: V5;
}
export interface TypingStartData {
  conversation_id: ConversationId2;
}
export interface TypingStopClientEvent {
  data: TypingStopData;
  id: Id5;
  reply_to?: ReplyTo5;
  ts: Ts5;
  type?: Type5;
  v?: V6;
}
export interface TypingStopData {
  conversation_id: ConversationId3;
}
export interface AICancelClientEvent {
  data: AICancelData;
  id: Id6;
  reply_to?: ReplyTo6;
  ts: Ts6;
  type?: Type6;
  v?: V7;
}
export interface AICancelData {
  run_id: RunId;
}
export interface AIRetryClientEvent {
  data: AIRetryData;
  id: Id7;
  reply_to?: ReplyTo7;
  ts: Ts7;
  type?: Type7;
  v?: V8;
}
export interface AIRetryData {
  run_id: RunId1;
}
export interface AuthOkServerEvent {
  data: AuthOkData;
  id: Id9;
  reply_to?: ReplyTo8;
  ts: Ts8;
  type?: Type8;
  v?: V9;
}
export interface AuthOkData {
  limits: WSLimits;
  server_time: ServerTime;
  user: UserOut;
}
export interface WSLimits {
  max_message_bytes: MaxMessageBytes;
  ws_outbox: WsOutbox;
}
/**
 * 当前登录用户 / 成员详情（不包含敏感字段）。
 */
export interface UserOut {
  avatar_url?: AvatarUrl;
  bio?: Bio;
  created_at: CreatedAt;
  display_name: DisplayName;
  id: Id8;
  is_superuser?: IsSuperuser;
  status: Status;
  username: Username;
}
export interface PongServerEvent {
  data?: PongData;
  id: Id10;
  reply_to?: ReplyTo9;
  ts: Ts9;
  type?: Type9;
  v?: V10;
}
export interface PongData {
  nonce?: Nonce1;
}
export interface MessageAckServerEvent {
  data: MessageAckData;
  id: Id11;
  reply_to?: ReplyTo10;
  ts: Ts10;
  type?: Type10;
  v?: V11;
}
export interface MessageAckData {
  client_msg_id: ClientMsgId1;
  created_at: CreatedAt1;
  duplicate?: Duplicate;
  message_id: MessageId;
  seq: Seq;
}
export interface MessageCreatedServerEvent {
  data: MessageCreatedData;
  id: Id14;
  reply_to?: ReplyTo11;
  ts: Ts11;
  type?: Type12;
  v?: V12;
}
export interface MessageCreatedData {
  message: MessageObject;
}
/**
 * 正式消息（已持久化、有会话内 seq）。
 *
 * `content` 是客户端加密信封（E2EE），服务端只做结构校验、原样透传，
 * 与 REST `MessageOut.content` 保持同一语义（见 docs/data-model.md §8）。
 */
export interface MessageObject {
  ai?: AIMeta | null;
  client_msg_id?: ClientMsgId2;
  content: CipherEnvelope1;
  conversation_id: ConversationId4;
  created_at: CreatedAt2;
  edited_at?: EditedAt;
  id: Id12;
  kind?: Kind2;
  reply_to_message_id?: ReplyToMessageId1;
  sender: SenderBrief;
  seq: Seq1;
  status?: Status1;
}
export interface AIMeta {
  model?: Model;
  provider?: Provider;
  run_id?: RunId2;
  tokens_in?: TokensIn;
  tokens_out?: TokensOut;
}
/**
 * 客户端加密信封：服务端只校验结构，不具备解密能力。
 *
 * - `v=1`：经典 P-256 ECDH 信封（每个接收者带 `epk`）；
 * - `v=2`：KEM 信封（ML-KEM / PolarLAC 等，每个接收者带 `kem_ct`）。
 */
export interface CipherEnvelope1 {
  alg: Alg;
  body: Body;
  keys: Keys;
  v?: V2;
}
export interface SenderBrief {
  avatar_url?: AvatarUrl1;
  display_name: DisplayName1;
  id: Id13;
  type: Type11;
}
export interface MessageUpdatedServerEvent {
  data: MessageUpdatedData;
  id: Id15;
  reply_to?: ReplyTo12;
  ts: Ts12;
  type?: Type13;
  v?: V13;
}
export interface MessageUpdatedData {
  message: MessageObject;
}
export interface MessageRecalledServerEvent {
  data: MessageRecalledData;
  id: Id16;
  reply_to?: ReplyTo13;
  ts: Ts13;
  type?: Type14;
  v?: V14;
}
/**
 * 撤回通知（M1-MSG：撤回即时可见）。
 *
 * 只带定位信息与最终状态，**不带正文**：撤回后正文已清空，客户端只需把本地
 * 对应消息改成 `status=recalled` 并停止展示内容即可，避免为了状态变更重传密文。
 */
export interface MessageRecalledData {
  conversation_id: ConversationId5;
  message_id: MessageId1;
  seq: Seq2;
  status?: Status2;
}
export interface MessageDeltaServerEvent {
  data: MessageDeltaData;
  id: Id17;
  reply_to?: ReplyTo14;
  ts: Ts14;
  type?: Type15;
  v?: V15;
}
export interface MessageDeltaData {
  bot_id: BotId;
  chunk: Chunk;
  conversation_id: ConversationId6;
  draft_id: DraftId;
  index: Index;
  run_id: RunId3;
}
export interface MessageCompletedServerEvent {
  data: MessageCompletedData;
  id: Id18;
  reply_to?: ReplyTo15;
  ts: Ts15;
  type?: Type16;
  v?: V16;
}
export interface MessageCompletedData {
  draft_id: DraftId1;
  message: MessageObject;
  run_id: RunId4;
}
export interface MessageFailedServerEvent {
  data: MessageFailedData;
  id: Id19;
  reply_to?: ReplyTo16;
  ts: Ts16;
  type?: Type17;
  v?: V17;
}
export interface MessageFailedData {
  attempt?: Attempt;
  conversation_id: ConversationId7;
  draft_id?: DraftId2;
  error: WSErrorData;
  partial?: Partial;
  run_id: RunId5;
}
/**
 * 错误负载（与 REST 错误体保持一致语义）。
 */
export interface WSErrorData {
  code: Code;
  detail?: Detail;
  message: Message;
  retry_after_ms?: RetryAfterMs;
  retryable?: Retryable;
}
export interface AIFinalizeRequiredServerEvent {
  data: AIFinalizeRequiredData;
  id: Id20;
  reply_to?: ReplyTo17;
  ts: Ts17;
  type?: Type18;
  v?: V18;
}
/**
 * 服务端已完成生成，等待客户端加密后一次性定稿。
 */
export interface AIFinalizeRequiredData {
  actor_type?: ActorType;
  bot_id?: BotId1;
  bot_name?: BotName;
  content: Content;
  conversation_id: ConversationId8;
  draft_id: DraftId3;
  interrupted?: Interrupted;
  model: Model1;
  provider: Provider1;
  run_id: RunId6;
}
export interface ReceiptReadServerEvent {
  data: ReceiptReadData;
  id: Id21;
  reply_to?: ReplyTo18;
  ts: Ts18;
  type?: Type19;
  v?: V19;
}
export interface ReceiptReadData {
  conversation_id: ConversationId9;
  last_read_seq: LastReadSeq1;
  user_id: UserId;
}
export interface TypingServerEvent {
  data: TypingServerData;
  id: Id22;
  reply_to?: ReplyTo19;
  ts: Ts19;
  type?: Type20;
  v?: V20;
}
export interface TypingServerData {
  conversation_id: ConversationId10;
  state: State;
  user_id: UserId1;
}
export interface PresenceUpdateServerEvent {
  data: PresenceUpdateData;
  id: Id23;
  reply_to?: ReplyTo20;
  ts: Ts20;
  type?: Type21;
  v?: V21;
}
export interface PresenceUpdateData {
  last_seen_at?: LastSeenAt;
  online: Online;
  user_id: UserId2;
}
export interface SyncRequiredServerEvent {
  data: SyncRequiredData;
  id: Id24;
  reply_to?: ReplyTo21;
  ts: Ts21;
  type?: Type22;
  v?: V22;
}
export interface SyncRequiredData {
  reason: Reason;
}
export interface ConversationMemberJoinedServerEvent {
  data: ConversationMemberChangedData;
  id: Id25;
  reply_to?: ReplyTo22;
  ts: Ts22;
  type?: Type23;
  v?: V23;
}
/**
 * 成员变更（入群 / 退群 / 被移出）。
 */
export interface ConversationMemberChangedData {
  actor_id: ActorId;
  conversation_id: ConversationId11;
  member_ids?: MemberIds;
  role?: Role;
}
export interface ConversationMemberLeftServerEvent {
  data: ConversationMemberChangedData;
  id: Id26;
  reply_to?: ReplyTo23;
  ts: Ts23;
  type?: Type24;
  v?: V24;
}
export interface ConversationMemberRemovedServerEvent {
  data: ConversationMemberChangedData;
  id: Id27;
  reply_to?: ReplyTo24;
  ts: Ts24;
  type?: Type25;
  v?: V25;
}
export interface ConversationMemberRoleChangedServerEvent {
  data: ConversationMemberRoleChangedData;
  id: Id28;
  reply_to?: ReplyTo25;
  ts: Ts25;
  type?: Type26;
  v?: V26;
}
/**
 * 成员角色变更（admin ↔ member）。
 */
export interface ConversationMemberRoleChangedData {
  actor_id: ActorId1;
  conversation_id: ConversationId12;
  member_id: MemberId;
  role: Role1;
}
export interface ConversationUpdatedServerEvent {
  data: ConversationUpdatedData;
  id: Id29;
  reply_to?: ReplyTo26;
  ts: Ts26;
  type?: Type27;
  v?: V27;
}
/**
 * 群资料变更（群名 / 头像 / 公告）。
 */
export interface ConversationUpdatedData {
  actor_id: ActorId2;
  announcement?: Announcement;
  avatar_url?: AvatarUrl2;
  conversation_id: ConversationId13;
  title?: Title;
}
export interface NotificationUnreadServerEvent {
  data: NotificationUnreadData;
  id: Id30;
  reply_to?: ReplyTo27;
  ts: Ts27;
  type?: Type28;
  v?: V28;
}
/**
 * 某会话的未读数变化（M3-NOTIFY-1）。
 *
 * 服务端在消息入库、按接收者算好未读数后下发；客户端据此更新角标/系统通知，
 * 不需要额外请求。`unread` 是该会话的**当前**未读数（不是增量）。
 */
export interface NotificationUnreadData {
  conversation_id: ConversationId14;
  unread: Unread;
}
export interface ErrorServerEvent {
  data: WSErrorData;
  id: Id31;
  reply_to?: ReplyTo28;
  ts: Ts28;
  type?: Type29;
  v?: V29;
}
