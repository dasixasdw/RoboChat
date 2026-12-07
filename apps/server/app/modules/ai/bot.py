"""Bot 运行的主体描述。

为什么单独一个 dataclass
------------------------
M2-BOT（Bot CRUD / 绑定）由另一位同学负责；AI 模块只依赖这个**最小契约**：
拿到「Bot 是谁 + 用哪个 provider/model/System Prompt + 用什么凭证」即可开工。
M2-BOT 落地后只需把数据库里的 Bot 配置映射成 `BotSpec` 传入，
不需要改动 Worker / Provider / 任务状态机。

凭证边界
--------
`api_key` 是 **Bot 自身的 provider 凭证**（服务端配置），不是用户 SK：
Bot 运行不依赖真实 User，也不读取用户请求里的 API Key。
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class BotSpec:
    """一次 Bot 运行所需的最小身份与配置。"""

    #: Bot 主体 ID（`principal_type="bot"` 时使用；M2-BOT 落表后为其主键）
    bot_id: uuid.UUID
    #: 展示名（写入消息 sender 与流式事件）
    display_name: str = "Bot"
    #: Provider 名称（None 表示用服务端默认）
    provider: str | None = None
    #: 模型名（None 表示用 Provider 默认）
    model: str | None = None
    #: System Prompt（None 表示不注入）
    system_prompt: str | None = None
    #: Bot 的 provider 凭证；只允许来自服务端配置，不接受用户请求携带
    api_key: str | None = None
    #: 本次运行允许模型调用的工具名列表（allowlist；Worker 解析为注册表）
    tools: list[str] | None = None
    #: Bot 采样温度（来自 Bot.params['temperature']，可选）
    temperature: float | None = None
    #: Bot 扩展挂载配置（来自 Bot.params['extensions']：plugins / skills / mcp）
    extensions: dict[str, Any] | None = None
    #: Bot 所有者是否为管理员（用于判定自定义 stdio MCP 执行权限）
    owner_is_superuser: bool = False


__all__ = ["BotSpec"]
