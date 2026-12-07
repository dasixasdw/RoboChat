import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Button } from '@robochat/ui';

import { logout } from '../../features/auth/api';
import { useAuthStore } from '../../features/auth/store';
import { useProfileStore } from '../../features/profile/preferences';
import { readImageAsDataUrl } from '../../features/profile/theme';

function initial(name: string): string {
  return (name.trim().charAt(0) || '?').toUpperCase();
}

/** 个人主页：头像、昵称、用户 ID、主题设置、退出登录。 */
export function ProfilePage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const displayName = useProfileStore((state) => state.displayName);
  const avatarDataUrl = useProfileStore((state) => state.avatarDataUrl);
  const setDisplayName = useProfileStore((state) => state.setDisplayName);
  const setAvatar = useProfileStore((state) => state.setAvatar);

  const [nameInput, setNameInput] = useState(displayName ?? user?.display_name ?? '');
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (user === null) return null;

  const userId = user.id;
  const effectiveName = displayName ?? user.display_name;

  async function handleAvatarChange(file: File | undefined) {
    if (file === undefined) return;
    setAvatarError(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setAvatar(dataUrl);
    } catch {
      setAvatarError('头像读取失败，请换一张图片重试');
    }
  }

  function handleSaveName() {
    const trimmed = nameInput.trim();
    if (trimmed.length === 0) return;
    setDisplayName(trimmed);
    setNameSaved(true);
  }

  async function handleCopyId() {
    try {
      await navigator.clipboard.writeText(userId);
      setCopyNotice('已复制');
    } catch {
      setCopyNotice('复制失败，请手动复制');
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">个人主页</h1>
            <span className="rc-pill text-[10px] text-sky-300">账号资料</span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">本机头像、昵称展示、账号标识与主题外观</p>
        </div>
        <Link to="/chat" className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200">
          返回聊天
        </Link>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 items-start justify-center p-6">
        <div className="rc-card w-full rounded-3xl p-7">

        <div className="space-y-6">
          {/* 1. 头像 */}
          <section className="flex items-center gap-4">
            {avatarDataUrl !== null ? (
              <img
                src={avatarDataUrl}
                alt="头像"
                className="size-16 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="grid size-16 shrink-0 place-items-center rounded-full bg-indigo-500/20 text-xl font-semibold text-indigo-200">
                {initial(effectiveName)}
              </span>
            )}
            <div className="min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                data-testid="avatar-input"
                onChange={(event) => void handleAvatarChange(event.target.files?.[0])}
              />
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                onClick={() => fileInputRef.current?.click()}
              >
                {avatarDataUrl !== null ? '更换头像' : '上传头像'}
              </Button>
              {avatarError !== null ? (
                <p className="mt-1 text-xs text-red-400">{avatarError}</p>
              ) : (
                <p className="mt-1 text-xs text-slate-500">支持上传图片作为头像（仅本机显示）</p>
              )}
            </div>
          </section>

          {/* 2. 昵称 */}
          <section>
            <label className="mb-1.5 block text-xs font-medium text-slate-400" htmlFor="profile-name">
              昵称
            </label>
            <div className="flex gap-2">
              <input
                id="profile-name"
                value={nameInput}
                onChange={(event) => {
                  setNameInput(event.target.value);
                  setNameSaved(false);
                }}
                maxLength={64}
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
              />
              <Button
                variant="primary"
                className="shrink-0 px-3 py-1.5 text-xs"
                disabled={nameInput.trim().length === 0}
                onClick={handleSaveName}
              >
                保存
              </Button>
            </div>
            {nameSaved ? <p className="mt-1 text-xs text-emerald-300">昵称已更新</p> : null}
          </section>

          {/* 3. 用户 ID */}
          <section>
            <p className="mb-1.5 text-xs font-medium text-slate-400">用户 ID</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
                {user.id}
              </code>
              <Button variant="secondary" className="shrink-0 px-3 py-1.5 text-xs" onClick={() => void handleCopyId()}>
                复制
              </Button>
            </div>
            {copyNotice !== null ? <p className="mt-1 text-xs text-slate-500">{copyNotice}</p> : null}
          </section>

          {/* 4. 主题设置 */}
          <section>
            <Link
              to="/theme"
              className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-3 text-sm text-slate-200 transition hover:border-indigo-400"
            >
              <span>主题设置</span>
              <span className="text-slate-500">›</span>
            </Link>
          </section>

          {/* 5. 退出登录 */}
          <section className="border-t border-slate-800 pt-4">
            {confirmingLogout ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-slate-400">确定要退出登录吗？</p>
                <div className="flex gap-2">
                  <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setConfirmingLogout(false)}>
                    取消
                  </Button>
                  <Button
                    variant="primary"
                    className="px-3 py-1.5 text-xs"
                    disabled={loggingOut}
                    onClick={() => void handleLogout()}
                  >
                    确认退出
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="ghost"
                className="w-full justify-start text-red-300 hover:bg-red-500/10 hover:text-red-200"
                onClick={() => setConfirmingLogout(true)}
              >
                退出登录
              </Button>
            )}
          </section>
        </div>
        </div>
      </div>
    </div>
  );
}
