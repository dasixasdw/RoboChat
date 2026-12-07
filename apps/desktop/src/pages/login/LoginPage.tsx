import { ApiError, APP_NAME } from '@robochat/shared';
import { Button } from '@robochat/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { AuroraBackdrop } from '../../features/brand/AuroraBackdrop';
import { ParticleLogoCanvas } from '../../features/brand/ParticleLogoCanvas';
import { login, register } from '../../features/auth/api';
import { isAuthenticated, useAuthStore } from '../../features/auth/store';
import { API_BASE_URL } from '../../shared/config';

type Mode = 'login' | 'register';

export function LoginPage() {
  const navigate = useNavigate();
  const sessionExpired = useAuthStore((state) => state.sessionExpired);
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated()) navigate('/chat', { replace: true });
  }, [navigate]);

  useEffect(() => {
    if (sessionExpired) {
      setError('登录已失效，请重新登录');
      useAuthStore.getState().clearSessionExpiredFlag();
    }
  }, [sessionExpired]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        await login(username.trim(), password);
      } else {
        await register(username.trim(), password, displayName.trim() || undefined);
      }
      navigate('/chat', { replace: true });
    } catch (cause) {
      if (cause instanceof ApiError) {
        setError(cause.message);
      } else {
        setError('登录失败，请稍后重试');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rc-page relative flex h-full w-full flex-col items-center justify-start overflow-x-hidden overflow-y-auto app-background px-6 pb-8 pt-[208px] min-[820px]:flex-row min-[820px]:items-center min-[820px]:justify-end min-[820px]:overflow-hidden min-[820px]:px-10 min-[820px]:py-10 lg:px-16 xl:px-24">
      {/* 整屏流动极光背景 */}
      <AuroraBackdrop />

      {/* 融入背景的整屏物理粒子互动 Logo（无独立边框窗口，宽屏居左、窄屏居顶，绝不与卡片重叠） */}
      <div className="pointer-events-none absolute inset-0 z-[1]">
        <ParticleLogoCanvas layout="split-left" globalPointer />
      </div>

      {/* 极简悬浮背景信息（无框轻盈点缀） */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between px-6 py-4 min-[820px]:px-8 min-[820px]:py-6">
        <span className="rc-pill text-sky-200/90">
          <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
          端到端加密通信
        </span>
        <span className="rc-pill font-mono text-[10px] text-indigo-200/85">
          TLS 1.3 · PQ-KEM
        </span>
      </div>

      <div className="pointer-events-none absolute bottom-6 left-8 z-10 hidden items-center gap-3 min-[820px]:flex">
        <span className="rc-pill text-[11px] text-slate-300/90">
          划过或点击背景 Logo 体验物理粒子互动
        </span>
        <span className="rc-pill font-mono text-[10px] text-sky-200/85">v1.1</span>
      </div>

      {/* 唯一前景玻璃态登录 / 注册浮层卡片 */}
      <div
        data-particle-ignore="true"
        className="rc-card relative z-20 flex w-full max-w-[388px] flex-col justify-center rounded-3xl p-7 lg:max-w-[416px] lg:p-8"
      >
        <header className="mb-6">
          <div className="mb-4 flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-sky-400 text-sm font-bold text-white shadow-[0_10px_24px_-6px_rgba(99,102,241,0.85)]">
              R
            </span>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-100">{APP_NAME}</h1>
              <p className="text-xs text-slate-400">安全私密的实时协作空间</p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="认证模式"
            className="grid grid-cols-2 rounded-xl border border-slate-500/20 bg-slate-950/40 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                mode === 'login'
                  ? 'bg-gradient-to-r from-indigo-500/85 to-sky-500/85 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              账号登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                mode === 'register'
                  ? 'bg-gradient-to-r from-indigo-500/85 to-sky-500/85 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              创建账号
            </button>
          </div>
        </header>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-300">用户名</span>
            <input
              className="rc-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              placeholder="alice"
              required
              minLength={3}
              maxLength={32}
            />
          </label>

          {mode === 'register' ? (
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-300">昵称（可选）</span>
              <input
                className="rc-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={64}
                placeholder="Alice"
              />
            </label>
          ) : null}

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-300">密码</span>
            <input
              className="rc-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="至少 8 位"
              required
              minLength={8}
              maxLength={128}
            />
          </label>

          {error !== null ? (
            <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </p>
          ) : null}

          <Button type="submit" loading={busy} className="mt-1 w-full py-2.5">
            {mode === 'login' ? '登录' : '注册并登录'}
          </Button>
        </form>

        <div className="mt-6 flex items-center justify-between border-t border-slate-500/15 pt-4 text-xs text-slate-400">
          <button
            type="button"
            className="text-sky-300 transition hover:text-sky-200"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
          </button>
          <span
            className="rc-pill max-w-[190px] truncate font-mono text-[10px] text-slate-400"
            title={API_BASE_URL}
          >
            {API_BASE_URL.replace(/^https?:\/\//, '')}
          </span>
        </div>
      </div>
    </div>
  );
}
