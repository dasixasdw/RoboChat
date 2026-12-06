// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemePage } from './ThemePage';

const hoisted = vi.hoisted(() => ({
  theme: {
    appBackground: '#070b14',
    bubbleOwn: '#4f46e5',
    bubbleReceived: '#1e293b',
    setAppBackground: vi.fn(),
    setBubbleOwn: vi.fn(),
    setBubbleReceived: vi.fn(),
    resetTheme: vi.fn(),
  },
}));

vi.mock('react-router-dom', () => ({
  Link: ({ children }: { children: unknown }) => children,
}));

vi.mock('../../features/profile/preferences', () => ({
  DEFAULT_APP_BACKGROUND: '#070b14',
  DEFAULT_BUBBLE_OWN: '#4f46e5',
  DEFAULT_BUBBLE_RECEIVED: '#1e293b',
  THEME_PRESETS: [
    { id: 'dark', label: '深黑', color: '#070b14' },
    { id: 'slate', label: '石板', color: '#0f172a' },
    { id: 'indigo', label: '靛蓝', color: '#4f46e5' },
    { id: 'blue', label: '蓝', color: '#3b82f6' },
    { id: 'emerald', label: '翡翠', color: '#10b981' },
    { id: 'rose', label: '玫红', color: '#f43f5e' },
    { id: 'white', label: '白色', color: '#f7f7f8' },
  ],
  useProfileStore: (selector: (s: unknown) => unknown) => selector(hoisted.theme),
}));

beforeEach(() => {
  hoisted.theme.appBackground = '#070b14';
  hoisted.theme.bubbleOwn = '#4f46e5';
  hoisted.theme.bubbleReceived = '#1e293b';
  hoisted.theme.setAppBackground.mockReset();
  hoisted.theme.setBubbleOwn.mockReset();
  hoisted.theme.setBubbleReceived.mockReset();
  hoisted.theme.resetTheme.mockReset();
});

afterEach(() => cleanup());

describe('ThemePage', () => {
  it('展示应用背景色与两类气泡背景色设置项', () => {
    render(<ThemePage />);
    expect(screen.getByText('应用背景色')).toBeTruthy();
    expect(screen.getByText('自己发送')).toBeTruthy();
    expect(screen.getByText('接收')).toBeTruthy();
  });

  it('点击预设色写入应用背景', () => {
    render(<ThemePage />);
    fireEvent.click(screen.getByLabelText('应用背景色 白色'));
    expect(hoisted.theme.setAppBackground).toHaveBeenCalledWith('#f7f7f8');
  });

  it('点击预设色写入气泡背景（自己 / 接收）', () => {
    render(<ThemePage />);
    fireEvent.click(screen.getByLabelText('自己发送 蓝'));
    fireEvent.click(screen.getByLabelText('接收 石板'));
    expect(hoisted.theme.setBubbleOwn).toHaveBeenCalledWith('#3b82f6');
    expect(hoisted.theme.setBubbleReceived).toHaveBeenCalledWith('#0f172a');
  });

  it('自定义取色器写入对应背景色', () => {
    render(<ThemePage />);
    fireEvent.change(screen.getByLabelText('自定义自己发送'), { target: { value: '#123456' } });
    expect(hoisted.theme.setBubbleOwn).toHaveBeenCalledWith('#123456');
  });

  it('恢复默认设置', () => {
    hoisted.theme.appBackground = '#ffffff';
    render(<ThemePage />);
    fireEvent.click(screen.getByRole('button', { name: '恢复默认设置' }));
    expect(hoisted.theme.resetTheme).toHaveBeenCalled();
  });

  it('已是默认时恢复默认按钮禁用', () => {
    render(<ThemePage />);
    expect(screen.getByRole('button', { name: '恢复默认设置' }).hasAttribute('disabled')).toBe(true);
  });
});
