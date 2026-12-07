/* eslint-disable react-refresh/only-export-components -- 路由文件同时导出 router 与守卫组件，属预期设计 */
import { useEffect } from 'react';
import { Navigate, Outlet, createHashRouter } from 'react-router-dom';

import { useAuthStore } from '../features/auth/store';
import {
  ensureAppSessionRuntime,
  stopAppSessionRuntime,
} from '../features/chat/connection/appSessionRuntime';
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

/**
 * 持久化认证布局路由：
 * - 只要软件处于登录运行状态，就持续保持 E2EE 与实时长连接在线；
 * - 在聊天、设置、AI、Bot、文件、网络拓扑、个人主页等页面间切换时，
 *   外壳与实时连接永不卸载重建，彻底避免切页导致离线中断。
 */
function RequireAuthLayout() {
  const user = useAuthStore((state) => state.user);
  const authenticated = useAuthStore((state) => state.tokens !== null && state.user !== null);
  const userId = authenticated ? (user?.id ?? null) : null;

  useEffect(() => {
    if (userId !== null) {
      void initializeE2ee(userId);
      ensureAppSessionRuntime(userId);
    } else {
      stopAppSessionRuntime();
      resetE2ee();
    }
  }, [userId]);

  if (!authenticated) return <Navigate to="/login" replace />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const isSuperuser = useAuthStore((state) => state.user?.is_superuser ?? false);
  if (!isSuperuser) return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

/**
 * 使用 Hash 路由：Tauri 生产环境通过自定义协议加载静态资源，
 * Hash 路由无需服务端/协议层处理 history fallback。
 */
export const router = createHashRouter([
  { path: '/', element: <RootRedirect /> },
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuthLayout />,
    children: [
      { path: '/chat', element: <ChatPage /> },
      { path: '/files', element: <FilesPage /> },
      { path: '/ai', element: <AiPage /> },
      {
        path: '/admin',
        element: (
          <RequireAdmin>
            <AdminPage />
          </RequireAdmin>
        ),
      },
      { path: '/network', element: <NetworkPage /> },
      { path: '/profile', element: <ProfilePage /> },
      { path: '/theme', element: <ThemePage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/bots', element: <BotsPage /> },
      { path: '/bots/new', element: <BotEditorPage /> },
      { path: '/bots/:botId/edit', element: <BotEditorPage /> },
    ],
  },
  { path: '*', element: <RootRedirect /> },
]);
