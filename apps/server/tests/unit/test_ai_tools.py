"""AI 工具调用框架单元测试。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.provider import ChatProvider, ProviderChunk
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIMessage,
    AITool,
    AIToolCall,
    AIToolCallFunction,
    AIToolFunction,
    AIUsageOut,
)
from app.modules.ai.service import AIChatService
from app.modules.ai.tools import (
    ToolCallRunner,
    ToolContext,
    ToolRegistry,
    build_default_tool_registry,
)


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

    async def stream_texts(self, request: AIChatRequest, api_key: str | None) -> AsyncIterator[str]:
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

    expected = {
        "get_current_time",
        "calculator",
        "echo",
        "get_conversation_history",
        "find_skills",
        "summarize_conversation",
        "create_todo",
        "get_pending_todos",
        "complete_todo",
    }
    assert {tool.name for tool in registry.all_tools()} == expected
    assert {spec.function.name for spec in registry.specs()} == expected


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
    provider.calls[0].usage = AIUsageOut(prompt_tokens=10, completion_tokens=1, total_tokens=11)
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


_RECORD_PARAMETERS = {"type": "object", "properties": {}, "additionalProperties": False}


class _RecordingTool:
    """记录每次执行收到的 ToolContext，验证上下文注入。"""

    name = "record_context"
    description = "记录收到的 ToolContext"
    parameters = _RECORD_PARAMETERS

    def __init__(self) -> None:
        self.contexts: list[ToolContext | None] = []

    async def execute(
        self, arguments: dict[str, Any], context: ToolContext | None
    ) -> dict[str, bool]:
        self.contexts.append(context)
        return {"ok": True}


def _recording_tool_spec() -> AITool:
    return AITool(
        function=AIToolFunction(
            name=_RecordingTool.name,
            description=_RecordingTool.description,
            parameters=_RecordingTool.parameters,
        )
    )


async def test_runner_injects_context_into_tool() -> None:
    recorder = _RecordingTool()
    provider = _FakeProvider(
        [
            AIChatOut(model="demo", content="", tool_calls=[_tool_call("record_context", "{}")]),
            AIChatOut(model="demo", content="done"),
        ]
    )
    runner = ToolCallRunner(ToolRegistry([recorder]), _settings())
    context = ToolContext(
        conversation_id=uuid.uuid4(),
        run_id=uuid.uuid4(),
        actor_type="bot",
        user_id=uuid.uuid4(),
        bot_id=uuid.uuid4(),
    )

    out = await runner.run(
        AIChatRequest(
            messages=[{"role": "user", "content": "hi"}],
            tools=[_recording_tool_spec()],
        ),
        "sk-test",
        provider,
        context,
    )

    assert out.content == "done"
    assert recorder.contexts == [context]


async def test_runner_passes_none_context_by_default() -> None:
    """未提供上下文时（直连接口），工具收到 None，保持原有调用方式兼容。"""
    recorder = _RecordingTool()
    provider = _FakeProvider(
        [
            AIChatOut(model="demo", content="", tool_calls=[_tool_call("record_context", "{}")]),
            AIChatOut(model="demo", content="done"),
        ]
    )
    runner = ToolCallRunner(ToolRegistry([recorder]), _settings())

    await runner.run(
        AIChatRequest(
            messages=[{"role": "user", "content": "hi"}],
            tools=[_recording_tool_spec()],
        ),
        "sk-test",
        provider,
    )

    assert recorder.contexts == [None]


async def test_builtin_tools_accept_context_and_none() -> None:
    """内置工具同时兼容传入上下文与不传上下文两种调用方式。"""
    registry = build_default_tool_registry()
    context = ToolContext(
        conversation_id=uuid.uuid4(),
        run_id=uuid.uuid4(),
        actor_type="bot",
    )

    with_context = await registry.execute("echo", {"text": "hi"}, context)
    without_context = await registry.execute("echo", {"text": "x"})

    assert '"text": "hi"' in with_context.content
    assert '"text": "x"' in without_context.content


class _FakeReader:
    """记录 recent_messages 的 limit 调用，并按 limit 截断返回。"""

    def __init__(self, messages: list[AIMessage]) -> None:
        self.messages = messages
        self.calls: list[int] = []

    async def recent_messages(self, *, limit: int = 20) -> list[AIMessage]:
        self.calls.append(limit)
        return self.messages[:limit]


def _history_context(reader: _FakeReader) -> ToolContext:
    return ToolContext(
        conversation_id=uuid.uuid4(),
        run_id=uuid.uuid4(),
        actor_type="bot",
        bot_id=uuid.uuid4(),
        conversation=reader,
    )


async def test_get_conversation_history_returns_reader_messages() -> None:
    reader = _FakeReader(
        [AIMessage(role="user", content="第一条"), AIMessage(role="assistant", content="第二条")]
    )
    context = _history_context(reader)
    registry = build_default_tool_registry()

    result = await registry.execute("get_conversation_history", {}, context)

    payload = json.loads(result.content)
    assert payload["conversation_id"] == str(context.conversation_id)
    assert [message["content"] for message in payload["messages"]] == ["第一条", "第二条"]
    assert [message["role"] for message in payload["messages"]] == ["user", "assistant"]
    assert reader.calls == [20]


async def test_get_conversation_history_clamps_limit() -> None:
    reader = _FakeReader([AIMessage(role="user", content="x")])
    registry = build_default_tool_registry()

    await registry.execute("get_conversation_history", {"limit": 1000}, _history_context(reader))
    await registry.execute("get_conversation_history", {"limit": 1}, _history_context(reader))

    assert reader.calls == [100, 1]


async def test_get_conversation_history_requires_conversation() -> None:
    registry = build_default_tool_registry()

    with pytest.raises(AppError) as exc:
        await registry.execute("get_conversation_history", {}, None)
    assert exc.value.code == ErrorCode.BOT_CONTEXT_UNAVAILABLE

    no_reader = ToolContext(conversation_id=uuid.uuid4(), run_id=uuid.uuid4(), actor_type="user")
    with pytest.raises(AppError) as exc2:
        await registry.execute("get_conversation_history", {}, no_reader)
    assert exc2.value.code == ErrorCode.BOT_CONTEXT_UNAVAILABLE


class _FakeTodoAccessor:
    """记录 create/pending/complete 调用，验证待办工具的参数透传。"""

    def __init__(self) -> None:
        self.created: list[dict[str, Any]] = []
        self.completed: list[str] = []
        self.pending_result: list[dict[str, Any]] = []
        self.pending_limits: list[int] = []

    async def create(
        self,
        *,
        content: str,
        assignee: str | None = None,
        due: str | None = None,
        priority: str | None = None,
    ) -> dict[str, Any]:
        item = {
            "id": "todo-1",
            "content": content,
            "assignee": assignee,
            "due": due,
            "priority": priority,
            "status": "pending",
        }
        self.created.append(item)
        return item

    async def pending(self, *, limit: int = 20) -> list[dict[str, Any]]:
        self.pending_limits.append(limit)
        return self.pending_result

    async def complete(self, todo_id: str) -> dict[str, Any]:
        self.completed.append(todo_id)
        return {"id": todo_id, "status": "completed"}


def _todo_context(accessor: _FakeTodoAccessor) -> ToolContext:
    return ToolContext(
        conversation_id=uuid.uuid4(),
        run_id=uuid.uuid4(),
        actor_type="bot",
        bot_id=uuid.uuid4(),
        todos=accessor,
    )


async def test_create_todo_uses_accessor() -> None:
    accessor = _FakeTodoAccessor()
    registry = build_default_tool_registry()

    result = await registry.execute(
        "create_todo",
        {"content": "写周报", "assignee": "张三", "priority": "high"},
        _todo_context(accessor),
    )

    payload = json.loads(result.content)
    assert payload["content"] == "写周报"
    assert payload["assignee"] == "张三"
    assert payload["priority"] == "high"
    assert accessor.created[0]["content"] == "写周报"


async def test_create_todo_accepts_valid_priority() -> None:
    accessor = _FakeTodoAccessor()
    registry = build_default_tool_registry()

    for priority in ["low", "medium", "high"]:
        result = await registry.execute(
            "create_todo", {"content": "x", "priority": priority}, _todo_context(accessor)
        )
        assert json.loads(result.content)["priority"] == priority

    assert [item["priority"] for item in accessor.created] == ["low", "medium", "high"]


async def test_create_todo_rejects_invalid_priority() -> None:
    registry = build_default_tool_registry()

    with pytest.raises(AppError) as exc:
        await registry.execute(
            "create_todo",
            {"content": "x", "priority": "urgent"},
            _todo_context(_FakeTodoAccessor()),
        )
    assert exc.value.code == ErrorCode.TOOL_VALIDATION_ERROR
    assert "priority" in exc.value.message
    assert "low, medium, high" in exc.value.message


async def test_get_pending_todos_wraps_list() -> None:
    accessor = _FakeTodoAccessor()
    accessor.pending_result = [{"id": "t1", "content": "x", "status": "pending"}]
    registry = build_default_tool_registry()

    result = await registry.execute("get_pending_todos", {"limit": 5}, _todo_context(accessor))

    payload = json.loads(result.content)
    assert payload["todos"] == accessor.pending_result
    assert accessor.pending_limits == [5]


async def test_complete_todo_uses_accessor() -> None:
    accessor = _FakeTodoAccessor()
    registry = build_default_tool_registry()

    result = await registry.execute("complete_todo", {"todo_id": "t1"}, _todo_context(accessor))

    payload = json.loads(result.content)
    assert payload["id"] == "t1"
    assert payload["status"] == "completed"
    assert accessor.completed == ["t1"]


async def test_todo_tools_require_todos_accessor() -> None:
    registry = build_default_tool_registry()
    no_todos = ToolContext(conversation_id=uuid.uuid4(), run_id=uuid.uuid4(), actor_type="user")

    for name, args in [
        ("create_todo", {"content": "x"}),
        ("get_pending_todos", {}),
        ("complete_todo", {"todo_id": "t1"}),
    ]:
        with pytest.raises(AppError) as exc:
            await registry.execute(name, args, no_todos)
        assert exc.value.code == ErrorCode.BOT_CONTEXT_UNAVAILABLE
