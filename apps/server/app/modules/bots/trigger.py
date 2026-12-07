"""Bot 触发策略与统一 Worker 投递（M2-BOT-3 / M2-RUN）。

- `should_trigger`：三种触发策略的纯判定（`@bot` / 全量 / 指令）。
- `register_trigger_handlers`：订阅 `message.created`，为符合条件的 Bot 通过
  `AIRunService.start_bot` 创建统一 `ai_runs` 运行记录；统一 Worker 的轮询认领器
  会自动拾取 `queued` 运行并执行（无需显式 enqueue）。
- Bot 消息不触发任何 Bot（防自触发/循环）。

幂等：`ai_runs.(bot_id, trigger_message_id)` 唯一 + 投递前查重，同一消息对同一 Bot
只产生一条运行记录。
"""

from __future__ import annotations

import uuid

import structlog
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings, get_settings
from app.core.db import get_sessionmaker
from app.core.events import DomainEvent, get_event_bus
from app.modules.ai import (
    AIRunRepository,
    AIRunService,
    AISecretBox,
    BotRunCreateRequest,
    BotSpec,
)
from app.modules.bots.repository import BotRepository
from app.modules.conversations import ConversationRepository, ConversationService
from app.modules.messages import EVENT_MESSAGE_CREATED, Mention, MessageCreatedPayload
from app.modules.users import UserService

logger = structlog.get_logger(__name__)

#: 应用启动时由 `register_trigger_handlers(settings)` 注入；测试可注入自定义 Settings。
_settings: Settings | None = None


def should_trigger(
    strategy: str,
    *,
    bot_id: uuid.UUID,
    sender_type: str,
    mentions: list[Mention],
) -> bool:
    """判定该 Bot 是否应被触发。

    - `all`：任意非 Bot 消息触发；
    - `mention`：仅普通 @ 提及（`kind == "mention"`）触发；
    - `command`：仅指令提及（`kind == "command"`）触发；
    - 任何策略下，Bot 发送的消息一律不触发（防自触发 / 多 Bot 循环）。
    """
    if sender_type in {"bot", "system"}:
        return False
    if strategy == "all":
        return True
    if strategy == "mention":
        return _mentioned(bot_id, mentions, kind="mention")
    if strategy == "command":
        return _mentioned(bot_id, mentions, kind="command")
    return False  # 未知策略 fail-closed：不触发


def _mentioned(bot_id: uuid.UUID, mentions: list[Mention], *, kind: str) -> bool:
    """该 Bot 是否被某个 `kind`（mention / command）的提及命中。"""
    return any(
        m.principal_type == "bot" and m.principal_id == bot_id and m.kind == kind for m in mentions
    )


async def _on_message_created(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, MessageCreatedPayload):
        return
    if payload.sender_type in {"bot", "system"}:
        return  # Bot / 系统消息不触发（防止循环与 AI_PRINCIPAL_ID 违反 users 外键）

    settings = _settings or get_settings()
    # `start_bot` 内部自行 commit，这里用无 begin() 的普通会话，避免多个 Bot
    # 连续 commit 时与 `session.begin()` 的事务上下文冲突（Closed transaction）。
    async with get_sessionmaker()() as session:
        repo = BotRepository(session)
        ai_repo = AIRunRepository(session)
        conversation_service = ConversationService(session)
        conversation_repo = ConversationRepository(session)

        bot_ids = await conversation_service.get_bot_member_ids(payload.conversation_id)
        bots_to_run: list[
            tuple[
                uuid.UUID,
                uuid.UUID,
                str,
                str | None,
                str | None,
                str | None,
                list[str],
                str | None,
                dict[str, object],
            ]
        ] = []
        for bot_id in bot_ids:
            member = await conversation_repo.get_member(payload.conversation_id, "bot", bot_id)
            if member is None or member.left_at is not None:
                continue
            strategy = str((member.meta or {}).get("trigger", "mention"))
            if not should_trigger(
                strategy,
                bot_id=bot_id,
                sender_type=payload.sender_type,
                mentions=payload.mentions,
            ):
                continue
            if await ai_repo.find_by_trigger(bot_id, payload.message_id) is not None:
                continue  # 幂等：重复事件不重复建运行记录
            bot = await repo.get_active_bot(bot_id)
            if bot is None or not bot.enabled:
                continue
            bots_to_run.append(
                (
                    bot.id,
                    bot.owner_id,
                    bot.name,
                    bot.provider,
                    bot.model,
                    bot.system_prompt,
                    list(bot.tools or []),
                    bot.api_key_ciphertext,
                    dict(bot.params or {}),
                )
            )

        secrets = AISecretBox(settings)
        user_service = UserService(session)
        for (
            bot_id,
            owner_id,
            name,
            provider,
            model,
            system_prompt,
            tools,
            api_key_ciphertext,
            params,
        ) in bots_to_run:
            try:
                # Bot 自身 provider 凭证优先，未配置则回退到全局 AI_PROVIDER_API_KEY。
                # 密文无法解密时抛错（不静默回退），由下方 except 记录并跳过该 Bot。
                api_key = secrets.decrypt_text(api_key_ciphertext) if api_key_ciphertext else None
                api_key = api_key or settings.ai_provider_api_key
                owner = await user_service.find_by_id(owner_id)
                owner_is_superuser = bool(owner.is_superuser) if owner is not None else False
                raw_temp = params.get("temperature")
                temperature = float(raw_temp) if isinstance(raw_temp, int | float) else None
                raw_extensions = params.get("extensions")
                extensions = raw_extensions if isinstance(raw_extensions, dict) else None
                await AIRunService(session, settings).start_bot(
                    bot=BotSpec(
                        bot_id=bot_id,
                        display_name=name,
                        provider=provider,
                        model=model,
                        system_prompt=system_prompt,
                        api_key=api_key,
                        tools=tools,
                        temperature=temperature,
                        extensions=extensions,
                        owner_is_superuser=owner_is_superuser,
                    ),
                    conversation_id=payload.conversation_id,
                    payload=BotRunCreateRequest(
                        conversation_id=payload.conversation_id,
                        bot_id=bot_id,
                        bot_name=name,
                        trigger_message_id=payload.message_id,
                    ),
                    # 归属到触发用户：Bot token 用量计入该用户配额（M3-USAGE）
                    trigger_user_id=payload.sender_id,
                )
            except IntegrityError:
                # 唯一约束兜底：并发下同一 (bot, trigger_message_id) 只建一条
                await session.rollback()
                logger.warning("bot_run_duplicate_skipped", bot_id=str(bot_id))
            except Exception:
                # 运行创建失败（缺 provider/api_key 等）不阻断消息主链路：消息已落库，
                # 这里回滚本次运行创建并记录，不把 Bot 配置问题升级为消息发送 500。
                await session.rollback()
                logger.warning("bot_run_create_failed", bot_id=str(bot_id))


def register_trigger_handlers(settings: Settings | None = None) -> None:
    """应用启动时调用：注入 Settings 并订阅 `message.created`。

    统一 Worker 由 main.py 单独启动；这里只负责触发判定与运行记录创建。
    """
    global _settings
    _settings = settings
    get_event_bus().subscribe(EVENT_MESSAGE_CREATED, _on_message_created)


def unregister_trigger_handlers() -> None:
    """应用关闭时调用：取消订阅并清空 Settings 引用。"""
    global _settings
    _settings = None
    get_event_bus().unsubscribe(EVENT_MESSAGE_CREATED, _on_message_created)


__all__ = [
    "register_trigger_handlers",
    "should_trigger",
    "unregister_trigger_handlers",
]
