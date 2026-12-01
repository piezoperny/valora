/**
 * Google Identity Services (GIS) OAuth2 token client for Valora.
 *
 * Security invariant:
 * - Access tokens are kept strictly in session memory and NEVER persisted
 *   into `valora.db`, `localStorage`, or `sessionStorage`.
 * - Uses the narrow `https://www.googleapis.com/auth/drive.file` scope.
 */

export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export type GoogleAuthErrorCode =
  | 'OFFLINE'
  | 'TOKEN_EXPIRED'
  | 'NOT_CONFIGURED'
  | 'SCRIPT_LOAD_FAILED'
  | 'AUTH_CANCELLED'
  | 'AUTH_ERROR';

export class GoogleAuthError extends Error {
  readonly code: GoogleAuthErrorCode;
  readonly needsReconnect: boolean;

  constructor(code: GoogleAuthErrorCode, message: string, needsReconnect = true) {
    super(message);
    this.name = 'GoogleAuthError';
    this.code = code;
    this.needsReconnect = needsReconnect;
  }
}

export interface GoogleAuthSession {
  accessToken: string;
  expiresAtMs: number;
  scope: string;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
  revoke?: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

// Device-local session token cache (never written to valora.db).
// Persisted in localStorage with its exact expiry timestamp so Android PWA
// tab suspends/reloads do not drop the 1-hour OAuth token after 30 seconds.
const TOKEN_SESSION_STORAGE_KEY = 'valora_gdrive_token_session';
let currentSession: GoogleAuthSession | null = null;
let gisLoadPromise: Promise<void> | null = null;

const TOKEN_EXPIRY_BUFFER_MS = 60_000;

function readPersistedSession(): GoogleAuthSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(TOKEN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleAuthSession>;
    if (
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken.length > 0 &&
      typeof parsed.expiresAtMs === 'number' &&
      typeof parsed.scope === 'string'
    ) {
      return {
        accessToken: parsed.accessToken,
        expiresAtMs: parsed.expiresAtMs,
        scope: parsed.scope,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistedSession(session: GoogleAuthSession | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (session) {
      window.localStorage.setItem(TOKEN_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(TOKEN_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function isNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function getAuthSession(): GoogleAuthSession | null {
  if (!currentSession) {
    currentSession = readPersistedSession();
  }
  if (!currentSession) return null;
  if (Date.now() >= currentSession.expiresAtMs - TOKEN_EXPIRY_BUFFER_MS) {
    currentSession = null;
    writePersistedSession(null);
    return null;
  }
  return currentSession;
}

export function getAccessToken(): string | null {
  return getAuthSession()?.accessToken ?? null;
}

export function isTokenValid(): boolean {
  return getAccessToken() !== null;
}

export function setInMemorySession(session: GoogleAuthSession | null): void {
  currentSession = session;
  writePersistedSession(session);
}

export function invalidateAccessToken(): void {
  currentSession = null;
  writePersistedSession(null);
}

export async function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new GoogleAuthError(
      'SCRIPT_LOAD_FAILED',
      'Google Identity Services requires a browser environment',
      false,
    );
  }

  if (window.google?.accounts?.oauth2) {
    return;
  }

  if (!isNavigatorOnline()) {
    throw new GoogleAuthError(
      'OFFLINE',
      'Cannot load Google Sign-In while offline',
      true,
    );
  }

  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`,
    );
    if (existing) {
      if (window.google?.accounts?.oauth2) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(
            new GoogleAuthError(
              'SCRIPT_LOAD_FAILED',
              'Failed to load Google Identity Services script',
              true,
            ),
          );
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(
        new GoogleAuthError(
          'SCRIPT_LOAD_FAILED',
          'Failed to load Google Identity Services script',
          true,
        ),
      );
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function requestAccessToken(
  clientId: string,
  options: { prompt?: '' | 'consent' | 'select_account' } = {},
): Promise<GoogleAuthSession> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new GoogleAuthError(
      'NOT_CONFIGURED',
      'Google OAuth Client ID is required to connect Google Drive',
      false,
    );
  }

  if (!isNavigatorOnline()) {
    throw new GoogleAuthError(
      'OFFLINE',
      'Cannot authenticate with Google Drive while offline',
      true,
    );
  }

  await loadGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new GoogleAuthError(
      'SCRIPT_LOAD_FAILED',
      'Google Identity Services OAuth2 client is unavailable',
      true,
    );
  }

  return new Promise<GoogleAuthSession>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: trimmedId,
      scope: GOOGLE_DRIVE_FILE_SCOPE,
      callback: (resp: GisTokenResponse) => {
        if (resp.error || !resp.access_token) {
          const errMsg = resp.error_description || resp.error || 'Failed to obtain access token';
          reject(new GoogleAuthError('AUTH_ERROR', errMsg, true));
          return;
        }
        const expiresInSec = typeof resp.expires_in === 'number' ? resp.expires_in : 3600;
        const session: GoogleAuthSession = {
          accessToken: resp.access_token,
          expiresAtMs: Date.now() + expiresInSec * 1000,
          scope: resp.scope ?? GOOGLE_DRIVE_FILE_SCOPE,
        };
        setInMemorySession(session);
        resolve(session);
      },
      error_callback: (err) => {
        const type = err?.type ?? 'unknown';
        if (type === 'popup_closed') {
          reject(
            new GoogleAuthError(
              'AUTH_CANCELLED',
              'Google Sign-In popup was closed before completing',
              true,
            ),
          );
          return;
        }
        reject(
          new GoogleAuthError(
            'AUTH_ERROR',
            err?.message || `Google Sign-In error (${type})`,
            true,
          ),
        );
      },
    });

    client.requestAccessToken({ prompt: options.prompt ?? '' });
  });
}

export async function revokeAccessToken(): Promise<void> {
  const token = currentSession?.accessToken ?? null;
  currentSession = null;
  if (!token || typeof window === 'undefined') return;
  const revoke = window.google?.accounts?.oauth2?.revoke;
  if (typeof revoke === 'function') {
    await new Promise<void>((resolve) => {
      revoke(token, () => resolve());
    });
  }
}
