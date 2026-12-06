"""网络拓扑可视化接口。

- `GET /network/overview`：服务器节点 + 主机聚合 + 连接明细（只读快照）。
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Request

from app.api.deps import CurrentUserDep, SettingsDep
from app.modules.network.schemas import NetworkOverviewOut
from app.modules.network.service import NetworkOverviewService

router = APIRouter(prefix="/network", tags=["network"])


@router.get(
    "/overview",
    response_model=NetworkOverviewOut,
    summary="网络拓扑与连接状况快照（主机—服务器连接可视化）",
)
async def network_overview(
    request: Request,
    current_user: CurrentUserDep,
    settings: SettingsDep,
) -> NetworkOverviewOut:
    started_at = getattr(request.app.state, "started_at", None)
    if not isinstance(started_at, datetime):
        started_at = datetime.now(UTC)
    return await NetworkOverviewService(settings, started_at=started_at).overview(
        viewer=current_user
    )


__all__ = ["router"]
