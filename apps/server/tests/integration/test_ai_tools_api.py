"""AI 工具与结构化功能接口集成测试。"""

from __future__ import annotations

from typing import Any

import pytest
from httpx import AsyncClient

from app.modules.ai.deps import get_ai_chat_service, get_ai_feature_service
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIFeatureRequest,
    GroupSummaryOut,
    TodoExtractionOut,
    TodoItem,
)

API = "/api/v1"


class _FakeFeatureService:
    def __init__(self) -> None:
        self.last_api_key: str | None = None
        self.last_payload: AIFeatureRequest | None = None

    async def summarize(
        self, *, user: Any, payload: AIFeatureRequest, api_key: str | None
    ) -> GroupSummaryOut:
        self.last_api_key = api_key
        self.last_payload = payload
        return GroupSummaryOut(summary="测试总结", key_points=["要点1"], action_items=["行动1"])

    async def extract_todos(
        self, *, user: Any, payload: AIFeatureRequest, api_key: str | None
    ) -> TodoExtractionOut:
        self.last_api_key = api_key
        self.last_payload = payload
        return TodoExtractionOut(
            todos=[TodoItem(content="写周报", assignee="张三", priority="high")]
        )


class _FakeChatService:
    def __init__(self) -> None:
        self.last_request: AIChatRequest | None = None

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        self.last_request = request
        return AIChatOut(model=request.model or "default", content="ok")

    async def open_stream(self, request: AIChatRequest, api_key: str | None) -> Any:
        raise NotImplementedError

    def list_tools(self) -> list[Any]:
        return [
            {
                "type": "function",
                "function": {
                    "name": "get_current_time",
                    "description": "获取当前时间",
                    "parameters": {"type": "object", "properties": {}},
                },
            }
        ]


@pytest.mark.integration
async def test_list_tools_requires_login(client: AsyncClient) -> None:
    response = await client.get(f"{API}/ai/tools")

    assert response.status_code == 401


@pytest.mark.integration
async def test_list_tools_returns_registry(
    app: Any, client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    response = await client.get(f"{API}/ai/tools", headers=registered_user["headers"])

    assert response.status_code == 200
    names = {item["function"]["name"] for item in response.json()}
    assert {"get_current_time", "calculator", "echo"} <= names


@pytest.mark.integration
async def test_summary_and_todo_endpoints_use_feature_service(
    app: Any, client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    fake = _FakeFeatureService()
    app.dependency_overrides[get_ai_feature_service] = lambda: fake
    try:
        summary = await client.post(
            f"{API}/ai/features/summary",
            headers={**registered_user["headers"], "X-AI-API-Key": "sk-test"},
            json={"messages": [{"role": "user", "content": "今天讨论了上线"}]},
        )
        todos = await client.post(
            f"{API}/ai/features/todos",
            headers={**registered_user["headers"], "X-AI-API-Key": "sk-test"},
            json={"messages": [{"role": "user", "content": "张三周五前写周报"}]},
        )
    finally:
        app.dependency_overrides.pop(get_ai_feature_service, None)

    assert summary.status_code == 200, summary.text
    assert summary.json()["summary"] == "测试总结"
    assert todos.status_code == 200, todos.text
    assert todos.json()["todos"][0]["content"] == "写周报"
    assert fake.last_api_key == "sk-test"


@pytest.mark.integration
async def test_chat_passes_tools_to_service(
    app: Any, client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    fake = _FakeChatService()
    app.dependency_overrides[get_ai_chat_service] = lambda: fake
    try:
        response = await client.post(
            f"{API}/ai/chat",
            headers={**registered_user["headers"], "X-AI-API-Key": "sk-test"},
            json={
                "messages": [{"role": "user", "content": "现在几点了"}],
                "tools": [
                    {
                        "type": "function",
                        "function": {
                            "name": "get_current_time",
                            "description": "获取当前时间",
                            "parameters": {"type": "object", "properties": {}},
                        },
                    }
                ],
            },
        )
    finally:
        app.dependency_overrides.pop(get_ai_chat_service, None)

    assert response.status_code == 200, response.text
    assert fake.last_request is not None
    assert fake.last_request.tools is not None
    assert fake.last_request.tools[0].function.name == "get_current_time"
