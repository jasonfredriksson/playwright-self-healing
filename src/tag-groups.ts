/**
 * Shared tag-similarity groups used by candidate scanning and scoring.
 */

export const SIMILAR_TAG_GROUPS: string[][] = [
  ['div', 'section', 'article', 'main', 'aside'],
  ['a', 'button'],
  ['input', 'textarea'],
  ['ul', 'ol'],
  ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  ['span', 'label', 'p'],
  ['button', 'input'],
];

export function similarTagsFor(tag: string): string[] {
  const normalized = tag.toLowerCase();
  const tags = new Set<string>([normalized]);
  for (const group of SIMILAR_TAG_GROUPS) {
    if (group.includes(normalized)) {
      for (const member of group) tags.add(member);
    }
  }
  return [...tags];
}

export function compareTagNames(stored: string, candidate: string): number {
  const a = stored.toLowerCase();
  const b = candidate.toLowerCase();
  if (a === b) return 1.0;

  for (const group of SIMILAR_TAG_GROUPS) {
    if (group.includes(a) && group.includes(b)) {
      return 0.5;
    }
  }
  return 0.0;
}
