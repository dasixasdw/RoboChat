"""AI 模块依赖。"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends

from app.api.deps import SessionDep, SettingsDep
from app.modules.ai.service import AIChatService, AIFeatureService, AIRunService


def get_ai_chat_service(settings: SettingsDep) -> AIChatService:
    return AIChatService(settings)


AIChatServiceDep = Annotated[AIChatService, Depends(get_ai_chat_service)]


def get_ai_run_service(session: SessionDep, settings: SettingsDep) -> AIRunService:
    return AIRunService(session, settings)


AIRunServiceDep = Annotated[AIRunService, Depends(get_ai_run_service)]


def get_ai_feature_service(session: SessionDep, settings: SettingsDep) -> AIFeatureService:
    return AIFeatureService(session, settings)


AIFeatureServiceDep = Annotated[AIFeatureService, Depends(get_ai_feature_service)]
