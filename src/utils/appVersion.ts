import pkg from '../../package.json';

/**
 * Canonical semantic version of Valora sourced from `package.json` (e.g. `"1.1.0"`).
 */
export const APP_VERSION: string = pkg.version;

/**
 * Filename-safe version tag prefixed with `v` (e.g. `"v1.1.0"`).
 */
export function formatVersionTag(version: string = APP_VERSION): string {
  const clean = version.trim().replace(/^v/i, '').replace(/[^a-zA-Z0-9._-]/g, '-');
  return clean ? `v${clean}` : 'v0.0.0';
}
