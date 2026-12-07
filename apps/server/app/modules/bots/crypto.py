"""Bot 加密适配器：把 M2-BOT 的 Bot 密钥托管接成 AI Worker 的 `BotCryptoPort`。

职责
----
- `decrypt_context`：把会话密文消息用 Bot 自身密钥解密成明文上下文（只解密
  「明确加密给该 Bot」且 Bot 是活跃成员的消息，复用 `BotService.decrypt_message_for_bot`）；
- `encrypt_reply`：把 Provider 输出的明文加密成会话信封（按人类成员公钥逐人包裹，
  仅支持 ML-KEM-768）。

异常与返回值约定
----------------
- 单条消息无法解密（Bot 不是接收者 / 密钥不匹配 / 主密钥缺失）→ 跳过该条；
  全部失败返回 `None`，由 Worker 以 `BOT_CONTEXT_UNAVAILABLE` 明确失败运行；
- 回复无法加密（没有成员公钥 / 加密异常）→ 返回 `None`，由 Worker 以
  `BOT_REPLY_ENCRYPT_FAILED` 明确失败运行（Bot 无客户端可回退定稿）；
- 本模块**不吞**编程错误（`session_scope` 之外的异常正常上抛），只吞与
  「Bot 密钥不可用」相关的可预期错误。明文只在内存中，不落盘/不打日志。
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

import structlog

from app.core.config import Settings, get_settings
from app.core.db import session_scope
from app.core.e2ee import E2eeError, EncryptRecipient, encrypt_message, parse_public_key_bundle
from app.core.errors import ForbiddenError, NotFoundError
from app.modules.ai import AIRunMessage, BotContextItem
from app.modules.bots.key_service import BotKeyError
from app.modules.bots.repository import BotRepository
from app.modules.bots.service import BotService
from app.modules.conversations import ConversationRepository, ConversationService
from app.modules.messages import CipherEnvelope
from app.modules.users import UserService

logger = structlog.get_logger(__name__)

_KEM_ID = "ml-kem-768"

#: 解密单条消息时可预期的「Bot 密钥不可用」类错误（跳过，不使整段上下文崩溃）
_DECRYPT_SKIP_ERRORS = (ForbiddenError, E2eeError, NotFoundError, BotKeyError)


class BotCryptoAdapter:
    """Bot 侧 E2EE 能力实现（由 AI Worker 通过 `set_bot_crypto` 使用）。"""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()

    async def decrypt_context(
        self,
        *,
        bot_id: uuid.UUID,
        conversation_id: uuid.UUID,
        items: Sequence[BotContextItem],
    ) -> list[AIRunMessage] | None:
        messages: list[AIRunMessage] = []
        async with session_scope() as session:
            service = BotService(session, self._settings)
            conversation = await ConversationRepository(session).get(conversation_id)
            is_group = conversation is not None and conversation.type == "group"
            user_service = UserService(session)
            bot_repo = BotRepository(session)
            speaker_cache: dict[tuple[str, uuid.UUID], str] = {}

            async def _speaker_name(sender_type: str, sender_id: uuid.UUID) -> str:
                key = (sender_type, sender_id)
                if key in speaker_cache:
                    return speaker_cache[key]
                label = "群成员"
                if sender_type == "bot":
                    bot_obj = await bot_repo.get_active_bot(sender_id)
                    label = bot_obj.name if bot_obj is not None else "Bot"
                else:
                    user_obj = await user_service.find_by_id(sender_id)
                    if user_obj is not None:
                        label = (user_obj.display_name or user_obj.username).strip() or "群成员"
                speaker_cache[key] = label
                return label

            for item in items:
                try:
                    plaintext = await service.decrypt_message_for_bot(bot_id, item.message_id)
                except _DECRYPT_SKIP_ERRORS:
                    continue  # 该 Bot 无权读取（未加密给它 / 已撤回 / 密钥不可用）
                role = "assistant" if item.sender_type == "bot" else "user"
                content = plaintext
                # 群聊中标注每位发言人名称，确保总结上文时覆盖群内所有人的发言
                if is_group and role == "user":
                    speaker = await _speaker_name(item.sender_type, item.sender_id)
                    content = f"[{speaker}]: {plaintext}"
                messages.append(AIRunMessage(role=role, content=content))
        if not messages:
            return None
        return messages

    async def encrypt_reply(
        self,
        *,
        bot_id: uuid.UUID,
        conversation_id: uuid.UUID,
        plaintext: str,
    ) -> CipherEnvelope | None:
        async with session_scope() as session:
            member_ids = await ConversationService(session).get_user_member_ids(conversation_id)
            users = UserService(session)
            recipients: list[EncryptRecipient] = []
            seen_ids: set[str] = set()
            for member_id in member_ids:
                user = await users.find_by_id(member_id)
                if user is None or not user.public_key:
                    continue
                try:
                    bundle = parse_public_key_bundle(user.public_key)
                except E2eeError:
                    continue
                if _KEM_ID not in bundle:
                    continue
                uid = str(member_id)
                if uid not in seen_ids:
                    recipients.append(EncryptRecipient(uid, user.public_key))
                    seen_ids.add(uid)
            if not recipients:
                return None
            # 同时为 Bot 自身公钥包裹一份 DEK，确保后续多轮对话 Bot 能解密自己的历史回复
            bot_uid = str(bot_id)
            if bot_uid not in seen_ids:
                try:
                    bot_pk = await BotService(session, self._settings).get_public_key(bot_id)
                    bot_bundle = parse_public_key_bundle(bot_pk.public_key)
                    if _KEM_ID in bot_bundle:
                        recipients.append(EncryptRecipient(bot_uid, bot_pk.public_key))
                except (NotFoundError, E2eeError):
                    pass
            try:
                envelope = encrypt_message(plaintext, recipients, _KEM_ID)
            except (E2eeError, ValueError) as exc:
                logger.warning("bot_reply_encrypt_failed", bot_id=str(bot_id), error=str(exc))
                return None
        try:
            return CipherEnvelope.model_validate(envelope)
        except ValueError as exc:
            logger.warning("bot_reply_envelope_invalid", bot_id=str(bot_id), error=str(exc))
            return None


__all__ = ["BotCryptoAdapter"]
