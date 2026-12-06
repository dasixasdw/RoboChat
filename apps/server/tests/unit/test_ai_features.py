"""群聊总结与待办提取的结构化解析测试。"""

from __future__ import annotations

from collections.abc import AsyncIterator

import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.provider import ChatProvider, ProviderChunk
from app.modules.ai.schemas import AIChatOut, AIChatRequest, AIFeatureRequest
from app.modules.ai.service import AIFeatureService


def _settings() -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
    )


class _FakeProvider:
    name = "openai-compatible"

    def __init__(self, content: str) -> None:
        self.content = content
        self.requests: list[AIChatRequest] = []

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        self.requests.append(request)
        return AIChatOut(model=request.model or "demo", content=self.content)

    async def stream(
        self, request: AIChatRequest, api_key: str | None
    ) -> AsyncIterator[ProviderChunk]:
        raise NotImplementedError

    async def stream_texts(
        self, request: AIChatRequest, api_key: str | None
    ) -> AsyncIterator[str]:
        raise NotImplementedError


class _FakeRegistry:
    def __init__(self, provider: ChatProvider) -> None:
        self.provider = provider

    def build(self, _name: str) -> ChatProvider:
        return self.provider


def test_parse_summary_accepts_plain_json() -> None:
    out = AIFeatureService._parse_summary(
        '{"summary":"确定了下周上线","title":"上线计划",'
        '"key_points":["后端完成","前端联调"],"action_items":["张三联调"]}'
    )

    assert out.summary == "确定了下周上线"
    assert out.title == "上线计划"
    assert out.key_points == ["后端完成", "前端联调"]
    assert out.action_items == ["张三联调"]


def test_parse_summary_accepts_markdown_fence() -> None:
    out = AIFeatureService._parse_summary(
        '```json\n{"summary":"一个总结"}\n```'
    )

    assert out.summary == "一个总结"
    assert out.key_points == []


def test_parse_todos_accepts_priority_and_assignee() -> None:
    out = AIFeatureService._parse_todos(
        '{"todos":[{"content":"写周报","assignee":"李四","due":"周五","priority":"high"}]}'
    )

    assert len(out.todos) == 1
    assert out.todos[0].content == "写周报"
    assert out.todos[0].assignee == "李四"
    assert out.todos[0].priority == "high"


def test_parse_todos_requires_todos_array() -> None:
    with pytest.raises(AppError) as exc:
        AIFeatureService._parse_todos('{"summary":"没有 todos"}')

    assert exc.value.code == ErrorCode.AI_FEATURE_ERROR


def test_parse_json_rejects_invalid_output() -> None:
    with pytest.raises(AppError) as exc:
        AIFeatureService._parse_summary("这不是 JSON")

    assert exc.value.code == ErrorCode.AI_FEATURE_ERROR


async def test_summary_service_calls_unified_provider() -> None:
    provider = _FakeProvider(
        '{"summary":"讨论了上线时间","title":"上线计划",'
        '"key_points":["周五上线"],"action_items":["完成回归测试"]}'
    )
    service = AIFeatureService(
        object(),  # type: ignore[arg-type]  # conversation_id 为空时不访问数据库
        _settings(),
        providers=_FakeRegistry(provider),  # type: ignore[arg-type]
    )

    out = await service.summarize(
        user=object(),  # type: ignore[arg-type]
        payload=AIFeatureRequest(
            messages=[
                {"role": "user", "content": "我们周五上线"},
                {"role": "assistant", "content": "我会完成回归测试"},
            ]
        ),
        api_key="sk-test",
    )

    assert out.title == "上线计划"
    assert out.summary == "讨论了上线时间"
    assert len(provider.requests) == 1
    assert provider.requests[0].messages[0].role == "system"
    assert "群聊总结助手" in provider.requests[0].messages[0].content
    assert provider.requests[0].messages[-1].role == "user"
    assert "用户: 我们周五上线" in provider.requests[0].messages[-1].content
    assert "助手: 我会完成回归测试" in provider.requests[0].messages[-1].content


async def test_summary_service_accepts_assistant_as_last_record() -> None:
    provider = _FakeProvider('{"summary":"记录了最后一条 Bot 消息"}')
    service = AIFeatureService(
        object(),  # type: ignore[arg-type]
        _settings(),
        providers=_FakeRegistry(provider),  # type: ignore[arg-type]
    )

    out = await service.summarize(
        user=object(),  # type: ignore[arg-type]
        payload=AIFeatureRequest(
            messages=[{"role": "assistant", "content": "聊天记录最后一条是 Bot"}]
        ),
        api_key="sk-test",
    )

    assert out.summary == "记录了最后一条 Bot 消息"
    assert len(provider.requests) == 1


async def test_feature_service_rejects_empty_transcript() -> None:
    provider = _FakeProvider('{"summary":"不应调用"}')
    service = AIFeatureService(
        object(),  # type: ignore[arg-type]
        _settings(),
        providers=_FakeRegistry(provider),  # type: ignore[arg-type]
    )

    with pytest.raises(AppError) as exc:
        await service.summarize(
            user=object(),  # type: ignore[arg-type]
            payload=AIFeatureRequest(
                messages=[{"role": "user", "content": "   "}]
            ),
            api_key="sk-test",
        )

    assert exc.value.code == ErrorCode.VALIDATION_ERROR
    assert provider.requests == []
