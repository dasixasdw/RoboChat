import { describe, expect, it } from 'vitest';

import {
  COMPOSER_MAX_HEIGHT,
  COMPOSER_MIN_HEIGHT,
  clampResizeHeight,
  resizeHeightFromDrag,
} from './resize';

describe('clampResizeHeight', () => {
  it('夹到最小值与最大值之间', () => {
    expect(clampResizeHeight(0)).toBe(COMPOSER_MIN_HEIGHT);
    expect(clampResizeHeight(100)).toBe(100);
    expect(clampResizeHeight(9999)).toBe(COMPOSER_MAX_HEIGHT);
  });
});

describe('resizeHeightFromDrag', () => {
  it('向上拖动增大高度，向下拖动减小高度', () => {
    expect(resizeHeightFromDrag(44, 100, 60)).toBe(84);
    expect(resizeHeightFromDrag(44, 100, 140)).toBe(COMPOSER_MIN_HEIGHT);
  });
});
