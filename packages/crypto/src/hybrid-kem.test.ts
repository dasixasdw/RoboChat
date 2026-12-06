import { describe, expect, it } from 'vitest';

import { base64ToBytes, bytesToBase64, utf8 } from './bytes';
import { getKemProvider } from './kem';

describe('X25519 + ML-KEM-1024 hybrid KEM', () => {
  const provider = getKemProvider('x25519-ml-kem-1024');

  it('encapsulate / decapsulate 得到相同共享密钥', async () => {
    const recipient = await provider.generate();
    const { cipherText, sharedSecret } = await provider.encapsulate(recipient.publicKey);
    const recovered = await provider.decapsulate(cipherText, recipient.secretKey);
    expect(Array.from(recovered)).toEqual(Array.from(sharedSecret));
  });

  it('ML-KEM 密文被篡改时不会得到原共享密钥', async () => {
    const recipient = await provider.generate();
    const { cipherText, sharedSecret } = await provider.encapsulate(recipient.publicKey);
    const payload = JSON.parse(new TextDecoder().decode(cipherText)) as Record<string, string>;
    const mlKem = base64ToBytes(payload.m ?? '');
    const first = mlKem[0];
    if (first === undefined) throw new Error('ML-KEM 密文为空');
    mlKem[0] = first ^ 0x01;
    payload.m = bytesToBase64(mlKem);
    const recovered = await provider.decapsulate(
      utf8(JSON.stringify(payload)),
      recipient.secretKey,
    );
    expect(Array.from(recovered)).not.toEqual(Array.from(sharedSecret));
  });
});
