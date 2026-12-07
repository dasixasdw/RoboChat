// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { alignImageFilename, extensionToFormat, validateImageFile } from './image';

describe('图片校验与格式自动对齐', () => {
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
    expect(result.filename).toBe('funny.gif');
  });

  it('扩展名或 MIME 与真实文件头不一致时（如 WebP/PNG 存为 .jpg），自动按真实文件头修正而不是拒绝', async () => {
    // 真实内容为 PNG，但文件名为 photo.jpg 且 MIME 为 image/jpeg
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const misnamedPng = new File([pngBytes.buffer as ArrayBuffer], 'photo.jpg', {
      type: 'image/jpeg',
    });

    const pngResult = await validateImageFile(misnamedPng);
    expect(pngResult.format).toBe('png');
    expect(pngResult.mime).toBe('image/png');
    expect(pngResult.filename).toBe('photo.png');

    // 真实内容为 WebP，但文件名为 cover.png
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const misnamedWebp = new File([webpBytes.buffer as ArrayBuffer], 'cover.png', {
      type: 'image/png',
    });

    const webpResult = await validateImageFile(misnamedWebp);
    expect(webpResult.format).toBe('webp');
    expect(webpResult.mime).toBe('image/webp');
    expect(webpResult.filename).toBe('cover.webp');
  });

  it('伪装成图片扩展名的非图片内容仍会被文件头校验拦截', async () => {
    const fake = new File(['<html>not an image</html>'], 'evil.png', { type: 'image/png' });
    await expect(validateImageFile(fake)).rejects.toThrow(/文件头校验未通过/);
  });

  it('alignImageFilename 保留合法同义扩展名 .jpeg 并修正不一致或缺失扩展名', () => {
    expect(alignImageFilename('pic.jpeg', 'jpg')).toBe('pic.jpeg');
    expect(alignImageFilename('pic.jpg', 'png')).toBe('pic.png');
    expect(alignImageFilename('clipboard', 'webp')).toBe('clipboard.webp');
  });
});
