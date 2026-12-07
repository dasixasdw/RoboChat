"""AI 工具调用框架：工具定义、注册表、参数校验与工具调用循环。

工具调用是 OpenAI-compatible 的 Function Calling：

1. 调用方通过 `AIChatRequest.tools` 声明可用工具；
2. 模型返回 `tool_calls`（包含工具名与 JSON 参数）；
3. `ToolCallRunner` 校验参数、执行本地注册的工具，并把结果以
   `role="tool"` 消息回填后继续请求，直到模型给出最终文本或达到轮数上限。

后续服务器后台 / Bot 层只需要把业务能力注册进 `ToolRegistry`，无需改动
Provider、Worker 或本循环。
"""

from __future__ import annotations

import ast
import json
import operator
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.provider import ChatProvider
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIMessage,
    AITool,
    AIToolFunction,
    AIUsageOut,
)


class ConversationReader(Protocol):
    """受约束的会话读取能力：只读当前运行所属会话，且已经过权限/解密校验。

    工具只能拿到这个句柄，拿不到数据库 Session、事件总线或任意的
    ``conversation_id``，因此无法通过参数去读取其它会话。由 Worker 在构建
    :class:`ToolContext` 时把能力固定到当前 run 的会话与 Bot 上。
    """

    async def recent_messages(self, *, limit: int = 20) -> list[AIMessage]: ...


class TodoAccessor(Protocol):
    """受约束的待办读写能力：只操作当前运行所属会话，且经过成员权限校验。

    会话 ID 与 Bot ID 由 Worker 固定，工具无法通过参数指定其它会话；返回值为
    JSON 可序列化的 dict，不暴露 ORM 对象或数据库 Session。
    """

    async def create(
        self,
        *,
        content: str,
        assignee: str | None = None,
        due: str | None = None,
        priority: str | None = None,
    ) -> dict[str, Any]: ...

    async def pending(self, *, limit: int = 20) -> list[dict[str, Any]]: ...

    async def complete(self, todo_id: str) -> dict[str, Any]: ...


class SkillCatalogReader(Protocol):
    """只读技能与扩展目录查询句柄（供 find_skills 工具搜索可用 Skills/Plugins/MCP/内置工具）。"""

    async def search(
        self, *, query: str = "", include_builtin_tools: bool = True
    ) -> dict[str, Any]: ...


@dataclass(frozen=True, slots=True)
class ToolContext:
    """一次工具执行可用的、已约束的运行时上下文。

    只暴露标识符与受约束的能力句柄（``conversation`` / ``todos`` / ``skills``）；句柄为
    ``None`` 表示该运行不提供相应能力（例如没有 Bot 身份）。工具不应据此拿到
    任何底层基础设施对象。
    """

    conversation_id: uuid.UUID
    run_id: uuid.UUID
    actor_type: str
    user_id: uuid.UUID | None = None
    bot_id: uuid.UUID | None = None
    conversation: ConversationReader | None = None
    todos: TodoAccessor | None = None
    skills: SkillCatalogReader | None = None


class Tool(Protocol):
    """可由模型调用的工具。"""

    name: str
    description: str
    parameters: dict[str, Any]

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any: ...


_TIME_PARAMETERS = {
    "type": "object",
    "properties": {"timezone": {"type": "string", "description": "IANA 时区，例如 Asia/Shanghai"}},
    "additionalProperties": False,
}

_CALC_PARAMETERS = {
    "type": "object",
    "properties": {"expression": {"type": "string", "description": "算术表达式"}},
    "required": ["expression"],
    "additionalProperties": False,
}

_ECHO_PARAMETERS = {
    "type": "object",
    "properties": {"text": {"type": "string", "description": "要回显的文本"}},
    "required": ["text"],
    "additionalProperties": False,
}

_HISTORY_PARAMETERS = {
    "type": "object",
    "properties": {
        "limit": {
            "type": "integer",
            "description": "返回最近消息条数（1-100，默认 20）",
            "minimum": 1,
            "maximum": 100,
        }
    },
    "additionalProperties": False,
}

