"""AI 对话接口数据结构（参与 OpenAPI 契约导出）。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.messages import CipherEnvelope


class AIToolFunction(BaseModel):
    """OpenAI-compatible 工具定义中的 function 对象。"""

    name: str = Field(min_length=1, max_length=64, description="工具名")
    description: str = Field(default="", max_length=1024, description="工具用途")
    parameters: dict[str, Any] = Field(
        default_factory=dict, description="JSON Schema 参数定义"
    )


class AITool(BaseModel):
    """OpenAI-compatible 工具定义。"""

    type: Literal["function"] = "function"
    function: AIToolFunction


class AIToolCallFunction(BaseModel):
    """模型生成的工具调用 function 对象。"""

    name: str = Field(min_length=1, max_length=64, description="要调用的工具名")
    arguments: str = Field(default="", max_length=32_000, description="JSON 编码的工具参数")


class AIToolCall(BaseModel):
    """模型生成的单个工具调用请求。"""

    id: str = Field(min_length=1, max_length=128, description="本次工具调用 ID")
    type: Literal["function"] = "function"
    function: AIToolCallFunction


class AIMessage(BaseModel):
    """OpenAI-compatible Chat Completions 消息。"""

    role: Literal["system", "user", "assistant", "tool"] = Field(description="消息角色")
    content: str = Field(default="", max_length=32_000, description="消息正文")
    name: str | None = Field(default=None, min_length=1, max_length=64)
    tool_call_id: str | None = Field(default=None, min_length=1, max_length=128)
    tool_calls: list[AIToolCall] | None = Field(default=None, description="assistant 工具调用")


class AIChatRequest(BaseModel):
    """AI 对话请求。API Key 通过请求头传递，不进入请求体。"""

    messages: list[AIMessage] = Field(min_length=1, max_length=200)
    model: str | None = Field(default=None, min_length=1, max_length=128)
    temperature: float | None = Field(default=None, ge=0, le=2)
    stream: bool = False
    tools: list[AITool] | None = Field(default=None, max_length=64, description="可用工具")
    tool_choice: Literal["auto", "none", "required"] | None = Field(
        default=None, description="工具调用策略（auto/none/required）"
    )


class AIConfigOut(BaseModel):
    """前端可展示的非敏感 AI 配置。"""

    base_url: str
    default_model: str


class AIUsageOut(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class AIChatOut(BaseModel):
    """非流式 AI 回复。"""

    id: str | None = None
    model: str
    content: str
    finish_reason: str | None = None
    usage: AIUsageOut | None = None
    tool_calls: list[AIToolCall] | None = None


class AIRunMessage(BaseModel):
    """客户端从本地解密历史中提供的消息。"""

    role: Literal["system", "user", "assistant", "bot"]
    content: str = Field(min_length=1, max_length=32_000)


class AIRunCreateRequest(BaseModel):
    """启动一次会话内 AI 运行。"""

    messages: list[AIRunMessage] = Field(min_length=1, max_length=200)
    system_prompt: str | None = Field(default=None, max_length=16_000)
    model: str | None = Field(default=None, min_length=1, max_length=128)
    temperature: float | None = Field(default=None, ge=0, le=2)
    provider: Literal["openai-compatible", "ollama"] | None = None
    trigger_message_id: uuid.UUID | None = None


class BotRunCreateRequest(BaseModel):
    """Bot 专用 Run 创建请求（内部入口；不依赖真实 User / 用户 SK）。"""

    conversation_id: uuid.UUID
    bot_id: uuid.UUID
    bot_name: str = Field(default="Bot", min_length=1, max_length=64)
    provider: Literal["openai-compatible", "ollama"] | None = None
    model: str | None = Field(default=None, min_length=1, max_length=128)
    system_prompt: str | None = Field(default=None, max_length=16_000)
    temperature: float | None = Field(default=None, ge=0, le=2)
    messages: list[AIRunMessage] | None = Field(
        default=None,
        description="可选：调用方已解密的上下文；不传则由 Bot 加密适配器解密会话密文",
    )
    context_limit: int = Field(default=20, ge=1, le=100)
    trigger_message_id: uuid.UUID | None = None
    tools: list[AITool] | None = Field(
        default=None, max_length=64, description="Bot 本次运行可调用的工具"
    )


class AIFeatureRequest(BaseModel):
    """结构化 AI 功能（群聊总结 / 待办提取）请求。

    E2EE 下服务端不保存明文，因此历史消息由调用方在本地解密后随请求提交。
    """

    messages: list[AIRunMessage] = Field(min_length=1, max_length=200)
    conversation_id: uuid.UUID | None = Field(
        default=None, description="可选：校验调用者是该会话成员"
    )
    model: str | None = Field(default=None, min_length=1, max_length=128)
    temperature: float | None = Field(default=None, ge=0, le=2)
    provider: Literal["openai-compatible", "ollama"] | None = None


class GroupSummaryOut(BaseModel):
    """群聊消息总结结果。"""

    summary: str = Field(description="一段式总结")
    title: str | None = Field(default=None, max_length=128)
    key_points: list[str] = Field(default_factory=list, description="关键要点")
    action_items: list[str] = Field(default_factory=list, description="行动项")


class TodoItem(BaseModel):
    """单个待办事项。"""

    content: str = Field(min_length=1, max_length=512, description="待办内容")
    assignee: str | None = Field(default=None, max_length=64, description="负责人")
    due: str | None = Field(default=None, max_length=64, description="截止时间（自然语言）")
    priority: Literal["low", "medium", "high"] | None = None


class TodoExtractionOut(BaseModel):
    """待办事项提取结果。"""

    todos: list[TodoItem] = Field(default_factory=list)


class AIRunFinalizeRequest(BaseModel):
    """客户端加密后的 AI 正文，用于一次性定稿为正式消息。"""

    client_msg_id: str = Field(min_length=8, max_length=64)
    content: CipherEnvelope


class AIRunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    conversation_id: uuid.UUID
    user_id: uuid.UUID | None = None
    actor_type: str = "user"
    bot_id: uuid.UUID | None = None
    bot_name: str | None = None
    trigger_message_id: uuid.UUID | None = None
    message_id: uuid.UUID | None = None
    provider: str
    model: str
    status: str
    draft_id: str
    attempt: int
    max_attempts: int
    context_messages: int
    context_chars: int
    first_token_ms: int | None = None
    elapsed_ms: int | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None


class AIRunListOut(BaseModel):
    items: list[AIRunOut]
    total: int
