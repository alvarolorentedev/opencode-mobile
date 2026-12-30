// @vitest-environment happy-dom

import '../helpers/cloud-link-platform';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { it } from 'vitest';

import { isUnattendedPermissions, UNATTENDED_PERMISSIONS } from '@/features/sessions/model/unattended-permissions';
import type { SessionPermissionRule } from '@/shared/protocol/opencode/types';

async function freePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = (listener.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}

it('applies Unattended session rules on a real OpenCode 2.6.5+ server without a model', async () => {
  const binary = process.env.OPENCODE_BIN || 'opencode';
  const version = spawnSync(binary, ['--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0, `Install OpenCode 2.6.5 or later or set OPENCODE_BIN: ${version.error || version.stderr}`);
  const match = version.stdout.trim().match(/v?(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, `Unexpected OpenCode version: ${version.stdout}`);
  const parsed = [Number(match[1]), Number(match[2]), Number(match[3])];
  const supported = parsed[0] > 2 || (parsed[0] === 2 && (parsed[1] > 6 || (parsed[1] === 6 && parsed[2] >= 5)));
  assert.ok(supported, `This fixture requires OpenCode 2.6.5 or later; found ${version.stdout.trim()}`);
  const supportsArtifactPublish = parsed[0] > 2 || (parsed[0] === 2 && (parsed[1] > 7 || (parsed[1] === 7 && parsed[2] >= 0)));
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'mobile-unattended-')));
  const directory = path.join(root, 'project');
  await mkdir(directory);
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const auth = { Authorization: `Basic ${Buffer.from('opencode:fixture').toString('base64')}` };
  let logs = '';
  let server: ReturnType<typeof spawn>;
  async function startServer() {
    const child = spawn(binary, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: directory,
      env: {
        NODE_ENV: 'test', PATH: process.env.PATH, TMPDIR: os.tmpdir(),
        XDG_CONFIG_HOME: path.join(root, 'config'), XDG_DATA_HOME: path.join(root, 'data'),
        XDG_CACHE_HOME: path.join(root, 'cache'), XDG_STATE_HOME: path.join(root, 'state'),
        OPENCODE_SERVER_PASSWORD: 'fixture',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (chunk) => { logs = (logs + chunk).slice(-12_000); });
    child.stderr!.on('data', (chunk) => { logs = (logs + chunk).slice(-12_000); });
    let ready = false;
    for (let attempt = 0; attempt < 300 && !ready; attempt += 1) {
      ready = await fetch(`${baseUrl}/api/info`, { headers: auth }).then((response) => response.ok, () => false);
      if (!ready) await delay(100);
    }
    assert.equal(ready, true, logs);
    return child;
  }
  server = await startServer();
  try {
    const { buildClient } = await import('@/shared/protocol/opencode/client');
    const client = buildClient({ serverUrl: baseUrl, directory, username: 'opencode', password: 'fixture' });
    const api = client.api!;
    const previous: SessionPermissionRule[] = [
      { action: 'edit', resource: '*', effect: 'deny' },
      { action: 'read', resource: '*', effect: 'ask' },
    ];
    const session = await api.session.create({
      title: 'Unattended fixture',
      agent: 'build',
      permissions: previous,
    });

    const waiting = await api.permission.create({ sessionID: session.id, action: 'read', resources: ['README.md'] });
    assert.equal(waiting.effect, 'ask');
    const canonical = [{ action: '*', resource: '*', effect: 'allow' }] as const;
    const baseline = { version: 1, sessionID: session.id, permissions: session.permissions ?? [] };
    await api.session.update({ sessionID: session.id, permissions: [...canonical], metadata: { 'opencodeMobile.unattendedBaseline': baseline } });
    const active = await api.session.get({ sessionID: session.id });
    assert.equal(isUnattendedPermissions(active.permissions), true);
    assert.equal(active.permissions?.[0]?.effect, 'allow');

    const allowed = await api.permission.create({ sessionID: session.id, action: 'read', resources: ['README.md'] });
    assert.equal(allowed.effect, 'allow');
    const pending = await api.permission.list({ sessionID: session.id });
    assert(pending.some((request) => request.id === waiting.id), 'activation must not settle a waiting request');
    await api.permission.reply({ sessionID: session.id, requestID: waiting.id, decision: 'reject' });

    // The session layer deliberately replaces the earlier edit deny.
    const replaced = await api.permission.create({ sessionID: session.id, action: 'edit', resources: ['notes.md'] });
    assert.equal(replaced.effect, 'allow');

    // Native server rules can still require an explicit named allow.
    if (supportsArtifactPublish) {
      const explicit = await api.permission.create({ sessionID: session.id, action: 'artifact_publish', resources: ['report.pdf'] });
      assert.equal(explicit.effect, 'ask');
      await api.permission.reply({ sessionID: session.id, requestID: explicit.id, decision: 'reject' });
    }

    // A client-supplied session ID, canonical permissions and baseline metadata
    // are accepted atomically by session.create on the minimum supported server.
    const createdId = 'ses_00000000000000000000000001';
    const atomic = await api.session.create({
      id: createdId,
      title: 'Atomic Unattended fixture',
      agent: 'build',
      permissions: [...UNATTENDED_PERMISSIONS],
      metadata: { 'opencodeMobile.unattendedBaseline': { version: 1, sessionID: createdId, permissions: previous } },
    });
    assert.equal(atomic.id, createdId);
    assert.equal(isUnattendedPermissions(atomic.permissions), true);
    assert.deepEqual(atomic.metadata?.['opencodeMobile.unattendedBaseline'], { version: 1, sessionID: createdId, permissions: previous });
    const allowedAtomic = await api.permission.create({ sessionID: createdId, action: 'read', resources: ['README.md'] });
    assert.equal(allowedAtomic.effect, 'allow');

    const child = await api.session.create({ parentID: session.id, title: 'Child fixture' });
    assert.equal(isUnattendedPermissions(child.permissions), true, 'a child copies the active rules');

    // A second native client can change the rules; nothing in the server restores them automatically.
    await api.session.update({ sessionID: session.id, permissions: [{ action: 'edit', resource: '*', effect: 'deny' }] });
    const changed = await api.session.get({ sessionID: session.id });
    assert.deepEqual(changed.permissions, [{ action: 'edit', resource: '*', effect: 'deny' }]);

    await api.session.update({ sessionID: session.id, permissions: [...canonical], metadata: { 'opencodeMobile.unattendedBaseline': baseline } });
    await api.session.update({ sessionID: session.id, permissions: baseline.permissions, metadata: {} });
    const restored = await api.session.get({ sessionID: session.id });
    assert.deepEqual(restored.permissions, baseline.permissions);
    assert.equal(restored.metadata?.['opencodeMobile.unattendedBaseline'], undefined);
    const childAfter = await api.session.get({ sessionID: child.id });
    assert.equal(isUnattendedPermissions(childAfter.permissions), true, 'parent disable does not cascade');

    server.kill();
    await once(server, 'exit');
    server = await startServer();
    const afterRestart = await buildClient({ serverUrl: baseUrl, directory, username: 'opencode', password: 'fixture' })
      .api!.session.get({ sessionID: session.id });
    assert.deepEqual(afterRestart.permissions, baseline.permissions);
    assert.equal(afterRestart.metadata?.['opencodeMobile.unattendedBaseline'], undefined);
  } finally {
    server.kill();
    await once(server, 'exit').catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
