"""文件模块（M3-FILES）：密文上传、内容寻址缓存、分享令牌与配额。

对外只暴露本文件导出的名字；其他模块请 `from app.modules.files import ...`。
"""

from app.modules.files.deps import get_file_storage
from app.modules.files.models import FileObject
from app.modules.files.repository import FileRepository
from app.modules.files.schemas import FileListOut, FileOut, FileShareOut, FileUploadOut
from app.modules.files.service import FileService, UploadOutcome, storage_key_for

__all__ = [
    "FileListOut",
    "FileObject",
    "FileOut",
    "FileRepository",
    "FileService",
    "FileShareOut",
    "FileUploadOut",
    "UploadOutcome",
    "get_file_storage",
    "storage_key_for",
]
