import { Link } from 'react-router-dom';
import { useState } from 'react';

import { useAuthStore } from '../../features/auth/store';
import { useAlgorithmInitStore } from '../../features/e2ee/algorithmInit';
import { switchAlgorithm, useE2eeStore } from '../../features/e2ee/e2eeManager';
import { loadE2eeMode, modeLabel, saveE2eeMode, type E2eeMode } from '../../features/e2ee/mode';
import { AlgorithmSettings } from '../../features/settings/AlgorithmSettings';
import { NotificationsSettings } from '../../features/notifications/NotificationsSettings';
import { UsageSettings } from '../../features/usage/UsageSettings';

export function SettingsPage() {
  const status = useE2eeStore((state) => state.status);
  const currentAlgorithmId = useE2eeStore((state) => state.currentAlgorithmId);
  const algorithms = useE2eeStore((state) => state.algorithms);
  const publicKeySynced = useE2eeStore((state) => state.publicKeySynced);
  const initError = useE2eeStore((state) => state.error);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const wasmStatus = useAlgorithmInitStore((state) => state.status);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [mode, setMode] = useState<E2eeMode>(() => loadE2eeMode());

  function handleSwitch(algorithmId: string) {
    if (userId == null) return;
    setSwitchError(null);
    // PolarLAC 需要公钥包已成功上报，否则对方无对应公钥无法加密。
    if (algorithmId === 'polar-lac-256' && !publicKeySynced) {
      setSwitchError('PolarLAC 公钥尚未上报成功，暂不能切换');
      return;
    }
    const result = switchAlgorithm(userId, algorithmId);
    if (!result.ok) setSwitchError(result.error ?? '切换失败');
  }

  const error = switchError ?? initError;

  return (
    <div className="flex h-full items-center justify-center app-background px-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl backdrop-blur">
        <header className="mb-6 flex items-center justify-between">
          <h1 className="text-lg font-semibold text-slate-100">加密算法设置</h1>
          <Link to="/chat" className="text-xs text-indigo-300 transition hover:text-indigo-200">
            返回聊天
          </Link>
        </header>
        <section className="mb-5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <p className="mb-2 text-xs text-slate-400">加密模式</p>
          <div className="space-y-2">
            {(['auto', 'ml-kem-1024', 'polar-lac-256', 'off'] as E2eeMode[]).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setMode(value);
                  saveE2eeMode(value);
                  if (value !== 'off' && value !== 'auto' && userId != null) {
                    const result = switchAlgorithm(userId, value);
                    if (!result.ok) setSwitchError(result.error ?? '切换失败');
                  }
                }}
                className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition ${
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
          <p className="mt-2 text-[11px] text-slate-500">
            关闭后消息以明文发送（服务端仍按密文容器原样存储，不做内容解析）；ML-KEM/PolarLAC 均为抗量子 KEM + AES-256-GCM。
          </p>
        </section>

        <AlgorithmSettings
          initialized={status === 'initialized'}
          currentAlgorithmId={currentAlgorithmId}
          algorithms={algorithms}
          switchingAlgorithmId={null}
          error={error}
          onSwitch={handleSwitch}
        />
        {wasmStatus === 'failed' ? (
          <p className="mt-4 text-xs text-amber-300">
            PolarLAC WASM 加载失败，当前仅 ML-KEM 可用。
          </p>
        ) : null}
        <NotificationsSettings />
        <UsageSettings />
        <p className="mt-4 text-xs text-slate-500">
          PolarLAC 为实验性、未经安全审计的实现，请谨慎使用。
        </p>
      </div>
    </div>
  );
}

