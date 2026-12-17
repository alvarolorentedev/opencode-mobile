export function contextUtilization(used?: number, limit?: number): number | undefined {
  if (used === undefined || limit === undefined || !Number.isFinite(used) || !Number.isFinite(limit) || used < 0 || limit <= 0) return undefined;
  return Math.min(used / limit, 1);
}

