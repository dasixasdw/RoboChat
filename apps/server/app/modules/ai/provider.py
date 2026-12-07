"""OpenAI-compatible AI Provider 抽象与实现。

同一个适配器覆盖 OpenAI、DeepSeek、Qwen、vLLM；Ollama 使用其
OpenAI-compatible `/v1` 入口。Provider 只接收本次运行所需参数，
不持久化 API Key。
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode, RateLimitedError
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIToolCall,
    AIToolCallFunction,
    AIUsageOut,
)


@dataclass(frozen=True, slots=True)
class ProviderChunk:
    """Provider 流中的单个增量及可选元数据。"""

    content: str = ""
    finish_reason: str | None = None
    usage: AIUsageOut | None = None
    tool_calls: list[AIToolCall] | None = None


class ChatProvider(Protocol):
    """Runner 依赖的最小 Provider 接口。"""

    name: str

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut: ...

    def stream(
        self, request: AIChatRequest, api_key: str | None
    ) -> AsyncIterator[ProviderChunk]: ...

    def stream_texts(self, request: AIChatRequest, api_key: str | None) -> AsyncIterator[str]: ...


class AIProvider:
    """OpenAI-compatible Chat Completions Provider。"""

    name = "openai-compatible"

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        name: str | None = None,
        base_url: str | None = None,
        default_model: str | None = None,
        requires_api_key: bool = True,
    ) -> None:
        self._settings = settings
        self._transport = transport
        self.name = name or self.name
        self._base_url = (base_url or settings.ai_api_base_url).rstrip("/")
        self._default_model = default_model or settings.ai_default_model
        self._requires_api_key = requires_api_key

    @property
    def base_url(self) -> str:
        return self._base_url

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=self._settings.ai_request_timeout_seconds,
            transport=self._transport,
        )

    def _api_key(self, value: str | None) -> str:
        key = (value or "").strip()
        if not self._requires_api_key:
            return key
        if not key:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "请先输入 AI API Key",
                status_code=400,
                detail={"hint": "请求头 X-AI-API-Key 不能为空"},
            )
        if len(key) > 512 or any(ord(char) < 32 for char in key):
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "AI API Key 格式不合法",
                status_code=422,
            )
        return key

    def _payload(self, request: AIChatRequest, *, stream: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": request.model or self._default_model,
            "messages": [
                message.model_dump(mode="json", exclude_none=True) for message in request.messages
            ],
            "stream": stream,
        }
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.tools:
            payload["tools"] = [tool.model_dump(mode="json") for tool in request.tools]
            if request.tool_choice is not None:
                payload["tool_choice"] = request.tool_choice
        if stream:
            payload["stream_options"] = {"include_usage": True}
        return payload

    def _headers(self, api_key: str, *, stream: bool) -> dict[str, str]:
        headers = {
            "Accept": "text/event-stream" if stream else "application/json",
            "Content-Type": "application/json",
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        return headers

    def _raise_upstream_error(self, status_code: int) -> None:
        if status_code in {401, 403}:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI API Key 无效或没有访问该模型的权限",
                status_code=400,
                detail={"provider_status": status_code, "reason": "auth_failed"},
            )
        if status_code == 429:
            raise RateLimitedError("AI 服务请求过于频繁，请稍后重试", retry_after_ms=2000)
        if status_code in {400, 404, 422}:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务拒绝了请求，请检查模型名称和服务商地址",
                status_code=400,
                detail={"provider_status": status_code, "reason": "request_rejected"},
            )
        raise AppError(
            ErrorCode.PROVIDER_ERROR,
            "AI 服务暂时不可用，请稍后重试",
            status_code=502,
            retryable=status_code >= 500,
            detail={"provider_status": status_code, "reason": "upstream_error"},
        )

    @staticmethod
    def _usage(raw: Any) -> AIUsageOut | None:
        if not isinstance(raw, dict):
            return None
        try:
            return AIUsageOut(
                prompt_tokens=int(raw.get("prompt_tokens") or 0),
                completion_tokens=int(raw.get("completion_tokens") or 0),
                total_tokens=int(raw.get("total_tokens") or 0),
            )
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _content(raw: Any) -> str:
        if isinstance(raw, str):
            return raw
        if isinstance(raw, list):
            parts: list[str] = []
            for item in raw:
                if isinstance(item, dict) and isinstance(item.get("text"), str):
                    parts.append(item["text"])
            return "".join(parts)
        return ""

    @staticmethod
    def _tool_calls(raw: Any) -> list[AIToolCall] | None:
        if not isinstance(raw, list):
            return None
        calls: list[AIToolCall] = []
        for item in raw:
            if not isinstance(item, dict):
                continue
            function = item.get("function")
            if not isinstance(function, dict):
                continue
            name = function.get("name")
            if not isinstance(name, str) or not name.strip():
                continue
            call_id = item.get("id")
            if not isinstance(call_id, str) or not call_id.strip():
                continue
            arguments = function.get("arguments")
            calls.append(
                AIToolCall(
                    id=call_id,
                    function=AIToolCallFunction(
                        name=name,
                        arguments=arguments if isinstance(arguments, str) else "{}",
                    ),
                )
            )
        return calls or None

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        key = self._api_key(api_key)
        payload = self._payload(request, stream=False)
        try:
            async with self._client() as client:
                response = await client.post(
                    f"{self.base_url}/chat/completions",
                    headers=self._headers(key, stream=False),
                    json=payload,
                )
        except httpx.TimeoutException as exc:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务响应超时，请稍后重试",
                status_code=504,
                retryable=True,
                detail={"reason": "timeout"},
            ) from exc
        except httpx.HTTPError as exc:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "无法连接 AI 服务，请检查服务端网络和 AI Provider 地址",
                status_code=502,
                retryable=True,
                detail={"reason": "network_error"},
            ) from exc

        if response.status_code >= 400:
            self._raise_upstream_error(response.status_code)
        try:
            body = response.json()
        except ValueError as exc:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务返回了无法解析的响应",
                status_code=502,
                retryable=True,
                detail={"reason": "invalid_response"},
            ) from exc

        choices = body.get("choices") if isinstance(body, dict) else None
        choice = choices[0] if isinstance(choices, list) and choices else None
        if not isinstance(choice, dict):
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务未返回有效回复",
                status_code=502,
                retryable=True,
                detail={"reason": "empty_response"},
            )
        message = choice.get("message")
        content = self._content(message.get("content") if isinstance(message, dict) else None)
        tool_calls = (
            self._tool_calls(message.get("tool_calls")) if isinstance(message, dict) else None
        )
        if len(content.strip()) == 0 and not tool_calls:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务返回了空回复",
                status_code=502,
                retryable=True,
                detail={"reason": "empty_content"},
            )
        return AIChatOut(
            id=body.get("id") if isinstance(body.get("id"), str) else None,
            model=body.get("model")
            if isinstance(body.get("model"), str)
            else str(payload["model"]),
            content=content,
            finish_reason=choice.get("finish_reason")
            if isinstance(choice.get("finish_reason"), str)
            else None,
            usage=self._usage(body.get("usage")),
            tool_calls=tool_calls,
        )

    async def stream(
        self,
        request: AIChatRequest,
        api_key: str | None,
    ) -> AsyncIterator[ProviderChunk]:
        key = self._api_key(api_key)
        client = self._client()
        try:
            response = await client.send(
                client.build_request(
                    "POST",
                    f"{self.base_url}/chat/completions",
                    headers=self._headers(key, stream=True),
                    json=self._payload(request, stream=True),
                ),
                stream=True,
            )
        except httpx.TimeoutException as exc:
            await client.aclose()
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务响应超时，请稍后重试",
                status_code=504,
                retryable=True,
                detail={"reason": "timeout"},
            ) from exc
        except httpx.HTTPError as exc:
            await client.aclose()
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "无法连接 AI 服务，请检查服务端网络和 AI Provider 地址",
                status_code=502,
                retryable=True,
                detail={"reason": "network_error"},
            ) from exc

        if response.status_code >= 400:
            await response.aclose()
            await client.aclose()
            self._raise_upstream_error(response.status_code)

        pending_tool_calls: dict[str, dict[str, str]] = {}
        try:
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "" or data == "[DONE]":
                    continue
                try:
                    event = json.loads(data)
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                usage = self._usage(event.get("usage"))
                choices = event.get("choices")
                choice = choices[0] if isinstance(choices, list) and choices else None
                delta = choice.get("delta") if isinstance(choice, dict) else None
                delta_content = delta.get("content") if isinstance(delta, dict) else None
                content = self._content(delta_content)
                delta_tool_calls = delta.get("tool_calls") if isinstance(delta, dict) else None
                if isinstance(delta_tool_calls, list):
                    for call in delta_tool_calls:
                        if not isinstance(call, dict):
                            continue
                        index = str(call.get("index", 0))
                        entry = pending_tool_calls.setdefault(
                            index, {"id": "", "name": "", "arguments": ""}
                        )
                        if isinstance(call.get("id"), str) and call["id"]:
                            entry["id"] = call["id"]
                        function = call.get("function")
                        if isinstance(function, dict):
                            if isinstance(function.get("name"), str):
                                entry["name"] = function["name"]
                            if isinstance(function.get("arguments"), str):
                                entry["arguments"] += function["arguments"]
                finish_reason = (
                    choice.get("finish_reason")
                    if isinstance(choice, dict) and isinstance(choice.get("finish_reason"), str)
                    else None
                )
                tool_calls: list[AIToolCall] | None = None
                if finish_reason is not None and pending_tool_calls:
                    tool_calls = [
                        AIToolCall(
                            id=entry["id"] or f"call_{index}",
                            function=AIToolCallFunction(
                                name=entry["name"] or "unknown",
                                arguments=entry["arguments"] or "{}",
                            ),
                        )
                        for index, entry in pending_tool_calls.items()
                        if entry["name"] or entry["id"]
                    ] or None
                if content or usage is not None or finish_reason is not None:
                    yield ProviderChunk(
                        content=content,
                        finish_reason=finish_reason,
                        usage=usage,
                        tool_calls=tool_calls,
                    )
        except httpx.TimeoutException as exc:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 流式响应超时",
                status_code=504,
                retryable=True,
                detail={"reason": "stream_timeout"},
            ) from exc
        except httpx.HTTPError as exc:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 流式响应中断",
                status_code=502,
                retryable=True,
                detail={"reason": "stream_interrupted"},
            ) from exc
        finally:
            await response.aclose()
            await client.aclose()

    async def stream_texts(
        self,
        request: AIChatRequest,
        api_key: str | None,
    ) -> AsyncIterator[str]:
        async for chunk in self.stream(request, api_key):
            if chunk.content:
                yield chunk.content

    async def open_stream(
        self,
        request: AIChatRequest,
        api_key: str | None,
    ) -> AsyncIterator[str]:
        """兼容 v1 直连接口：返回纯文本增量迭代器。"""
        return self.stream_texts(request, api_key)


class OllamaProvider(AIProvider):
    """Ollama OpenAI-compatible 入口；不要求 API Key。"""

    name = "ollama"

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        super().__init__(
            settings,
            transport=transport,
            name="ollama",
            base_url=settings.ai_ollama_base_url,
            default_model=settings.ai_ollama_model,
            requires_api_key=False,
        )


class ProviderRegistry:
    """按名称创建 Provider，并提供配置的主/兜底候选顺序。"""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def build(self, name: str) -> ChatProvider:
        normalized = name.strip().lower()
        if normalized == "ollama":
            return OllamaProvider(self._settings)
        if normalized == "deepseek":
            # 若服务端仍为默认 OpenAI 地址，则自动指向 DeepSeek 官方 OpenAI-compatible 入口
            base_url = (
                "https://api.deepseek.com/v1"
                if self._settings.ai_api_base_url == "https://api.openai.com/v1"
                else self._settings.ai_api_base_url
            )
            return AIProvider(
                self._settings,
                name="deepseek",
                base_url=base_url,
                default_model="deepseek-chat",
            )
        if normalized in {"openai-compatible", "openai", "custom", "qwen"}:
            return AIProvider(self._settings)
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"不支持的 AI Provider：{name}",
            status_code=422,
        )

    def candidates(self, primary: str | None = None) -> list[ChatProvider]:
        name = primary or self._settings.ai_provider
        providers = [self.build(name)]
        if self._settings.ai_fallback_to_ollama and name != "ollama":
            providers.append(self.build("ollama"))
        return providers
