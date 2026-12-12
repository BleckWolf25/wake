/**
 * @file secretScrubber.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Deterministic in-memory secret sanitizer executed before telemetry persistence.
 *
 * @description
 * Strips private key blocks, Bearer headers, provider API tokens, and sensitive environment
 * assignments from terminal output, clipboard snippets, and buffer snapshots prior to SQLite write.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- CONSTANTS
const PEM_BLOCK_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const PREFIXED_TOKEN_PATTERN = new RegExp(
  '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b|\\b(?:ghp|gho|ghu|ghs|github_pat|sk|xoxb|xoxp)' +
    '[_-][A-Za-z0-9_-]{8,}\\b',
  'g'
);
const ENV_SECRET_PATTERN = new RegExp(
  '^(\\s*(?:export\\s+)?[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|' +
    'PRIVATE_KEY|ACCESS_KEY|AUTH_KEY|DATABASE_URL|CREDENTIAL|AWS_SECRET|' +
    'AWS_SESSION_TOKEN)[A-Za-z0-9_]*\\s*=\\s*)(.+)$',
  'gim'
);

// ---------- PUBLIC METHODS
export function scrubSecrets(rawText: string): string {
  if (!rawText) return '';

  return rawText
    .replace(PEM_BLOCK_PATTERN, '[REDACTED_PRIVATE_KEY]')
    .replace(BEARER_PATTERN, '$1 [REDACTED_BEARER]')
    .replace(PREFIXED_TOKEN_PATTERN, '[REDACTED_TOKEN]')
    .replace(ENV_SECRET_PATTERN, '$1[REDACTED_ENV]');
}
