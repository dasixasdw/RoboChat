export interface ThemeColors {
  appBackground: string;
  bubbleOwn: string;
  bubbleReceived: string;
}

/** 深色应用背景下的 slate 色阶（与 Tailwind 原值一致，保持默认外观）。 */
const DARK_SLATE_SHADES: Record<string, string> = {
  '--color-slate-100': '#f1f5f9',
  '--color-slate-200': '#e2e8f0',
  '--color-slate-300': '#cbd5e1',
  '--color-slate-400': '#94a3b8',
  '--color-slate-500': '#64748b',
  '--color-slate-600': '#475569',
  '--color-slate-700': '#334155',
  '--color-slate-800': '#1e293b',
  '--color-slate-900': '#0f172a',
  '--color-slate-950': '#020617',
};

/** 浅色应用背景下的 slate 色阶：文字转深、卡片/边框转浅，整体明亮协调。 */
const LIGHT_SLATE_SHADES: Record<string, string> = {
  '--color-slate-100': '#111827',
  '--color-slate-200': '#1f2937',
  '--color-slate-300': '#374151',
  '--color-slate-400': '#6b7280',
  '--color-slate-500': '#6b7280',
  '--color-slate-600': '#9ca3af',
  '--color-slate-700': '#d1d5db',
  '--color-slate-800': '#e5e7eb',
  '--color-slate-900': '#ffffff',
  '--color-slate-950': '#ffffff',
};

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : normalized;
  const num = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num) || full.length < 6) return [7, 11, 20];
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  const channel = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * channel(r / 255) + 0.7152 * channel(g / 255) + 0.0722 * channel(b / 255);
}

/** 背景上的前景文字颜色：深色背景用白字，浅色背景用深色字。 */
export function themeContrast(background: string): string {
  return relativeLuminance(background) < 0.5 ? '#ffffff' : '#0f172a';
}

/** 由应用背景明暗决定整套 slate 色阶（文字 + 卡片 + 边框一起适配）。 */
export function slateShades(appBackground: string): Record<string, string> {
  return relativeLuminance(appBackground) >= 0.5
    ? { ...LIGHT_SLATE_SHADES }
    : { ...DARK_SLATE_SHADES };
}

/**
 * 把主题写到根元素 CSS 变量上：
 * - `--app-background` 控制整体背景（body / 侧栏 / 主区域）；
 * - slate 色阶随背景明暗整体切换（保证文字可读、卡片协调）；
 * - 气泡背景及其前景文字分别写入 `--bubble-*` 变量。
 */
export function applyTheme(colors: ThemeColors): void {
  const root = document.documentElement;
  root.style.setProperty('--app-background', colors.appBackground);
  root.style.setProperty('--app-fg', themeContrast(colors.appBackground));
  for (const [key, value] of Object.entries(slateShades(colors.appBackground))) {
    root.style.setProperty(key, value);
  }
  root.style.setProperty('--bubble-own-bg', colors.bubbleOwn);
  root.style.setProperty('--bubble-own-fg', themeContrast(colors.bubbleOwn));
  root.style.setProperty('--bubble-received-bg', colors.bubbleReceived);
  root.style.setProperty('--bubble-received-fg', themeContrast(colors.bubbleReceived));
}

/** 读取本地图片文件并编码为 data URL（头像上传用）。 */
export function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('读取图片失败'));
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
