"""ORM 模型聚合入口。

Alembic autogenerate / 测试建表 / 迁移校验统一从这里 import，
保证 metadata 完整（新增模块的模型必须在此登记）。
"""

from app.core.db import Base
from app.modules.ai.models import AIRun
from app.modules.audit.models import AuditLog
from app.modules.bots.models import Bot, BotKey
from app.modules.conversations.models import Conversation, ConversationMember
from app.modules.files.models import FileObject
from app.modules.identity.models import AuthSession, Credential
from app.modules.messages.models import Message
from app.modules.stickers.models import Sticker
from app.modules.todos.models import Todo
from app.modules.usage.models import UsageRecord
from app.modules.users.models import User

__all__ = [
    "AIRun",
    "AuditLog",
    "AuthSession",
    "Base",
    "Bot",
    "BotKey",
    "Conversation",
    "ConversationMember",
    "Credential",
    "FileObject",
    "Message",
    "Sticker",
    "Todo",
    "UsageRecord",
    "User",
]
