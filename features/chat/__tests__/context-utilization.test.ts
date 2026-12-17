import { describe, expect, it } from 'vitest';
import { contextUtilization } from '@/features/chat/model/context-utilization';

describe('context utilization', () => {
  it('handles unknown or invalid limits and clamps overflow', () => {
    expect(contextUtilization(50, 100)).toBe(0.5);
    expect(contextUtilization(0, 100)).toBe(0);
    expect(contextUtilization(200, 100)).toBe(1);
    expect(contextUtilization(1, 0)).toBeUndefined();
    expect(contextUtilization(undefined, 10)).toBeUndefined();
    expect(contextUtilization(NaN, 10)).toBeUndefined();
  });
});
