// @vitest-environment jsdom
import { E2eeClient } from '@robochat/crypto';
import { ApiError } from '@robochat/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  decryptMessageContent,
  encryptForPeer,
  encryptMessageForSend,
  getPeerUserId,
  sendEncryptedMessage,
} from './messageEncryption';
import { loadPeerKey, savePeerKey } from './peerKeyCache';

const apiMock = vi.hoisted(() => ({
  listMembers: vi.fn(),
  getPublicKey: vi.fn(),
  getBotPublicKey: vi.fn(),
  sendMessage: vi.fn(),
}));

const e2eeMock = vi.hoisted(() => ({
  getE2eeClient: vi.fn(),
}));

vi.mock('../auth/api', () => ({
  apiClient: {
    listMembers: (...args: unknown[]) => apiMock.listMembers(...args),
    getPublicKey: (...args: unknown[]) => apiMock.getPublicKey(...args),
    getBotPublicKey: (...args: unknown[]) => apiMock.getBotPublicKey(...args),
    sendMessage: (...args: unknown[]) => apiMock.sendMessage(...args),
  },
}));

vi.mock('./e2eeManager', () => ({
  getE2eeClient: (...args: unknown[]) => e2eeMock.getE2eeClient(...args),
}));

let alice: E2eeClient;
let bob: E2eeClient;

beforeEach(async () => {
  localStorage.clear();
  alice = await E2eeClient.create({ selfId: 'alice' });
  bob = await E2eeClient.create({ selfId: 'bob' });
  apiMock.listMembers.mockReset();
  apiMock.getPublicKey.mockReset();
  apiMock.getBotPublicKey.mockReset();
  apiMock.sendMessage.mockReset();
  e2eeMock.getE2eeClient.mockReset();
});

describe('真实 E2EE 双向加解密（ML-KEM）', () => {
  it('A 加密 B 解密', async () => {
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => (userId === 'alice' ? alice : bob));
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'bob',
      public_key: bob.publicKeyBundle,
      algorithm: 'MULTI',
    });
    const envelope = await encryptForPeer('hello bob', 'bob', 'alice');
    expect(await decryptMessageContent(envelope, 'bob')).toBe('hello bob');
  });

  it('B 加密 A 解密', async () => {
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => (userId === 'bob' ? bob : alice));
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'alice',
      public_key: alice.publicKeyBundle,
      algorithm: 'MULTI',
    });
    const envelope = await encryptForPeer('hello alice', 'alice', 'bob');
    expect(await decryptMessageContent(envelope, 'alice')).toBe('hello alice');
  });
});

describe('真实发送流程', () => {
  it('发送的 content 是密文信封，不含明文', async () => {
    e2eeMock.getE2eeClient.mockReturnValue(alice);
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
    ]);
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'bob',
      public_key: bob.publicKeyBundle,
      algorithm: 'MULTI',
    });
    apiMock.sendMessage.mockResolvedValue({
      id: 'm1',
      conversation_id: 'c1',
      seq: 1,
      sender_id: 'alice',
      kind: 'text',
      content: {},
      status: 'active',
      client_msg_id: 'cmsg-1',
      created_at: '2026-12-02T10:00:00.000Z',
    });

    await sendEncryptedMessage({
      conversationId: 'c1',
      plaintext: 'secret-plaintext',
      currentUserId: 'alice',
      clientMsgId: 'cmsg-1',
    });

    const payload = apiMock.sendMessage.mock.calls[0]?.[1] as {
      client_msg_id: string;
      kind: string;
      content: { v: number; alg: string; body: Record<string, string> };
    };
    expect(payload.client_msg_id).toBe('cmsg-1');
    expect(payload.kind).toBe('text');
    expect(payload.content.v).toBe(2);
    expect(payload.content.alg).toMatch(/ML-KEM/);
    expect(JSON.stringify(payload.content)).not.toContain('secret-plaintext');
  });

  it('getPeerUserId 识别除当前用户外的唯一对方', async () => {
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'alice', role: 'member', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
    ]);
    await expect(getPeerUserId('c1', 'alice')).resolves.toBe('bob');
  });
});

