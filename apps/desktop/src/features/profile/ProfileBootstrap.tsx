import { useEffect } from 'react';

import { useAuthStore } from '../auth/store';
import { useProfileStore } from './preferences';
import { applyTheme } from './theme';

/**
 * 装配个人偏好：登录/切换账号时装载对应账号的偏好，登出时清空内存态；
 * 主题（应用背景 + 气泡背景）变化时写到根元素 CSS 变量。
 */
export function ProfileBootstrap() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const appBackground = useProfileStore((state) => state.appBackground);
  const bubbleOwn = useProfileStore((state) => state.bubbleOwn);
  const bubbleReceived = useProfileStore((state) => state.bubbleReceived);

  useEffect(() => {
    if (userId !== null) {
      useProfileStore.getState().load(userId);
    } else {
      useProfileStore.getState().clearUser();
    }
  }, [userId]);

  useEffect(() => {
    applyTheme({ appBackground, bubbleOwn, bubbleReceived });
  }, [appBackground, bubbleOwn, bubbleReceived]);

  return null;
}
