/**
 * Redact secrets and PII from snapshot attributes and text before persistence.
 */

const SENSITIVE_ATTR_NAMES = new Set([
  'value',
  'nonce',
  'data-token',
  'data-auth',
  'data-session',
  'data-password',
  'data-secret',
  'authorization',
]);

const SENSITIVE_ATTR_PATTERN = /(token|secret|password|passwd|auth|session|csrf|api[-_]?key)/i;
const SENSITIVE_QUERY_PATTERN = /([?&](?:token|access_token|auth|session|password|key|secret)=)[^&]*/gi;
const CREDIT_CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g;

export function redactAttributes(
  attributes: Record<string, string>,
  tagName: string
): Record<string, string> {
  const redacted: Record<string, string> = {};
  const inputType = (attributes.type || '').toLowerCase();
  const isSecretInput =
    tagName.toLowerCase() === 'input' &&
    (inputType === 'password' || inputType === 'hidden');

  for (const [name, value] of Object.entries(attributes)) {
    const lower = name.toLowerCase();
    if (
      SENSITIVE_ATTR_NAMES.has(lower) ||
      SENSITIVE_ATTR_PATTERN.test(lower) ||
      (lower === 'value' && isSecretInput)
    ) {
      redacted[name] = '[redacted]';
      continue;
    }

    if (lower === 'href' || lower === 'src' || lower === 'action') {
      redacted[name] = redactUrl(value);
      continue;
    }

    redacted[name] = redactText(value);
  }

  return redacted;
}

export function redactText(value: string): string {
  if (!value) return value;
  return value
    .replace(SENSITIVE_QUERY_PATTERN, '$1[redacted]')
    .replace(CREDIT_CARD_PATTERN, '[redacted]');
}

function redactUrl(value: string): string {
  return redactText(value);
}
