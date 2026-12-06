import { E2eeClient, type KemIdentity } from '@robochat/crypto';
import { create } from 'zustand';

import { apiClient } from '../auth/api';
import type { AlgorithmOption } from '../settings/AlgorithmSettings';
import { initPolarLac } from './algorithmInit';
import { loadIdentity, saveIdentity } from './storage';

/** 初始化时生成的 ML-KEM 算法（保持默认第一个为 ml-kem-512）。 */
const ML_KEM_ALGORITHMS = ['ml-kem-512', 'ml-kem-768', 'ml-kem-1024'];
const POLAR_LAC_ALGORITHMS = ['polar-lac-256', 'polar-lac-128', 'polar-lac-light'];
const HYBRID_ALGORITHMS = ['x25519-ml-kem-1024'];

export type E2eeStatus = 'uninitialized' | 'initializing' | 'initialized' | 'error';

interface E2eeState {
  status: E2eeStatus;
  /** 当前 E2EE 状态所属的 userId。 */
  userId: string | null;
  currentAlgorithmId: string | null;
  algorithms: AlgorithmOption[];
  /** 服务端是否已同步当前公钥包（与本地初始化失败区分）。 */
  publicKeySynced: boolean;
  /** 最近一次错误（不含私钥/identity/token 等敏感内容）。 */
  error: string | null;
}

export const useE2eeStore = create<E2eeState>(() => ({
  status: 'uninitialized',
  userId: null,
  currentAlgorithmId: null,
  algorithms: [],
  publicKeySynced: false,
  error: null,
}));

// 模块级单例：当前 E2eeClient 与所属 userId。
let client: E2eeClient | null = null;
let clientUserId: string | null = null;

// 生命周期守卫：每次初始化或 reset 递增，旧异步任务完成后据此丢弃结果。
let generation = 0;

// 同一 userId 的并发去重：并发触发只执行一次初始化。
const inflight = new Map<string, Promise<void>>();

function setState(partial: Partial<E2eeState>): void {
  useE2eeStore.setState(partial);
}

/** 返回当前用户已就绪的 E2eeClient；非当前用户或未初始化返回 null。 */
export function getE2eeClient(userId: string): E2eeClient | null {
  return clientUserId === userId ? client : null;
}

/** 切换当前用户的发送算法；目标算法无本地密钥时抛错（不静默降级）。 */
export function switchAlgorithm(
  userId: string,
  algorithmId: string,
): { ok: boolean; error?: string } {
  const c = getE2eeClient(userId);
  if (c === null) return { ok: false, error: 'E2EE 尚未初始化' };
  try {
    c.setAlgorithm(algorithmId);
    setState({ currentAlgorithmId: c.algorithmId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '切换失败' };
  }
}

function buildAlgorithms(c: E2eeClient): AlgorithmOption[] {
  return c.availableAlgorithms.map((info) => ({
    id: info.id,
    label: info.label,
    available: info.available,
  }));
}

async function uploadPublicKey(c: E2eeClient, gen: number): Promise<void> {
  try {
    await apiClient.updatePublicKey({
      algorithm: c.publicKeyAlgorithm,
      public_key: c.publicKeyBundle,
    });
    if (gen !== generation) return;
    setState({ publicKeySynced: true, error: null });
  } catch {
    if (gen !== generation) return;
    // 上报失败与本地初始化失败区分：本地身份已就绪，仅公钥未同步。
    setState({ publicKeySynced: false, error: '公钥上报失败，请稍后重试' });
  }
}

/**
 * 初始化（或恢复）指定用户的 E2EE 身份，并上报公钥。
 * 幂等：同一用户已初始化时直接返回；同一用户并发触发只执行一次。
 */
export async function initializeE2ee(userId: string): Promise<void> {
  const id = userId.trim();
  if (id.length === 0) {
    setState({ status: 'error', error: '缺少用户身份，无法初始化加密' });
    return;
  }

  if (clientUserId === id && client !== null) return; // 已初始化，不重复生成/上报

  const existing = inflight.get(id);
  if (existing !== undefined) return existing;

  const gen = ++generation;
  const task = (async () => {
    setState({ status: 'initializing', userId: id, error: null, publicKeySynced: false });
    try {
      // 1. 加载 PolarLAC WASM（失败不阻断 ML-KEM）。
      const polarLacReady = await initPolarLac();
      if (gen !== generation) return;

      // 2. 读取已有身份（损坏则明确报错，不删除/不覆盖/不自动重建）。
      let identity: KemIdentity | null;
      try {
        identity = await loadIdentity(id);
      } catch {
        if (gen !== generation) return;
        setState({ status: 'error', error: '本地加密身份数据损坏，请勿删除，需手动处理' });
        return;
      }

      // 3. 恢复或创建（含 PolarLAC）。
      let next: E2eeClient;
      let bundleChanged = false;
      if (identity !== null) {
        next = await E2eeClient.create({ selfId: id, identity });
        if (gen !== generation) return;
        // 老账号补齐所有 PolarLAC 参数集：已存在则跳过，不重复生成。
        if (polarLacReady) {
          for (const alg of POLAR_LAC_ALGORITHMS) {
            const has = next.availableAlgorithms.some((a) => a.id === alg && a.available);
            if (!has) {
              const changed = await next.addAlgorithmKey(alg);
              bundleChanged = bundleChanged || changed;
            }
          }
        }
        // 新老账号都补齐混合 KEM 公钥（X25519 + ML-KEM-1024）
        for (const alg of HYBRID_ALGORITHMS) {
          const has = next.availableAlgorithms.some((a) => a.id === alg && a.available);
          if (!has) {
            const changed = await next.addAlgorithmKey(alg);
            bundleChanged = bundleChanged || changed;
          }
        }
      } else {
        const algorithms = [...ML_KEM_ALGORITHMS, ...HYBRID_ALGORITHMS];
        if (polarLacReady) algorithms.push(...POLAR_LAC_ALGORITHMS);
        next = await E2eeClient.create({ selfId: id, algorithms });
        bundleChanged = true;
      }

      if (gen !== generation) return; // 初始化期间账号已切换 / 已退出

      // 4. 持久化（新身份或补齐后），保留原有 ML-KEM 密钥。
      if (identity === null || bundleChanged) {
        try {
          await saveIdentity(id, next.exportIdentity());
        } catch {
          if (gen !== generation) return;
          setState({ status: 'error', error: '加密身份持久化失败，请重试' });
          return;
        }
      }

      // 5. 绑定结果并发布初始化状态。
      client = next;
      clientUserId = id;
      setState({
        status: 'initialized',
        userId: id,
        currentAlgorithmId: next.algorithmId,
        algorithms: buildAlgorithms(next),
        publicKeySynced: false,
        error: null,
      });

      // 6. 公钥上报（含 PolarLAC 多算法公钥包）。
      await uploadPublicKey(next, gen);
    } catch {
      if (gen !== generation) return;
      setState({ status: 'error', error: '加密身份初始化失败，请重试' });
    } finally {
      inflight.delete(id);
    }
  })();

  inflight.set(id, task);
  return task;
}

/** 退出登录 / 会话失效时调用：作废旧任务并清空当前 E2EE 状态。 */
export function resetE2ee(): void {
  generation += 1;
  client = null;
  clientUserId = null;
  inflight.clear();
  setState({
    status: 'uninitialized',
    userId: null,
    currentAlgorithmId: null,
    algorithms: [],
    publicKeySynced: false,
    error: null,
  });
}
