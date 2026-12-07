import type { FileOut } from '@robochat/api-client';
import { formatDateTime } from '@robochat/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import {
  downloadFileByAddress,
  errorMessage,
  formatBytes,
  rebuildAddressWithToken,
  saveBlob,
  uploadFileEncrypted,
} from '../../features/files/api';
import { isFileAddress } from '../../features/files/address';
import { loadFileAddress, removeFileAddress, saveFileAddress } from '../../features/files/keyring';
import {
  extractFilesFromDataTransfer,
  hasFileTransfer,
  normalizeTransferFile,
} from '../../features/files/transferInput';

type UploadStatus = 'encrypting' | 'uploading' | 'done' | 'error';

interface UploadTask {
  id: string;
  name: string;
  size: number;
  status: UploadStatus;
  address?: string;
  cached?: boolean;
  message?: string;
}

const STATUS_TEXT: Record<UploadStatus, string> = {
  encrypting: '加密中…',
  uploading: '上传中…',
  done: '完成',
  error: '失败',
};

export function FilesPage() {
  const [items, setItems] = useState<FileOut[]>([]);
  const [usage, setUsage] = useState({ total: 0, quota: 0 });
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [addressInput, setAddressInput] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const refresh = useCallback(async () => {
    const list = await apiClient.listFiles();
    setItems(list.items);
    setUsage({ total: list.total_bytes, quota: list.quota_bytes });
  }, []);

  useEffect(() => {
    void refresh().catch((cause: unknown) => {
      setError(errorMessage(cause));
    });
  }, [refresh]);

  const patchTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setTasks((previous) => previous.map((task) => (task.id === id ? { ...task, ...patch } : task)));
  }, []);

  const enqueueFiles = useCallback(
    async (files: File[]) => {
      setError(null);
      setNotice(null);
      const now = new Date();
      for (let index = 0; index < files.length; index += 1) {
        const rawFile = files[index];
        if (rawFile === undefined) continue;
        const file = normalizeTransferFile(rawFile, index, now);
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setTasks((previous) => [
          { id, name: file.name, size: file.size, status: 'encrypting' },
          ...previous,
        ]);
        try {
          patchTask(id, { status: 'uploading' });
          const result = await uploadFileEncrypted(file);
          patchTask(id, {
            status: 'done',
            address: result.address,
            cached: result.cached,
          });
          await refresh();
        } catch (cause) {
          patchTask(id, { status: 'error', message: errorMessage(cause) });
        }
      }
    },
    [patchTask, refresh],
  );

  // 支持直接在文件传输窗口 Ctrl+V 粘贴图片或文件上传
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const files = extractFilesFromDataTransfer(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      void enqueueFiles(files);
    };
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('paste', handlePaste);
    };
  }, [enqueueFiles]);

  const onDragEnter = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }, []);

  const onDragOver = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  }, []);

  const onDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0;
      setDragging(false);
      if (!hasFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      const files = extractFilesFromDataTransfer(event.dataTransfer);
      if (files.length > 0) void enqueueFiles(files);
    },
    [enqueueFiles],
  );

  const onPick = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = '';
      if (files.length > 0) void enqueueFiles(files);
    },
    [enqueueFiles],
  );

  const copyText = useCallback(async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
    } catch {
      setError('剪贴板不可用，请手动选中地址复制');
    }
  }, []);

  const handleCopyAddress = useCallback(
    (fileId: string) => {
      setPendingDeleteId(null);
      const address = loadFileAddress(fileId);
      if (address === null) {
        setError('本机没有该文件的密钥，无法重建地址（密钥只保存在上传设备上）');
        return;
      }
      void copyText(address, '地址已复制；片段里含解密密钥，请通过可信渠道分享');
    },
    [copyText],
  );

  const handleDownloadAddress = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const downloaded = await downloadFileByAddress(addressInput);
      saveBlob(downloaded.blob, downloaded.filename);
      setNotice(`已解密并保存：${downloaded.filename}`);
      setAddressInput('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [addressInput]);

  const handleDownloadItem = useCallback(async (file: FileOut) => {
    const address = loadFileAddress(file.id);
    if (address === null) {
      setError('本机没有该文件的密钥，无法下载（可用分享地址取回）');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const downloaded = await downloadFileByAddress(address);
      saveBlob(downloaded.blob, downloaded.filename);
      setNotice(`已解密并保存：${downloaded.filename}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleRotate = useCallback(
    async (file: FileOut) => {
      const oldAddress = loadFileAddress(file.id);
      if (oldAddress === null) {
        setError('本机没有该文件的密钥，无法重置分享链接');
        return;
      }
      setError(null);
      setNotice(null);
      try {
        const rotated = await apiClient.rotateFileShare(file.id);
        const next = rebuildAddressWithToken(oldAddress, rotated.share_token);
        saveFileAddress(file.id, next);
        await copyText(next, '已重置分享链接（旧地址立即失效），新地址已复制');
      } catch (cause) {
        setError(errorMessage(cause));
      }
    },
    [copyText],
  );

  const handleDelete = useCallback(
    async (file: FileOut) => {
      // 不用 window.confirm：Tauri WebView 下不可靠；改成两次点击确认
      if (pendingDeleteId !== file.id) {
        setPendingDeleteId(file.id);
        setNotice(`再次点击「确认删除」将删除「${file.filename}」`);
        return;
      }
      setPendingDeleteId(null);
      setError(null);
      setNotice(null);
      try {
        await apiClient.deleteFile(file.id);
        removeFileAddress(file.id);
        await refresh();
        setNotice('已删除');
      } catch (cause) {
        setError(errorMessage(cause));
      }
    },
    [pendingDeleteId, refresh],
  );

  const addressReady = isFileAddress(addressInput);

  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="rc-page relative flex h-full flex-col bg-transparent"
    >
      <header className="rc-topbar flex items-center justify-between px-6 py-4">
        <div className="flex items-center gap-3">
          <Link
            to="/chat"
            className="grid size-9 place-items-center rounded-xl border border-slate-500/25 bg-slate-900/50 text-slate-300 transition hover:border-sky-400/55 hover:text-sky-200"
            aria-label="返回聊天"
          >
            ←
          </Link>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-base font-semibold text-slate-100">文件传输</h1>
              <span className="rc-pill text-[10px] text-sky-300">加密保险箱</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">端到端加密 · 服务端只缓存密文</p>
          </div>
        </div>
        <span className="rc-pill border-sky-400/30 bg-sky-500/10 font-mono text-[10px] text-sky-200">
          AES-256-GCM
        </span>
      </header>

      {(error !== null || notice !== null) && (
        <div className="px-6 pt-4">
          {error !== null && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </p>
          )}
          {notice !== null && (
            <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              {notice}
            </p>
          )}
        </div>
      )}

      <div className="grid flex-1 gap-5 overflow-auto p-6 lg:grid-cols-2">
        <section className="space-y-5">
          <div className="rc-card rounded-3xl p-6">
            <h2 className="text-sm font-semibold text-slate-100">上传（拖入或选择文件）</h2>
            <p className="mt-1 text-xs text-slate-400">
              文件在本机用 AES-256-GCM 加密后再上传，服务端只保存密文；同一份密文只落盘一次。
            </p>

            <div
              role="button"
              tabIndex={0}
              onClick={() => pickerRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  pickerRef.current?.click();
                }
              }}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-10 text-center transition ${
                dragging
                  ? 'border-sky-400/80 bg-sky-500/12 text-sky-200'
                  : 'border-slate-500/30 bg-slate-950/35 text-slate-400 hover:border-sky-400/50 hover:bg-white/[0.03]'
              }`}
            >
              <span className="text-2xl">📁</span>
              <span className="text-sm text-slate-300">把文件拖到这里</span>
              <span className="text-xs text-slate-500">或点击选择 / 直接 Ctrl+V 粘贴图片与文件（支持多选）</span>
            </div>
            <input
              ref={pickerRef}
              type="file"
              multiple
              className="hidden"
              onChange={onPick}
              aria-label="选择文件"
            />

            {tasks.length > 0 && (
              <ul className="mt-4 space-y-2">
                {tasks.slice(0, 6).map((task) => (
                  <li
                    key={task.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs text-slate-200">{task.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {formatBytes(task.size)} · {STATUS_TEXT[task.status]}
                        {task.status === 'done' && task.cached === true ? ' · 服务端已缓存' : ''}
                        {task.status === 'error' && task.message !== undefined
                          ? ` · ${task.message}`
                          : ''}
                      </p>
                    </div>
                    {task.status === 'done' && task.address !== undefined && (
                      <button
                        type="button"
                        onClick={() => {
                          void copyText(task.address ?? '', '地址已复制（含解密密钥）');
                        }}
                        className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-600"
                      >
                        复制地址
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5">
            <h2 className="text-sm font-semibold text-slate-100">用文件地址取回</h2>
            <p className="mt-1 text-xs text-slate-500">
              粘贴 `robochat://file/…` 或服务端下载地址。`#k=` 之后的密钥不会发送到服务端。
            </p>
            <div className="mt-3 flex gap-2">
              <input
                value={addressInput}
                onChange={(event) => setAddressInput(event.target.value)}
                placeholder="robochat://file/<id>?s=...#k=..."
                className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-500/60"
                aria-label="文件地址"
              />
              <button
                type="button"
                onClick={() => {
                  void handleDownloadAddress();
                }}
                disabled={!addressReady || busy}
                className="shrink-0 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? '取回中…' : '取回并解密'}
              </button>
            </div>
            {addressInput.trim().length > 0 && !addressReady && (
              <p className="mt-2 text-[11px] text-amber-300/80">
                地址不完整：需要 `#k=`（密钥）与 `#n=`（文件名）片段。
              </p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-slate-100">我的文件</h2>
            <span className="text-[11px] text-slate-500">
              {formatBytes(usage.total)} / {formatBytes(usage.quota)}
            </span>
          </div>

          {items.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500">
              还没有文件。拖入一个文件试试，密文会缓存到服务端。
            </div>
          ) : (
            <ul className="mt-4 space-y-2">
              {items.map((file) => (
                <li
                  key={file.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-200">{file.filename}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {formatBytes(file.size)} · {formatDateTime(file.created_at)}
                        {file.expires_at !== null ? ' · 有缓存期限' : ''}
                        {file.conversation_id != null ? ' · 仅会话成员可下载' : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      {file.conversation_id == null ? (
                        <button
                          type="button"
                          onClick={() => handleCopyAddress(file.id)}
                          className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-600"
                        >
                          复制地址
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          void handleDownloadItem(file);
                        }}
                        disabled={busy}
                        className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-600 disabled:opacity-40"
                      >
                        下载
                      </button>
                      {file.conversation_id == null ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleRotate(file);
                          }}
                          className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:border-slate-600"
                          title="旧分享地址立即失效"
                        >
                          重置链接
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          void handleDelete(file);
                        }}
                        className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] text-rose-300 hover:border-rose-400/50"
                      >
                        {pendingDeleteId === file.id ? '确认删除' : '删除'}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
