// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import {
  alignImageFilename,
  extensionToFormat,
  parseImageDimensionsFromBytes,
  readImageDimensions,
  validateImageFile,
} from './image';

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

  it('纯二进制头解析 PNG / GIF / JPEG / WebP 尺寸，不依赖 DOM Image 解码', async () => {
    // PNG 640x480
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 640, false);
    new DataView(png.buffer).setUint32(20, 480, false);
    expect(parseImageDimensionsFromBytes(png)).toEqual({ width: 640, height: 480 });
    expect(await readImageDimensions(new Blob([png], { type: 'image/png' }), png)).toEqual({
      width: 640,
      height: 480,
    });

    // GIF 320x240
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]);
    expect(parseImageDimensionsFromBytes(gif)).toEqual({ width: 320, height: 240 });

    // JPEG SOF0 1920x1080 (with APP0 before SOF0)
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0x38, 0x07, 0x80, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ]);
    expect(parseImageDimensionsFromBytes(jpeg)).toEqual({ width: 1920, height: 1080 });

    // WebP VP8X 1280x720 (width-1=1279=0x04ff, height-1=719=0x02cf)
    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    webp[24] = 0xff;
    webp[25] = 0x04;
    webp[26] = 0x00;
    webp[27] = 0xcf;
    webp[28] = 0x02;
    webp[29] = 0x00;
    expect(parseImageDimensionsFromBytes(webp)).toEqual({ width: 1280, height: 720 });
  });
});
