import { ApiError, APP_NAME } from '@robochat/shared';
import { Button } from '@robochat/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { QuantizedLogoField } from '../../features/brand/QuantizedLogoField';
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
    <div className="rc-page flex h-full items-center justify-center app-background px-6 py-10">
      <div className="grid w-full max-w-5xl items-stretch gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="rc-card qlf-corners hidden h-[32rem] overflow-hidden rounded-2xl p-1 lg:block">
          <div className="qlf-grid-surface relative h-full overflow-hidden rounded-[15px] bg-slate-950/70">
            <div className="qlf-scanline" aria-hidden="true" />
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between p-5">
              <span className="qlf-tag text-cyan-300/90">FIELD_NODE // 01</span>
              <span className="qlf-tag text-indigo-300/90">TLS 1.3 · PQ-KEM</span>
            </div>
            <QuantizedLogoField />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between border-t border-slate-800/60 bg-slate-950/55 px-5 py-4 backdrop-blur-sm">
              <div>
                <p className="font-mono text-[10px] tracking-[0.2em] text-cyan-300/90">
                  QUANTIZED LINE FIELD
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  移动指针扰动四档量化线场 · 端到端加密通信底座
                </p>
              </div>
              <span className="font-mono text-[10px] tabular-nums text-slate-500">01 / 04</span>
            </div>
          </div>
        </section>

        <div className="rc-card qlf-corners mx-auto flex w-full max-w-md flex-col justify-center rounded-2xl p-8 backdrop-blur lg:h-[32rem]">
          <header className="mb-6">
            <div className="mb-3 flex items-center justify-between">
              <span className="qlf-tag text-cyan-300/90">AUTH // ACCESS</span>
              <div className="qlf-signal qlf-signal-live" aria-hidden="true">
                <span className="h-[5px] w-[1.5px] bg-indigo-400/70" />
                <span className="h-[8px] w-[2px] bg-indigo-300" />
                <span className="h-[11px] w-[2px] bg-cyan-300" />
                <span className="h-[7px] w-[2.5px] bg-cyan-400/80" />
              </div>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">{APP_NAME}</h1>
            <p className="mt-1.5 text-sm text-slate-400">
              {mode === 'login' ? '登录以继续你的加密会话' : '创建一个账号，开始聊天'}
            </p>
          </header>

          <form className="space-y-4" onSubmit={handleSubmit}>
            <label className="block">
              <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
                用户名
              </span>
              <input
                className="qlf-input w-full rounded-lg px-3 py-2 text-sm"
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
                <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  昵称（可选）
                </span>
                <input
                  className="qlf-input w-full rounded-lg px-3 py-2 text-sm"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={64}
                  placeholder="Alice"
                />
              </label>
            ) : null}

            <label className="block">
              <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
                密码
              </span>
              <input
                className="qlf-input w-full rounded-lg px-3 py-2 text-sm"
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
              <p className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </p>
            ) : null}

            <Button type="submit" loading={busy} className="w-full py-2.5">
              {mode === 'login' ? '登录' : '注册并登录'}
            </Button>
          </form>

          <div className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4 text-xs text-slate-500">
            <button
              type="button"
              className="text-cyan-300 transition hover:text-cyan-200"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError(null);
              }}
            >
              {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
            </button>
            <span className="font-mono text-[11px]" title={API_BASE_URL}>
              服务端：{API_BASE_URL.replace(/^https?:\/\//, '')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
