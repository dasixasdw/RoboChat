import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuthStore } from '../features/auth/store';
import { AuroraBackdrop } from '../features/brand/AuroraBackdrop';
import { useRuntimeStore } from '../features/chat/connection/runtimeManager';
import { useProfileStore } from '../features/profile/preferences';

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  match: (pathname: string) => boolean;
  icon: ReactNode;
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M21 12a8.5 8.5 0 0 1-12.5 7.5L3 21l1.5-5.2A8.5 8.5 0 1 1 21 12Z" />
      <path d="M8.5 11.5h7M8.5 15h4.5" strokeLinecap="round" />
    </svg>
  );
}

function AiIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" strokeLinecap="round" />
      <rect x="7" y="7" width="10" height="10" rx="2.5" />
      <path d="M10 10h4v4h-4z" />
    </svg>
  );
}

function BotsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M12 3v3" strokeLinecap="round" />
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <circle cx="9.5" cy="13" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="13" r="1.25" fill="currentColor" stroke="none" />
      <path d="M2 12h2M20 12h2" strokeLinecap="round" />
    </svg>
  );
}

function FilesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" strokeLinecap="round" />
    </svg>
  );
}

function NetworkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <circle cx="12" cy="5" r="2.2" />
      <circle cx="5.5" cy="18" r="2.2" />
      <circle cx="18.5" cy="18" r="2.2" />
      <path d="M11 7 6.5 16M13 7l4.5 9M7.8 18h8.4" strokeLinecap="round" />
    </svg>
  );
}

function AdminIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M12 3 4.5 6.5v5.2c0 4.6 3.2 8.2 7.5 9.3 4.3-1.1 7.5-4.7 7.5-9.3V6.5L12 3Z" />
      <path d="m9.2 12.3 2 2 3.8-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

