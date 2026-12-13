/**
 * Google Identity Services (GIS) OAuth2 client for Valora.
 *
 * Security invariant:
 * - Access tokens, refresh tokens, and OAuth client credentials are kept strictly
 *   device-local (`localStorage` / memory) and NEVER written to `valora.db`.
 * - Uses the narrow `https://www.googleapis.com/auth/drive.file` scope.
 * - When an OAuth Client Secret is configured, uses the GIS Authorization Code
 *   flow (`initCodeClient` + `postmessage`) to obtain a long-lived `refresh_token`
 *   and silently refreshes expired 1-hour access tokens in the background.
 */

export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export const GDRIVE_CLIENT_ID_STORAGE_KEY = 'valora_gdrive_client_id';
export const GDRIVE_CLIENT_SECRET_STORAGE_KEY = 'valora_gdrive_client_secret';
export const GDRIVE_REFRESH_TOKEN_STORAGE_KEY = 'valora_gdrive_refresh_token';
export const GDRIVE_LOGIN_HINT_STORAGE_KEY = 'valora_gdrive_login_hint';

export type GoogleAuthErrorCode =
  | 'OFFLINE'
  | 'TOKEN_EXPIRED'
  | 'NOT_CONFIGURED'
  | 'SCRIPT_LOAD_FAILED'
  | 'AUTH_CANCELLED'
  | 'AUTH_ERROR'
  | 'TRANSIENT_ERROR';

export const AUTH_FETCH_TIMEOUT_MS = 25_000;

async function fetchAuthWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = AUTH_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === 'AbortError' || err.name === 'TimeoutError')
    ) {
      throw new GoogleAuthError(
        'TRANSIENT_ERROR',
        `Google OAuth request timed out after ${Math.round(timeoutMs / 1000)}s`,
        false,
      );
    }
    throw new GoogleAuthError(
      'TRANSIENT_ERROR',
      err instanceof Error ? err.message : String(err),
      false,
    );
  } finally {
    clearTimeout(timer);
  }
}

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

