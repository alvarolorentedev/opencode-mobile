// Server capabilities are additive and versioned by the release string reported
// at /api/info. A missing or non-numeric version is unknown, not unsupported:
// callers may attempt the operation and classify a 404/405 themselves.
export type VersionSupport = 'yes' | 'no' | 'unknown';

function components(version: string | undefined) {
  const match = version?.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] as const : undefined;
}

export function serverVersionSupport(version: string | undefined, minimum: string): VersionSupport {
  const current = components(version);
  const floor = components(minimum);
  if (!current || !floor) return 'unknown';
  for (let index = 0; index < 3; index += 1) {
    if (current[index] > floor[index]) return 'yes';
    if (current[index] < floor[index]) return 'no';
  }
  return 'yes';
}
