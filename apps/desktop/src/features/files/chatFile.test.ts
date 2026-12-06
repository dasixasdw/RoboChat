// @vitest-environment jsdom
import { base64ToBytes } from '@robochat/crypto';
import { describe, expect, it, vi } from 'vitest';

import {
  downloadAndDecryptChatFile,
  formatFileSize,
  parseImagePayload,
  parseFilePayload,
  payloadToMeta,
  uploadEncryptedFileForChat,
} from './chatFile';

const FILE_CONTENT = new TextEncoder().encode('这是一个测试文件的内容');

function makeFile(name = '报告.pdf', type = 'application/pdf'): File {
  return new File([FILE_CONTENT], name, { type });
}

describe('会话内文件加密上传（M3-FILES-CHAT-8）', () => {
  it('上传的是密文，且带 conversation_id 与密文 sha256', async () => {
    const uploadFile = vi.fn().mockResolvedValue({
      file: {
        id: 'file-1',
        owner_id: 'u1',
        filename: '报告.pdf',
        content_type: 'application/pdf',
        size: 32,
        ciphertext_sha256: 'x',
        created_at: '2026-01-01T00:00:00Z',
        conversation_id: 'c1',
        message_id: null,
      },
      share_token: 'token',
      cached: false,
    });

    const result = await uploadEncryptedFileForChat(makeFile(), 'c1', { uploadFile });

    expect(uploadFile).toHaveBeenCalledTimes(1);
    const input = (uploadFile.mock.calls[0] as unknown as [{
      conversationId?: string;
      filename: string;
      sha256: string;
      data: Uint8Array;
    }])[0];
    expect(input.conversationId).toBe('c1');
    expect(input.filename).toBe('报告.pdf');
    expect(input.sha256).toMatch(/^[0-9a-f]{64}$/);

    // 上传的字节是密文，不是明文
    const uploaded = input.data as Uint8Array;
    expect(uploaded.length).toBeGreaterThan(0);
    expect(new TextDecoder().decode(uploaded)).not.toContain('这是一个测试文件的内容');

    // 信封载荷带有文件元数据与「base64 文件密钥」
    const payload = JSON.parse(result.envelopeText) as Record<string, unknown>;
    expect(payload.t).toBe('botchat.file.v1');
    expect(payload.fileId).toBe('file-1');
    expect(payload.name).toBe('报告.pdf');
    expect(payload.size).toBe(FILE_CONTENT.length);
    expect(base64ToBytes(payload.k as string).length).toBe(32);
    expect(base64ToBytes(payload.iv as string).length).toBe(12);
    expect(result.payload.sha256).toBe(input.sha256);
  });
});

describe('图片载荷解析', () => {
  it('带宽高与格式的载荷可解析为图片元数据', () => {
    const text = JSON.stringify({
      t: 'botchat.image.v1',
      fileId: 'f2',
      name: 'pic.png',
      size: 10,
      mime: 'image/png',
      k: 'a2V5',
      iv: 'aXY=',
      sha256: 'abc',
      width: 640,
      height: 480,
      format: 'png',
    });
    const image = parseImagePayload(text);
    expect(image).not.toBeNull();
    expect(image?.width).toBe(640);
    expect(image?.height).toBe(480);
    expect(image?.format).toBe('png');
  });
});

describe('文件载荷解析', () => {
  it('合法载荷可往返解析；普通文本返回 null', () => {
    const text = JSON.stringify({
      t: 'botchat.file.v1',
      fileId: 'f1',
      name: 'a.txt',
      size: 3,
      mime: 'text/plain',
      k: 'a2V5',
      iv: 'aXY=',
      sha256: 'abc',
    });
    const payload = parseFilePayload(text);
    expect(payload).not.toBeNull();
    expect(payload?.fileId).toBe('f1');
    const meta = payloadToMeta(payload!);
    expect(meta.keyB64).toBe('a2V5');
    expect(meta.name).toBe('a.txt');

    expect(parseFilePayload('你好')).toBeNull();
    expect(parseFilePayload('{"t":"other"}')).toBeNull();
    expect(parseFilePayload('{"t":"botchat.file.v1"}')).toBeNull();
  });
});

describe('文件下载与解密（M3-FILES-CHAT-9）', () => {
  it('密文 + 文件密钥可还原明文；sha 不匹配时报错', async () => {
    // 先走一遍加密上传，拿到密文与载荷
    let ciphertext: Uint8Array = new Uint8Array();
    let serverSha = '';
    const uploadFile = vi.fn().mockImplementation(
      (input: { data: Uint8Array; sha256: string; filename?: string }) => {
      ciphertext = input.data;
      serverSha = input.sha256;
      return Promise.resolve({
        file: {
          id: 'file-9',
          owner_id: 'u1',
          filename: input.filename ?? 'a.bin',
          content_type: 'application/octet-stream',
          size: input.data.length,
          ciphertext_sha256: input.sha256,
          created_at: '2026-01-01T00:00:00Z',
          conversation_id: 'c1',
          message_id: null,
        },
        share_token: 't',
        cached: false,
      });
      },
    );
    const result = await uploadEncryptedFileForChat(makeFile('a.bin', 'application/octet-stream'), 'c1', {
      uploadFile,
    });
    const meta = payloadToMeta(result.payload);

    const okDownload = vi.fn().mockResolvedValue({ data: ciphertext, sha256: serverSha, filename: 'a.bin' });
    const bytes = await downloadAndDecryptChatFile(meta, { downloadFile: okDownload });
    expect(new TextDecoder().decode(bytes)).toBe('这是一个测试文件的内容');

    const corrupted = vi.fn().mockResolvedValue({ data: ciphertext, sha256: 'deadbeef', filename: 'a.bin' });
    await expect(downloadAndDecryptChatFile(meta, { downloadFile: corrupted })).rejects.toThrow(/校验失败/);
  });
});

describe('体积格式化', () => {
  it('按 B/KB/MB 展示', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
