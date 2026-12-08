import { describe, expect, it } from 'vitest';

import { serverVersionSupport } from '@/shared/contracts/server-version';

describe('server version capabilities', () => {
  it('compares numeric release strings', () => {
    expect(serverVersionSupport('2.4.2', '2.4.0')).toBe('yes');
    expect(serverVersionSupport('2.3.9', '2.4.0')).toBe('no');
    expect(serverVersionSupport('2.4.0', '2.4.0')).toBe('yes');
    expect(serverVersionSupport('2.10.0', '2.4.0')).toBe('yes');
  });

  it('treats suffix and unknown versions as unknown or numeric', () => {
    expect(serverVersionSupport('2.0.0-fake', '2.4.0')).toBe('no');
    expect(serverVersionSupport('unknown', '2.4.0')).toBe('unknown');
    expect(serverVersionSupport(undefined, '2.4.0')).toBe('unknown');
    expect(serverVersionSupport('2.4', '2.4.0')).toBe('unknown');
  });
});
