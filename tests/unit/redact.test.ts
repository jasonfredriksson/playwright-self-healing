import { describe, expect, it } from 'vitest';
import { redactAttributes, redactText } from '../../src/redact';
import { normalizeTestFile } from '../../src/paths';
import { selectorMatchesNoHealPattern } from '../../src/no-heal';

describe('privacy and path helpers', () => {
  it('redacts password values, tokens, and auth query strings', () => {
    const redacted = redactAttributes(
      {
        type: 'password',
        value: 'super-secret',
        href: '/callback?access_token=abc123&next=/home',
        name: 'password',
      },
      'input'
    );

    expect(redacted.value).toBe('[redacted]');
    expect(redacted.href).toContain('[redacted]');
    expect(redacted.href).not.toContain('abc123');
    expect(redacted.name).toBe('password');
  });

  it('redacts card-like numbers in text', () => {
    expect(redactText('card 4111 1111 1111 1111')).toContain('[redacted]');
  });

  it('normalizes absolute test files to portable relative paths', () => {
    const portable = normalizeTestFile('/tmp/project/tests/login.spec.ts', '/tmp/project');
    expect(portable).toBe('tests/login.spec.ts');
  });

  it('ignores oversized no-heal regex patterns', () => {
    expect(selectorMatchesNoHealPattern('#foo', `/${'a'.repeat(250)}/`)).toBe(false);
  });
});
