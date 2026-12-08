import type { SessionMessageRecord } from '@/shared/presentation/format/types';
import type { Part } from '@/shared/protocol/opencode/types';

// Record equality covers BOTH parts and info. toTranscriptEntry reads
// record.info.error (via getMessageError) — if the server adds an error
// post-hoc without changing parts, ignoring info would silently drop the
// error banner AND poison the WeakMap cache. JSON.stringify is cheap here:
// info is small metadata (id/role/time/error) and the network/parse cost of
// the fetch has already been paid.
// User prompts never change after admission. Comparing their parts directly
// avoids allocating a multi-megabyte string for an inline attachment on every
// page merge.
function userPartsEqual(prior: Part[], record: Part[]) {
  if (prior.length !== record.length) return false;
  for (let index = 0; index < prior.length; index += 1) {
    const left = prior[index];
    const right = record[index];
    if (left.type !== right.type || left.id !== right.id) return false;
    if (left.type === 'text' && right.type === 'text' && left.text !== right.text) return false;
    if (left.type === 'file' && right.type === 'file') {
      if (left.url !== right.url || left.mime !== right.mime || left.filename !== right.filename) return false;
    }
  }
  return true;
}

function sessionMessageRecordsEqual(prior: SessionMessageRecord, record: SessionMessageRecord) {
  if (prior === record) return true;
  if (prior.parts.length !== record.parts.length) return false;
  const partsEqual = prior.info.role === 'user' && record.info.role === 'user'
    ? userPartsEqual(prior.parts, record.parts)
    : JSON.stringify(prior.parts) === JSON.stringify(record.parts);
  return partsEqual && JSON.stringify(prior.info) === JSON.stringify(record.info);
}

// A page is a contiguous slice of durable server order. When a response arrives
// after a newer window has already been applied it can still contain records
// the newer window no longer holds (for example the prompt that started the
// turn). Place unseen records next to the page anchor they follow instead of
// blindly appending them, otherwise an older prompt can land below newer
// assistant replies. `applyUpdates` is false for stale pages so they can fill
// gaps without rolling a streamed assistant record back to an earlier snapshot.
type MergeSessionMessageWindowOptions = {
  applyUpdates?: boolean;
  adoptUnknownWindow?: boolean;
  // V2 only: never replace a completed assistant with an older or incomplete
  // snapshot. V1 and intentional window rewrites keep their existing behavior.
  protectCompleted?: boolean;
};

// A read can race the stream. Keep a completed record unless the fetched one
// starts a later attempt or carries an equal/newer completion.
export function isOlderMessageRecord(prior: SessionMessageRecord, next: SessionMessageRecord) {
  if (next.info.time.created < prior.info.time.created) return true;
  if (next.info.time.created > prior.info.time.created) return false;
  return prior.info.time.completed !== undefined
    && (next.info.time.completed === undefined || next.info.time.completed < prior.info.time.completed);
}

function mergeKnownRecordUpdates(previous: SessionMessageRecord[], fetched: SessionMessageRecord[], protectCompleted: boolean) {
  const previousIndexById = new Map<string, number>();
  for (let index = 0; index < previous.length; index += 1) {
    previousIndexById.set(previous[index].info.id, index);
  }

  let merged: SessionMessageRecord[] | undefined;
  for (const record of fetched) {
    const index = previousIndexById.get(record.info.id);
    if (index === undefined) continue;
    const prior = (merged ?? previous)[index];
    if (protectCompleted && isOlderMessageRecord(prior, record)) continue;
    if (!sessionMessageRecordsEqual(prior, record)) {
      if (!merged) merged = previous.slice();
      merged[index] = record;
    }
  }

  return merged ?? previous;
}

// Merge a freshly fetched page into the window already held in memory. Known
// records are replaced in place when their content changed; unseen records are
// inserted at their page-relative position. Record object references are
// preserved for unchanged messages so toTranscriptEntry's WeakMap cache keeps
// skipping the tokenization pass. The array reference is preserved when nothing
// changed, letting downstream useMemos skip.
export function mergeSessionMessageWindow(
  previous: SessionMessageRecord[],
  fetched: SessionMessageRecord[],
  options: MergeSessionMessageWindowOptions = {},
): SessionMessageRecord[] {
  if (previous.length === 0) {
    return fetched;
  }
  if (fetched.length === 0) {
    return previous;
  }

  const { applyUpdates = true, adoptUnknownWindow = true, protectCompleted = false } = options;
  const previousIndexById = new Map<string, number>();
  for (let index = 0; index < previous.length; index += 1) {
    previousIndexById.set(previous[index].info.id, index);
  }

  if (!fetched.some((record) => previousIndexById.has(record.info.id))) {
    // A burst larger than one page landed, or a stale page arrived late.
    // Callers disable adoption for stale pages so they cannot replace a newer
    // window with an older one.
    return adoptUnknownWindow ? fetched : previous;
  }

  let merged = previous.slice();
  let inserted = 0;
  let lastAnchorIndex = -1;
  let changed = false;
  let pending: SessionMessageRecord[] = [];
  const pendingIds = new Set<string>();

  const flushPending = (beforeAnchorIndex?: number) => {
    if (pending.length === 0) return;
    // Unseen records before the first anchor belong in front of it. Records
    // after an anchor belong immediately after that anchor: if the page is
    // stale, newer held records may follow and must stay below it.
    const insertAt = lastAnchorIndex < 0
      ? (beforeAnchorIndex ?? 0) + inserted
      : lastAnchorIndex + inserted + 1;
    merged.splice(insertAt, 0, ...pending);
    inserted += pending.length;
    pending = [];
    pendingIds.clear();
    changed = true;
  };

  for (const record of fetched) {
    const previousIndex = previousIndexById.get(record.info.id);
    if (previousIndex === undefined) {
      if (!pendingIds.has(record.info.id)) {
        pendingIds.add(record.info.id);
        pending.push(record);
      }
      continue;
    }

    if (previousIndex < lastAnchorIndex) {
      // The page is not a contiguous slice of the held window. Keep held order
      // and only apply updates that can be placed unambiguously.
      return applyUpdates ? mergeKnownRecordUpdates(previous, fetched, protectCompleted) : previous;
    }

    flushPending(previousIndex);
    lastAnchorIndex = previousIndex;
    if (!applyUpdates) continue;

    const currentIndex = previousIndex + inserted;
    const prior = merged[currentIndex];
    if (protectCompleted && isOlderMessageRecord(prior, record)) continue;
    if (!sessionMessageRecordsEqual(prior, record)) {
      merged[currentIndex] = record;
      changed = true;
    }
  }

  flushPending();
  return changed ? merged : previous;
}

// Prepend an *older* page fetched while scrolling up. Records already present
// are dropped (pages can overlap at the cursor), so the result stays a single
// deduped contiguous window with `previous` order preserved.
export function prependSessionMessageHistory(previous: SessionMessageRecord[], older: SessionMessageRecord[]): SessionMessageRecord[] {
  if (older.length === 0) {
    return previous;
  }

  const known = new Set(previous.map((record) => record.info.id));
  const additions = older.filter((record) => !known.has(record.info.id));
  if (additions.length === 0) {
    return previous;
  }

  return [...additions, ...previous];
}