describe('离线公钥缓存回退', () => {
  const member = { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 };

  beforeEach(() => {
    localStorage.clear();
    e2eeMock.getE2eeClient.mockReturnValue(alice);
  });

  it('在线成功加密并写入缓存', async () => {
    apiMock.listMembers.mockResolvedValue([member]);
    apiMock.getPublicKey.mockResolvedValue({ user_id: 'bob', public_key: bob.publicKeyBundle, algorithm: 'MULTI' });
    await encryptMessageForSend('hi', 'c1', 'alice');
    expect(loadPeerKey('alice', 'c1')?.peerUserId).toBe('bob');
  });

  it('members 网络失败但有缓存时回退缓存加密', async () => {
    savePeerKey('alice', 'c1', 'bob', bob.publicKeyBundle);
    apiMock.listMembers.mockRejectedValue(new ApiError('network', { code: 'NETWORK_ERROR', retryable: true }));
    const envelope = await encryptMessageForSend('hi bob', 'c1', 'alice');
    expect(await decryptMessageContent(envelope, 'bob')).toBe('hi bob');
  });

  it('getPublicKey 网络失败但有缓存时回退缓存加密', async () => {
    savePeerKey('alice', 'c1', 'bob', bob.publicKeyBundle);
    apiMock.listMembers.mockResolvedValue([member]);
    apiMock.getPublicKey.mockRejectedValue(new ApiError('network', { code: 'NETWORK_ERROR', retryable: true }));
    const envelope = await encryptMessageForSend('hi bob', 'c1', 'alice');
    expect(await decryptMessageContent(envelope, 'bob')).toBe('hi bob');
  });

  it('无缓存时网络失败抛出明确错误', async () => {
    apiMock.listMembers.mockRejectedValue(new ApiError('network', { code: 'NETWORK_ERROR', retryable: true }));
    await expect(encryptMessageForSend('hi', 'c1', 'alice')).rejects.toThrow(/无.*缓存/);
  });

  it('401 非网络错误不触发缓存回退', async () => {
    savePeerKey('alice', 'c1', 'bob', bob.publicKeyBundle);
    apiMock.listMembers.mockRejectedValue(new ApiError('unauthorized', { code: 'UNAUTHORIZED', retryable: false }));
    await expect(encryptMessageForSend('hi', 'c1', 'alice')).rejects.toThrow('unauthorized');
  });
});

describe('群聊多接收者信封（M3-GROUP-C1）', () => {
  it('群消息包含全部成员且每人都能解密', async () => {
    const carol = await E2eeClient.create({ selfId: 'carol' });
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => {
      if (userId === 'alice') return alice;
      if (userId === 'bob') return bob;
      return carol;
    });
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'alice', role: 'owner', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'carol', role: 'member', joined_at: 'x', last_read_seq: 0 },
    ]);
    apiMock.getPublicKey.mockImplementation((userId: string) =>
      Promise.resolve({
        user_id: userId,
        public_key: (userId === 'bob' ? bob : carol).publicKeyBundle,
      }),
    );

    const envelope = await encryptMessageForSend('群消息', 'g1', 'alice');

    expect(Object.keys(envelope.keys).sort()).toEqual(['alice', 'bob', 'carol']);
    await expect(decryptMessageContent(envelope, 'bob')).resolves.toBe('群消息');
    await expect(decryptMessageContent(envelope, 'carol')).resolves.toBe('群消息');
    await expect(decryptMessageContent(envelope, 'alice')).resolves.toBe('群消息');
  });

  it('已退出成员不会被当作接收者', async () => {
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => (userId === 'alice' ? alice : bob));
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'alice', role: 'owner', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
      {
        principal_type: 'user',
        principal_id: 'carol',
        role: 'member',
        joined_at: 'x',
        last_read_seq: 0,
        left_at: '2026-01-01T00:00:00Z',
      },
    ]);
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'bob',
      public_key: bob.publicKeyBundle,
    });

    const envelope = await encryptMessageForSend('只有 bob', 'g1', 'alice');

    expect(Object.keys(envelope.keys).sort()).toEqual(['alice', 'bob']);
  });
});

