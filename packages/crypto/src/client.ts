/**
 * 客户端 E2EE 会话（算法可切换）。
 *
 * - 身份：持有多套 KEM 公钥包（可同时包含 ML-KEM 与 PolarLAC），一次上报/缓存；
 * - 发送：使用 `selectedAlgorithm`（可随时切换），信封 `alg` 携带算法，接收方按信封自动识别；
 * - 接收：不依赖当前选择，按信封 `alg` 解对应私钥；
 * - 切换：目标算法无本地密钥时可 `addAlgorithmKey()` 生成并返回更新后的公钥包（需重新上报服务端）。
 */

import { bytesToBase64 } from './bytes';
import {
  createKemIdentity,
  parsePublicKeyBundle,
  serializePublicKeyBundle,
  type KemIdentity,
} from './bundle';
import {
  algorithmForKem,
  decryptMessageText,
  encryptMessage,
  type CipherEnvelopeV2,
  type EncryptRecipient,
} from './envelope';
import { getKemProvider, listKemAlgorithms, type KemAlgorithmInfo } from './kem';

export interface E2eeClientOptions {
  /** 当前用户 ID（用于信封 keys 中的接收者标识）。 */
  selfId: string;
  /** 初始生成/持有的算法（默认：当前环境全部可用算法，含已注册的 PolarLAC）。 */
  algorithms?: string[];
  /** 恢复已有身份（持久化的公钥包 + 私钥）。 */
  identity?: KemIdentity;
}

const DEFAULT_ALGORITHM_ORDER = [
  'ml-kem-512',
  'ml-kem-768',
  'ml-kem-1024',
  'polar-lac-256',
  'x25519-ml-kem-1024',
] as const;

export class E2eeClient {
  readonly selfId: string;
  private identity: KemIdentity;
  private selectedAlgorithmId: string;

  private constructor(selfId: string, identity: KemIdentity, selectedAlgorithmId: string) {
    this.selfId = selfId;
    this.identity = identity;
    this.selectedAlgorithmId = selectedAlgorithmId;
  }

  /** 创建会话：默认给当前所有可用 KEM 生成密钥，方便后续切换算法。 */
  static async create(options: E2eeClientOptions): Promise<E2eeClient> {
    const selfId = options.selfId.trim();
    if (!selfId) throw new Error('selfId 不能为空');

    const requestedIds: string[] = [];
    const requested = options.algorithms ?? listKemAlgorithms()
      .filter((item) => item.available)
      .map((item) => item.id);
    for (const requestedId of requested) {
      const provider = getKemProvider(requestedId);
      if (!requestedIds.includes(provider.id)) requestedIds.push(provider.id);
    }
    if (requestedIds.length === 0) throw new Error('没有可用的 KEM 算法');

    let identity = options.identity;
    if (identity !== undefined) {
      const usable = requestedIds.filter(
        (id) => identity !== undefined && identity.secretKeys[id] !== undefined,
      );
      if (usable.length === 0) throw new Error('恢复的身份里缺少所选算法的私钥');
      const preferred =
        DEFAULT_ALGORITHM_ORDER.find((id) => usable.includes(id)) ?? usable[0]!;
      return new E2eeClient(selfId, identity, preferred);
    }

    identity = await createKemIdentity(requestedIds);
    const preferred =
      DEFAULT_ALGORITHM_ORDER.find((id) => requestedIds.includes(id)) ?? requestedIds[0]!;
    return new E2eeClient(selfId, identity, preferred);
  }

  /** 可直接作为 `PUT /me/public-key` 的字符串（包含全部已生成算法的公钥）。 */
  get publicKeyBundle(): string {
    return this.identity.publicKeyBundle;
  }

  /** 服务端上报时应使用的 algorithm 字段。 */
  get publicKeyAlgorithm(): string {
    return 'MULTI';
  }

  get algorithmId(): string {
    return this.selectedAlgorithmId;
  }

  get algorithmLabel(): string {
    return getKemProvider(this.selectedAlgorithmId).label;
  }

  /** 当前可切换的算法（必须有本地私钥才算 available）。 */
  get availableAlgorithms(): KemAlgorithmInfo[] {
    return listKemAlgorithms().map((info) => ({
      ...info,
      available: info.available && this.identity.secretKeys[info.id] !== undefined,
    }));
  }

  /** 切换发送算法；目标算法没有本地密钥时抛错（可先 addAlgorithmKey）。 */
  setAlgorithm(idOrLabel: string): string {
    const provider = getKemProvider(idOrLabel);
    if (this.identity.secretKeys[provider.id] === undefined) {
      throw new Error(`本地缺少 ${provider.label} 密钥，请先调用 addAlgorithmKey("${provider.id}")`);
    }
    this.selectedAlgorithmId = provider.id;
    return provider.label;
  }

  /** 生成/补齐目标算法密钥；返回 publicKeyBundle 是否发生变化（变化后需重新上报服务端）。 */
  async addAlgorithmKey(idOrLabel: string): Promise<boolean> {
    const provider = getKemProvider(idOrLabel);
    if (this.identity.secretKeys[provider.id] !== undefined) return false;
    const pair = await provider.generate();
    const publicKeys = parsePublicKeyBundle(this.identity.publicKeyBundle);
    publicKeys[provider.id] = pair.publicKey;
    this.identity = {
      publicKeyBundle: serializePublicKeyBundle(publicKeys),
      secretKeys: {
        ...this.identity.secretKeys,
        [provider.id]: bytesToBase64(pair.secretKey),
      },
    };
    return true;
  }

  /** 导出身份（调用方负责持久化/安全存储私钥）。 */
  exportIdentity(): KemIdentity {
    return {
      publicKeyBundle: this.identity.publicKeyBundle,
      secretKeys: { ...this.identity.secretKeys },
    };
  }

  /**
   * 加密消息。默认使用当前选中算法；可传入 `algorithmId` 强制指定某算法（例如 Bot 会话
   * 需要 ML-KEM-768/1024）。默认把当前用户也加入接收者，保证发送方能解自己的历史消息。
   * 若某接收者公钥包中没有目标算法的公钥，会抛错（需对方先上报对应算法公钥）。
   */
  async encrypt(
    plaintext: string,
    recipients: EncryptRecipient[],
    algorithmId?: string,
  ): Promise<CipherEnvelopeV2> {
    const provider = getKemProvider(algorithmId ?? this.selectedAlgorithmId);
    const list = [...recipients];
    if (!list.some((recipient) => recipient.userId === this.selfId)) {
      list.push({ userId: this.selfId, publicKeyBundle: this.identity.publicKeyBundle });
    }
    return encryptMessage({
      plaintext,
      recipients: list,
      algorithm: algorithmForKem(provider),
    });
  }

  /** 解密消息：按信封 alg 自动选择对应私钥（不依赖当前选中算法）。 */
  async decrypt(envelope: CipherEnvelopeV2): Promise<string> {
    return decryptMessageText({
      envelope,
      selfId: this.selfId,
      secretKeys: this.identity.secretKeys,
    });
  }
}
