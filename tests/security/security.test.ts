// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hashPin, verifyPin } from '../../src/security/pinLock';
import {
  decryptBackupJson,
  encryptBackupJson,
} from '../../src/security/encryptedBackup';

describe('Security: PBKDF2-SHA256 PIN Lock', () => {
  it('generates unique salted hashes and verifies matching PINs', async () => {
    const h1 = await hashPin('123456');
    const h2 = await hashPin('123456');
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('pbkdf2-sha256$')).toBe(true);
    expect(await verifyPin('123456', h1)).toBe(true);
    expect(await verifyPin('123456', h2)).toBe(true);
    expect(await verifyPin('654321', h1)).toBe(false);
  });

  it('rejects empty, short, or malformed PIN/hash inputs safely without throwing', async () => {
    const hash = await hashPin('2468');
    expect(await verifyPin('', hash)).toBe(false);
    expect(await verifyPin('12', hash)).toBe(false);
    expect(await verifyPin('2468', '')).toBe(false);
    expect(await verifyPin('2468', 'invalid-hash-format')).toBe(false);
    await expect(hashPin('12')).rejects.toThrow();
  });
});

describe('Security: AES-256-GCM Encrypted JSON Backup', () => {
  it('encrypts and decrypts JSON payloads including Unicode characters', async () => {
    const payload = {
      version: 1,
      netWorth: 33980.25,
      notes: 'Valora €560,000 🎯 日本語',
    };
    const encrypted = await encryptBackupJson(payload, 'strong-passphrase-€');
    expect(encrypted.alg).toBe('AES-256-GCM');
    expect(JSON.stringify(encrypted)).not.toContain('Valora');

    const decrypted = await decryptBackupJson<typeof payload>(
      encrypted,
      'strong-passphrase-€',
    );
    expect(decrypted).toEqual(payload);

    // Also supports JSON-stringified envelope
    const decryptedFromStr = await decryptBackupJson<typeof payload>(
      JSON.stringify(encrypted),
      'strong-passphrase-€',
    );
    expect(decryptedFromStr).toEqual(payload);
  });

  it('rejects wrong passphrase and tampered ciphertext cleanly', async () => {
    const encrypted = await encryptBackupJson({ secret: 42 }, 'right-pass');
    await expect(
      decryptBackupJson(encrypted, 'wrong-pass'),
    ).rejects.toThrow();

    const tampered = {
      ...encrypted,
      ciphertext: 'AAAA' + encrypted.ciphertext.slice(4),
    };
    await expect(
      decryptBackupJson(tampered, 'right-pass'),
    ).rejects.toThrow();
  });
});