_FIND_SKILLS_PARAMETERS = {
    "type": "object",
    "properties": {
        "query": {
            "type": "string",
            "description": "按名称、标签或描述筛选技能与工具的关键字（留空返回全部）",
        },
        "include_builtin_tools": {
            "type": "boolean",
            "description": "是否同时返回服务端内置工具列表（默认 true）",
        },
    },
    "additionalProperties": False,
}

_SUMMARIZE_CONVERSATION_PARAMETERS = {
    "type": "object",
    "properties": {
        "limit": {
            "type": "integer",
            "description": "需要汇总的最近群聊消息条数（1-100，默认 50）",
            "minimum": 1,
            "maximum": 100,
        }
    },
    "additionalProperties": False,
}

_CREATE_TODO_PARAMETERS = {
    "type": "object",
    "properties": {
        "content": {"type": "string", "description": "待办事项内容"},
        "assignee": {"type": "string", "description": "负责人（可选）"},
        "due": {"type": "string", "description": "截止时间（可选，自然语言）"},
        "priority": {
            "type": "string",
            "enum": ["low", "medium", "high"],
            "description": "优先级（可选）",
        },
    },
    "required": ["content"],
    "additionalProperties": False,
}

_GET_TODOS_PARAMETERS = {
    "type": "object",
    "properties": {
        "limit": {
            "type": "integer",
            "description": "返回条数（1-100，默认 20）",
            "minimum": 1,
            "maximum": 100,
        }
    },
    "additionalProperties": False,
}

_COMPLETE_TODO_PARAMETERS = {
    "type": "object",
    "properties": {"todo_id": {"type": "string", "description": "待办事项 ID"}},
    "required": ["todo_id"],
    "additionalProperties": False,
}


@dataclass(frozen=True, slots=True)
class ToolResult:
    """工具执行结果。`content` 必须是 JSON 序列化后的字符串，回填给模型。"""

    name: str
    content: str
    is_error: bool = False


def _validate_arguments(parameters: dict[str, Any], arguments: dict[str, Any]) -> None:
    if parameters.get("type", "object") != "object":
        raise AppError(
            ErrorCode.TOOL_VALIDATION_ERROR,
            "工具参数 schema 必须是 object 类型",
            status_code=500,
        )
    properties = parameters.get("properties") or {}
    required = set(parameters.get("required") or [])
    missing = [name for name in required if name not in arguments]
    if missing:
        raise AppError(
            ErrorCode.TOOL_VALIDATION_ERROR,
            f"缺少必填参数: {', '.join(sorted(missing))}",
            status_code=422,
        )
    if parameters.get("additionalProperties") is False:
        extra = sorted(set(arguments) - set(properties))
        if extra:
            raise AppError(
                ErrorCode.TOOL_VALIDATION_ERROR,
                f"存在未声明参数: {', '.join(extra)}",
                status_code=422,
            )
    for name, value in arguments.items():
        prop = properties.get(name)
        if not isinstance(prop, dict):
            continue
        expected = prop.get("type")
        if expected == "string" and not isinstance(value, str):
            _raise_type(name, "string")
        if expected == "integer" and (isinstance(value, bool) or not isinstance(value, int)):
            _raise_type(name, "integer")
        if expected == "number" and (isinstance(value, bool) or not isinstance(value, int | float)):
            _raise_type(name, "number")
        if expected == "boolean" and not isinstance(value, bool):
            _raise_type(name, "boolean")
        if expected == "array" and not isinstance(value, list):
            _raise_type(name, "array")
        if expected == "object" and not isinstance(value, dict):
            _raise_type(name, "object")
        allowed = prop.get("enum")
        if allowed is not None and value not in allowed:
            raise AppError(
                ErrorCode.TOOL_VALIDATION_ERROR,
                f"参数 {name} 必须是 {', '.join(map(str, allowed))} 之一",
                status_code=422,
            )


