import { Link } from 'react-router-dom';

import { Button } from '@robochat/ui';

import {
  DEFAULT_APP_BACKGROUND,
  DEFAULT_BUBBLE_OWN,
  DEFAULT_BUBBLE_RECEIVED,
  THEME_PRESETS,
  useProfileStore,
} from '../../features/profile/preferences';

interface ColorFieldProps {
  label: string;
  value: string;
  onChange: (color: string) => void;
}

/** 单个颜色设置项：预设色板 + 自定义取色器。 */
function ColorField({ label, value, onChange }: ColorFieldProps) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-slate-400">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            title={preset.label}
            aria-label={`${label} ${preset.label}`}
            aria-pressed={value.toLowerCase() === preset.color.toLowerCase()}
            onClick={() => onChange(preset.color)}
            className="size-7 rounded-full border-2 transition"
            style={{
              backgroundColor: preset.color,
              borderColor:
                value.toLowerCase() === preset.color.toLowerCase() ? '#94a3b8' : 'transparent',
            }}
          />
        ))}
        <label
          className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-indigo-400"
          title="自定义颜色"
        >
          <input
            type="color"
            value={value}
            aria-label={`自定义${label}`}
            onChange={(event) => onChange(event.target.value)}
            className="size-5 cursor-pointer border-0 bg-transparent p-0"
          />
          自定义
        </label>
      </div>
    </div>
  );
}

/** 主题设置：应用背景色 + 消息气泡背景色。 */
export function ThemePage() {
  const appBackground = useProfileStore((state) => state.appBackground);
  const bubbleOwn = useProfileStore((state) => state.bubbleOwn);
  const bubbleReceived = useProfileStore((state) => state.bubbleReceived);
  const setAppBackground = useProfileStore((state) => state.setAppBackground);
  const setBubbleOwn = useProfileStore((state) => state.setBubbleOwn);
  const setBubbleReceived = useProfileStore((state) => state.setBubbleReceived);
  const resetTheme = useProfileStore((state) => state.resetTheme);

  const isDefault =
    appBackground === DEFAULT_APP_BACKGROUND &&
    bubbleOwn === DEFAULT_BUBBLE_OWN &&
    bubbleReceived === DEFAULT_BUBBLE_RECEIVED;

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">主题设置</h1>
            <span className="rc-pill text-[10px] text-sky-300">外观与色彩</span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">自定义流动极光背景色与收发消息气泡色彩</p>
        </div>
        <Link to="/profile" className="rc-pill text-xs text-sky-300 transition hover:border-sky-400/50 hover:text-sky-200">
          返回个人主页
        </Link>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 items-start justify-center p-6">
        <div className="rc-card w-full rounded-3xl p-7">

        <div className="space-y-6">
          <ColorField label="应用背景色" value={appBackground} onChange={setAppBackground} />

          <section className="space-y-4 border-t border-slate-800 pt-4">
            <h2 className="text-sm font-semibold text-slate-200">消息气泡背景色</h2>
            <ColorField label="自己发送" value={bubbleOwn} onChange={setBubbleOwn} />
            <ColorField label="接收" value={bubbleReceived} onChange={setBubbleReceived} />
          </section>

          <section className="border-t border-slate-800 pt-4">
            <Button
              variant="ghost"
              className="w-full justify-start"
              onClick={resetTheme}
              disabled={isDefault}
            >
              恢复默认设置
            </Button>
          </section>
        </div>
        </div>
      </div>
    </div>
  );
}
