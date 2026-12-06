// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { extensionToFormat, validateImageFile } from './image';

describe('GIF 图片校验', () => {
  it('识别 .gif 扩展名', () => {
    expect(extensionToFormat('funny.gif')).toBe('gif');
    expect(extensionToFormat('photo.GIF')).toBe('gif');
  });

  it('通过 GIF 文件头与 MIME 校验', async () => {
    const bytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00]);
    const file = new File([bytes.buffer as ArrayBuffer], 'funny.gif', { type: 'image/gif' });

    const result = await validateImageFile(file);

    expect(result.format).toBe('gif');
    expect(result.mime).toBe('image/gif');
  });
});
