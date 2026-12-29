import * as fs from 'fs';
import * as path from 'path';

export interface SuggestedPatch {
  oldLocator: string;
  newLocator: string | null;
  file: string | null;
  line: number | null;
  located: boolean;
  diff: string;
  suggestion: string;
  otherLocations?: Array<{ file: string; line: number }>;
}

type Value =
  | { type: 'string'; text: string }
  | { type: 'regex'; pattern: string; flags: string };

type ParsedKey =
  | { kind: 'raw'; raw: string }
  | { kind: 'getBy'; method: string; value?: Value; name?: Value; exact?: boolean };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function quoteValue(v: string): string {
  if (v.includes("'") && !v.includes('"')) {
    return `"${v.replace(/\\/g, '\\\\')}"`;
  }
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

export function healedSelectorToExpression(healedSelector: string): string {
  const patterns: Array<[RegExp, string]> = [
    [/^\[data-testid=["']([^"']*)["']\]$/, 'getByTestId'],
    [/^\[data-test-id=["']([^"']*)["']\]$/, 'getByTestId'],
    [/^\[placeholder=["']([^"']*)["']\]$/, 'getByPlaceholder'],
    [/^\[aria-label=["']([^"']*)["']\]$/, 'getByLabel'],
    [/^\[title=["']([^"']*)["']\]$/, 'getByTitle'],
  ];
  for (const [re, method] of patterns) {
    const m = re.exec(healedSelector);
    if (m) return `${method}(${quoteValue(m[1])})`;
  }
  return `locator(${quoteValue(healedSelector)})`;
}

function isRefinement(part: string): boolean {
  return /^nth=/.test(part) || part === 'filter';
}

function parseValue(src: string, start: number): { value: Value | null; end: number } {
  let i = start;
  while (i < src.length && src[i] === ' ') i++;
  if (i >= src.length) return { value: null, end: i };
  const c = src[i];
  if (c === '"' || c === "'" || c === '`') {
    const quote = c;
    let j = i + 1;
    let text = '';
    while (j < src.length && src[j] !== quote) {
      if (src[j] === '\\' && j + 1 < src.length) {
        text += src[j + 1];
        j += 2;
      } else {
        text += src[j];
        j++;
      }
    }
    return { value: { type: 'string', text }, end: j + 1 };
  }
  if (c === '/') {
    let j = i + 1;
    let pattern = '';
    while (j < src.length && src[j] !== '/') {
      if (src[j] === '\\' && j + 1 < src.length) {
        pattern += src[j] + src[j + 1];
        j += 2;
      } else {
        pattern += src[j];
        j++;
      }
    }
    j++;
    let flags = '';
    while (j < src.length && /[a-z]/i.test(src[j])) {
      flags += src[j];
      j++;
    }
    return { value: { type: 'regex', pattern, flags }, end: j };
  }
  return { value: null, end: i };
}

function parsePart(part: string): ParsedKey {
  const m = /^(getBy[A-Z][a-zA-Z]*)\((.*)\)$/.exec(part);
  if (!m) return { kind: 'raw', raw: part };
  const method = m[1];
  const inner = m[2];
  const first = parseValue(inner, 0);
  let i = first.end;
  let nameValue: Value | null = null;
  let exact = false;
  while (i < inner.length) {
    if (inner[i] === ',' || inner[i] === ' ') {
      i++;
      continue;
    }
    if (inner.slice(i, i + 5) === 'name=') {
      const r = parseValue(inner, i + 5);
      if (r.value) nameValue = r.value;
      i = r.end;
    } else if (inner.slice(i, i + 10) === 'exact=true') {
      exact = true;
      i += 10;
    } else {
      i++;
    }
  }
  const key: { kind: 'getBy'; method: string; value?: Value; name?: Value; exact?: boolean } = {
    kind: 'getBy',
    method,
  };
  if (first.value) key.value = first.value;
  if (nameValue) key.name = nameValue;
  if (exact) key.exact = true;
  return key;
}

function containsStringLiteral(line: string, text: string): boolean {
  const esc = escapeRegExp(text);
  return new RegExp(`(?:'${esc}'|"${esc}"|\`${esc}\`)`).test(line);
}

function containsRegexLiteral(line: string, pattern: string, flags: string): boolean {
  const esc = escapeRegExp(`/${pattern}/${flags}`);
  return new RegExp(esc).test(line);
}

function valueInLine(line: string, v: Value): boolean {
  if (v.type === 'string') return containsStringLiteral(line, v.text);
  return containsRegexLiteral(line, v.pattern, v.flags);
}

function lineMatches(line: string, key: ParsedKey): boolean {
  if (key.kind === 'raw') return containsStringLiteral(line, key.raw);
  if (!line.includes(`${key.method}(`)) return false;
  if (key.value && !valueInLine(line, key.value)) return false;
  if (key.name && !valueInLine(line, key.name)) return false;
  return true;
}

function findMatchingParen(s: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < s.length && s[i] !== quote) {
        if (s[i] === '\\') {
          i += 2;
          continue;
        }
        i++;
      }
      i++;
      continue;
    }
    if (c === '/') {
      let j = i - 1;
      while (j >= 0 && /\s/.test(s[j])) j--;
      const prev = j >= 0 ? s[j] : '';
      const regexContext = ['', '(', ',', '=', ':', '[', '{', '!', '&', '|', '?', ';'];
      if (regexContext.includes(prev)) {
        i++;
        while (i < s.length && s[i] !== '/') {
          if (s[i] === '\\') {
            i += 2;
            continue;
          }
          if (s[i] === '[') {
            i++;
            while (i < s.length && s[i] !== ']') {
              if (s[i] === '\\') {
                i += 2;
                continue;
              }
              i++;
            }
            i++;
            continue;
          }
          i++;
        }
        i++;
        while (i < s.length && /[a-z]/i.test(s[i])) i++;
        continue;
      }
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.healing-data',
  'playwright-report',
  'test-results',
  'blob-report',
  'coverage',
]);
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const MAX_FILES = 5000;
const MAX_SIZE = 1024 * 1024;

