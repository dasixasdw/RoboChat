"""新增图片元数据列与个人表情包表。

Revision ID: 20261207_1100_stickers_images
Revises: 20261207_1000_add_todos
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261207_1100_stickers_images"
down_revision = "20261207_1000_add_todos"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("files", sa.Column("image_width", sa.Integer(), nullable=True))
    op.add_column("files", sa.Column("image_height", sa.Integer(), nullable=True))
    op.add_column("files", sa.Column("image_format", sa.String(length=16), nullable=True))

    op.create_table(
        "stickers",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("account_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("source_file_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("file_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("source_message_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("format", sa.String(length=16), nullable=True),
        sa.Column("size", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("status", sa.String(length=16), server_default="active", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["users.id"],
            name="fk_stickers_account_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["source_file_id"],
            ["files.id"],
            name="fk_stickers_source_file_id_files",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["file_id"],
            ["files.id"],
            name="fk_stickers_file_id_files",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["source_message_id"],
            ["messages.id"],
            name="fk_stickers_source_message_id_messages",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_stickers"),
        sa.UniqueConstraint(
            "account_id",
            "source_file_id",
            name="uq_stickers_account_source_file",
        ),
    )
    op.create_index(
        "ix_stickers_account_id_created_at",
        "stickers",
        ["account_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_stickers_account_id_created_at", table_name="stickers")
    op.drop_table("stickers")
    op.drop_column("files", "image_format")
    op.drop_column("files", "image_height")
    op.drop_column("files", "image_width")
