import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  defaultEmulatorArchitecture,
  formatArchitectures,
  parseArchitectures,
} = require('../../scripts/android-architectures.cjs') as {
  defaultEmulatorArchitecture: (hostArch?: string) => string;
  formatArchitectures: (architectures: string[]) => string;
  parseArchitectures: (value: string | undefined, options?: { fallback?: string[] }) => string[];
};

describe('Android emulator architectures', () => {
  it('defaults the emulator ABI to the host architecture', () => {
    expect(defaultEmulatorArchitecture('x64')).toBe('x86_64');
    expect(defaultEmulatorArchitecture('arm64')).toBe('arm64-v8a');
    expect(defaultEmulatorArchitecture('ia32')).toBe('x86_64');
  });

  it('falls back to the release ABI when no override is given', () => {
    expect(parseArchitectures(undefined)).toEqual(['arm64-v8a']);
    expect(parseArchitectures('   ')).toEqual(['arm64-v8a']);
    expect(parseArchitectures('')).toEqual(['arm64-v8a']);
  });

  it('parses a comma or space separated ABI list and removes duplicates', () => {
    expect(parseArchitectures('x86_64')).toEqual(['x86_64']);
    expect(parseArchitectures('x86_64,arm64-v8a')).toEqual(['x86_64', 'arm64-v8a']);
    expect(parseArchitectures('x86_64 arm64-v8a x86_64')).toEqual(['x86_64', 'arm64-v8a']);
  });

  it('honours a custom fallback for emulator builds', () => {
    expect(parseArchitectures('', { fallback: ['x86_64'] })).toEqual(['x86_64']);
  });

  it('rejects separator-only lists instead of returning no architectures', () => {
    for (const value of [',', ',,,', ' , ', '\n,\t']) {
      expect(() => parseArchitectures(value)).toThrow(/No Android architecture/);
      expect(() => parseArchitectures(value, { fallback: ['x86_64'] })).toThrow(
        /No Android architecture/,
      );
    }
  });

  it('rejects unsupported architectures', () => {
    expect(() => parseArchitectures('mips')).toThrow(/Unsupported Android architecture/);
    expect(() => parseArchitectures('arm64-v8a,mips64')).toThrow(/mips64/);
  });

  it('formats the Gradle property value', () => {
    expect(formatArchitectures(['x86_64', 'arm64-v8a'])).toBe('x86_64,arm64-v8a');
    expect(parseArchitectures('x86_64')).toEqual(['x86_64']);
  });
});