function walkFiles(root: string): string[] {
  const results: string[] = [];
  const stack: string[] = [root];
  while (stack.length > 0 && results.length < MAX_FILES) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (results.length >= MAX_FILES) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        stack.push(full);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.d.ts')) continue;
        if (!EXTS.has(path.extname(entry.name))) continue;
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_SIZE) continue;
        } catch {
          continue;
        }
        results.push(full);
      }
    }
  }
  return results;
}

export function findLocatorDeclaration(
  originalSelector: string,
  rootDir: string,
  testFile?: string,
): { file: string; line: number; text: string; others: Array<{ file: string; line: number }> } | null {
  try {
    const rawParts = originalSelector.split(' >> ');
    const parts = rawParts.filter((p) => !isRefinement(p));
    if (parts.length === 0) return null;
    const lastKey = parsePart(parts[parts.length - 1]);
    const parentKey = parts.length > 1 ? parsePart(parts[parts.length - 2]) : null;

    const files = walkFiles(rootDir);
    const normalizedTest = testFile ? testFile.replace(/\\/g, '/') : null;

    type Match = {
      file: string;
      line: number;
      text: string;
      hasParent: boolean;
      isPage: boolean;
      hasExact: boolean;
      isTest: boolean;
    };
    const matches: Match[] = [];

    for (const absFile of files) {
      let content: string;
      try {
        content = fs.readFileSync(absFile, 'utf8');
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!lineMatches(line, lastKey)) continue;
        const rel = path.relative(rootDir, absFile).replace(/\\/g, '/');
        const hasParent = parentKey ? lineMatches(line, parentKey) : true;
        const base = path.basename(absFile);
        const isPage = /(^|\/)pages?(\/|$)/i.test(rel) || /page/i.test(base);
        const wantExact = lastKey.kind === 'getBy' && lastKey.exact === true;
        const hasExact = wantExact ? /\bexact\b/.test(line) : true;
        const isTest = normalizedTest !== null && rel === normalizedTest;
        matches.push({ file: rel, line: i + 1, text: line, hasParent, isPage, hasExact, isTest });
      }
    }

    if (matches.length === 0) return null;

    const wantExact = lastKey.kind === 'getBy' && lastKey.exact === true;
    matches.sort((a, b) => {
      if (parentKey && a.hasParent !== b.hasParent) return a.hasParent ? -1 : 1;
      if (a.isPage !== b.isPage) return a.isPage ? -1 : 1;
      if (a.isTest !== b.isTest) return a.isTest ? 1 : -1;
      if (wantExact && a.hasExact !== b.hasExact) return a.hasExact ? -1 : 1;
      return 0;
    });

    const best = matches[0];
    const others = matches.slice(1).map((m) => ({ file: m.file, line: m.line }));
    return { file: best.file, line: best.line, text: best.text, others };
  } catch {
    return null;
  }
}

function buildUnifiedDiff(
  file: string,
  rootDir: string,
  lineNum: number,
  oldLine: string,
  newLine: string,
): string {
  let before: string | null = null;
  let after: string | null = null;
  try {
    const abs = path.isAbsolute(file) ? file : path.join(rootDir, file);
    const content = fs.readFileSync(abs, 'utf8');
    const lines = content.split(/\r?\n/);
    const idx = lineNum - 1;
    if (idx > 0) before = lines[idx - 1];
    if (idx >= 0 && idx < lines.length - 1) after = lines[idx + 1];
  } catch {
    // leave before/after null
  }

  const hasBefore = before !== null;
  const hasAfter = after !== null;
  const startLine = hasBefore ? lineNum - 1 : lineNum;
  const count = 1 + (hasBefore ? 1 : 0) + (hasAfter ? 1 : 0);

  let out = `--- a/${file}\n+++ b/${file}\n@@ -${startLine},${count} +${startLine},${count} @@\n`;
  if (hasBefore) out += ` ${before}\n`;
  out += `-${oldLine}\n`;
  out += `+${newLine}\n`;
  if (hasAfter) out += ` ${after}\n`;
  return out;
}

