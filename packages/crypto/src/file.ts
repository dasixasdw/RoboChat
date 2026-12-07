/**
 * 文件传输的客户端加密（M3-FILES）。
 *
 * 约定：
 * - 每个文件生成一次性 32 字节随机密钥 + 12 字节 IV，AES-256-GCM 加密；
 * - AAD 绑定文件名（`botchat.file.v1:<name>`），防止服务端把密文换成另一个名字；
 * - 服务端只见密文与密文 sha256，密钥只出现在分享地址的 `#k=` 片段里
 *   （URL 片段不会发往服务端），因此服务端在密码学上无法读取文件内容。
 */

import { aesGcmDecrypt, aesGcmEncrypt } from './aes';
import { randomBytes, utf8 } from './bytes';
import { hkdfSha256 } from './hkdf';

/** 文件密钥长度（AES-256）。 */
export const FILE_KEY_BYTES = 32;
/** GCM IV 长度。 */
export const FILE_IV_BYTES = 12;

export interface EncryptedFile {
  /** 密文（ciphertext || tag）。 */
  ciphertext: Uint8Array;
  /** 一次性文件密钥；只放分享地址片段 / 本地密钥环。 */
  key: Uint8Array;
  iv: Uint8Array;
  /** 密文 sha256（hex），用于服务端内容寻址与下载完整性校验。 */
  sha256: string;
}

export interface FileCryptoOptions {
  /** 原始文件名（参与 AAD，下载时必须一致）。 */
  name: string;
  /**
   * 启用确定性内容寻址加密（Convergent Encryption）：
   * 同一份明文 + 同一文件名派生相同密钥与 IV，产生相同密文与 sha256，
   * 使服务端按密文 sha256 精准去重，相同文件只保留同一份物理缓存。
   */
  deterministic?: boolean;
}

/** 文件 AAD：把密文与文件名绑定。 */
export function fileAad(name: string): Uint8Array {
  return utf8(`botchat.file.v1:${name}`);
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** 计算 sha256（hex）。 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(data));
  return toHex(new Uint8Array(digest));
}

const CONVERGENT_KEY_SALT = utf8('robochat.file.convergent.key.v1');
const CONVERGENT_IV_SALT = utf8('robochat.file.convergent.iv.v1');

/** 加密文件字节：返回密文、密钥、IV 与密文摘要。 */
export async function encryptFile(
  plaintext: Uint8Array,
  options: FileCryptoOptions,
): Promise<EncryptedFile> {
  const aad = fileAad(options.name);
  let key: Uint8Array;
  let iv: Uint8Array;
  if (options.deterministic === true) {
    const contentDigest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(plaintext)),
    );
    key = await hkdfSha256(contentDigest, CONVERGENT_KEY_SALT, aad, FILE_KEY_BYTES);
    iv = await hkdfSha256(contentDigest, CONVERGENT_IV_SALT, aad, FILE_IV_BYTES);
  } else {
    key = randomBytes(FILE_KEY_BYTES);
    iv = randomBytes(FILE_IV_BYTES);
  }
  const ciphertext = await aesGcmEncrypt(key, plaintext, {
    iv,
    additionalData: aad,
  });
  return { ciphertext, key, iv, sha256: await sha256Hex(ciphertext) };
}

/** 解密文件字节；认证失败（被篡改 / 文件名被换）会抛错。 */
export async function decryptFile(
  ciphertext: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array,
  options: FileCryptoOptions,
): Promise<Uint8Array> {
  return aesGcmDecrypt(key, ciphertext, { iv, additionalData: fileAad(options.name) });
}
