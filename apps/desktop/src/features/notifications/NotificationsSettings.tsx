import { useEffect, useState } from 'react';

import { getPlatform } from '../../shared/platform';
import { ensureNotificationPermission, type PermissionState } from './notifier';
import { useNotificationSettings } from './settings';

const PERMISSION_LABEL: Record<PermissionState, string> = {
  granted: '已允许',
  denied: '已被系统拒绝（需在系统设置里开启）',
  default: '尚未授权',
  unsupported: '当前运行环境不支持系统通知',
};

/** 通知偏好设置（M3-NOTIFY-2）：总开关、免打扰、权限状态。 */
export function NotificationsSettings() {
  const enabled = useNotificationSettings((state) => state.enabled);
  const dnd = useNotificationSettings((state) => state.dnd);
  const setEnabled = useNotificationSettings((state) => state.setEnabled);
  const setDnd = useNotificationSettings((state) => state.setDnd);
  const [permission, setPermission] = useState<PermissionState>('default');

  useEffect(() => {
    let cancelled = false;
    void ensureNotificationPermission().then((state) => {
      if (!cancelled) setPermission(state);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const platform = getPlatform().kind;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-200">通知</h2>
      <div className="mt-3 space-y-3 text-xs text-slate-400">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            className="mt-0.5 size-4 accent-indigo-500"
            aria-label="启用桌面通知"
          />
          <span>
            新消息到达时弹出系统通知
            <span className="block text-slate-500">
              {platform === 'tauri' ? '使用 Tauri 通知插件' : '使用浏览器通知'}，权限：
              {PERMISSION_LABEL[permission]}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={dnd}
            onChange={(event) => setDnd(event.target.checked)}
            className="mt-0.5 size-4 accent-indigo-500"
            aria-label="免打扰"
          />
          <span>
            免打扰
            <span className="block text-slate-500">
              不弹通知；未读角标与未读数仍然正常更新
            </span>
          </span>
        </label>
        {permission === 'default' ? (
          <button
            type="button"
            onClick={() => {
              void ensureNotificationPermission().then(setPermission);
            }}
            className="rounded-lg border border-indigo-500/40 px-3 py-1.5 text-indigo-300 transition hover:border-indigo-400"
          >
            请求通知权限
          </button>
        ) : null}
      </div>
    </section>
  );
}
