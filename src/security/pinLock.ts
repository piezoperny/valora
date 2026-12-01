const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

const PIN_HASH_STORAGE_KEY = 'valora_pin_hash';
const PIN_SESSION_KEY = 'valora_pin_unlocked';

function getCrypto(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return globalThis.crypto;
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinBits(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const crypto = getCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPin(pin: string): Promise<string> {
  if (!pin || pin.length < 4) {
    throw new Error('PIN must be at least 4 characters.');
  }
  const crypto = getCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const derived = await derivePinBits(pin, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(derived)}`;
}

export async function verifyPin(
  pin: string,
  storedHash: string,
): Promise<boolean> {
  if (!pin || pin.length < 4 || !storedHash) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000) {
    return false;
  }
  try {
    const salt = fromBase64(parts[2]);
    const expected = fromBase64(parts[3]);
    const actual = await derivePinBits(pin, salt, iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function getStoredPinHash(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(PIN_HASH_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function savePinHash(hash: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PIN_HASH_STORAGE_KEY, hash);
  } catch {
    // ignore storage errors
  }
}

export function clearPinHash(): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(PIN_HASH_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(PIN_SESSION_KEY);
    } catch {
      // ignore
    }
  }
}

export function isPinEnabled(): boolean {
  return Boolean(getStoredPinHash());
}

export function isPinSessionUnlocked(): boolean {
  if (!isPinEnabled()) return true;
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(PIN_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPinSessionUnlocked(unlocked: boolean): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (unlocked) {
      sessionStorage.setItem(PIN_SESSION_KEY, '1');
    } else {
      sessionStorage.removeItem(PIN_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}
