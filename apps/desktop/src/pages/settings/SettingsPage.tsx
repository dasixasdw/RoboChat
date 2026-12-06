import { Link } from 'react-router-dom';
import { useState } from 'react';

import { API_BASE_URL, TCP_TLS, TCP_URL, WS_URL } from '../../shared/config';
import { getPlatform } from '../../shared/platform';
import { useAuthStore } from '../../features/auth/store';
import { useAlgorithmInitStore } from '../../features/e2ee/algorithmInit';
import { switchAlgorithm, useE2eeStore } from '../../features/e2ee/e2eeManager';
import { loadE2eeMode, modeLabel, saveE2eeMode, type E2eeMode } from '../../features/e2ee/mode';
import { AlgorithmSettings } from '../../features/settings/AlgorithmSettings';
import { NotificationsSettings } from '../../features/notifications/NotificationsSettings';
import { UsageSettings } from '../../features/usage/UsageSettings';

const MODES: E2eeMode[] = [
  'auto',
  'ml-kem-1024',
  'hybrid-x25519-mlkem-1024',
  'polar-lac-256',
  'off',
];

export function SettingsPage() {
  const status = useE2eeStore((state) => state.status);
  const currentAlgorithmId = useE2eeStore((state) => state.currentAlgorithmId);
  const algorithms = useE2eeStore((state) => state.algorithms);
  const publicKeySynced = useE2eeStore((state) => state.publicKeySynced);
  const initError = useE2eeStore((state) => state.error);
  const user = useAuthStore((state) => state.user);
  const userId = user?.id ?? null;
  const wasmStatus = useAlgorithmInitStore((state) => state.status);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [mode, setMode] = useState<E2eeMode>(() => loadE2eeMode());

  function handleSwitch(algorithmId: string) {
    if (userId == null) return;
    setSwitchError(null);
    if (algorithmId === 'polar-lac-256' && !publicKeySynced) {
      setSwitchError('PolarLAC 公钥尚未上报成功，暂不能切换');
      return;
    }
    const result = switchAlgorithm(userId, algorithmId);
    if (!result.ok) setSwitchError(result.error ?? '切换失败');
  }

  function handleMode(value: E2eeMode) {
    setMode(value);
    saveE2eeMode(value);
    if (value !== 'off' && value !== 'auto' && userId != null) {
      const result = switchAlgorithm(userId, value);
      if (!result.ok) setSwitchError(result.error ?? '切换失败');
    }
  }

  const error = switchError ?? initError;

  return (
    <div className="h-full overflow-y-auto app-background px-6 py-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">设置</h1>
            <p className="text-xs text-slate-500">加密、通知、账号与网络参数集中配置</p>
          </div>
          <Link to="/chat" className="text-xs text-indigo-300 transition hover:text-indigo-200">
            返回聊天
          </Link>
        </header>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl backdrop-blur">
            <h2 className="mb-1 text-sm font-semibold text-slate-100">加密与安全</h2>
            <p className="mb-4 text-xs text-slate-500">消息端到端加密模式与发送算法</p>

            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => handleMode(value)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                    mode === value
                      ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                      : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {modeLabel(value)}
                  {mode === value ? ' · 当前' : ''}
                </button>
              ))}
            </div>

            <AlgorithmSettings
              initialized={status === 'initialized'}
              currentAlgorithmId={currentAlgorithmId}
              algorithms={algorithms}
              switchingAlgorithmId={null}
              error={error}
              onSwitch={handleSwitch}
            />
            {wasmStatus === 'failed' ? (
              <p className="mt-3 text-xs text-amber-300">PolarLAC WASM 加载失败，当前仅 ML-KEM/混合 KEM 可用。</p>
            ) : null}
            <p className="mt-3 text-[11px] text-slate-500">
              关闭 E2EE 后消息以明文发送（服务端仍按密文容器原样存储）；PolarLAC 为实验性实现。
            </p>
          </section>

          <div className="space-y-4">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl backdrop-blur">
              <NotificationsSettings />
            </section>
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl backdrop-blur">
              <UsageSettings />
            </section>
          </div>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl backdrop-blur lg:col-span-2">
            <h2 className="mb-1 text-sm font-semibold text-slate-100">账号与外观</h2>
            <p className="mb-4 text-xs text-slate-500">个人资料、主题与 Bot 管理入口</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Link to="/profile" className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs text-slate-200 transition hover:border-indigo-500/50">
                个人资料
              </Link>
              <Link to="/theme" className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs text-slate-200 transition hover:border-indigo-500/50">
                外观主题
              </Link>
              <Link to="/bots" className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs text-slate-200 transition hover:border-indigo-500/50">
                Bot 管理
              </Link>
              {user?.is_superuser ? (
                <Link to="/admin" className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200 transition hover:border-indigo-400">
                  root 管理中心
                </Link>
              ) : null}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl backdrop-blur lg:col-span-2">
            <h2 className="mb-1 text-sm font-semibold text-slate-100">网络与传输</h2>
            <p className="mb-4 text-xs text-slate-500">构建期配置；平台：{getPlatform().kind}</p>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                <dt className="text-[11px] text-slate-500">API</dt>
                <dd className="mt-1 break-all text-xs text-slate-200">{API_BASE_URL}</dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                <dt className="text-[11px] text-slate-500">WebSocket</dt>
                <dd className="mt-1 break-all text-xs text-slate-200">{WS_URL}</dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                <dt className="text-[11px] text-slate-500">TCP（{TCP_TLS ? 'TLS' : '明文'}）</dt>
                <dd className="mt-1 break-all text-xs text-slate-200">{TCP_URL}</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
