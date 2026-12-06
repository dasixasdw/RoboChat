/** 可插拔 KEM：内置 ML-KEM（FIPS 203，@noble/post-quantum）；PolarLAC 通过 WASM 模块注册。 */

import { x25519 } from '@noble/curves/ed25519.js';
import { ml_kem1024, ml_kem512, ml_kem768 } from '@noble/post-quantum/ml-kem.js';

import { base64ToBytes, bytesToBase64, utf8 } from './bytes';
import { hkdfSha256 } from './hkdf';

export interface KemKeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export interface KemEncapsulation {
  cipherText: Uint8Array;
  sharedSecret: Uint8Array;
}

export interface KemProvider {
  /** 稳定的算法 ID，例如 ml-kem-768 / polar-lac-256。 */
  readonly id: string;
  /** 协议/信封里的算法标签，例如 ML-KEM-768 / POLARLAC-256。 */
  readonly label: string;
  generate(): Promise<KemKeyPair>;
  encapsulate(publicKey: Uint8Array): Promise<KemEncapsulation>;
  decapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Promise<Uint8Array>;
}

export class KemUnavailableError extends Error {
  readonly code = 'KEM_UNAVAILABLE';

  constructor(message: string) {
    super(message);
    this.name = 'KemUnavailableError';
  }
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

const registry = new Map<string, KemProvider>();

function register(provider: KemProvider): KemProvider {
  registry.set(normalize(provider.id), provider);
  registry.set(normalize(provider.label), provider);
  return provider;
}

type NobleKem = typeof ml_kem768;

function wrapNoble(id: string, label: string, kem: NobleKem): KemProvider {
  return register({
    id,
    label,
    async generate() {
      const pair = kem.keygen();
      return {
        publicKey: new Uint8Array(pair.publicKey),
        secretKey: new Uint8Array(pair.secretKey),
      };
    },
    async encapsulate(publicKey: Uint8Array) {
      const payload = kem.encapsulate(publicKey);
      return {
        cipherText: new Uint8Array(payload.cipherText),
        sharedSecret: new Uint8Array(payload.sharedSecret),
      };
    },
    async decapsulate(cipherText: Uint8Array, secretKey: Uint8Array) {
      return new Uint8Array(kem.decapsulate(cipherText, secretKey));
    },
  });
}

const HYBRID_ID = 'x25519-ml-kem-1024';
const HYBRID_LABEL = 'X25519+ML-KEM-1024';
const HYBRID_CONTEXT = 'botchat/hybrid-kem/v1';

function hybridJson(value: object): Uint8Array {
  return utf8(JSON.stringify(value));
}

function parseHybridJson(bytes: Uint8Array): Record<string, string> {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('混合 KEM 密钥格式无效');
  }
  return parsed as Record<string, string>;
}

async function combineHybridSecret(x25519Secret: Uint8Array, mlKemSecret: Uint8Array): Promise<Uint8Array> {
  const combined = new Uint8Array(x25519Secret.length + mlKemSecret.length);
  combined.set(x25519Secret, 0);
  combined.set(mlKemSecret, x25519Secret.length);
  try {
    // 任一 KEM 安全则整体安全；用域分离 HKDF 把两段共享秘密压成 32B KEK 种子。
    return await hkdfSha256(combined, utf8(HYBRID_CONTEXT), utf8(HYBRID_LABEL), 32);
  } finally {
    combined.fill(0);
  }
}

register({
  id: HYBRID_ID,
  label: HYBRID_LABEL,
  async generate() {
    const ml = ml_kem1024.keygen();
    const x = x25519.keygen();
    return {
      publicKey: hybridJson({ x: bytesToBase64(x.publicKey), m: bytesToBase64(ml.publicKey) }),
      secretKey: hybridJson({ x: bytesToBase64(x.secretKey), m: bytesToBase64(ml.secretKey) }),
    };
  },
  async encapsulate(publicKey: Uint8Array) {
    const pub = parseHybridJson(publicKey);
    const ephemeral = x25519.keygen();
    const xSecret = x25519.getSharedSecret(ephemeral.secretKey, base64ToBytes(pub.x ?? ''));
    const ml = ml_kem1024.encapsulate(base64ToBytes(pub.m ?? ''));
    const sharedSecret = await combineHybridSecret(xSecret, new Uint8Array(ml.sharedSecret));
    xSecret.fill(0);
    return {
      cipherText: hybridJson({ x: bytesToBase64(ephemeral.publicKey), m: bytesToBase64(ml.cipherText) }),
      sharedSecret,
    };
  },
  async decapsulate(cipherText: Uint8Array, secretKey: Uint8Array) {
    const ct = parseHybridJson(cipherText);
    const sk = parseHybridJson(secretKey);
    const xSecret = x25519.getSharedSecret(base64ToBytes(sk.x ?? ''), base64ToBytes(ct.x ?? ''));
    const mlSecret = new Uint8Array(
      ml_kem1024.decapsulate(base64ToBytes(ct.m ?? ''), base64ToBytes(sk.m ?? '')),
    );
    const sharedSecret = await combineHybridSecret(xSecret, mlSecret);
    xSecret.fill(0);
    mlSecret.fill(0);
    return sharedSecret;
  },
});