function keyToExpression(key: ParsedKey): string {
  if (key.kind === 'raw') return `locator(${quoteValue(key.raw)})`;
  const args: string[] = [];
  if (key.value) {
    if (key.value.type === 'string') args.push(quoteValue(key.value.text));
    else args.push(`/${key.value.pattern}/${key.value.flags}`);
  }
  const opts: string[] = [];
  if (key.name) {
    if (key.name.type === 'string') opts.push(`name: ${quoteValue(key.name.text)}`);
    else opts.push(`name: /${key.name.pattern}/${key.name.flags}`);
  }
  if (key.exact) opts.push('exact: true');
  if (opts.length > 0) args.push(`{ ${opts.join(', ')} }`);
  return `${key.method}(${args.join(', ')})`;
}

export function buildSuggestedPatch(
  event: { testFile: string; originalSelector: string; healedSelector: string | null; healed: boolean },
  rootDir: string,
): SuggestedPatch {
  const oldLocator = event.originalSelector;
  const newLocator = event.healedSelector;

  if (!event.healed || !newLocator) {
    return {
      oldLocator,
      newLocator,
      file: null,
      line: null,
      located: false,
      diff: '',
      suggestion: `No replacement was applied for ${oldLocator}; nothing to update in the source because the healing event did not produce a healed selector.`,
    };
  }

  const replacementExpression = healedSelectorToExpression(newLocator);
  const decl = findLocatorDeclaration(oldLocator, rootDir, event.testFile);

  if (!decl) {
    const diff =
      `# Could not locate the declaration of ${oldLocator} in the source files.\n` +
      `- ${oldLocator}\n` +
      `+ ${replacementExpression}\n`;
    return {
      oldLocator,
      newLocator,
      file: null,
      line: null,
      located: false,
      diff,
      suggestion: `Find the page object that declares ${oldLocator} and replace it with ${replacementExpression}.`,
    };
  }

  const rawParts = oldLocator.split(' >> ');
  const nonRefineParts = rawParts.filter((p) => !isRefinement(p));
  const hasRefinement = rawParts.length !== nonRefineParts.length;
  const lastKey = parsePart(nonRefineParts[nonRefineParts.length - 1]);
  const oldLine = decl.text;

  let newLine = oldLine;
  let isolated = false;

  if (!hasRefinement) {
    if (lastKey.kind === 'raw') {
      const rawSel = lastKey.raw;
      const quotes = ["'", '"', '`'];
      let litStart = -1;
      let litEnd = -1;
      for (const q of quotes) {
        const needle = `${q}${rawSel}${q}`;
        const idx = oldLine.indexOf(needle);
        if (idx !== -1) {
          litStart = idx;
          litEnd = idx + needle.length;
          break;
        }
      }
      if (litStart !== -1) {
        if (replacementExpression.startsWith('locator(')) {
          const inner = replacementExpression.slice('locator('.length, -1);
          newLine = oldLine.slice(0, litStart) + inner + oldLine.slice(litEnd);
          isolated = true;
        } else {
          const locatorStart = oldLine.lastIndexOf('locator(', litStart);
          if (locatorStart !== -1) {
            const openParen = locatorStart + 'locator'.length;
            const closeParen = findMatchingParen(oldLine, openParen);
            if (closeParen !== -1 && closeParen >= litEnd - 1) {
              newLine =
                oldLine.slice(0, locatorStart) + replacementExpression + oldLine.slice(closeParen + 1);
              isolated = true;
            }
          }
        }
      }
    } else {
      const callToken = `${lastKey.method}(`;
      const idx = oldLine.indexOf(callToken);
      if (idx !== -1) {
        const openParen = idx + lastKey.method.length;
        const closeParen = findMatchingParen(oldLine, openParen);
        if (closeParen !== -1) {
          newLine = oldLine.slice(0, idx) + replacementExpression + oldLine.slice(closeParen + 1);
          isolated = true;
        }
      }
    }
  }

  let diff: string;
  let suggestion: string;

  if (isolated) {
    diff = buildUnifiedDiff(decl.file, rootDir, decl.line, oldLine, newLine);
    const oldExpr = keyToExpression(lastKey);
    suggestion = `In ${decl.file} line ${decl.line}, replace ${oldExpr} with ${replacementExpression}.`;
  } else {
    diff =
      `# In ${decl.file}:${decl.line}, update the locator declaration manually.\n` +
      `- ${oldLocator}\n` +
      `+ ${replacementExpression}\n`;
    suggestion = `In ${decl.file} line ${decl.line}, update the locator declaration to use ${replacementExpression}.`;
  }

  const result: SuggestedPatch = {
    oldLocator,
    newLocator,
    file: decl.file,
    line: decl.line,
    located: true,
    diff,
    suggestion,
  };
  if (decl.others.length > 0) result.otherLocations = decl.others;
  return result;
}
