"""AI 对话、流式运行与运行记录公开接口。"""

from app.modules.ai.bot import BotSpec
from app.modules.ai.bot_crypto import BotContextItem
from app.modules.ai.events import (
    EVENT_AI_DELTA,
    EVENT_AI_FAILED,
    EVENT_AI_FINALIZE_REQUIRED,
    EVENT_AI_FINALIZED,
    AIDeltaPayload,
    AIFailedPayload,
    AIFinalizedPayload,
    AIFinalizeRequiredPayload,
)
from app.modules.ai.principal import AI_PRINCIPAL_ID, AI_PRINCIPAL_NAME
from app.modules.ai.repository import AIRunRepository
from app.modules.ai.schemas import AIRunMessage, BotRunCreateRequest
from app.modules.ai.secrets import AISecretBox
from app.modules.ai.service import AIChatService, AIFeatureService, AIRunService
from app.modules.ai.tools import (
    ConversationReader,
    ToolContext,
    ToolRegistry,
    get_default_tool_registry,
)

__all__ = [
    "AI_PRINCIPAL_ID",
    "AI_PRINCIPAL_NAME",
    "EVENT_AI_DELTA",
    "EVENT_AI_FAILED",
    "EVENT_AI_FINALIZED",
    "EVENT_AI_FINALIZE_REQUIRED",
    "AIChatService",
    "AIDeltaPayload",
    "AIFailedPayload",
    "AIFeatureService",
    "AIFinalizeRequiredPayload",
    "AIFinalizedPayload",
    "AIRunMessage",
    "AIRunRepository",
    "AIRunService",
    "AISecretBox",
    "BotContextItem",
    "BotRunCreateRequest",
    "BotSpec",
    "ConversationReader",
    "ToolContext",
    "ToolRegistry",
    "get_default_tool_registry",
]
