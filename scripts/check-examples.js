#!/usr/bin/env node
/**
 * Verifies that the documented examples follow the Page Object Model and run:
 *
 *   1. Documented test examples must not declare or use locators inline, and
 *      must not reach for healablePage directly. Locators and assertions
 *      belong in page objects; tests call action and assertion methods.
 *      Checked sources: README.md and example specs, plus examples/**\/*.md,
 *      CONTRIBUTING.md, the text printed by bin/init.js, and header comments
 *      in src/*.ts.
 *   2. examples/basic-usage typechecks against the built dist.
 *   3. examples/basic-usage runs in Chromium against the built package and
 *      its bundled sample app.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const errors = [];

const INLINE_LOCATOR_RE =
  /\b(healablePage|page|this\.page|this\.healablePage)\.(locator|getByRole|getByLabel|getByText|getByTestId|getByPlaceholder|getByAltText|getByTitle|frameLocator)\s*\(/;
const HEALABLE_PAGE_RE = /\bhealablePage\b/;

function testBodies(source) {
  const bodies = [];
  const testRe = /\btest(\.step|\.only|\.skip)?\s*\(\s*(['"\x60])[^'"\x60]+\2\s*,\s*(async\s*)?\(/g;
  let match;
  while ((match = testRe.exec(source)) !== null) {
    const arrowIdx = source.indexOf('=>', match.index + match[0].length);
    if (arrowIdx === -1) continue;
    const openIdx = source.indexOf('{', arrowIdx);
    if (openIdx === -1) continue;
    let depth = 0;
    let i = openIdx;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    bodies.push({ start: openIdx, body: source.slice(openIdx, i) });
  }
  return bodies;
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function checkSource(label, source, lineOffset = 0) {
  for (const { start, body } of testBodies(source)) {
    for (const [re, why] of [
      [INLINE_LOCATOR_RE, 'inline locator'],
      [HEALABLE_PAGE_RE, 'direct healablePage use'],
    ]) {
      const hit = body.match(re);
      if (hit) {
        const line = lineOffset + lineOf(source, start + body.indexOf(hit[0]));
        errors.push(label + ':' + line + '  ' + why + ' "' + hit[0] + '" inside a test body - use page-object action and assertion methods');
      }
    }
  }
}

function walk(dir, accept, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(abs, accept, out);
    } else if (accept(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

function checkFile(abs) {
  checkSource(path.relative(root, abs), fs.readFileSync(abs, 'utf8'));
}

function checkMarkdown(abs) {
  const source = fs.readFileSync(abs, 'utf8');
  const rel = path.relative(root, abs);
  const fenceRe = /\x60\x60\x60(ts|typescript|js|javascript)\n([\s\S]*?)\x60\x60\x60/g;
  let m;
  while ((m = fenceRe.exec(source)) !== null) {
    if (!/\btest\s*\(/.test(m[2])) continue;
    checkSource(rel, m[2], lineOf(source, m.index) );
  }
}

checkMarkdown(path.join(root, 'README.md'));
checkMarkdown(path.join(root, 'CONTRIBUTING.md'));
for (const abs of walk(path.join(root, 'examples'), (n) => n.endsWith('.md'))) checkMarkdown(abs);
for (const abs of walk(path.join(root, 'examples'), (n) => n.endsWith('.spec.ts'))) checkFile(abs);
checkFile(path.join(root, 'bin', 'init.js'));
for (const abs of walk(path.join(root, 'src'), (n) => n.endsWith('.ts'))) {
  // Only the leading doc comment of each source file is user-facing.
  const source = fs.readFileSync(abs, 'utf8');
  const header = source.match(/^\s*\/\*\*[\s\S]*?\*\//);
  if (header) checkSource(path.relative(root, abs), header[0].replace(/^\s*\*\s?/gm, ''));
}

if (errors.length > 0) {
  console.error('check-examples: documented test examples must use page objects:');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}

const exampleDir = path.join(root, 'examples', 'basic-usage');

// Link the package root into node_modules so the example resolves the built
// package the same way an installed consumer would.
const linkDir = path.join(root, 'node_modules', 'playwright-self-healing');
let createdLink = false;
if (!fs.existsSync(linkDir)) {
  fs.symlinkSync(root, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  createdLink = true;
}
try {
  try {
    execSync('npx tsc --noEmit -p "' + path.join(exampleDir, 'tsconfig.json') + '"', { cwd: root, stdio: 'inherit' });
  } catch {
    console.error('check-examples: examples/basic-usage failed to typecheck');
    process.exitCode = 1;
  }
  if (!process.exitCode) {
    try {
      execSync('npx playwright test --project=chromium', { cwd: exampleDir, stdio: 'inherit' });
    } catch {
      console.error('check-examples: examples/basic-usage failed to run');
      process.exitCode = 1;
    }
  }
} finally {
  // Remove only the link itself (junction on Windows, symlink elsewhere).
  // Never delete recursively here: that could follow the link into the repository.
  if (createdLink && fs.existsSync(path.dirname(linkDir))) {
    let linkStat = null;
    try { linkStat = fs.lstatSync(linkDir); } catch { linkStat = null; }
    if (linkStat && linkStat.isSymbolicLink()) {
      try {
        fs.unlinkSync(linkDir);
      } catch {
        fs.rmdirSync(linkDir);
      }
    }
  }
  fs.rmSync(path.join(exampleDir, '.healing-data'), { recursive: true, force: true });
  fs.rmSync(path.join(exampleDir, 'test-results'), { recursive: true, force: true });
  fs.rmSync(path.join(exampleDir, 'playwright-report'), { recursive: true, force: true });
}

if (!process.exitCode) {
  console.log('check-examples: documented examples use page objects, typecheck, and pass.');
}
