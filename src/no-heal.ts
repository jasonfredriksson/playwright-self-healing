/**
 * Token-aware matching for selectors that must never be healed.
 *
 * Patterns are matched as whole tokens so a guard like "check" excludes
 * `#check-btn` and `.form-check` without blocking `#checkout-btn`.
 * Patterns written as `/regex/flags` are treated as regular expressions.
 */

export function selectorMatchesNoHealPattern(selector: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;

  const regexLiteral = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (regexLiteral) {
    try {
      return new RegExp(regexLiteral[1], regexLiteral[2]).test(selector);
    } catch {
      return false;
    }
  }

  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenAware = new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?:$|[^A-Za-z0-9])`, 'i');
  return tokenAware.test(selector);
}

export function selectorMatchesAnyNoHealPattern(selector: string, patterns: string[]): boolean {
  return patterns.some((pattern) => selectorMatchesNoHealPattern(selector, pattern));
}
