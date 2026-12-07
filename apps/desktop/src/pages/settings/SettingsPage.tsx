import { Link } from 'react-router-dom';
import { useState } from 'react';

import { API_BASE_URL, TCP_TLS, TCP_URL, WS_URL } from '../../shared/config';
import { getPlatform } from '../../shared/platform';
import { useAuthStore } from '../../features/auth/store';
import { useAlgorithmInitStore } from '../../features/e2ee/algorithmInit';
import { switchAlgorithm, useE2eeStore } from '../../features/e2ee/e2eeManager';
import {
  loadE2eeMode,
  modeLabel,
  modeToAlgorithmId,
  saveE2eeMode,
  type E2eeMode,
} from '../../features/e2ee/mode';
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
  const [mode, setMode] = useState<E2eeMode>(() => loadE2eeMode(userId));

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
    setSwitchError(null);
    setMode(value);
    saveE2eeMode(value, userId);
    const targetAlgorithmId = modeToAlgorithmId(value);
    if (targetAlgorithmId !== null && userId != null) {
      if (targetAlgorithmId === 'polar-lac-256' && !publicKeySynced) {
        setSwitchError('PolarLAC 公钥尚未上报成功，暂不能切换');
        return;
      }
      const result = switchAlgorithm(userId, targetAlgorithmId);
      if (!result.ok) setSwitchError(result.error ?? '切换失败');
    }
  }

  const error = switchError ?? initError;

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">设置</h1>
            <span className="rc-pill text-[10px] text-sky-300">安全与偏好</span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">加密算法、通知策略、月度配额与网络传输参数</p>
        </div>
        <Link to="/chat" className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200">
          返回聊天
        </Link>
      </header>

      <div className="mx-auto w-full max-w-6xl space-y-5 p-6">
        <div className="grid gap-5 lg:grid-cols-3">
          <section className="rc-card rc-fade-up rounded-3xl p-6 lg:col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">加密与安全</h2>
              <span className="rc-pill text-[10px] text-indigo-200">后量子端到端加密</span>
            </div>
            <p className="mb-4 text-xs text-slate-400">消息端到端加密模式与发送算法</p>

            <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
              {MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => handleMode(value)}
                  className={`flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-xs transition ${
                    mode === value
                      ? 'border-sky-300/45 bg-gradient-to-r from-indigo-500/20 to-sky-400/18 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'border-slate-500/20 bg-slate-950/35 text-slate-300 hover:border-slate-500/35 hover:bg-white/[0.04]'
                  }`}
                >
                  <span>{modeLabel(value)}</span>
                  {mode === value ? (
                    <span className="rounded-full bg-sky-400/20 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                      当前
                    </span>
                  ) : null}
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

          <div className="space-y-5">
            <section className="rc-card rc-fade-up rounded-3xl p-6">
              <NotificationsSettings />
            </section>
            <section className="rc-card rc-fade-up rounded-3xl p-6">
              <UsageSettings />
            </section>
          </div>

          <section className="rc-card rc-fade-up rounded-3xl p-6 lg:col-span-3">
            <h2 className="mb-1 text-sm font-semibold text-slate-100">网络与传输</h2>
            <p className="mb-4 text-xs text-slate-400">构建期配置 · 平台：{getPlatform().kind}</p>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5">
                <dt className="text-[11px] text-slate-400">API</dt>
                <dd className="mt-1 break-all font-mono text-xs text-slate-200">{API_BASE_URL}</dd>
              </div>
              <div className="rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5">
                <dt className="text-[11px] text-slate-400">WebSocket</dt>
                <dd className="mt-1 break-all font-mono text-xs text-slate-200">{WS_URL}</dd>
              </div>
              <div className="rounded-2xl border border-slate-500/15 bg-slate-950/35 p-3.5">
                <dt className="text-[11px] text-slate-400">TCP（{TCP_TLS ? 'TLS 1.3' : '明文'}）</dt>
                <dd className="mt-1 break-all font-mono text-xs text-slate-200">{TCP_URL}</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
