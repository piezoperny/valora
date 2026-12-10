// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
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

  it('verifyBiometricLock strictly verifies clientDataJSON (type, challenge, origin) and authenticatorData (UP/UV flags)', async () => {
    const { verifyBiometricLock } = await import('../../src/security/webAuthn');

    const storage = new Map<string, string>([['valora_webauthn_cred_id', 'AQIDBA']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    vi.stubGlobal('window', {
      location: { hostname: 'valora.app', origin: 'https://valora.app' },
    });
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});

    const toB64u = (bytes: Uint8Array) => {
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    const makeAuthData = (flags: number) => {
      const buf = new Uint8Array(37);
      buf[32] = flags;
      return buf.buffer;
    };

    // 1. Valid assertion (UP=0x01 + UV=0x04 = 0x05)
    vi.stubGlobal('navigator', {
      credentials: {
        create: async () => null,
        get: async (opts: { publicKey: { challenge: Uint8Array } }) => ({
          response: {
            clientDataJSON: new TextEncoder().encode(
              JSON.stringify({
                type: 'webauthn.get',
                challenge: toB64u(opts.publicKey.challenge),
                origin: 'https://valora.app',
              }),
            ).buffer,
            authenticatorData: makeAuthData(0x05),
          },
        }),
      },
    });
    expect(await verifyBiometricLock()).toBe(true);

    // 2. Wrong origin -> rejected
    vi.stubGlobal('navigator', {
      credentials: {
        create: async () => null,
        get: async (opts: { publicKey: { challenge: Uint8Array } }) => ({
          response: {
            clientDataJSON: new TextEncoder().encode(
              JSON.stringify({
                type: 'webauthn.get',
                challenge: toB64u(opts.publicKey.challenge),
                origin: 'https://evil.example',
              }),
            ).buffer,
            authenticatorData: makeAuthData(0x05),
          },
        }),
      },
    });
    expect(await verifyBiometricLock()).toBe(false);

    // 3. Missing UV flag (only UP=0x01) -> rejected
    vi.stubGlobal('navigator', {
      credentials: {
        create: async () => null,
        get: async (opts: { publicKey: { challenge: Uint8Array } }) => ({
          response: {
            clientDataJSON: new TextEncoder().encode(
              JSON.stringify({
                type: 'webauthn.get',
                challenge: toB64u(opts.publicKey.challenge),
                origin: 'https://valora.app',
              }),
            ).buffer,
            authenticatorData: makeAuthData(0x01),
          },
        }),
      },
    });
    expect(await verifyBiometricLock()).toBe(false);

    vi.unstubAllGlobals();
  });
});
