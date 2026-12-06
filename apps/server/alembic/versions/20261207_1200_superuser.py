"""users.is_superuser：root 管理员标记（M4-ADMIN）。

Revision ID: 20261207_1200_superuser
Revises: 20261207_1100_stickers_images
Create Date: 2026-12-07
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261207_1200_superuser"
down_revision = "20261207_1100_stickers_images"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "is_superuser",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "is_superuser")
