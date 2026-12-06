import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuthStore } from '../features/auth/store';
import { useRuntimeStore } from '../features/chat/connection/runtimeManager';
import { useProfileStore } from '../features/profile/preferences';

interface NavItem {
  to: string;
  label: string;
  code: string;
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
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M10 10h4v4h-4z" />
    </svg>
  );
}

function BotsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-5">
      <path d="M12 3v3" strokeLinecap="round" />
      <rect x="4" y="7" width="16" height="12" rx="2.5" />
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

/** 迷你四档量化线场品牌标志（NavRail 顶部）。 */
function QuantizedMiniMark({ online }: { online: boolean }) {
  return (
    <div className="relative grid size-10 place-items-center rounded-xl border border-slate-700/70 bg-slate-900/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-cyan-400/60">
      <div className={`qlf-signal ${online ? 'qlf-signal-live' : ''}`} aria-hidden="true">
        <span className="h-[6px] w-[1.5px] bg-indigo-400/75" />
        <span className="h-[10px] w-[2px] bg-indigo-300" />
        <span className="h-[12px] w-[2.5px] bg-cyan-300" />
        <span className="h-[8px] w-[3px] bg-cyan-400/85" />
      </div>
      <span
        aria-hidden="true"
        className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-slate-950 ${
          online ? 'bg-emerald-400' : 'bg-slate-500'
        }`}
      />
    </div>
  );
}

/**
 * 桌面端全局一体化工作区壳层（量化线场垂直导航轨 + 主内容区）。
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
      code: '01',
      match: (p) => p === '/chat' || p === '/',
      icon: <ChatIcon />,
    },
    {
      to: '/ai',
      label: 'AI 助手',
      code: '02',
      match: (p) => p.startsWith('/ai'),
      icon: <AiIcon />,
    },
    {
      to: '/bots',
      label: 'Bot 管理',
      code: '03',
      match: (p) => p.startsWith('/bots'),
      icon: <BotsIcon />,
    },
    {
      to: '/files',
      label: '文件传输',
      code: '04',
      match: (p) => p.startsWith('/files'),
      icon: <FilesIcon />,
    },
    {
      to: '/network',
      label: '网络拓扑',
      code: '05',
      match: (p) => p.startsWith('/network'),
      icon: <NetworkIcon />,
    },
  ];

  if (user?.is_superuser) {
    primaryItems.push({
      to: '/admin',
      label: '管理中心',
      code: '06',
      match: (p) => p.startsWith('/admin'),
      icon: <AdminIcon />,
    });
  }

  const settingsActive = pathname.startsWith('/settings');
  const profileActive = pathname.startsWith('/profile') || pathname.startsWith('/theme');

  return (
    <div className="flex h-full w-full overflow-hidden app-background">
      <nav
        aria-label="主导航"
        className="qlf-rail flex w-[68px] shrink-0 flex-col items-center justify-between py-3.5"
      >
        {/* 顶部品牌标志 */}
        <div className="flex flex-col items-center gap-4">
          <Link to="/chat" title="RoboChat · 返回会话" aria-label="RoboChat 首页">
            <QuantizedMiniMark online={runtimeStatus === 'online'} />
          </Link>

          <div className="h-px w-8 bg-slate-800" aria-hidden="true" />

          {/* 主功能导航 */}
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
                  className={`group relative flex size-11 flex-col items-center justify-center rounded-xl border transition ${
                    active
                      ? 'border-cyan-400/40 bg-cyan-400/12 text-cyan-200 shadow-[0_0_20px_-8px_rgba(34,211,238,0.7)]'
                      : 'border-transparent text-slate-400 hover:border-slate-700/70 hover:bg-slate-800/60 hover:text-slate-100'
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute -left-[13px] h-6 w-[3px] rounded-r-full bg-gradient-to-b from-cyan-300 to-indigo-400"
                    />
                  ) : null}
                  {item.icon}
                  <span className="mt-0.5 text-[9px] font-medium leading-none tracking-tight">
                    {item.label.slice(0, 2)}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* 底部设置与个人头像 */}
        <div className="flex flex-col items-center gap-2">
          <div className="h-px w-8 bg-slate-800" aria-hidden="true" />
          <Link
            to="/settings"
            title="设置"
            aria-label="设置"
            aria-current={settingsActive ? 'page' : undefined}
            className={`group relative flex size-11 flex-col items-center justify-center rounded-xl border transition ${
              settingsActive
                ? 'border-cyan-400/40 bg-cyan-400/12 text-cyan-200'
                : 'border-transparent text-slate-400 hover:border-slate-700/70 hover:bg-slate-800/60 hover:text-slate-100'
            }`}
          >
            {settingsActive ? (
              <span
                aria-hidden="true"
                className="absolute -left-[13px] h-6 w-[3px] rounded-r-full bg-gradient-to-b from-cyan-300 to-indigo-400"
              />
            ) : null}
            <SettingsIcon />
            <span className="mt-0.5 text-[9px] font-medium leading-none">设置</span>
          </Link>

          <Link
            to="/profile"
            title={`个人主页 · ${effectiveName}`}
            aria-label="个人主页"
            aria-current={profileActive ? 'page' : undefined}
            className={`relative rounded-xl p-0.5 transition ${
              profileActive
                ? 'ring-2 ring-cyan-400/70'
                : 'ring-1 ring-slate-700/70 hover:ring-indigo-400/70'
            }`}
          >
            {avatarDataUrl !== null ? (
              <img
                src={avatarDataUrl}
                alt={effectiveName}
                className="size-9 rounded-[10px] object-cover"
              />
            ) : (
              <div className="grid size-9 place-items-center rounded-[10px] bg-gradient-to-br from-indigo-500/30 to-cyan-500/20 text-xs font-semibold text-cyan-100">
                {effectiveName.slice(0, 1).toUpperCase()}
              </div>
            )}
          </Link>
        </div>
      </nav>

      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}
