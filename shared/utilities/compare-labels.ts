// Hermes allocates a native collator for each localeCompare call. Reuse one
// across user-facing label sorts instead of allocating inside the comparator.
export const compareLabels = new Intl.Collator().compare;

// Deterministic ordering for ids, keys, paths and timestamps: no collator.
export function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}
