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


class Tool(Protocol):
    """可由模型调用的工具。"""

    name: str
    description: str
    parameters: dict[str, Any]

    async def execute(self, arguments: dict[str, Any]) -> Any: ...


_TIME_PARAMETERS = {
    "type": "object",
    "properties": {
        "timezone": {"type": "string", "description": "IANA 时区，例如 Asia/Shanghai"}
    },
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
        if expected == "number" and (
            isinstance(value, bool) or not isinstance(value, int | float)
        ):
            _raise_type(name, "number")
        if expected == "boolean" and not isinstance(value, bool):
            _raise_type(name, "boolean")
        if expected == "array" and not isinstance(value, list):
            _raise_type(name, "array")
        if expected == "object" and not isinstance(value, dict):
            _raise_type(name, "object")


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

    async def execute(self, arguments: dict[str, Any]) -> Any:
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

    async def execute(self, arguments: dict[str, Any]) -> Any:
        expression = str(arguments["expression"]).strip()
        if not expression:
            raise AppError(
                ErrorCode.TOOL_VALIDATION_ERROR, "表达式不能为空", status_code=422
            )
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

    async def execute(self, arguments: dict[str, Any]) -> Any:
        return {"text": arguments.get("text", "")}


_BINOPS: dict[type[ast.operator], Any] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}


def _safe_eval(expression: str) -> int | float:
    def walk(node: ast.AST) -> int | float:
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, int | float):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.UAdd | ast.USub):
            value = walk(node.operand)
            return value if isinstance(node.op, ast.UAdd) else -value
        if isinstance(node, ast.BinOp) and type(node.op) in _BINOPS:
            return _BINOPS[type(node.op)](walk(node.left), walk(node.right))
        raise ValueError("unsupported expression")

    tree = ast.parse(expression, mode="eval")
    result = walk(tree)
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

    async def execute(self, name: str, arguments: dict[str, Any]) -> ToolResult:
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
            payload = await tool.execute(arguments)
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
                result = await self._registry.execute(call_name, arguments)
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
    return ToolRegistry([GetCurrentTimeTool(), CalculatorTool(), EchoTool()])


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
    "EchoTool",
    "GetCurrentTimeTool",
    "Tool",
    "ToolCallRunner",
    "ToolRegistry",
    "ToolResult",
    "build_default_tool_registry",
    "get_default_tool_registry",
    "reset_default_tool_registry",
]