def _raise_type(name: str, expected: str) -> None:
    raise AppError(
        ErrorCode.TOOL_VALIDATION_ERROR,
        f"参数 {name} 必须是 {expected}",
        status_code=422,
    )


class GetCurrentTimeTool:
    name = "get_current_time"
    description = "获取当前 UTC 时间，可指定 IANA 时区。"
    parameters = _TIME_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        now = datetime.now(UTC)
        timezone = arguments.get("timezone")
        if timezone:
            try:
                local = now.astimezone(ZoneInfo(str(timezone)))
            except ZoneInfoNotFoundError as exc:
                raise AppError(
                    ErrorCode.TOOL_VALIDATION_ERROR,
                    f"未知时区: {timezone}",
                    status_code=422,
                ) from exc
            return {"iso": local.isoformat(), "epoch": local.timestamp()}
        return {"iso": now.isoformat(), "epoch": now.timestamp()}


class CalculatorTool:
    name = "calculator"
    description = "安全计算一个算术表达式（仅支持数字与 + - * / // % ** 运算）。"
    parameters = _CALC_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        expression = str(arguments["expression"]).strip()
        if not expression:
            raise AppError(ErrorCode.TOOL_VALIDATION_ERROR, "表达式不能为空", status_code=422)
        try:
            return {"result": _safe_eval(expression)}
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"表达式不合法: {exc}",
                status_code=422,
            ) from exc


class EchoTool:
    name = "echo"
    description = "原样返回文本，用于本地测试工具调用链路。"
    parameters = _ECHO_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        return {"text": arguments.get("text", "")}


class GetConversationHistoryTool:
    """读取当前会话近期聊天记录（已解密、只读当前会话）。

    会话范围由 :class:`ToolContext` 固定，工具不接受 conversation_id 参数，
    因此无法读取其它会话；消息经 ``ConversationReader`` 走 Bot 权限校验与
    解密流程，返回按时间正序排列的 role/content。
    """

    name = "get_conversation_history"
    description = (
        "获取当前会话最近的聊天记录（已解密，只读当前会话，按时间正序返回）。"
        "可用于回忆上下文、总结或回答关于历史消息的问题。"
    )
    parameters = _HISTORY_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        if context is None or context.conversation is None:
            raise AppError(
                ErrorCode.BOT_CONTEXT_UNAVAILABLE,
                "当前运行不提供会话读取能力",
                status_code=422,
            )
        limit = max(1, min(int(arguments.get("limit", 20)), 100))
        messages = await context.conversation.recent_messages(limit=limit)
        return {
            "conversation_id": str(context.conversation_id),
            "messages": [
                {"role": message.role, "content": message.content} for message in messages
            ],
        }


class FindSkillsTool:
    """搜索当前可用的 Skills、Plugins、MCP 与内置工具（find-skills）。"""

    name = "find_skills"
    description = (
        "搜索当前 RoboChat 可用的 Skills、Plugins、MCP 服务及内置工具。"
        "当用户询问有哪些技能、如何使用 / 工具或查找特定能力时调用。"
    )
    parameters = _FIND_SKILLS_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        query = str(arguments.get("query") or "").strip()
        include_builtin = bool(arguments.get("include_builtin_tools", True))
        if context is not None and context.skills is not None:
            return await context.skills.search(
                query=query,
                include_builtin_tools=include_builtin,
            )
        q = query.lower()
        tools = [
            {"name": t.name, "description": t.description}
            for t in get_default_tool_registry().all_tools()
            if not q or q in t.name.lower() or q in t.description.lower()
        ]
        return {
            "query": query,
            "skills": [],
            "plugins": [],
            "mcp_servers": [],
            "builtin_tools": tools if include_builtin else [],
        }