interface GisCodeResponse {
  code?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenExchangeResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GisCodeClient {
  requestCode: () => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    hint?: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
  initCodeClient?: (config: {
    client_id: string;
    scope: string;
    ux_mode?: 'popup' | 'redirect';
    hint?: string;
    select_account?: boolean;
    callback: (response: GisCodeResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisCodeClient;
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
let refreshInFlight: Promise<GoogleAuthSession | null> | null = null;

const TOKEN_EXPIRY_BUFFER_MS = 60_000;

function readStorageItem(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (value && value.length > 0) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function getStoredClientId(): string {
  const stored = readStorageItem(GDRIVE_CLIENT_ID_STORAGE_KEY)?.trim();
  if (stored) return stored;
  const envId =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)
      : undefined;
  return envId?.trim() ?? '';
}

export function getStoredClientSecret(): string {
  const stored = readStorageItem(GDRIVE_CLIENT_SECRET_STORAGE_KEY)?.trim();
  if (stored) return stored;
  const envSecret =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GOOGLE_CLIENT_SECRET as string | undefined)
      : undefined;
  return envSecret?.trim() ?? '';
}

export function saveStoredClientSecret(secret: string): void {
  writeStorageItem(GDRIVE_CLIENT_SECRET_STORAGE_KEY, secret.trim() || null);
}

export function getStoredRefreshToken(): string | null {
  const tok = readStorageItem(GDRIVE_REFRESH_TOKEN_STORAGE_KEY)?.trim();
  return tok && tok.length > 0 ? tok : null;
}

export function setStoredRefreshToken(token: string | null): void {
  writeStorageItem(GDRIVE_REFRESH_TOKEN_STORAGE_KEY, token?.trim() || null);
}

export function hasRefreshToken(): boolean {
  return getStoredRefreshToken() !== null && getStoredClientSecret().length > 0;
}

export function getStoredLoginHint(): string | null {
  const hint = readStorageItem(GDRIVE_LOGIN_HINT_STORAGE_KEY)?.trim();
  return hint && hint.length > 0 ? hint : null;
}

export function setStoredLoginHint(hint: string | null): void {
  writeStorageItem(GDRIVE_LOGIN_HINT_STORAGE_KEY, hint?.trim() || null);
}

function readPersistedSession(): GoogleAuthSession | null {
  try {
    const raw = readStorageItem(TOKEN_SESSION_STORAGE_KEY);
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
  if (session) {
    writeStorageItem(TOKEN_SESSION_STORAGE_KEY, JSON.stringify(session));
  } else {
    writeStorageItem(TOKEN_SESSION_STORAGE_KEY, null);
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
      // If a stale tag already failed previously or finished loading without initializing GIS,
      // remove it and inject a fresh script element instead of hanging forever.
      if (
        existing.dataset?.valoraLoadFailed === '1' ||
        existing.dataset?.valoraLoaded === '1'
      ) {
        existing.remove?.();
      } else {
        existing.addEventListener(
          'load',
          () => {
            if (existing.dataset) existing.dataset.valoraLoaded = '1';
            resolve();
          },
          { once: true },
        );
        existing.addEventListener(
          'error',
          () => {
            if (existing.dataset) existing.dataset.valoraLoadFailed = '1';
            existing.remove?.();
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
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (script.dataset) script.dataset.valoraLoaded = '1';
      resolve();
    };
    script.onerror = () => {
      if (script.dataset) script.dataset.valoraLoadFailed = '1';
      script.remove?.();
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

async function exchangeAuthCodeForTokens(params: {
  code: string;
  clientId: string;
  clientSecret: string;
}): Promise<GoogleAuthSession> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: 'postmessage',
    grant_type: 'authorization_code',
  });

  const resp = await fetchAuthWithTimeout(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  let data: GoogleTokenExchangeResponse = {};
  try {
    data = (await resp.json()) as GoogleTokenExchangeResponse;
  } catch {
    // ignore JSON parse failure
  }

  if (!resp.ok || data.error || !data.access_token) {
    const errMsg =
      data.error_description ||
      data.error ||
      `Failed to exchange Google authorization code (${resp.status})`;
    if (resp.status >= 500 || resp.status === 429) {
      throw new GoogleAuthError('TRANSIENT_ERROR', errMsg, false);
    }
    throw new GoogleAuthError('AUTH_ERROR', errMsg, true);
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  const session: GoogleAuthSession = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + expiresInSec * 1000,
    scope: data.scope ?? GOOGLE_DRIVE_FILE_SCOPE,
  };
  setInMemorySession(session);
  if (typeof data.refresh_token === 'string' && data.refresh_token.trim().length > 0) {
    setStoredRefreshToken(data.refresh_token.trim());
  }
  return session;
}

export async function refreshAccessTokenWithRefreshToken(
  options: { clientId?: string; clientSecret?: string } = {},
): Promise<GoogleAuthSession | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const run = async (): Promise<GoogleAuthSession | null> => {
    const refreshToken = getStoredRefreshToken();
    const clientId = (options.clientId ?? getStoredClientId()).trim();
    const clientSecret = (options.clientSecret ?? getStoredClientSecret()).trim();

    if (!refreshToken || !clientId || !clientSecret || !isNavigatorOnline()) {
      return null;
    }

    const body = new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    });

    const resp = await fetchAuthWithTimeout(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let data: GoogleTokenExchangeResponse = {};
    try {
      data = (await resp.json()) as GoogleTokenExchangeResponse;
    } catch {
      // ignore JSON parse failure
    }

    if (resp.ok && data.access_token) {
      const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      const session: GoogleAuthSession = {
        accessToken: data.access_token,
        expiresAtMs: Date.now() + expiresInSec * 1000,
        scope: data.scope ?? GOOGLE_DRIVE_FILE_SCOPE,
      };
      setInMemorySession(session);
      if (typeof data.refresh_token === 'string' && data.refresh_token.trim().length > 0) {
        setStoredRefreshToken(data.refresh_token.trim());
      }
      return session;
    }

    if (data.error === 'invalid_grant') {
      setStoredRefreshToken(null);
      invalidateAccessToken();
      throw new GoogleAuthError(
        'TOKEN_EXPIRED',
        data.error_description || 'Google Drive refresh token expired or was revoked. Please sign in again.',
        true,
      );
    }

    if (resp.status === 400 || resp.status === 401) {
      throw new GoogleAuthError(
        'AUTH_ERROR',
        data.error_description || data.error || `Token refresh rejected (${resp.status})`,
        true,
      );
    }

    if (resp.status === 429 || resp.status >= 500) {
      throw new GoogleAuthError(
        'TRANSIENT_ERROR',
        data.error_description || data.error || `Temporary Google OAuth error (${resp.status})`,
        false,
      );
    }

    throw new GoogleAuthError(
      'TRANSIENT_ERROR',
      data.error_description || data.error || `Unexpected token refresh response (${resp.status})`,
      false,
    );
  };

  refreshInFlight = run().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function ensureValidAccessToken(
  options: { clientId?: string; clientSecret?: string } = {},
): Promise<string | null> {
  const existing = getAccessToken();
  if (existing) {
    return existing;
  }
  if (!isNavigatorOnline() || !getStoredRefreshToken()) {
    return null;
  }
  const refreshed = await refreshAccessTokenWithRefreshToken(options);
  return refreshed?.accessToken ?? null;
}

export async function requestAccessToken(
  clientId: string,
  options: {
    prompt?: '' | 'consent' | 'select_account';
    clientSecret?: string;
    hint?: string;
  } = {},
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

  const clientSecret = (options.clientSecret ?? getStoredClientSecret()).trim();
  const hint = options.hint?.trim() || getStoredLoginHint() || undefined;

  if (clientSecret && typeof oauth2.initCodeClient === 'function') {
    return new Promise<GoogleAuthSession>((resolve, reject) => {
      const codeClient = oauth2.initCodeClient!({
        client_id: trimmedId,
        scope: GOOGLE_DRIVE_FILE_SCOPE,
        ux_mode: 'popup',
        ...(hint ? { hint } : {}),
        ...(options.prompt === 'select_account' ? { select_account: true } : {}),
        callback: (resp: GisCodeResponse) => {
          if (resp.error || !resp.code) {
            const errMsg =
              resp.error_description || resp.error || 'Failed to obtain authorization code';
            reject(new GoogleAuthError('AUTH_ERROR', errMsg, true));
            return;
          }
          void exchangeAuthCodeForTokens({
            code: resp.code,
            clientId: trimmedId,
            clientSecret,
          })
            .then(resolve)
            .catch(reject);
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

      codeClient.requestCode();
    });
  }

  return new Promise<GoogleAuthSession>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: trimmedId,
      scope: GOOGLE_DRIVE_FILE_SCOPE,
      ...(hint ? { hint } : {}),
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

    client.requestAccessToken({
      prompt: options.prompt ?? '',
      ...(hint ? { hint } : {}),
    });
  });
}

export async function revokeAccessToken(): Promise<void> {
  const refreshToken = getStoredRefreshToken();
  const accessToken = currentSession?.accessToken ?? null;
  const token = refreshToken ?? accessToken;
  invalidateAccessToken();
  setStoredRefreshToken(null);
  if (!token) return;
  const revoke =
    typeof window !== 'undefined' ? window.google?.accounts?.oauth2?.revoke : undefined;
  if (!refreshToken && typeof revoke === 'function') {
    await new Promise<void>((resolve) => {
      revoke(token, () => resolve());
    });
    return;
  }
  if (typeof fetch === 'function') {
    try {
      await fetchAuthWithTimeout(
        'https://oauth2.googleapis.com/revoke',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }).toString(),
        },
        AUTH_FETCH_TIMEOUT_MS,
      );
    } catch {
      // best-effort non-blocking revocation
    }
  }
}
