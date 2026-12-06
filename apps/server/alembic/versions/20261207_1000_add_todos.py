"""新增待办事项表（Bot 工具 create/get_pending/complete 的持久化）。

Revision ID: 20261207_1000_add_todos
Revises: 20261206_1000_bot_tools_api_key
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261207_1000_add_todos"
down_revision = "20261206_1000_bot_tools_api_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "todos",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("conversation_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("content", sa.String(length=512), nullable=False),
        sa.Column("assignee", sa.String(length=64), nullable=True),
        sa.Column("due", sa.String(length=64), nullable=True),
        sa.Column("priority", sa.String(length=16), nullable=True),
        sa.Column("status", sa.String(length=16), server_default="pending", nullable=False),
        sa.Column("created_by_type", sa.String(length=16), nullable=True),
        sa.Column("created_by_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["conversations.id"],
            name="fk_todos_conversation_id_conversations",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_todos"),
    )
    op.create_index(
        "ix_todos_conversation_id_status_created_at",
        "todos",
        ["conversation_id", "status", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_todos_conversation_id_status_created_at", table_name="todos")
    op.drop_table("todos")