class SummarizeConversationTool:
    """拉取当前群聊/会话所有成员的近期发言（带发言人标识），供模型进行结构化上文总结。"""

    name = "summarize_conversation"
    description = (
        "读取当前群聊/会话中所有成员的近期发言（含每位发言人名称与内容），"
        "用于全面总结上文讨论要点、各方观点、结论与待办事项。"
    )
    parameters = _SUMMARIZE_CONVERSATION_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        if context is None or context.conversation is None:
            raise AppError(
                ErrorCode.BOT_CONTEXT_UNAVAILABLE,
                "当前运行不提供会话读取能力",
                status_code=422,
            )
        limit = max(1, min(int(arguments.get("limit", 50)), 100))
        messages = await context.conversation.recent_messages(limit=limit)
        speakers: list[str] = []
        seen_speakers: set[str] = set()
        for msg in messages:
            if msg.role == "user" and msg.content.startswith("[") and "]: " in msg.content:
                speaker = msg.content[1 : msg.content.index("]: ")].strip()
                if speaker and speaker not in seen_speakers:
                    seen_speakers.add(speaker)
                    speakers.append(speaker)
        return {
            "conversation_id": str(context.conversation_id),
            "count": len(messages),
            "speakers": speakers,
            "instruction": (
                "请覆盖以上所有群成员的发言进行总结：按「核心议题与结论」「各成员主要观点」"
                "「待办事项与后续行动」分点输出，不要遗漏任何参与者的关键发言。"
            ),
            "messages": [{"role": m.role, "content": m.content} for m in messages],
        }


def _require_todos(context: ToolContext | None) -> TodoAccessor:
    if context is None or context.todos is None:
        raise AppError(
            ErrorCode.BOT_CONTEXT_UNAVAILABLE,
            "当前运行不提供待办能力",
            status_code=422,
        )
    return context.todos


class CreateTodoTool:
    """在当前会话创建一个待办事项（会话由 ToolContext 固定）。"""

    name = "create_todo"
    description = "在当前会话创建一个待办事项，返回含 id 的待办对象。"
    parameters = _CREATE_TODO_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        todos = _require_todos(context)
        return await todos.create(
            content=arguments["content"],
            assignee=arguments.get("assignee"),
            due=arguments.get("due"),
            priority=arguments.get("priority"),
        )


class GetPendingTodosTool:
    """查询当前会话未完成的待办事项（会话由 ToolContext 固定）。"""

    name = "get_pending_todos"
    description = "查询当前会话未完成的待办事项列表。"
    parameters = _GET_TODOS_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        todos = _require_todos(context)
        limit = max(1, min(int(arguments.get("limit", 20)), 100))
        return {"todos": await todos.pending(limit=limit)}


class CompleteTodoTool:
    """将当前会话的一个待办事项标记为已完成（仅限当前会话）。"""

    name = "complete_todo"
    description = "将当前会话的一个待办事项标记为已完成。"
    parameters = _COMPLETE_TODO_PARAMETERS

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        todos = _require_todos(context)
        return await todos.complete(todo_id=str(arguments["todo_id"]))


_BINOPS: dict[type[ast.operator], Any] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}


_CALC_MAX_EXPR_LEN = 256
_CALC_MAX_NODES = 64
_CALC_MAX_DEPTH = 16
_CALC_MAX_POW_EXP = 1000
_CALC_MAX_POW_BASE = 1_000_000
_CALC_MAX_MAGNITUDE = 1e100


