"""为 Bot 增加工具配置与独立 API Key 加密存储（M2-BOT / 第三阶段）。

- `tools`：Bot 允许调用的工具名列表（allowlist，JSON 数组，默认空）；
- `api_key_ciphertext`：Bot 自身 provider API Key 的 AES-256-GCM 密文，
  明文永不落库；为空表示回退到全局 `AI_PROVIDER_API_KEY`。

Revision ID: 20261206_1000_bot_tools_api_key
Revises: 20261205_1200_audit_logs
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261206_1000_bot_tools_api_key"
down_revision = "20261205_1200_audit_logs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "bots",
        sa.Column(
            "tools",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            server_default="[]",
            nullable=False,
        ),
    )
    op.add_column("bots", sa.Column("api_key_ciphertext", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("bots", "api_key_ciphertext")
    op.drop_column("bots", "tools")
