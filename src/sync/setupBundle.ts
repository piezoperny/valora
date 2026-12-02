import type { QuoteProvider } from '../market/quoteFetcher';

export interface ValoraSetupBundle {
  v: 1;
  clientId?: string;
  clientSecret?: string;
  pickerApiKey?: string;
  driveFileId?: string;
  driveFileName?: string;
  quoteProvider?: QuoteProvider;
  quoteApiKey?: string;
}

const PREFIX = 'valora-setup:v1:';

export function encodeSetupBundle(bundle: Omit<ValoraSetupBundle, 'v'>): string {
  const payload: ValoraSetupBundle = {
    v: 1,
    ...(bundle.clientId?.trim() ? { clientId: bundle.clientId.trim() } : {}),
    ...(bundle.clientSecret?.trim() ? { clientSecret: bundle.clientSecret.trim() } : {}),
    ...(bundle.pickerApiKey?.trim() ? { pickerApiKey: bundle.pickerApiKey.trim() } : {}),
    ...(bundle.driveFileId?.trim() ? { driveFileId: bundle.driveFileId.trim() } : {}),
    ...(bundle.driveFileName?.trim() ? { driveFileName: bundle.driveFileName.trim() } : {}),
    ...(bundle.quoteProvider ? { quoteProvider: bundle.quoteProvider } : {}),
    ...(bundle.quoteApiKey?.trim() ? { quoteApiKey: bundle.quoteApiKey.trim() } : {}),
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${PREFIX}${b64}`;
}

export function decodeSetupBundle(raw: string): ValoraSetupBundle {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(PREFIX)) {
    throw new Error('Invalid setup bundle (must start with valora-setup:v1:)');
  }
  const b64url = trimmed.slice(PREFIX.length);
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ValoraSetupBundle>;
  if (parsed.v !== 1) {
    throw new Error('Unsupported Valora setup bundle version');
  }
  return {
    v: 1,
    clientId: typeof parsed.clientId === 'string' ? parsed.clientId.trim() : undefined,
    clientSecret:
      typeof parsed.clientSecret === 'string' && parsed.clientSecret.trim()
        ? parsed.clientSecret.trim()
        : undefined,
    pickerApiKey: typeof parsed.pickerApiKey === 'string' ? parsed.pickerApiKey.trim() : undefined,
    driveFileId: typeof parsed.driveFileId === 'string' ? parsed.driveFileId.trim() : undefined,
    driveFileName: typeof parsed.driveFileName === 'string' ? parsed.driveFileName.trim() : undefined,
    quoteProvider:
      parsed.quoteProvider === 'twelvedata' || parsed.quoteProvider === 'finnhub'
        ? parsed.quoteProvider
        : undefined,
    quoteApiKey: typeof parsed.quoteApiKey === 'string' ? parsed.quoteApiKey.trim() : undefined,
  };
}
