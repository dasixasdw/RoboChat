import { describe, expect, it } from 'vitest';

import { base64UrlToBytes, bytesToBase64Url, utf8 } from './bytes';
import { decryptFile, encryptFile, fileAad, sha256Hex } from './file';

describe('文件加密（AES-256-GCM）', () => {
  it('中文文件名 + 二进制内容可往返解密', async () => {
    const plaintext = new Uint8Array([0, 1, 2, 250, 251, 252]);
    const encrypted = await encryptFile(plaintext, { name: '季度报告.pdf' });

    expect(encrypted.key).toHaveLength(32);
    expect(encrypted.iv).toHaveLength(12);
    expect(encrypted.ciphertext).not.toEqual(plaintext);
    expect(encrypted.sha256).toBe(await sha256Hex(encrypted.ciphertext));

    const decrypted = await decryptFile(encrypted.ciphertext, encrypted.key, encrypted.iv, {
      name: '季度报告.pdf',
    });
    expect(Array.from(decrypted)).toEqual(Array.from(plaintext));
  });

  it('文件名参与 AAD：改名解密会失败', async () => {
    const encrypted = await encryptFile(utf8('hello'), { name: 'a.txt' });
    await expect(
      decryptFile(encrypted.ciphertext, encrypted.key, encrypted.iv, { name: 'b.txt' }),
    ).rejects.toThrow();
  });

  it('密文被篡改 / 换密钥 / 换 IV 都会失败', async () => {
    const encrypted = await encryptFile(utf8('secret payload'), { name: 'x.bin' });
    const tampered = new Uint8Array(encrypted.ciphertext);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;

    await expect(
      decryptFile(tampered, encrypted.key, encrypted.iv, { name: 'x.bin' }),
    ).rejects.toThrow();
    await expect(
      decryptFile(encrypted.ciphertext, new Uint8Array(32).fill(7), encrypted.iv, {
        name: 'x.bin',
      }),
    ).rejects.toThrow();
    await expect(
      decryptFile(encrypted.ciphertext, encrypted.key, new Uint8Array(12).fill(1), {
        name: 'x.bin',
      }),
    ).rejects.toThrow();
  });

  it('每次加密使用独立密钥与 IV', async () => {
    const first = await encryptFile(utf8('same'), { name: 'same.txt' });
    const second = await encryptFile(utf8('same'), { name: 'same.txt' });
    expect(Array.from(first.key)).not.toEqual(Array.from(second.key));
    expect(Array.from(first.iv)).not.toEqual(Array.from(second.iv));
    expect(first.sha256).not.toBe(second.sha256);
  });

  it('启用 deterministic 时相同文件与文件名产生一致密文与 sha256，内容变更则密钥与密文完全不同', async () => {
    const first = await encryptFile(utf8('same-content'), {
      name: 'doc.pdf',
      deterministic: true,
    });
    const second = await encryptFile(utf8('same-content'), {
      name: 'doc.pdf',
      deterministic: true,
    });
    const modified = await encryptFile(utf8('same-content!'), {
      name: 'doc.pdf',
      deterministic: true,
    });

    expect(first.sha256).toBe(second.sha256);
    expect(Array.from(first.ciphertext)).toEqual(Array.from(second.ciphertext));
    expect(first.sha256).not.toBe(modified.sha256);
    expect(Array.from(first.key)).not.toEqual(Array.from(modified.key));

    const decrypted = await decryptFile(first.ciphertext, first.key, first.iv, {
      name: 'doc.pdf',
    });
    expect(new TextDecoder().decode(decrypted)).toBe('same-content');
  });

  it('AAD 前缀固定且包含文件名', () => {
    expect(new TextDecoder().decode(fileAad('a.txt'))).toBe('botchat.file.v1:a.txt');
  });
});

describe('Base64URL（分享地址片段）', () => {
  it('往返一致且不含 +/=', () => {
    const bytes = new Uint8Array(64);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 37) % 256;

    const encoded = bytesToBase64Url(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlToBytes(encoded))).toEqual(Array.from(bytes));
  });
});
