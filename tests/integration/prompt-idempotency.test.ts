import { describe, expect, it } from 'vitest';

const base = process.env.OPENCODE_REAL_SERVER_URL?.replace(/\/+$/, '');
const directory = process.env.OPENCODE_REAL_SERVER_DIRECTORY || '.';
const auth = process.env.OPENCODE_REAL_SERVER_AUTH;

function headers() {
  return {
    'content-type': 'application/json',
    ...(auth ? { authorization: `Basic ${Buffer.from(auth).toString('base64')}` } : {}),
  };
}

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${base}${path}`, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) } });
  const text = await response.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  return { response, body: body as { data?: unknown } };
}

async function prompt(sessionID: string, id: string) {
  return request(`/api/session/${encodeURIComponent(sessionID)}/prompt`, {
    method: 'POST',
    body: JSON.stringify({ id, text: 'idempotency probe', delivery: 'queue', resume: false }),
  });
}

// This test proves the server semantics independently of the fake server. It
// needs a real V2 server and is skipped unless OPENCODE_REAL_SERVER_URL is set.
// Run it against the minimum supported release (2.3.0) and the latest stable.
describe.skipIf(!base)('real server prompt idempotency', () => {
  it('admits one ID once, then readmits it after cancellation', async () => {
    const created = await request('/api/session', {
      method: 'POST',
      body: JSON.stringify({ location: { directory } }),
    });
    expect(created.response.ok).toBe(true);
    const sessionID = (created.body.data as { id: string }).id;
    const id = `msg_${'0'.repeat(12)}abcdefghijklmn`;

    const first = await prompt(sessionID, id);
    expect(first.response.ok).toBe(true);
    expect((first.body.data as { id: string }).id).toBe(id);

    const second = await prompt(sessionID, id);
    expect(second.response.ok).toBe(true);
    expect((second.body.data as { id: string }).id).toBe(id);

    const inbox = await request(`/api/session/${encodeURIComponent(sessionID)}/inbox`);
    expect((inbox.body.data as { id: string }[]).filter((item) => item.id === id)).toHaveLength(1);

    const cancelled = await request(`/api/session/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect(cancelled.response.status).toBe(204);

    // No cancellation tombstone exists: the same ID is admitted again. This is
    // exactly why the app never retries an ambiguous admission automatically.
    const readmitted = await prompt(sessionID, id);
    expect(readmitted.response.ok).toBe(true);
    expect((readmitted.body.data as { id: string }).id).toBe(id);
  });
});
