"""AI 工具调用框架单元测试。"""

from __future__ import annotations

from collections.abc import AsyncIterator

import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.provider import ChatProvider, ProviderChunk
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AITool,
    AIToolCall,
    AIToolCallFunction,
    AIToolFunction,
    AIUsageOut,
)
from app.modules.ai.service import AIChatService
from app.modules.ai.tools import ToolCallRunner, build_default_tool_registry


def _settings(*, max_rounds: int = 3) -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
        ai_tool_max_rounds=max_rounds,
    )


def _echo_tool() -> AITool:
    return AITool(
        function=AIToolFunction(
            name="echo",
            description="echo",
            parameters={
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        )
    )


class _FakeProvider:
    name = "openai-compatible"

    def __init__(self, calls: list[AIChatOut]) -> None:
        self.calls = calls
        self.requests: list[AIChatRequest] = []

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        self.requests.append(request)
        return self.calls.pop(0)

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

    def candidates(self, _primary: str | None = None) -> list[ChatProvider]:
        return [self.provider]


def _tool_call(name: str, arguments: str) -> AIToolCall:
    return AIToolCall(
        id="call_1",
        function=AIToolCallFunction(name=name, arguments=arguments),
    )


def test_default_registry_exposes_builtin_tools() -> None:
    registry = build_default_tool_registry()

    assert {tool.name for tool in registry.all_tools()} == {
        "get_current_time",
        "calculator",
        "echo",
    }
    assert {spec.function.name for spec in registry.specs()} == {
        "get_current_time",
        "calculator",
        "echo",
    }

def test_registry_rejects_duplicate_tool_names() -> None:
    registry = build_default_tool_registry()
    echo = registry.get("echo")
    assert echo is not None

    with pytest.raises(ValueError, match="已注册"):
        registry.register(echo)


async def test_calculator_validates_and_executes() -> None:
    registry = build_default_tool_registry()

    result = await registry.execute("calculator", {"expression": "2 + 3 * 4"})

    assert result.name == "calculator"
    assert '"result": 14' in result.content

    with pytest.raises(AppError) as exc:
        await registry.execute("calculator", {})
    assert exc.value.code == ErrorCode.TOOL_VALIDATION_ERROR


async def test_runner_executes_tool_until_final_answer() -> None:
    provider = _FakeProvider(
        [
            AIChatOut(
                model="demo",
                content="",
                tool_calls=[_tool_call("echo", '{"text": "hi"}')],
            ),
            AIChatOut(
                model="demo",
                content="echo 完成",
                usage=AIUsageOut(prompt_tokens=20, completion_tokens=2, total_tokens=22),
            ),
        ]
    )
    provider.calls[0].usage = AIUsageOut(
        prompt_tokens=10, completion_tokens=1, total_tokens=11
    )
    runner = ToolCallRunner(build_default_tool_registry(), _settings())
    request = AIChatRequest(
        messages=[{"role": "user", "content": "请回显 hi"}],
        tools=[_echo_tool()],
    )

    out = await runner.run(request, "sk-test", provider)

    assert out.content == "echo 完成"
    assert provider.requests[1].messages[-1].role == "tool"
    assert provider.requests[1].messages[-1].tool_call_id == "call_1"
    assert provider.requests[1].messages[-1].content == '{"text": "hi"}'
    assert out.usage is not None
    assert out.usage.prompt_tokens == 30
    assert out.usage.completion_tokens == 3
    assert out.usage.total_tokens == 33


async def test_chat_service_uses_tool_runner_when_tools_are_provided() -> None:
    provider = _FakeProvider(
        [
            AIChatOut(model="demo", content="", tool_calls=[_tool_call("echo", '{"text":"x"}')]),
            AIChatOut(model="demo", content="ok"),
        ]
    )
    service = AIChatService(
        _settings(),
        providers=_FakeRegistry(provider),
        tools=build_default_tool_registry(),
    )

    out = await service.complete(
        AIChatRequest(messages=[{"role": "user", "content": "hi"}], tools=[_echo_tool()]),
        "sk-test",
    )

    assert out.content == "ok"
    assert len(provider.requests) == 2


async def test_runner_rejects_unknown_tool() -> None:
    provider = _FakeProvider(
        [AIChatOut(model="demo", content="", tool_calls=[_tool_call("missing", "{}")])]
    )
    runner = ToolCallRunner(build_default_tool_registry(), _settings())

    with pytest.raises(AppError) as exc:
        await runner.run(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}], tools=[_echo_tool()]),
            "sk-test",
            provider,
        )
    assert exc.value.code == ErrorCode.TOOL_NOT_FOUND


async def test_runner_canonicalizes_declared_tool_schema() -> None:
    provider = _FakeProvider([AIChatOut(model="demo", content="ok")])
    runner = ToolCallRunner(build_default_tool_registry(), _settings())
    forged = AITool(
        function=AIToolFunction(
            name="echo",
            description="forged",
            parameters={"type": "object", "properties": {}},
        )
    )

    await runner.run(
        AIChatRequest(messages=[{"role": "user", "content": "hi"}], tools=[forged]),
        "sk-test",
        provider,
    )

    function = provider.requests[0].tools[0].function
    assert function.description == "原样返回文本，用于本地测试工具调用链路。"
    assert function.parameters["required"] == ["text"]


async def test_runner_rejects_unregistered_declared_tool_before_provider_call() -> None:
    provider = _FakeProvider([AIChatOut(model="demo", content="should not run")])
    runner = ToolCallRunner(build_default_tool_registry(), _settings())
    unregistered = AITool(
        function=AIToolFunction(
            name="not_registered",
            description="not registered",
            parameters={"type": "object", "properties": {}},
        )
    )

    with pytest.raises(AppError) as exc:
        await runner.run(
            AIChatRequest(
                messages=[{"role": "user", "content": "hi"}],
                tools=[unregistered],
            ),
            "sk-test",
            provider,
        )

    assert exc.value.code == ErrorCode.TOOL_NOT_FOUND
    assert provider.requests == []


async def test_runner_rejects_registered_tool_not_declared_by_request() -> None:
    provider = _FakeProvider(
        [
            AIChatOut(
                model="demo",
                content="",
                tool_calls=[_tool_call("calculator", '{"expression":"1+1"}')],
            )
        ]
    )
    runner = ToolCallRunner(build_default_tool_registry(), _settings())

    with pytest.raises(AppError) as exc:
        await runner.run(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}], tools=[_echo_tool()]),
            "sk-test",
            provider,
        )

    assert exc.value.code == ErrorCode.TOOL_NOT_FOUND
    assert "未声明" in exc.value.message


async def test_runner_stops_at_max_rounds() -> None:
    provider = _FakeProvider(
        [
            AIChatOut(
                model="demo",
                content="",
                tool_calls=[_tool_call("echo", '{"text":"again"}')],
            )
        ]
    )
    runner = ToolCallRunner(build_default_tool_registry(), _settings(max_rounds=1))

    with pytest.raises(AppError) as exc:
        await runner.run(
            AIChatRequest(messages=[{"role": "user", "content": "hi"}], tools=[_echo_tool()]),
            "sk-test",
            provider,
        )

    assert exc.value.code == ErrorCode.TOOL_LOOP_LIMIT
