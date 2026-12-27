/**
 * Portable path helpers for snapshot keys.
 *
 * Absolute OS paths cannot be shared between a developer machine and CI,
 * or between Windows and Linux. Snapshot keys therefore store test files
 * relative to the current working directory, using forward slashes.
 */

import * as path from 'path';

export function normalizeTestFile(testFile: string, cwd: string = process.cwd()): string {
  if (!testFile) return testFile;

  const normalizedInput = testFile.replace(/\\/g, '/');
  if (!path.isAbsolute(testFile) && !/^[A-Za-z]:\//.test(normalizedInput)) {
    return normalizedInput.replace(/^\.\//, '');
  }

  const relative = path.relative(cwd, testFile);
  if (!relative || relative.startsWith('..')) {
    return normalizedInput;
  }
  return relative.split(path.sep).join('/');
}

export function snapshotLookupFiles(testFile: string, cwd: string = process.cwd()): string[] {
  const portable = normalizeTestFile(testFile, cwd);
  const absolute = path.isAbsolute(testFile) ? testFile : path.resolve(cwd, portable || testFile);
  const candidates = [
    portable,
    testFile,
    absolute,
    absolute.replace(/\\/g, '/'),
    testFile.replace(/\\/g, '/'),
  ];
  return [...new Set(candidates.filter(Boolean))];
}
