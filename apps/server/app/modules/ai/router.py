"""AI 对话 HTTP/SSE 接口。"""

from __future__ import annotations

import hmac
import json
import uuid
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Header, Path, Query, Response, status
from fastapi.responses import StreamingResponse

from app.api.deps import CurrentUserDep, SettingsDep
from app.core.errors import AppError, ErrorCode, ForbiddenError, NotFoundError
from app.modules.ai.bot import BotSpec
from app.modules.ai.deps import AIChatServiceDep, AIFeatureServiceDep, AIRunServiceDep
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIConfigOut,
    AIFeatureRequest,
    AIRunCreateRequest,
    AIRunFinalizeRequest,
    AIRunListOut,
    AIRunOut,
    AITool,
    BotRunCreateRequest,
    GroupSummaryOut,
    TodoExtractionOut,
)

router = APIRouter(prefix="/ai", tags=["ai"])
run_router = APIRouter(tags=["ai"])

AIApiKeyHeader = Annotated[
    str | None,
    Header(
        alias="X-AI-API-Key",
        description="本次请求使用的 AI API Key；不会写入日志",
        max_length=512,
    ),
]

ConversationId = Annotated[uuid.UUID, Path(description="会话 ID")]
RunId = Annotated[uuid.UUID, Path(description="AI 运行 ID")]