def _safe_eval(expression: str) -> int | float:
    if len(expression) > _CALC_MAX_EXPR_LEN:
        raise ValueError("expression too long")

    nodes = 0

    def _check_magnitude(value: int | float) -> int | float:
        if isinstance(value, bool):
            raise ValueError("boolean not allowed")
        if abs(value) > _CALC_MAX_MAGNITUDE:
            raise ValueError("numeric overflow")
        return value

    def walk(node: ast.AST, depth: int) -> int | float:
        nonlocal nodes
        nodes += 1
        if nodes > _CALC_MAX_NODES or depth > _CALC_MAX_DEPTH:
            raise ValueError("expression too complex")
        if isinstance(node, ast.Expression):
            return walk(node.body, depth + 1)
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, int | float)
            and not isinstance(node.value, bool)
        ):
            return _check_magnitude(node.value)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.UAdd | ast.USub):
            value = walk(node.operand, depth + 1)
            return _check_magnitude(value if isinstance(node.op, ast.UAdd) else -value)
        if isinstance(node, ast.BinOp) and type(node.op) in _BINOPS:
            left = walk(node.left, depth + 1)
            right = walk(node.right, depth + 1)
            if isinstance(node.op, ast.Pow):
                if abs(right) > _CALC_MAX_POW_EXP or abs(left) > _CALC_MAX_POW_BASE:
                    raise ValueError("exponent or base out of range")
                if left < 0 and isinstance(right, float) and not right.is_integer():
                    raise ValueError("complex result not supported")
            result = _BINOPS[type(node.op)](left, right)
            if isinstance(result, complex):
                raise ValueError("complex result not supported")
            return _check_magnitude(result)
        raise ValueError("unsupported expression")

    tree = ast.parse(expression, mode="eval")
    result = walk(tree, 0)
    if isinstance(result, float) and result.is_integer():
        return int(result)
    return result


class ToolRegistry:
    """进程内工具注册表。"""

    def __init__(self, tools: list[Tool] | None = None) -> None:
        self._tools: dict[str, Tool] = {}
        for tool in tools or []:
            self.register(tool)

    def register(self, tool: Tool) -> None:
        name = tool.name.strip()
        if not name:
            raise ValueError("工具名不能为空")
        if name in self._tools:
            raise ValueError(f"工具名已注册: {name}")
        self._tools[name] = tool

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name.strip())

    def all_tools(self) -> list[Tool]:
        return list(self._tools.values())

    def specs(self) -> list[AITool]:
        return [
            AITool(
                function=AIToolFunction(
                    name=tool.name,
                    description=tool.description,
                    parameters=tool.parameters,
                )
            )
            for tool in self.all_tools()
        ]

    def spec(self, name: str) -> AITool | None:
        tool = self.get(name)
        if tool is None:
            return None
        return AITool(
            function=AIToolFunction(
                name=tool.name,
                description=tool.description,
                parameters=tool.parameters,
            )
        )

    async def execute(
        self,
        name: str,
        arguments: dict[str, Any],
        context: ToolContext | None = None,
    ) -> ToolResult:
        tool = self.get(name)
        if tool is None:
            raise AppError(
                ErrorCode.TOOL_NOT_FOUND,
                f"工具不存在: {name}",
                status_code=400,
                detail={"tool": name},
            )
        _validate_arguments(tool.parameters, arguments)
        try:
            payload = await tool.execute(arguments, context)
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"工具 {name} 执行失败: {exc}",
                status_code=502,
                detail={"tool": name},
            ) from exc
        try:
            content = json.dumps(payload, ensure_ascii=False, default=str)
        except (TypeError, ValueError) as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"工具 {name} 返回值无法序列化",
                status_code=502,
                detail={"tool": name},
            ) from exc
        return ToolResult(name=name, content=content)


