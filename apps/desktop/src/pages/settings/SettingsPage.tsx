import { Link } from 'react-router-dom';
import { useState } from 'react';

import { useAuthStore } from '../../features/auth/store';
import { useAlgorithmInitStore } from '../../features/e2ee/algorithmInit';
import { switchAlgorithm, useE2eeStore } from '../../features/e2ee/e2eeManager';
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

