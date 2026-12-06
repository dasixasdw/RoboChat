// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProfilePage } from './ProfilePage';

const hoisted = vi.hoisted(() => ({
  navigate: vi.fn(),
  logout: vi.fn(),
  readImageAsDataUrl: vi.fn(),
  profile: {
    displayName: null as string | null,
    avatarDataUrl: null as string | null,
    setDisplayName: vi.fn(),
    setAvatar: vi.fn(),
  },
  clipboardWriteText: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => hoisted.navigate,
  Link: ({ children }: { children: unknown }) => children,
}));

vi.mock('../../features/auth/store', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      user: {
        id: 'u1',
        username: 'alice',
        display_name: 'Alice',
        avatar_url: null,
      },
    }),
}));

vi.mock('../../features/auth/api', () => ({
  logout: (...args: unknown[]) => hoisted.logout(...args),
}));

vi.mock('../../features/profile/preferences', () => ({
  useProfileStore: (selector: (s: unknown) => unknown) => selector(hoisted.profile),
}));

vi.mock('../../features/profile/theme', () => ({
  readImageAsDataUrl: (...args: unknown[]) => hoisted.readImageAsDataUrl(...args),
}));

beforeEach(() => {
  hoisted.navigate.mockReset();
  hoisted.logout.mockReset().mockResolvedValue(undefined);
  hoisted.readImageAsDataUrl.mockReset().mockResolvedValue('data:image/png;base64,abc');
  hoisted.profile.displayName = null;
  hoisted.profile.avatarDataUrl = null;
  hoisted.profile.setDisplayName.mockReset();
  hoisted.profile.setAvatar.mockReset();
  hoisted.clipboardWriteText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: hoisted.clipboardWriteText },
    configurable: true,
  });
});

afterEach(() => cleanup());

describe('ProfilePage', () => {
  it('展示头像占位、昵称、用户 ID、主题设置与退出登录', () => {
    render(<ProfilePage />);
    expect(screen.getByDisplayValue('Alice')).toBeTruthy();
    expect(screen.getByText('u1')).toBeTruthy();
    expect(screen.getByText('主题设置')).toBeTruthy();
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy();
  });

  it('修改昵称并保存', () => {
    render(<ProfilePage />);
    const input = screen.getByLabelText('昵称');
    fireEvent.change(input, { target: { value: '新昵称' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(hoisted.profile.setDisplayName).toHaveBeenCalledWith('新昵称');
  });

  it('复制用户 ID', async () => {
    render(<ProfilePage />);
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(hoisted.clipboardWriteText).toHaveBeenCalledWith('u1'));
  });

  it('上传头像后写入头像数据', async () => {
    render(<ProfilePage />);
    const input = screen.getByTestId('avatar-input');
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(hoisted.profile.setAvatar).toHaveBeenCalledWith('data:image/png;base64,abc'),
    );
  });

  it('退出登录需二次确认，确认后调用登出并跳转', async () => {
    render(<ProfilePage />);
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    expect(screen.getByText('确定要退出登录吗？')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '确认退出' }));
    await waitFor(() => expect(hoisted.logout).toHaveBeenCalled());
    expect(hoisted.navigate).toHaveBeenCalledWith('/login', { replace: true });
  });

  it('取消退出登录不触发登出', () => {
    render(<ProfilePage />);
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(hoisted.logout).not.toHaveBeenCalled();
  });
});
