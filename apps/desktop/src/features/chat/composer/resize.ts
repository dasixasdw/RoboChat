/** 输入框高度调整的边界与纯函数。 */

export const COMPOSER_MIN_HEIGHT = 44;
export const COMPOSER_MAX_HEIGHT = 320;

/** 把拖动计算出的高度夹到合理区间。 */
export function clampResizeHeight(
  next: number,
  min: number = COMPOSER_MIN_HEIGHT,
  max: number = COMPOSER_MAX_HEIGHT,
): number {
  return Math.min(max, Math.max(min, next));
}

/** 由拖动起点/终点计算目标高度（向上拖为增大）。 */
export function resizeHeightFromDrag(startHeight: number, startY: number, currentY: number): number {
  return clampResizeHeight(startHeight + (startY - currentY));
}
