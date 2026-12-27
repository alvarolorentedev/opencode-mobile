import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('Android update deferred install', () => {
  it('uses the upstream deferred-install API without a local patch', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.dependencies['expo-in-app-updates']).toBe('0.14.0');
    expect(existsSync('patches/expo-in-app-updates+0.13.0.patch')).toBe(false);
    const source = readFileSync('shared/platform/android-app-updates.ts', 'utf8');
    expect(source).toContain('info.readyToInstall');
    expect(source).toContain('autoComplete: false');
    expect(source).toContain('module.completeUpdate()');
    const upstream = readFileSync('node_modules/expo-in-app-updates/build/index.d.ts', 'utf8');
    expect(upstream).toContain('completeUpdate');
    expect(upstream).toContain('autoComplete');
  });
});
