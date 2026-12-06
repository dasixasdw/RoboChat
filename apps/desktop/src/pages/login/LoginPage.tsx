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
      <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="rc-card hidden h-[30rem] overflow-hidden rounded-2xl p-1 lg:block">
          <div className="relative h-full overflow-hidden rounded-[15px] bg-slate-950/60">
            <QuantizedLogoField />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between p-5">
              <div>
                <p className="font-mono text-[10px] tracking-[0.18em] text-cyan-300/80">QUANTIZED LINE FIELD</p>
                <p className="mt-1 text-xs text-slate-400">移动指针 · 粒子扩散 / 重组</p>
              </div>
              <span className="font-mono text-[10px] text-slate-600">01 / 04</span>
            </div>
          </div>
        </section>

        <div className="mx-auto w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-2xl backdrop-blur">
        <header className="mb-8 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-white">{APP_NAME}</h1>
          <p className="mt-2 text-sm text-slate-400">
            {mode === 'login' ? '登录以继续你的会话' : '创建一个账号，开始聊天'}
          </p>
        </header>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">用户名</span>
            <input
              className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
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
              <span className="mb-1.5 block text-xs font-medium text-slate-400">
                昵称（可选）
              </span>
              <input
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={64}
                placeholder="Alice"
              />
            </label>
          ) : null}

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">密码</span>
            <input
              className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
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
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </p>
          ) : null}

          <Button type="submit" loading={busy} className="w-full">
            {mode === 'login' ? '登录' : '注册并登录'}
          </Button>
        </form>

        <div className="mt-6 flex items-center justify-between text-xs text-slate-500">
          <button
            type="button"
            className="text-indigo-300 transition hover:text-indigo-200"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
          </button>
          <span title={API_BASE_URL}>服务端：{API_BASE_URL.replace(/^https?:\/\//, '')}</span>
        </div>
      </div>
      </div>
    </div>
  );
}
