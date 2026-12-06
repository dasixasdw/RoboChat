// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_APP_BACKGROUND,
  DEFAULT_BUBBLE_OWN,
  DEFAULT_BUBBLE_RECEIVED,
  DEFAULT_PREFERENCES,
  preferencesStorageKey,
  useProfileStore,
} from './preferences';

beforeEach(() => {
  localStorage.clear();
  useProfileStore.setState({ ...DEFAULT_PREFERENCES, userId: null });
});

describe('preferencesStorageKey', () => {
  it('不同账号使用不同的存储键', () => {
    expect(preferencesStorageKey('u1')).not.toBe(preferencesStorageKey('u2'));
  });
});

describe('useProfileStore', () => {
  it('无存储时装载默认偏好', () => {
    useProfileStore.getState().load('u1');
    expect(useProfileStore.getState().appBackground).toBe(DEFAULT_APP_BACKGROUND);
    expect(useProfileStore.getState().bubbleOwn).toBe(DEFAULT_BUBBLE_OWN);
    expect(useProfileStore.getState().bubbleReceived).toBe(DEFAULT_BUBBLE_RECEIVED);
  });

  it('修改应用背景后持久化，且不同账号相互隔离', () => {
    useProfileStore.getState().load('u1');
    useProfileStore.getState().setAppBackground('#ffffff');

    useProfileStore.getState().load('u2');
    expect(useProfileStore.getState().appBackground).toBe(DEFAULT_APP_BACKGROUND);

    useProfileStore.getState().load('u1');
    expect(useProfileStore.getState().appBackground).toBe('#ffffff');
  });

  it('resetTheme 只重置主题，保留头像与昵称', () => {
    useProfileStore.getState().load('u1');
    useProfileStore.getState().setDisplayName('Alice');
    useProfileStore.getState().setAvatar('data:image/png;base64,abc');
    useProfileStore.getState().setAppBackground('#ffffff');
    useProfileStore.getState().setBubbleOwn('#000000');
    useProfileStore.getState().setBubbleReceived('#111111');

    useProfileStore.getState().resetTheme();

    const state = useProfileStore.getState();
    expect(state.appBackground).toBe(DEFAULT_APP_BACKGROUND);
    expect(state.bubbleOwn).toBe(DEFAULT_BUBBLE_OWN);
    expect(state.bubbleReceived).toBe(DEFAULT_BUBBLE_RECEIVED);
    expect(state.displayName).toBe('Alice');
    expect(state.avatarDataUrl).toBe('data:image/png;base64,abc');
  });

  it('clearUser 清空内存态但不删除持久化数据', () => {
    useProfileStore.getState().load('u1');
    useProfileStore.getState().setAppBackground('#ffffff');

    useProfileStore.getState().clearUser();
    expect(useProfileStore.getState().appBackground).toBe(DEFAULT_APP_BACKGROUND);

    useProfileStore.getState().load('u1');
    expect(useProfileStore.getState().appBackground).toBe('#ffffff');
  });

  it('存储内容损坏时回退默认', () => {
    localStorage.setItem(preferencesStorageKey('u1'), 'not-json');
    useProfileStore.getState().load('u1');
    expect(useProfileStore.getState().appBackground).toBe(DEFAULT_APP_BACKGROUND);
  });
});
