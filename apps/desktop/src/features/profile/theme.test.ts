// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyTheme, slateShades, themeContrast } from './theme';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('themeContrast', () => {
  it('深色背景用白字，浅色背景用深色字', () => {
    expect(themeContrast('#4f46e5')).toBe('#ffffff');
    expect(themeContrast('#1e293b')).toBe('#ffffff');
    expect(themeContrast('#f7f7f8')).toBe('#0f172a');
    expect(themeContrast('#ffffff')).toBe('#0f172a');
  });
});

describe('slateShades', () => {
  it('深色背景返回深色主题色阶（浅文字 + 深卡片）', () => {
    const shades = slateShades('#070b14');
    expect(shades['--color-slate-100']).toBe('#f1f5f9');
    expect(shades['--color-slate-900']).toBe('#0f172a');
  });

  it('浅色背景返回浅色主题色阶（深文字 + 浅卡片）', () => {
    const shades = slateShades('#f7f7f8');
    expect(shades['--color-slate-100']).toBe('#111827');
    expect(shades['--color-slate-900']).toBe('#ffffff');
    expect(shades['--color-slate-800']).toBe('#e5e7eb');
  });
});

describe('applyTheme', () => {
  it('把应用背景、slate 色阶与气泡变量写到根元素', () => {
    const setProperty = vi.fn();
    const root = { style: { setProperty } } as unknown as HTMLElement;
    vi.spyOn(document, 'documentElement', 'get').mockReturnValue(root);

    applyTheme({ appBackground: '#f7f7f8', bubbleOwn: '#000000', bubbleReceived: '#333333' });

    expect(setProperty).toHaveBeenCalledWith('--app-background', '#f7f7f8');
    expect(setProperty).toHaveBeenCalledWith('--app-fg', '#0f172a');
    expect(setProperty).toHaveBeenCalledWith('--color-slate-100', '#111827');
    expect(setProperty).toHaveBeenCalledWith('--bubble-own-bg', '#000000');
    expect(setProperty).toHaveBeenCalledWith('--bubble-own-fg', themeContrast('#000000'));
    expect(setProperty).toHaveBeenCalledWith('--bubble-received-bg', '#333333');
    expect(setProperty).toHaveBeenCalledWith('--bubble-received-fg', themeContrast('#333333'));
  });
});
