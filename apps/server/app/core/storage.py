"""对象存储抽象（附件能力 M3 使用，M0 先定义接口与本地实现）。

生产切 S3/MinIO 时只替换实现，业务代码依赖 `StorageProvider` 接口。

Linux 部署注意
--------------
容器/裸机最常见的故障是挂载卷权限或只读根文件系统；`prepare_storage_root`
在启动阶段就验证目录可写，把"首个上传才 500"变成启动即失败并给出可操作的错误。
"""

from __future__ import annotations

import asyncio
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, runtime_checkable


def prepare_storage_root(root: Path) -> Path:
    """确保根目录存在且可写，返回解析后的绝对路径；不可用时抛 `RuntimeError`。"""
    try:
        root.mkdir(parents=True, exist_ok=True)
        probe = root / f".write-probe-{os.getpid()}"
        probe.write_bytes(b"ok")
        probe.unlink(missing_ok=True)
    except OSError as exc:
        msg = f"文件存储目录不可用（{root}）：{exc}；请检查挂载卷与写权限（FILES_STORAGE_ROOT）"
        raise RuntimeError(msg) from exc
    return root.resolve()


@dataclass(frozen=True, slots=True)
class StoredObject:
    key: str
    size: int
    content_type: str


@runtime_checkable
class StorageProvider(Protocol):
    async def save(self, key: str, data: bytes, *, content_type: str) -> StoredObject: ...

    async def read(self, key: str) -> bytes: ...

    async def delete(self, key: str) -> None: ...

    async def exists(self, key: str) -> bool: ...


class LocalDiskStorage:
    """本地磁盘实现：开发环境 / 单机部署使用。"""

    def __init__(self, root: Path) -> None:
        self._root = root
        self._root.mkdir(parents=True, exist_ok=True)

    def _resolve(self, key: str) -> Path:
        if not key or not key.strip():
            msg = "非法的存储 key（不能为空）"
            raise ValueError(msg)
        if Path(key).is_absolute():
            msg = "非法的存储 key（不允许绝对路径）"
            raise ValueError(msg)
        candidate = (self._root / key).resolve()
        root = self._root.resolve()
        if candidate == root or root not in candidate.parents:
            msg = "非法的存储 key（路径穿越）"
            raise ValueError(msg)
        return candidate

    async def save(self, key: str, data: bytes, *, content_type: str) -> StoredObject:
        path = self._resolve(key)

        def _write() -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)

        await asyncio.to_thread(_write)
        return StoredObject(key=key, size=len(data), content_type=content_type)

    async def read(self, key: str) -> bytes:
        return await asyncio.to_thread(self._resolve(key).read_bytes)

    async def delete(self, key: str) -> None:
        path = self._resolve(key)
        if path.is_file():
            await asyncio.to_thread(path.unlink)

    async def exists(self, key: str) -> bool:
        return await asyncio.to_thread(self._resolve(key).exists)