def _sse(payload: dict[str, object]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def _event_stream(chunks: AsyncIterator[str]) -> AsyncIterator[str]:
    try:
        async for chunk in chunks:
            yield _sse({"type": "delta", "content": chunk})
        yield _sse({"type": "done"})
        yield "data: [DONE]\n\n"
    except AppError as exc:
        yield _sse({"type": "error", "code": exc.code, "message": exc.message})
    except Exception:
        yield _sse(
            {
                "type": "error",
                "code": ErrorCode.PROVIDER_ERROR,
                "message": "AI 流式响应中断，请重试",
            }
        )


@router.get("/config", response_model=AIConfigOut, summary="获取 AI Provider 配置")
async def get_ai_config(
    _: CurrentUserDep,
    settings: SettingsDep,
) -> AIConfigOut:
    return AIConfigOut(
        base_url=settings.ai_api_base_url,
        default_model=settings.ai_default_model,
    )


@router.post(
    "/chat",
    response_model=AIChatOut,
    summary="OpenAI-compatible AI 对话（普通 / SSE 流式）",
    responses={
        200: {
            "description": "非流式返回 JSON；stream=true 时返回 text/event-stream",
            "content": {
                "application/json": {},
                "text/event-stream": {
                    "schema": {"type": "string"},
                    "example": 'data: {"type":"delta","content":"你好"}\\n\\n',
                },
            },
        }
    },
)
async def chat(
    payload: AIChatRequest,
    _: CurrentUserDep,
    service: AIChatServiceDep,
    api_key: AIApiKeyHeader = None,
) -> AIChatOut | Response:
    if not payload.stream:
        return await service.complete(payload, api_key)
    if payload.tools:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "工具调用暂不支持流式，请设置 stream=false",
            status_code=422,
        )
    chunks = await service.open_stream(payload, api_key)
    return StreamingResponse(
        _event_stream(chunks),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/tools", response_model=list[AITool], summary="列出可用的 AI 工具")
async def list_ai_tools(_: CurrentUserDep, service: AIChatServiceDep) -> list[AITool]:
    return service.list_tools()


@router.post(
    "/features/summary",
    response_model=GroupSummaryOut,
    summary="群聊消息总结（模型生成结构化 JSON）",
)
async def summarize_conversation(
    payload: AIFeatureRequest,
    user: CurrentUserDep,
    service: AIFeatureServiceDep,
    api_key: AIApiKeyHeader = None,
) -> GroupSummaryOut:
    return await service.summarize(user=user, payload=payload, api_key=api_key)


@router.post(
    "/features/todos",
    response_model=TodoExtractionOut,
    summary="群聊消息待办事项提取（模型生成结构化 JSON）",
)
async def extract_todos(
    payload: AIFeatureRequest,
    user: CurrentUserDep,
    service: AIFeatureServiceDep,
    api_key: AIApiKeyHeader = None,
) -> TodoExtractionOut:
    return await service.extract_todos(user=user, payload=payload, api_key=api_key)


@run_router.post(
    "/conversations/{conversation_id}/ai-runs",
    response_model=AIRunOut,
    status_code=status.HTTP_202_ACCEPTED,
    summary="创建会话内 AI Run（异步队列执行）",
)
async def start_ai_run(
    conversation_id: ConversationId,
    payload: AIRunCreateRequest,
    user: CurrentUserDep,
    service: AIRunServiceDep,
    api_key: AIApiKeyHeader = None,
) -> AIRunOut:
    return await service.start(
        user=user,
        conversation_id=conversation_id,
        payload=payload,
        api_key=api_key,
    )


@run_router.get(
    "/conversations/{conversation_id}/ai-runs",
    response_model=AIRunListOut,
    summary="会话内 AI Run 列表",
)
async def list_ai_runs(
    conversation_id: ConversationId,
    user: CurrentUserDep,
    service: AIRunServiceDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AIRunListOut:
    return await service.list_for_conversation(
        user=user, conversation_id=conversation_id, limit=limit
    )


@router.get("/runs/{run_id}", response_model=AIRunOut, summary="查询 AI Run")
async def get_ai_run(
    run_id: RunId,
    user: CurrentUserDep,
    service: AIRunServiceDep,
) -> AIRunOut:
    return await service.get_for_user(user=user, run_id=run_id)


@router.post("/runs/{run_id}/cancel", response_model=AIRunOut, summary="取消 AI Run")
async def cancel_ai_run(
    run_id: RunId,
    user: CurrentUserDep,
    service: AIRunServiceDep,
) -> AIRunOut:
    return await service.cancel(user=user, run_id=run_id)


@router.post("/runs/{run_id}/retry", response_model=AIRunOut, summary="重试失败 AI Run")
async def retry_ai_run(
    run_id: RunId,
    user: CurrentUserDep,
    service: AIRunServiceDep,
    api_key: AIApiKeyHeader = None,
) -> AIRunOut:
    return await service.retry(user=user, run_id=run_id, api_key=api_key)


@router.post(
    "/runs/{run_id}/finalize",
    response_model=AIRunOut,
    summary="提交客户端加密后的 AI 正文并定稿",
)
async def finalize_ai_run(
    run_id: RunId,
    payload: AIRunFinalizeRequest,
    user: CurrentUserDep,
    service: AIRunServiceDep,
) -> AIRunOut:
    return await service.finalize(user=user, run_id=run_id, payload=payload)


@router.post(
    "/bots/runs",
    response_model=AIRunOut,
    status_code=status.HTTP_202_ACCEPTED,
    summary="创建 Bot 运行（内部入口；M2-BOT 调用，不依赖真实 User）",
)
async def start_bot_run(
    payload: BotRunCreateRequest,
    service: AIRunServiceDep,
    settings: SettingsDep,
    x_bot_internal_token: Annotated[
        str | None,
        Header(
            alias="X-Bot-Internal-Token",
            description="Bot 内部令牌；由服务端配置 AI_BOT_INTERNAL_TOKEN 下发",
            max_length=256,
        ),
    ] = None,
    api_key: AIApiKeyHeader = None,
) -> AIRunOut:
    configured = settings.ai_bot_internal_token
    if configured is None:
        # 未配置即关闭该入口（fail-closed），不暴露「功能是否存在」
        raise NotFoundError("Bot 运行入口未启用")
    provided = (x_bot_internal_token or "").strip()
    if not provided or not hmac.compare_digest(provided, configured.get_secret_value()):
        raise ForbiddenError("Bot 内部令牌无效")
    return await service.start_bot(
        bot=BotSpec(
            bot_id=payload.bot_id,
            display_name=payload.bot_name,
            provider=payload.provider,
            model=payload.model,
            system_prompt=payload.system_prompt,
            # 内部调用方（M2-BOT）从 Bot 配置读取凭证后经请求头传入；
            # 更推荐直接调用 AIRunService.start_bot(BotSpec(api_key=...))，避免密钥经过 HTTP。
            api_key=api_key,
            tools=payload.tools,
        ),
        conversation_id=payload.conversation_id,
        payload=payload,
    )


__all__ = ["router", "run_router"]
