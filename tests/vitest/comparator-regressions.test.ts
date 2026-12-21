import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';

import { compareLabels, compareStrings } from '@/shared/utilities/compare-labels';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PRODUCTION_DIRS = ['app', 'features', 'runtime', 'shared', 'modules'];
const COMPARATOR_OWNER = join('shared', 'utilities', 'compare-labels.ts');
const EXPENSIVE = /localeCompare\s*\(|new\s+Intl\.Collator\s*\(/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    if (!/\.(ts|tsx|js|jsx)$/.test(entry.name)) return [];
    if (/\.(test|spec|stories)\.[tj]sx?$/.test(entry.name) || path.includes('__tests__')) return [];
    return [path];
  });
}

describe('string comparison regressions', () => {
  it('orders deterministically without a collator', () => {
    const values = ['b', 'A', 'a', '10', '2', 'é'];
    assert.deepEqual([...values].sort(compareStrings), ['10', '2', 'A', 'a', 'b', 'é']);
    assert.equal(compareStrings('a', 'a'), 0);
    assert.ok(compareStrings('a', 'b') < 0);
    assert.ok(compareStrings('b', 'a') > 0);
  });

  it('keeps locale-aware label ordering through the shared comparator', () => {
    assert.equal(compareLabels('a', 'a'), 0);
    assert.ok(compareLabels('a', 'b') < 0);
    assert.ok(compareLabels('b', 'a') > 0);
  });

  it('never allocates a collator per comparison in production code', () => {
    const offenders = PRODUCTION_DIRS.flatMap((directory) => sourceFiles(join(ROOT, directory)))
      .filter((path) => !path.endsWith(COMPARATOR_OWNER))
      .flatMap((path) => readFileSync(path, 'utf8').split('\n')
        .map((line, index) => ({ line: line.trim(), number: index + 1 }))
        .filter(({ line }) => EXPENSIVE.test(line) && !line.startsWith('//'))
        .map(({ line, number }) => `${path.slice(ROOT.length)}:${number}: ${line}`));
    assert.deepEqual(offenders, [], 'Use compareLabels/compareStrings instead of per-call collators');
  });
});