describe('Bot 会话接收者（M2-AI）', () => {
  async function botClient(): Promise<E2eeClient> {
    // 服务端托管的 Bot 只有 ML-KEM-768/1024（不支持 512）
    return E2eeClient.create({ selfId: 'bot', algorithms: ['ml-kem-768', 'ml-kem-1024'] });
  }

  it('Bot 纳入接收者、强制 ML-KEM-768，且 bot/人类都能解密', async () => {
    const bot = await botClient();
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => {
      if (userId === 'alice') return alice;
      if (userId === 'bob') return bob;
      return bot;
    });
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'alice', role: 'owner', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'bot', principal_id: 'bot', role: 'bot', joined_at: 'x', last_read_seq: 0 },
    ]);
    apiMock.getPublicKey.mockImplementation((userId: string) =>
      Promise.resolve({
        user_id: userId,
        public_key: (userId === 'bob' ? bob : alice).publicKeyBundle,
        algorithm: 'MULTI',
      }),
    );
    apiMock.getBotPublicKey.mockResolvedValue({
      bot_id: 'bot',
      public_key: bot.publicKeyBundle,
      algorithm: 'MULTI',
      version: 1,
    });

    const envelope = await encryptMessageForSend('bot 消息', 'g1', 'alice');

    // 强制使用 ML-KEM-768（Bot 不支持 512）
    expect(envelope.alg).toContain('ML-KEM-768');
    expect(envelope.alg).not.toContain('ML-KEM-512');
    // 接收者含 bot + 人类成员
    expect(Object.keys(envelope.keys).sort()).toEqual(['alice', 'bob', 'bot']);
    // Bot 能解密发给自己的消息
    await expect(decryptMessageContent(envelope, 'bot')).resolves.toBe('bot 消息');
    // 人类成员也能解密
    await expect(decryptMessageContent(envelope, 'bob')).resolves.toBe('bot 消息');
  });

  it('纯人类会话默认使用最高强度算法（X25519-ML-KEM-1024）', async () => {
    e2eeMock.getE2eeClient.mockImplementation((userId: string) =>
      userId === 'alice' ? alice : bob,
    );
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
    ]);
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'bob',
      public_key: bob.publicKeyBundle,
      algorithm: 'MULTI',
    });

    const envelope = await encryptMessageForSend('hi', 'c1', 'alice');

    expect(envelope.alg).toContain('X25519+ML-KEM-1024');
  });

  it('Bot 解绑后不再作为接收者', async () => {
    const bot = await botClient();
    e2eeMock.getE2eeClient.mockImplementation((userId: string) => {
      if (userId === 'alice') return alice;
      if (userId === 'bob') return bob;
      return bot;
    });
    apiMock.listMembers.mockResolvedValue([
      { principal_type: 'user', principal_id: 'alice', role: 'owner', joined_at: 'x', last_read_seq: 0 },
      { principal_type: 'user', principal_id: 'bob', role: 'member', joined_at: 'x', last_read_seq: 0 },
      {
        principal_type: 'bot',
        principal_id: 'bot',
        role: 'bot',
        joined_at: 'x',
        last_read_seq: 0,
        left_at: '2026-01-01T00:00:00Z',
      },
    ]);
    apiMock.getPublicKey.mockResolvedValue({
      user_id: 'bob',
      public_key: bob.publicKeyBundle,
      algorithm: 'MULTI',
    });

    const envelope = await encryptMessageForSend('无 bot', 'g1', 'alice');

    expect(Object.keys(envelope.keys).sort()).toEqual(['alice', 'bob']);
    expect(envelope.alg).toContain('X25519+ML-KEM-1024');
  });

  it('开启 E2EE 时拒绝 v=0 明文信封静默降级', async () => {
    e2eeMock.getE2eeClient.mockReturnValue(bob);
    await expect(
      decryptMessageContent({ v: 0, alg: 'NONE', body: { text: 'forged' }, keys: {} }, 'bob'),
    ).rejects.toThrow(/拒绝静默降级/);
  });
});

