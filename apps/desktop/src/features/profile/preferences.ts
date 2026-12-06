import { create } from 'zustand';

import { getPlatform } from '../../shared/platform';

export interface ProfilePreferences {
  /** 昵称覆盖；null 表示回退到服务端 display_name。 */
  displayName: string | null;
  /** 头像（data URL）；null 表示未上传，回退到名称首字母。 */
  avatarDataUrl: string | null;
  /** 应用背景色（hex）。 */
  appBackground: string;
  /** 自己发送的消息气泡背景色（hex）。 */
  bubbleOwn: string;
  /** 接收的消息气泡背景色（hex）。 */
  bubbleReceived: string;
}

export interface ColorPreset {
  id: string;
  label: string;
  color: string;
}

/** 应用背景默认色（与原 body 背景一致）。 */
export const DEFAULT_APP_BACKGROUND = '#070b14';
/** 自己消息气泡默认背景（原 indigo-600）。 */
export const DEFAULT_BUBBLE_OWN = '#4f46e5';
/** 接收消息气泡默认背景（原 slate-800）。 */
export const DEFAULT_BUBBLE_RECEIVED = '#1e293b';

/** 主题设置里的基础预设色。 */
export const THEME_PRESETS: ColorPreset[] = [
  { id: 'dark', label: '深黑', color: '#070b14' },
  { id: 'slate', label: '石板', color: '#0f172a' },
  { id: 'indigo', label: '靛蓝', color: '#4f46e5' },
  { id: 'blue', label: '蓝', color: '#3b82f6' },
  { id: 'emerald', label: '翡翠', color: '#10b981' },
  { id: 'rose', label: '玫红', color: '#f43f5e' },
  { id: 'white', label: '白色', color: '#f7f7f8' },
];

export const DEFAULT_PREFERENCES: ProfilePreferences = {
  displayName: null,
  avatarDataUrl: null,
  appBackground: DEFAULT_APP_BACKGROUND,
  bubbleOwn: DEFAULT_BUBBLE_OWN,
  bubbleReceived: DEFAULT_BUBBLE_RECEIVED,
};

const KEY_PREFIX = 'botchat.profile.v1.';

/** 每个账号独立的偏好存储键。 */
export function preferencesStorageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

function colorField(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function sanitize(raw: unknown): ProfilePreferences {
  if (raw === null || typeof raw !== 'object') return { ...DEFAULT_PREFERENCES };
  const record = raw as Record<string, unknown>;
  return {
    displayName:
      typeof record.displayName === 'string' && record.displayName.trim().length > 0
        ? record.displayName
        : null,
    avatarDataUrl:
      typeof record.avatarDataUrl === 'string' && record.avatarDataUrl.length > 0
        ? record.avatarDataUrl
        : null,
    appBackground: colorField(record.appBackground, DEFAULT_APP_BACKGROUND),
    bubbleOwn: colorField(record.bubbleOwn, DEFAULT_BUBBLE_OWN),
    bubbleReceived: colorField(record.bubbleReceived, DEFAULT_BUBBLE_RECEIVED),
  };
}

function read(userId: string): ProfilePreferences {
  try {
    const raw = getPlatform().storage.get(preferencesStorageKey(userId));
    if (raw === null) return { ...DEFAULT_PREFERENCES };
    return sanitize(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function write(userId: string, prefs: ProfilePreferences): void {
  try {
    getPlatform().storage.set(preferencesStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // 存储不可用（隐私模式/配额）时忽略：偏好仅在本次会话生效
  }
}

interface ProfileState extends ProfilePreferences {
  userId: string | null;
  /** 切换账号时装载对应偏好；重复调用同一账号为 no-op。 */
  load(userId: string): void;
  /** 登出时清理内存态（不删除存储，便于下次登录复用）。 */
  clearUser(): void;
  setDisplayName(displayName: string): void;
  setAvatar(avatarDataUrl: string): void;
  setAppBackground(appBackground: string): void;
  setBubbleOwn(bubbleOwn: string): void;
  setBubbleReceived(bubbleReceived: string): void;
  /** 仅重置主题（应用背景 + 气泡背景），不影响头像/昵称。 */
  resetTheme(): void;
}

export const useProfileStore = create<ProfileState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  userId: null,
  load(userId) {
    if (get().userId === userId) return;
    set({ ...read(userId), userId });
  },
  clearUser() {
    set({ ...DEFAULT_PREFERENCES, userId: null });
  },
  setDisplayName(displayName) {
    const userId = get().userId;
    if (userId === null) return;
    const next = { displayName };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
  setAvatar(avatarDataUrl) {
    const userId = get().userId;
    if (userId === null) return;
    const next = { avatarDataUrl };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
  setAppBackground(appBackground) {
    const userId = get().userId;
    if (userId === null) return;
    const next = { appBackground };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
  setBubbleOwn(bubbleOwn) {
    const userId = get().userId;
    if (userId === null) return;
    const next = { bubbleOwn };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
  setBubbleReceived(bubbleReceived) {
    const userId = get().userId;
    if (userId === null) return;
    const next = { bubbleReceived };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
  resetTheme() {
    const userId = get().userId;
    if (userId === null) return;
    const next = {
      appBackground: DEFAULT_APP_BACKGROUND,
      bubbleOwn: DEFAULT_BUBBLE_OWN,
      bubbleReceived: DEFAULT_BUBBLE_RECEIVED,
    };
    write(userId, { ...toPreferences(get()), ...next });
    set(next);
  },
}));

function toPreferences(state: ProfileState): ProfilePreferences {
  return {
    displayName: state.displayName,
    avatarDataUrl: state.avatarDataUrl,
    appBackground: state.appBackground,
    bubbleOwn: state.bubbleOwn,
    bubbleReceived: state.bubbleReceived,
  };
}

/** 非 React 场景读取当前偏好（测试/工具用）。 */
export function currentProfilePreferences(): ProfilePreferences {
  return toPreferences(useProfileStore.getState());
}
