"""AI Provider 的协议适配与错误映射。"""

from __future__ import annotations

import json

import httpx
import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.provider import AIProvider, ProviderRegistry
from app.modules.ai.schemas import AIChatRequest, AITool, AIToolFunction


def _settings() -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
        rate_limit_enabled=False,
        ai_api_base_url="https://ai.example.test/v1",
        ai_default_model="default-model",
    )


async def test_complete_forwards_openai_compatible_request() -> None:
    observed: dict[str, object] = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        observed["url"] = str(request.url)
        observed["authorization"] = request.headers.get("authorization")
        observed["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "id": "chat-1",
                "model": "demo-model",
                "choices": [
                    {
                        "message": {"role": "assistant", "content": "你好，我是 AI。"},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {
                    "prompt_tokens": 3,
                    "completion_tokens": 5,
                    "total_tokens": 8,
                },
            },
        )

    provider = AIProvider(_settings(), transport=httpx.MockTransport(handler))
    result = await provider.complete(
        AIChatRequest(
            messages=[{"role": "user", "content": "你好"}],
            model="demo-model",
            stream=False,
        ),
        "sk-test",
    )

    assert observed["url"] == "https://ai.example.test/v1/chat/completions"
    assert observed["authorization"] == "Bearer sk-test"
    assert observed["body"] == {
        "model": "demo-model",
        "messages": [{"role": "user", "content": "你好"}],
        "stream": False,
    }
    assert result.content == "你好，我是 AI。"
    assert result.usage is not None
    assert result.usage.total_tokens == 8


async def test_stream_extracts_content_deltas() -> None:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            content=(
                'data: {"choices":[{"delta":{"content":"你"}}]}\n\n'
                'data: {"choices":[{"delta":{"content":"好"}}]}\n\n'
                "data: [DONE]\n\n"
            ).encode(),
        )

    provider = AIProvider(_settings(), transport=httpx.MockTransport(handler))
    stream = await provider.open_stream(
        AIChatRequest(messages=[{"role": "user", "content": "hi"}], stream=True),
        "sk-test",
    )
    chunks = [chunk async for chunk in stream]
    assert chunks == ["你", "好"]


async def test_complete_forwards_tools_and_parses_tool_calls() -> None:
    observed: dict[str, object] = {}

    async def handler(request: httpx.Request) -> httpx.Response:
        observed["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "model": "demo-model",
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "",
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "get_current_time",
                                        "arguments": "{}",
                                    },
                                }
                            ],
                        },
                        "finish_reason": "tool_calls",
                    }
                ],
            },
        )

    provider = AIProvider(_settings(), transport=httpx.MockTransport(handler))
    request = AIChatRequest(
        messages=[{"role": "user", "content": "现在几点"}],
        tools=[
            AITool(
                function=AIToolFunction(
                    name="get_current_time",
                    description="获取当前时间",
                    parameters={"type": "object", "properties": {}},
                )
            )
        ],
        tool_choice="auto",
    )

    result = await provider.complete(request, "sk-test")

    assert observed["body"]["tools"][0]["function"]["name"] == "get_current_time"
    assert observed["body"]["tool_choice"] == "auto"
    assert result.tool_calls is not None
    assert result.tool_calls[0].id == "call_1"
    assert result.tool_calls[0].function.name == "get_current_time"


async def test_missing_or_rejected_key_has_safe_error() -> None:
    provider = AIProvider(
        _settings(),
        transport=httpx.MockTransport(lambda _request: httpx.Response(401)),
    )

    with pytest.raises(AppError) as missing:
        await provider.complete(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}]),
            None,
        )
    assert missing.value.code == ErrorCode.PROVIDER_ERROR
    assert missing.value.status_code == 400

    with pytest.raises(AppError) as rejected:
        await provider.complete(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}]),
            "sk-invalid",
        )
    assert rejected.value.code == ErrorCode.PROVIDER_ERROR
    assert "sk-invalid" not in rejected.value.message


async def test_provider_429_maps_to_rate_limit() -> None:
    provider = AIProvider(
        _settings(),
        transport=httpx.MockTransport(lambda _request: httpx.Response(429)),
    )

    with pytest.raises(AppError) as exc:
        await provider.complete(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}]),
            "sk-test",
        )
    assert exc.value.code == ErrorCode.RATE_LIMITED
    assert exc.value.status_code == 429


def test_provider_registry_can_fall_back_to_ollama() -> None:
    settings = _settings().model_copy(
        update={"ai_fallback_to_ollama": True, "ai_provider": "openai-compatible"}
    )
    registry = ProviderRegistry(settings)

    providers = registry.candidates()

    assert [provider.name for provider in providers] == ["openai-compatible", "ollama"]