/** 极光粒子风格迷你品牌标志（导航栏顶部）。 */
function BrandOrbMark({ online }: { online: boolean }) {
  return (
    <div className="relative grid size-11 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-sky-400 shadow-[0_10px_24px_-8px_rgba(99,102,241,0.85),inset_0_1px_0_rgba(255,255,255,0.35)] transition duration-200 hover:scale-105">
      <svg viewBox="0 0 24 24" fill="none" className="size-6 text-white" aria-hidden="true">
        <rect x="4.5" y="7" width="15" height="11" rx="4" stroke="currentColor" strokeWidth="1.9" />
        <path d="M12 3.5v3.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        <circle cx="9.4" cy="12.2" r="1.35" fill="currentColor" />
        <circle cx="14.6" cy="12.2" r="1.35" fill="currentColor" />
      </svg>
      <span
        aria-hidden="true"
        className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-slate-950 ${
          online
            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
            : 'bg-slate-500'
        }`}
      />
    </div>
  );
}

/**
 * 桌面端全局一体化工作区壳层（流动极光背景 + 毛玻璃垂直导航轨 + 主内容区）。
 * 让用户可在聊天、AI 助手、Bot 管理、文件传输、网络拓扑、设置与个人主页间一键无缝切换。
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const user = useAuthStore((state) => state.user);
  const runtimeStatus = useRuntimeStore((state) => state.status);
  const displayName = useProfileStore((state) => state.displayName);
  const avatarDataUrl = useProfileStore((state) => state.avatarDataUrl);

  const effectiveName = displayName ?? user?.display_name ?? '?';

  const primaryItems: NavItem[] = [
    {
      to: '/chat',
      label: '消息会话',
      shortLabel: '消息',
      match: (p) => p === '/chat' || p === '/',
      icon: <ChatIcon />,
    },
    {
      to: '/ai',
      label: 'AI 助手',
      shortLabel: 'AI',
      match: (p) => p.startsWith('/ai'),
      icon: <AiIcon />,
    },
    {
      to: '/bots',
      label: 'Bot 管理',
      shortLabel: 'Bot',
      match: (p) => p.startsWith('/bots'),
      icon: <BotsIcon />,
    },
    {
      to: '/files',
      label: '文件传输',
      shortLabel: '文件',
      match: (p) => p.startsWith('/files'),
      icon: <FilesIcon />,
    },
    {
      to: '/network',
      label: '网络拓扑',
      shortLabel: '网络',
      match: (p) => p.startsWith('/network'),
      icon: <NetworkIcon />,
    },
  ];

  if (user?.is_superuser) {
    primaryItems.push({
      to: '/admin',
      label: '管理中心',
      shortLabel: '管理',
      match: (p) => p.startsWith('/admin'),
      icon: <AdminIcon />,
    });
  }

  const settingsActive = pathname.startsWith('/settings');
  const profileActive = pathname.startsWith('/profile') || pathname.startsWith('/theme');

  return (
    <div className="relative flex h-full w-full overflow-hidden app-background">
      <AuroraBackdrop />

      <nav
        aria-label="主导航"
        className="rc-rail relative z-10 flex w-[74px] shrink-0 flex-col items-center justify-between py-4"
      >
        {/* 顶部品牌标志与主导航 */}
        <div className="flex flex-col items-center gap-4">
          <Link to="/chat" title="RoboChat · 返回会话" aria-label="RoboChat 首页">
            <BrandOrbMark online={runtimeStatus === 'online'} />
          </Link>

          <div className="h-px w-8 bg-slate-500/20" aria-hidden="true" />

          <div className="flex flex-col items-center gap-1.5">
            {primaryItems.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  className={`group relative flex size-12 flex-col items-center justify-center rounded-2xl border transition ${
                    active
                      ? 'border-sky-300/35 bg-gradient-to-br from-indigo-500/28 via-violet-500/22 to-sky-400/25 text-white shadow-[0_10px_24px_-12px_rgba(56,189,248,0.8),inset_0_1px_0_rgba(255,255,255,0.18)]'
                      : 'border-transparent text-slate-400 hover:border-slate-500/20 hover:bg-white/[0.06] hover:text-slate-100'
                  }`}
                >
                  {item.icon}
                  <span className="mt-0.5 text-[10px] font-medium leading-none tracking-tight">
                    {item.shortLabel}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* 底部设置与个人头像 */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="h-px w-8 bg-slate-500/20" aria-hidden="true" />
          <Link
            to="/settings"
            title="设置"
            aria-label="设置"
            aria-current={settingsActive ? 'page' : undefined}
            className={`group relative flex size-12 flex-col items-center justify-center rounded-2xl border transition ${
              settingsActive
                ? 'border-sky-300/35 bg-gradient-to-br from-indigo-500/28 via-violet-500/22 to-sky-400/25 text-white shadow-[0_10px_24px_-12px_rgba(56,189,248,0.8),inset_0_1px_0_rgba(255,255,255,0.18)]'
                : 'border-transparent text-slate-400 hover:border-slate-500/20 hover:bg-white/[0.06] hover:text-slate-100'
            }`}
          >
            <SettingsIcon />
            <span className="mt-0.5 text-[10px] font-medium leading-none">设置</span>
          </Link>

          <Link
            to="/profile"
            title={`个人主页 · ${effectiveName}`}
            aria-label="个人主页"
            aria-current={profileActive ? 'page' : undefined}
            className={`relative rounded-2xl p-0.5 transition ${
              profileActive
                ? 'ring-2 ring-sky-400/80 shadow-[0_0_16px_-4px_rgba(56,189,248,0.8)]'
                : 'ring-1 ring-slate-500/30 hover:ring-indigo-400/70'
            }`}
          >
            {avatarDataUrl !== null ? (
              <img
                src={avatarDataUrl}
                alt={effectiveName}
                className="size-9 rounded-[14px] object-cover"
              />
            ) : (
              <div className="grid size-9 place-items-center rounded-[14px] bg-gradient-to-br from-indigo-500/40 via-violet-500/35 to-sky-400/35 text-xs font-semibold text-white">
                {effectiveName.slice(0, 1).toUpperCase()}
              </div>
            )}
          </Link>
        </div>
      </nav>

      <div className="relative z-10 min-w-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}
