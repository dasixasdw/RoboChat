"""Bot 域业务逻辑：CRUD、密钥托管、公钥分发、会话绑定与受控解密。

- CRUD / 轮换仅限 owner；`get_public_key` 面向任意登录用户（给 Bot 发加密消息前拉取）。
- `bind_to_conversation` / `unbind_from_conversation` 把 Bot 作为 `principal_type=bot`
  成员加入/移出会话（复用 Conversation 成员体系，幂等）。
- `decrypt_message_for_bot` 是「Bot 读消息」的最小受控入口：校验会话成员资格 +
  信封接收者，禁止任意会话解密；供 AI Worker 的 Bot 加密适配器复用。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from pydantic import SecretStr
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import authz
from app.core.config import Settings
from app.core.e2ee import E2eeError, create_identity, decrypt_message
from app.core.errors import AppError, ErrorCode, ForbiddenError, NotFoundError
from app.modules.ai import AISecretBox
from app.modules.bots.key_service import BotKeyError, BotKeyService
from app.modules.bots.models import Bot
from app.modules.bots.repository import BotRepository
from app.modules.bots.schemas import (
    BotCreateRequest,
    BotListOut,
    BotOut,
    BotPublicKeyOut,
    BotUpdateRequest,
)
from app.modules.conversations import (
    ConversationMember,
    ConversationRepository,
    ConversationService,
)
from app.modules.extensions import BotExtensionsConfig
from app.modules.messages import MessageRepository
from app.modules.users import User

_KEM_IDS = ["ml-kem-768", "ml-kem-1024"]
_BOT_ALGORITHM = "MULTI"


class BotService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._repo = BotRepository(session)
        self._keys = BotKeyService(settings)
        self._secrets = AISecretBox(settings)

    # ----------------------------------------------------------------- CRUD
    async def create_bot(self, user: User, payload: BotCreateRequest) -> BotOut:
        identity = create_identity(_KEM_IDS)
        bot = await self._repo.create_bot(owner_id=user.id, name=payload.name)
        bot.avatar_url = payload.avatar_url
        bot.description = payload.description
        bot.provider = payload.provider
        bot.model = payload.model
        bot.system_prompt = payload.system_prompt
        bot.params = self._normalize_params(payload.params)
        bot.tools = payload.tools or []
        bot.api_key_ciphertext = self._encrypt_api_key(payload.api_key)
        bot.enabled = payload.enabled
        try:
            encrypted_seed_768 = self._keys.encrypt_seed(
                identity.secret_keys["ml-kem-768"],
                bot_id=bot.id,
                version=1,
                kem_id="ml-kem-768",
            )
            encrypted_seed_1024 = self._keys.encrypt_seed(
                identity.secret_keys["ml-kem-1024"],
                bot_id=bot.id,
                version=1,
                kem_id="ml-kem-1024",
            )
        except BotKeyError as exc:
            raise AppError(
                ErrorCode.INTERNAL_ERROR,
                f"服务端未配置 BOT_MASTER_KEY，无法创建 Bot 密钥（{exc}）",
                status_code=503,
            ) from exc
        await self._repo.create_key_version(
            bot_id=bot.id,
            version=1,
            public_key_bundle=identity.public_key_bundle,
            encrypted_seed_768=encrypted_seed_768,
            encrypted_seed_1024=encrypted_seed_1024,
        )
        await self._session.commit()
        # server_default 的 created_at/updated_at 在 INSERT/UPDATE 后可能过期，需重新加载
        await self._session.refresh(bot)
        return BotOut.model_validate(bot)

    async def list_bots(self, user: User) -> BotListOut:
        bots = (
            await self._repo.list_all_bots()
            if user.is_superuser
            else await self._repo.list_bots(user.id)
        )
        return BotListOut(items=[BotOut.model_validate(bot) for bot in bots], total=len(bots))

    async def get_bot(self, user: User, bot_id: uuid.UUID) -> BotOut:
        bot = await self._require_owned_bot(user, bot_id)
        return BotOut.model_validate(bot)

    async def update_bot(self, user: User, bot_id: uuid.UUID, payload: BotUpdateRequest) -> BotOut:
        bot = await self._require_owned_bot(user, bot_id)
        data = payload.model_dump(exclude_unset=True)
        if "api_key" in data:
            # 空值/空串清空，非空则重新加密；密文永不明文落库
            bot.api_key_ciphertext = self._encrypt_api_key(payload.api_key)
            data.pop("api_key")
        if "tools" in data:
            bot.tools = data.pop("tools") or []
        if "params" in data:
            bot.params = self._normalize_params(data.pop("params") or {})
        for field, value in data.items():
            setattr(bot, field, value)
        await self._session.commit()
        # onupdate 使 updated_at 过期，需重新加载（避免 MissingGreenlet）
        await self._session.refresh(bot)
        return BotOut.model_validate(bot)

    async def delete_bot(self, user: User, bot_id: uuid.UUID) -> None:
        bot = await self._require_owned_bot(user, bot_id)
        now = datetime.now(UTC)
        bot.deleted_at = now
        # 同步将 Bot 从所有已绑定会话解绑，防止残留成员列表和无效触发查询
        await self._session.execute(
            update(ConversationMember)
            .where(
                ConversationMember.principal_type == "bot",
                ConversationMember.principal_id == bot_id,
                ConversationMember.left_at.is_(None),
            )
            .values(left_at=now)
            .execution_options(synchronize_session=False)
        )
        await self._session.commit()

    # ------------------------------------------------------------ 会话绑定
    async def bind_to_conversation(
        self, user: User, bot_id: uuid.UUID, conversation_id: uuid.UUID, trigger: str = "mention"
    ) -> BotOut:
        """把 Bot 作为 `principal_type=bot` 成员绑定到会话（幂等）。

        要求：操作者是 Bot owner，且是会话成员并具备 `conversation.member_add`
        （群 owner/admin）。曾解绑的 Bot 复用原成员行重新激活。触发策略写入成员
        `metadata`（`trigger`）。
        """
        bot = await self._require_owned_bot(user, bot_id)
        _conversation, member = await ConversationService(self._session).require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        authz.require(member.role, "conversation.member_add")

        repo = ConversationRepository(self._session)
        # 成员元数据写入 Bot 展示信息快照，供成员列表直接渲染，无需再查 bots 表
        member_meta: dict[str, object] = {
            "trigger": trigger,
            "name": bot.name,
            "avatar_url": bot.avatar_url,
        }
        existing = await repo.get_member(conversation_id, "bot", bot_id)
        if existing is None:
            bot_member = await repo.add_member(
                conversation_id=conversation_id,
                principal_type="bot",
                principal_id=bot_id,
                role="bot",
            )
            bot_member.meta = member_meta
        else:
            if existing.left_at is not None:
                existing.left_at = None
                existing.role = "bot"
            existing.meta = member_meta
        await self._session.commit()
        return BotOut.model_validate(bot)

    async def unbind_from_conversation(
        self, user: User, bot_id: uuid.UUID, conversation_id: uuid.UUID
    ) -> None:
        """把 Bot 从会话解绑（幂等）：置 `left_at`，Bot 即失去该会话成员权限。

        允许两类角色解绑：
        1. 会话管理员/群主（具备 `conversation.member_remove`），避免群主无法移出他人绑定的 Bot；
        2. Bot 创建者（owner）或 superuser，允许创建者主动撤回自己的 Bot。
        """
        bot = await self._repo.get_active_bot(bot_id)
        if bot is None:
            raise NotFoundError("Bot 不存在")
        is_bot_owner = bot.owner_id == user.id or bool(user.is_superuser)
        if not is_bot_owner:
            _conversation, member = await ConversationService(self._session).require_member(
                user=user, conversation_id=conversation_id, action="conversation.read"
            )
            authz.require(member.role, "conversation.member_remove")

        target = await ConversationRepository(self._session).get_member(
            conversation_id, "bot", bot_id
        )
        if target is not None and target.left_at is None:
            target.left_at = datetime.now(UTC)
            await self._session.commit()

    # ----------------------------------------------------------------- 密钥
    async def rotate_key(self, user: User, bot_id: uuid.UUID) -> BotPublicKeyOut:
        await self._require_owned_bot(user, bot_id)
        locked = await self._repo.lock_bot(bot_id)
        if locked is None:
            raise NotFoundError("Bot 不存在")
        identity = create_identity(_KEM_IDS)
        await self._repo.deactivate_keys(bot_id)
        version = await self._repo.latest_version(bot_id) + 1
        try:
            encrypted_seed_768 = self._keys.encrypt_seed(
                identity.secret_keys["ml-kem-768"],
                bot_id=bot_id,
                version=version,
                kem_id="ml-kem-768",
            )
            encrypted_seed_1024 = self._keys.encrypt_seed(
                identity.secret_keys["ml-kem-1024"],
                bot_id=bot_id,
                version=version,
                kem_id="ml-kem-1024",
            )
        except BotKeyError as exc:
            raise AppError(
                ErrorCode.INTERNAL_ERROR,
                f"服务端未配置 BOT_MASTER_KEY，无法轮换 Bot 密钥（{exc}）",
                status_code=503,
            ) from exc
        await self._repo.create_key_version(
            bot_id=bot_id,
            version=version,
            public_key_bundle=identity.public_key_bundle,
            encrypted_seed_768=encrypted_seed_768,
            encrypted_seed_1024=encrypted_seed_1024,
        )
        await self._session.commit()
        return BotPublicKeyOut(
            bot_id=bot_id,
            public_key=identity.public_key_bundle,
            algorithm=_BOT_ALGORITHM,
            version=version,
        )

    async def get_public_key(self, bot_id: uuid.UUID) -> BotPublicKeyOut:
        bot = await self._repo.get_active_bot(bot_id)
        if bot is None:
            raise NotFoundError("Bot 不存在")
        key = await self._repo.get_active_key(bot_id)
        if key is None:
            raise NotFoundError("Bot 尚未初始化密钥")
        return BotPublicKeyOut(
            bot_id=bot_id,
            public_key=key.public_key_bundle,
            algorithm=_BOT_ALGORITHM,
            version=key.version,
        )

    # ------------------------------------------------------------ 受控解密
    async def decrypt_message_for_bot(self, bot_id: uuid.UUID, message_id: uuid.UUID) -> str:
        """受控解密：仅当 Bot 是消息所属会话的活跃成员、且信封确实加密给它时才解密。

        尝试各历史密钥版本（最新在前），返回明文；全部失败则抛 E2eeError。
        """
        await self._require_active_bot(bot_id)
        message = await MessageRepository(self._session).get(message_id)
        if message is None or message.deleted_at is not None:
            raise NotFoundError("消息不存在")

        # 成员资格：Bot 必须是该会话的活跃成员（bot 角色具备 message.read）
        await ConversationService(self._session).require_principal(
            principal_type="bot",
            principal_id=bot_id,
            conversation_id=message.conversation_id,
            action="message.read",
        )

        content = message.content or {}
        envelope_keys = content.get("keys")
        if not isinstance(envelope_keys, dict) or str(bot_id) not in envelope_keys:
            raise ForbiddenError("Bot 不是该消息的接收者，无法解密")

        last_error: Exception | None = None
        for key_version in await self._repo.list_key_versions(bot_id):
            secret_keys = {
                "ml-kem-768": self._keys.decrypt_seed(
                    key_version.encrypted_seed_768,
                    bot_id=bot_id,
                    version=key_version.version,
                    kem_id="ml-kem-768",
                ),
                "ml-kem-1024": self._keys.decrypt_seed(
                    key_version.encrypted_seed_1024,
                    bot_id=bot_id,
                    version=key_version.version,
                    kem_id="ml-kem-1024",
                ),
            }
            try:
                return decrypt_message(content, str(bot_id), secret_keys)
            except E2eeError as exc:
                last_error = exc
        raise E2eeError("Bot 无法解密该消息（密钥不匹配或已轮换）") from last_error

    # ------------------------------------------------------------ 内部
    @staticmethod
    def _normalize_params(params: dict[str, object]) -> dict[str, object]:
        normalized = dict(params)
        if "extensions" in normalized and normalized["extensions"] is not None:
            try:
                validated = BotExtensionsConfig.model_validate(normalized["extensions"])
            except Exception as exc:
                raise AppError(
                    ErrorCode.VALIDATION_ERROR,
                    f"Bot 扩展配置格式不合法: {exc}",
                    status_code=422,
                ) from exc
            normalized["extensions"] = validated.model_dump(mode="json")
        return normalized

    async def _require_owned_bot(self, user: User, bot_id: uuid.UUID) -> Bot:
        bot = await self._repo.get_active_bot(bot_id)
        if bot is None:
            raise NotFoundError("Bot 不存在")
        if bot.owner_id != user.id and not user.is_superuser:
            raise ForbiddenError("只能操作自己的 Bot")
        return bot

    async def _require_active_bot(self, bot_id: uuid.UUID) -> Bot:
        bot = await self._repo.get_active_bot(bot_id)
        if bot is None:
            raise NotFoundError("Bot 不存在")
        return bot

    # ------------------------------------------------------------ API Key
    def _encrypt_api_key(self, api_key: SecretStr | None) -> str | None:
        """把明文 provider API Key 加密成密文；空值返回 None（表示未配置）。"""
        if api_key is None:
            return None
        value = api_key.get_secret_value().strip()
        if not value:
            return None
        return self._secrets.encrypt_text(value)

    def decrypt_api_key(self, bot: Bot) -> str | None:
        """解密 Bot 自身 provider API Key；未配置返回 None。

        密文无法解密时抛异常（不静默回退到全局 key），由调用方决定是否降级。
        """
        if not bot.api_key_ciphertext:
            return None
        return self._secrets.decrypt_text(bot.api_key_ciphertext)


__all__ = ["BotService"]
