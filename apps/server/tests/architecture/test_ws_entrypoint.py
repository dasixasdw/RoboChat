"""M1-RT-6：WS 入口收敛守卫。

正式唯一 WS 入口 = `apps/server` 的 `/ws`（FastAPI realtime）。
`apps/gateway`（Rust）是实验性原型：必须显式 opt-in、默认只绑本机、
不参与默认部署与 Release。

这些测试防止后续配置/发布改动无意引入第二个对外 WS 入口。
"""

from __future__ import annotations

from pathlib import Path

from app.api.ws import router as ws_router

# tests/architecture/test_ws_entrypoint.py -> apps/server/tests/architecture -> 仓库根
ROOT = Path(__file__).resolve().parents[4]


def test_server_exposes_single_ws_route() -> None:
    paths = [route.path for route in ws_router.routes]
    assert paths == ["/ws"], f"服务端 WS 路由应只有一个 /ws，实际 {paths}"


def test_default_deploy_does_not_expose_experimental_gateway() -> None:
    for relative in ("deploy/compose.dev.yml", "deploy/compose.prod.yml"):
        text = (ROOT / relative).read_text(encoding="utf-8").lower()
        assert "gateway" not in text, f"{relative} 不应包含实验性 gateway"
        assert "apps/gateway" not in text, f"{relative} 不应引用实验性 gateway 源码"


def test_release_workflow_does_not_ship_gateway() -> None:
    text = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
    assert "apps/gateway" not in text, "Release 流水线不应构建 gateway"
    assert "robochat-gateway" not in text, "Release 产物不应包含 gateway"


def test_gateway_requires_explicit_opt_in_and_localhost_bind() -> None:
    source = (ROOT / "apps/gateway/src/main.rs").read_text(encoding="utf-8")
    assert "ROBOCHAT_GATEWAY_EXPERIMENTAL" in source, "gateway 必须保留显式 opt-in 守卫"
    assert '"GATEWAY_BIND"' in source, "gateway 必须支持显式 GATEWAY_BIND"
    assert 'unwrap_or_else(|_| "127.0.0.1".to_string())' in source, "gateway 默认必须只绑本机"


def test_docs_declare_single_entrypoint() -> None:
    gateway_readme = (ROOT / "apps/gateway/README.md").read_text(encoding="utf-8")
    assert "唯一" in gateway_readme, "gateway README 必须声明唯一正式入口"
    assert "ROBOCHAT_GATEWAY_EXPERIMENTAL" in gateway_readme
    adr = (ROOT / "docs/adr/0005-ws-entrypoint.md").read_text(encoding="utf-8")
    assert "唯一正式对外" in adr
