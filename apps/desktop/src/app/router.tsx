/* eslint-disable react-refresh/only-export-components -- 路由文件同时导出 router 与守卫组件，属预期设计 */
import { useEffect } from 'react';
import { Navigate, createHashRouter } from 'react-router-dom';

import { useAuthStore } from '../features/auth/store';
import { initializeE2ee, resetE2ee } from '../features/e2ee/e2eeManager';
import { AppShell } from './AppShell';
import { BotEditorPage } from '../pages/bots/BotEditorPage';
import { BotsPage } from '../pages/bots/BotsPage';
import { AdminPage } from '../pages/admin/AdminPage';
import { ChatPage } from '../pages/chat/ChatPage';
import { AiPage } from '../pages/ai/AiPage';
import { FilesPage } from '../pages/files/FilesPage';
import { LoginPage } from '../pages/login/LoginPage';
import { NetworkPage } from '../pages/network/NetworkPage';
import { ProfilePage } from '../pages/profile/ProfilePage';
import { ThemePage } from '../pages/profile/ThemePage';
import { SettingsPage } from '../pages/settings/SettingsPage';

function RootRedirect() {
  const authenticated = useAuthStore((state) => state.tokens !== null && state.user !== null);
  return <Navigate to={authenticated ? '/chat' : '/login'} replace />;
}

function RequireAuth({
  children,
  requireAdmin = false,
}: {
  children: React.ReactNode;
  requireAdmin?: boolean;
}) {
  const user = useAuthStore((state) => state.user);
  const authenticated = useAuthStore((state) => state.tokens !== null && state.user !== null);
  const userId = user?.id ?? null;

  // 登录/切换账号时初始化对应身份；退出登录时隔离旧账号状态。
  useEffect(() => {
    if (userId !== null) {
      void initializeE2ee(userId);
    } else {
      resetE2ee();
    }
  }, [userId]);

  if (!authenticated) return <Navigate to="/login" replace />;
  if (requireAdmin && !user?.is_superuser) return <Navigate to="/chat" replace />;
  return <AppShell>{children}</AppShell>;
}

/**
 * 使用 Hash 路由：Tauri 生产环境通过自定义协议加载静态资源，
 * Hash 路由无需服务端/协议层处理 history fallback。
 */
export const router = createHashRouter([
  { path: '/', element: <RootRedirect /> },
  { path: '/login', element: <LoginPage /> },
  {
    path: '/chat',
    element: (
      <RequireAuth>
        <ChatPage />
      </RequireAuth>
    ),
  },
  {
    path: '/files',
    element: (
      <RequireAuth>
        <FilesPage />
      </RequireAuth>
    ),
  },
  {
    path: '/ai',
    element: (
      <RequireAuth>
        <AiPage />
      </RequireAuth>
    ),
  },
  {
    path: '/admin',
    element: (
      <RequireAuth requireAdmin>
        <AdminPage />
      </RequireAuth>
    ),
  },
  {
    path: '/network',
    element: (
      <RequireAuth>
        <NetworkPage />
      </RequireAuth>
    ),
  },
  {
    path: '/profile',
    element: (
      <RequireAuth>
        <ProfilePage />
      </RequireAuth>
    ),
  },
  {
    path: '/theme',
    element: (
      <RequireAuth>
        <ThemePage />
      </RequireAuth>
    ),
  },
  {
    path: '/settings',
    element: (
      <RequireAuth>
        <SettingsPage />
      </RequireAuth>
    ),
  },
  {
    path: '/bots',
    element: (
      <RequireAuth>
        <BotsPage />
      </RequireAuth>
    ),
  },
  {
    path: '/bots/new',
    element: (
      <RequireAuth>
        <BotEditorPage />
      </RequireAuth>
    ),
  },
  {
    path: '/bots/:botId/edit',
    element: (
      <RequireAuth>
        <BotEditorPage />
      </RequireAuth>
    ),
  },
  { path: '*', element: <RootRedirect /> },
]);
