"""用量业务逻辑（M3-USAGE）：token 计量、月度配额、按维度查询。

配额语义
--------
- 计费周期是**自然月（UTC）**：`[本月 1 日 00:00, 下月 1 日 00:00)`；
- `record()` 是唯一写入口：M2 的 AI 流式 run 结束时调用它落一次计量，
  写入前先校验「已用 + 本次 ≤ 配额」，超限抛 `QUOTA_EXCEEDED`（413）；
- 查询接口只返回**本人**数据（本系统没有全局管理员角色，管理端接口需先引入
  admin 角色，属于独立工作，见 TODO 的说明）。

为什么不在 HTTP 层开放 POST
---------------------------
计量必须由服务端自己写：如果允许客户端上报 token，就等于允许用户自己伪造用量。
所以本模块**只提供内部服务方法**，路由层只有只读查询。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode, ValidationError
from app.modules.usage.models import UsageRecord
from app.modules.usage.repository import UsageRepository
from app.modules.usage.schemas import (
    BotUsageOut,
    UsageRecordListOut,
    UsageRecordOut,
    UsageSummaryOut,
)
from app.modules.users import User


def month_period(now: datetime | None = None) -> tuple[datetime, datetime]:
    """返回当前 UTC 自然月的 `[start, end)`。"""
    current = now or datetime.now(UTC)
    start = datetime(current.year, current.month, 1, tzinfo=UTC)
    end = (
        datetime(current.year + 1, 1, 1, tzinfo=UTC)
        if current.month == 12
        else datetime(current.year, current.month + 1, 1, tzinfo=UTC)
    )
    return start, end


class UsageService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings
        self._repo = UsageRepository(session)

    # ----------------------------------------------------------------- 预检
    async def precheck_quota(self, user: User) -> None:
        """run 创建前的快速预检（M2-AI-7）。

        配额已用完时直接拒绝，避免用户等待完整流式生成后才收到 413。
        """
        quota = self._settings.usage_monthly_token_quota
        if quota <= 0:
            return
        start, _end = month_period()
        used = await self._repo.sum_tokens_since(user.id, start)
        if used >= quota:
            raise AppError(
                ErrorCode.QUOTA_EXCEEDED,
                "本月 AI token 配额已用完",
                status_code=413,
                detail={"quota_tokens": quota, "used_tokens": used},
            )

    # ----------------------------------------------------------------- 写入
    async def record(
        self,
        *,
        user: User,
        prompt_tokens: int,
        completion_tokens: int,
        bot_id: uuid.UUID | None = None,
        conversation_id: uuid.UUID | None = None,
        run_id: uuid.UUID | None = None,
        provider: str = "",
        model: str = "",
    ) -> UsageRecord:
        """记录一次调用的 token 用量；超出当期配额则拒绝写入并抛 `QUOTA_EXCEEDED`。

        由 M2 的 AI runner 在流式结束后调用（本模块不对 HTTP 暴露写接口）。
        """
        if prompt_tokens < 0 or completion_tokens < 0:
            raise ValidationError("token 数不能为负")
        total = prompt_tokens + completion_tokens
        if total == 0:
            raise ValidationError("token 用量不能为 0")

        start, _end = month_period()
        # 先锁定用户行再求和，避免并发 run 同时通过配额检查（M3-USAGE-5）
        await self._repo.lock_user(user.id)
        used = await self._repo.sum_tokens_since(user.id, start)
        quota = self._settings.usage_monthly_token_quota
        # quota=0 表示不限量（只在明确配置上限时校验）
        if quota > 0 and used + total > quota:
            raise AppError(
                ErrorCode.QUOTA_EXCEEDED,
                "本月 AI token 配额不足",
                status_code=413,
                detail={
                    "quota_tokens": quota,
                    "used_tokens": used,
                    "requested_tokens": total,
                },
            )

        return await self._repo.add(
            user_id=user.id,
            bot_id=bot_id,
            conversation_id=conversation_id,
            run_id=run_id,
            provider=provider,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total,
        )

    async def record_actual_and_check_quota(
        self,
        *,
        user: User,
        prompt_tokens: int,
        completion_tokens: int,
        bot_id: uuid.UUID | None = None,
        conversation_id: uuid.UUID | None = None,
        run_id: uuid.UUID | None = None,
        provider: str = "",
        model: str = "",
    ) -> tuple[UsageRecord, bool]:
        """无条件记录已实际产生的上游 token 消耗，并返回本次是否触发配额超限。

        避免“剩余 1 token 时调用 LLM 后因超额 rollback 撤销记账、无限白嫖上游模型”的漏洞。
        """
        if prompt_tokens < 0 or completion_tokens < 0:
            raise ValidationError("token 数不能为负")
        total = prompt_tokens + completion_tokens
        if total == 0:
            raise ValidationError("token 用量不能为 0")

        start, _end = month_period()
        await self._repo.lock_user(user.id)
        used = await self._repo.sum_tokens_since(user.id, start)
        quota = self._settings.usage_monthly_token_quota
        over_quota = quota > 0 and used + total > quota

        record = await self._repo.add(
            user_id=user.id,
            bot_id=bot_id,
            conversation_id=conversation_id,
            run_id=run_id,
            provider=provider,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total,
        )
        return record, over_quota

    # ----------------------------------------------------------------- 查询
    async def summary(self, user: User) -> UsageSummaryOut:
        start, end = month_period()
        used = await self._repo.sum_tokens_since(user.id, start)
        quota = self._settings.usage_monthly_token_quota
        by_bot = await self._repo.sum_tokens_by_bot_since(user.id, start)
        return UsageSummaryOut(
            quota_tokens=quota,
            used_tokens=used,
            remaining_tokens=max(quota - used, 0),
            period_start=start,
            period_end=end,
            by_bot=[BotUsageOut(bot_id=bot_id, tokens=tokens) for bot_id, tokens in by_bot],
        )

    async def list_records(
        self,
        *,
        user: User,
        bot_id: uuid.UUID | None = None,
        conversation_id: uuid.UUID | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> UsageRecordListOut:
        records = await self._repo.list_records(
            user.id,
            bot_id=bot_id,
            conversation_id=conversation_id,
            limit=limit,
            offset=offset,
        )
        total = await self._repo.count_records(
            user.id, bot_id=bot_id, conversation_id=conversation_id
        )
        return UsageRecordListOut(
            items=[UsageRecordOut.model_validate(record) for record in records],
            total=total,
        )


__all__ = ["UsageService", "month_period"]
