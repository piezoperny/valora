const WEBAUTHN_CRED_STORAGE_KEY = 'valora_webauthn_cred_id';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials !== 'undefined' &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function' &&
    typeof PublicKeyCredential !== 'undefined'
  );
}

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  if (!isWebAuthnSupported()) return false;
  if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
    return false;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function getStoredCredentialId(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(WEBAUTHN_CRED_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearWebAuthnCredential(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(WEBAUTHN_CRED_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function registerBiometricLock(
  userName = 'valora-local-user',
): Promise<string> {
  if (!isWebAuthnSupported()) {
    throw new Error('WebAuthn is not supported in this browser.');
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: challenge as BufferSource,
      rp: {
        name: 'Valora',
        id: window.location.hostname || 'localhost',
      },
      user: {
        id: userId as BufferSource,
        name: userName,
        displayName: 'Valora Vault',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },   // ES256
        { alg: -257, type: 'public-key' }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric registration was cancelled.');
  }

  const credId = toBase64Url(new Uint8Array(credential.rawId));
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(WEBAUTHN_CRED_STORAGE_KEY, credId);
  }
  return credId;
}

export async function verifyBiometricLock(): Promise<boolean> {
  if (!isWebAuthnSupported()) {
    return false;
  }
  const storedCredId = getStoredCredentialId();
  if (!storedCredId) {
    return false;
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const rawId = fromBase64Url(storedCredId);

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: challenge as BufferSource,
        rpId: window.location.hostname || 'localhost',
        allowCredentials: [
          {
            id: rawId as BufferSource,
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return false;
    }

    const response = assertion.response as AuthenticatorAssertionResponse | undefined;
    if (!response || !response.clientDataJSON || !response.authenticatorData) {
      return false;
    }

    const clientDataBytes = new Uint8Array(response.clientDataJSON);
    const clientDataJson = new TextDecoder().decode(clientDataBytes);
    const clientData = JSON.parse(clientDataJson) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };

    const expectedChallenge = toBase64Url(challenge);
    if (
      clientData.type !== 'webauthn.get' ||
      clientData.challenge !== expectedChallenge ||
      clientData.origin !== window.location.origin
    ) {
      return false;
    }

    const authData = new Uint8Array(response.authenticatorData);
    if (authData.byteLength < 37) {
      return false;
    }
    const flags = authData[32];
    const userPresent = (flags & 0x01) !== 0;
    const userVerified = (flags & 0x04) !== 0;
    return userPresent && userVerified;
  } catch {
    return false;
  }
}
