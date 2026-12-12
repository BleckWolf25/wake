/**
 * @file secretScrubber.test.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Unit tests verifying deterministic secret redaction prior to SQLite persistence.
 *
 * @description
 * Ensures AWS access keys, Bearer headers, .env credentials, and PEM private keys are redacted
 * while preserving non-sensitive command output intact.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { describe, expect, it } from 'vitest';
import { scrubSecrets } from '@/core/secretScrubber';

// ---------- TEST SUITE
describe('secretScrubber', () => {
  describe('scrubSecrets', () => {
    it('returns an empty string when given empty input', () => {
      const input = '';

      const output = scrubSecrets(input);

      expect(output).toBe('');
    });

    it('redacts aws keys, bearer tokens, env secrets, and private key blocks', () => {
      const input = [
        'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
        'AWS_SECRET_ACCESS_KEY=supersecretvalue123',
        'AKIAIOSFODNN7EXAMPLE',
        '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----'
      ].join('\n');

      const output = scrubSecrets(input);

      expect(output).toContain('Bearer [REDACTED_BEARER]');
      expect(output).toContain('AWS_SECRET_ACCESS_KEY=[REDACTED_ENV]');
      expect(output).toContain('[REDACTED_TOKEN]');
      expect(output).toContain('[REDACTED_PRIVATE_KEY]');
      expect(output).not.toContain('supersecretvalue123');
      expect(output).not.toContain('MIIEowIBAAKCAQEA');
    });
  });
});