def _parse_arguments(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise AppError(
            ErrorCode.TOOL_VALIDATION_ERROR,
            "工具调用参数不是合法 JSON",
            status_code=502,
        ) from exc
    if not isinstance(parsed, dict):
        raise AppError(
            ErrorCode.TOOL_VALIDATION_ERROR,
            "工具调用参数必须是 JSON 对象",
            status_code=502,
        )
    return parsed


class ToolCallRunner:
    """执行“模型 → 工具 → 结果回填 → 模型”循环，直到得到最终文本。"""

    def __init__(self, registry: ToolRegistry, settings: Settings) -> None:
        self._registry = registry
        self._settings = settings

    async def run(
        self,
        request: AIChatRequest,
        api_key: str | None,
        provider: ChatProvider,
        context: ToolContext | None = None,
    ) -> AIChatOut:
        if not request.tools:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "工具调用需要至少声明一个工具",
                status_code=422,
            )
        declared_names: set[str] = set()
        canonical_tools: list[AITool] = []
        for declared in request.tools:
            name = declared.function.name.strip()
            if name in declared_names:
                raise AppError(
                    ErrorCode.VALIDATION_ERROR,
                    f"工具重复声明: {name}",
                    status_code=422,
                    detail={"tool": name},
                )
            declared_names.add(name)
            canonical = self._registry.spec(name)
            if canonical is None:
                raise AppError(
                    ErrorCode.TOOL_NOT_FOUND,
                    f"请求声明的工具未注册: {name}",
                    status_code=422,
                    detail={"tool": name},
                )
            canonical_tools.append(canonical)

        request = request.model_copy(update={"tools": canonical_tools})
        messages = list(request.messages)
        total_usage = AIUsageOut()
        has_usage = False
        for _round_index in range(1, self._settings.ai_tool_max_rounds + 1):
            current = request.model_copy(
                update={"messages": messages, "stream": False, "tool_choice": request.tool_choice}
            )
            out = await provider.complete(current, api_key)
            if out.usage is not None:
                has_usage = True
                total_usage.prompt_tokens += out.usage.prompt_tokens
                total_usage.completion_tokens += out.usage.completion_tokens
                total_usage.total_tokens += out.usage.total_tokens
            if not out.tool_calls:
                return out.model_copy(update={"usage": total_usage if has_usage else None})

            messages.append(
                AIMessage(role="assistant", content=out.content, tool_calls=out.tool_calls)
            )
            for call in out.tool_calls:
                call_name = call.function.name.strip()
                if call_name not in declared_names:
                    raise AppError(
                        ErrorCode.TOOL_NOT_FOUND,
                        f"模型调用了本次请求未声明的工具: {call.function.name}",
                        status_code=400,
                        detail={"tool": call.function.name},
                    )
                arguments = _parse_arguments(call.function.arguments)
                result = await self._registry.execute(call_name, arguments, context)
                messages.append(
                    AIMessage(
                        role="tool",
                        content=result.content,
                        tool_call_id=call.id,
                        name=result.name,
                    )
                )
        raise AppError(
            ErrorCode.TOOL_LOOP_LIMIT,
            f"工具调用超过最大轮数 {self._settings.ai_tool_max_rounds}",
            status_code=502,
            retryable=True,
        )


def build_default_tool_registry() -> ToolRegistry:
    return ToolRegistry(
        [
            GetCurrentTimeTool(),
            CalculatorTool(),
            EchoTool(),
            GetConversationHistoryTool(),
            FindSkillsTool(),
            SummarizeConversationTool(),
            CreateTodoTool(),
            GetPendingTodosTool(),
            CompleteTodoTool(),
        ]
    )


_default_registry: ToolRegistry | None = None


def get_default_tool_registry() -> ToolRegistry:
    global _default_registry
    if _default_registry is None:
        _default_registry = build_default_tool_registry()
    return _default_registry


def reset_default_tool_registry() -> None:
    global _default_registry
    _default_registry = None


__all__ = [
    "CalculatorTool",
    "CompleteTodoTool",
    "ConversationReader",
    "CreateTodoTool",
    "EchoTool",
    "FindSkillsTool",
    "GetConversationHistoryTool",
    "GetCurrentTimeTool",
    "GetPendingTodosTool",
    "SkillCatalogReader",
    "SummarizeConversationTool",
    "TodoAccessor",
    "Tool",
    "ToolCallRunner",
    "ToolContext",
    "ToolRegistry",
    "ToolResult",
    "build_default_tool_registry",
    "get_default_tool_registry",
    "reset_default_tool_registry",
]
