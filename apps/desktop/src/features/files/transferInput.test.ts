// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import {
  extractFilesFromDataTransfer,
  hasFileTransfer,
  isSupportedChatImage,
  normalizeTransferFile,
} from './transferInput';

describe('transferInput', () => {
  it('剪贴板无名截图与 blob 命名会自动补齐标准图片扩展名', () => {
    const fixedNow = new Date(2026, 11, 7, 13, 5, 9);
    const unnamedPng = new File([new Uint8Array([1, 2, 3])], '', { type: 'image/png' });
    const blobWebp = new File([new Uint8Array([4, 5, 6])], 'blob', { type: 'image/webp' });
    const normalJpg = new File([new Uint8Array([7, 8, 9])], 'photo.jpg', { type: 'image/jpeg' });

    const r1 = normalizeTransferFile(unnamedPng, 0, fixedNow);
    const r2 = normalizeTransferFile(blobWebp, 1, fixedNow);
    const r3 = normalizeTransferFile(normalJpg, 2, fixedNow);

    expect(r1.name).toBe('pasted-image-20261207-130509.png');
    expect(r1.type).toBe('image/png');
    expect(r2.name).toBe('pasted-image-20261207-130509-2.webp');
    expect(r3).toBe(normalJpg);
  });

  it('仅 JPG/PNG/GIF/WebP 走内联图片链路，SVG/BMP 与普通文档走文件链路', () => {
    expect(isSupportedChatImage(new File(['x'], 'a.png', { type: 'image/png' }))).toBe(true);
    expect(isSupportedChatImage(new File(['x'], 'a.webp', { type: '' }))).toBe(true);
    expect(isSupportedChatImage(new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' }))).toBe(
      false,
    );
    expect(isSupportedChatImage(new File(['bm'], 'raw.bmp', { type: 'image/bmp' }))).toBe(false);
    expect(isSupportedChatImage(new File(['pdf'], 'doc.pdf', { type: 'application/pdf' }))).toBe(
      false,
    );
  });

  it('优先从 DataTransfer.items 提取粘贴的截图与文件，空 items 时回退 files', () => {
    const fixedNow = new Date(2026, 11, 7, 13, 6, 0);
    const shot = new File([new Uint8Array([1])], '', { type: 'image/png' });
    const pdf = new File([new Uint8Array([2])], 'spec.pdf', { type: 'application/pdf' });

    const fromItems = extractFilesFromDataTransfer(
      {
        types: ['Files'],
        items: [
          { kind: 'string', getAsFile: () => null },
          { kind: 'file', getAsFile: () => shot },
          { kind: 'file', getAsFile: () => pdf },
        ],
        files: [],
      } as unknown as DataTransfer,
      fixedNow,
    );

    expect(fromItems).toHaveLength(2);
    expect(fromItems[0]?.name).toBe('pasted-image-20261207-130600.png');
    expect(fromItems[1]?.name).toBe('spec.pdf');

    const fromFiles = extractFilesFromDataTransfer(
      {
        types: ['Files'],
        items: [],
        files: [pdf],
      } as unknown as DataTransfer,
      fixedNow,
    );
    expect(fromFiles.map((f) => f.name)).toEqual(['spec.pdf']);
  });

  it('hasFileTransfer 正确识别拖拽与纯文本', () => {
    expect(hasFileTransfer({ types: ['Files'] } as unknown as DataTransfer)).toBe(true);
    expect(
      hasFileTransfer({
        types: ['text/plain'],
        items: [{ kind: 'string' }],
        files: [],
      } as unknown as DataTransfer),
    ).toBe(false);
    expect(hasFileTransfer(null)).toBe(false);
  });
});