wrapNoble('ml-kem-512', 'ML-KEM-512', ml_kem512);
wrapNoble('ml-kem-768', 'ML-KEM-768', ml_kem768);
wrapNoble('ml-kem-1024', 'ML-KEM-1024', ml_kem1024);

/**
 * PolarLAC 的 WASM/原生模块接口。
 *
 * 由于 PQCP/openHiTLS 目前只能在 Linux/WSL 构建，桌面端（Windows WebView2）默认不可用；
 * 后续可把 PolarLAC 编译为 WASM（或 Tauri 原生插件）后通过 `registerPolarLacProvider` 接入。
 * 参考实现：https://github.com/openHiTLS 的 PQCP（实验性，未审计）。
 */
export interface PolarLacWasmModule {
  /** 例如 POLARLAC-256 / POLARLAC-128 / POLARLAC-LIGHT。 */
  readonly label: string;
  generate(): KemKeyPair;
  encapsulate(publicKey: Uint8Array): KemEncapsulation;
  decapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Uint8Array;
}

/** 注册一个 PolarLAC WASM/原生后端；未注册时算法列表里会显示为不可用。 */
export function registerPolarLacProvider(module: PolarLacWasmModule): KemProvider {
  const label = module.label.trim().toUpperCase();
  if (!/^POLARLAC-(LIGHT|128|256)$/.test(label)) {
    throw new Error(`未知 PolarLAC 参数集：${module.label}`);
  }
  const id = label.toLowerCase().replace(/^polarlac-/, 'polar-lac-');
  return register({
    id,
    label,
    async generate() {
      const pair = module.generate();
      return { publicKey: new Uint8Array(pair.publicKey), secretKey: new Uint8Array(pair.secretKey) };
    },
    async encapsulate(publicKey: Uint8Array) {
      const payload = module.encapsulate(publicKey);
      return {
        cipherText: new Uint8Array(payload.cipherText),
        sharedSecret: new Uint8Array(payload.sharedSecret),
      };
    },
    async decapsulate(cipherText: Uint8Array, secretKey: Uint8Array) {
      return new Uint8Array(module.decapsulate(cipherText, secretKey));
    },
  });
}

/** 按 id 或 label 获取 KEM；PolarLAC 未注册时抛出可诊断错误。 */
export function getKemProvider(idOrLabel: string): KemProvider {
  const provider = registry.get(normalize(idOrLabel));
  if (provider !== undefined) return provider;
  if (normalize(idOrLabel).startsWith('polarlac')) {
    throw new KemUnavailableError(
      `PolarLAC 需要先注册 WASM/原生模块（registerPolarLacProvider）。` +
        `当前环境默认只内置 ML-KEM-512/768/1024。`,
    );
  }
  throw new KemUnavailableError(`不支持的 KEM 算法：${idOrLabel}`);
}

export interface KemAlgorithmInfo {
  id: string;
  label: string;
  available: boolean;
}

/** 列出内置/已注册算法（用于设置页算法选择）。 */
export function listKemAlgorithms(): KemAlgorithmInfo[] {
  const seen = new Map<string, KemAlgorithmInfo>();
  for (const provider of registry.values()) {
    if (!seen.has(provider.id)) {
      seen.set(provider.id, { id: provider.id, label: provider.label, available: true });
    }
  }
  for (const label of ['POLARLAC-256', 'POLARLAC-128', 'POLARLAC-LIGHT']) {
    const id = label.toLowerCase().replace(/^polarlac-/, 'polar-lac-');
    if (!seen.has(id)) seen.set(id, { id, label, available: false });
  }
  return [...seen.values()];
}

/** 测试/诊断：把 KEM 密钥对里的公钥转成 base64。 */
export function publicKeyToBase64(pair: KemKeyPair): string {
  return bytesToBase64(pair.publicKey);
}
