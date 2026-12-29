import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, number>());
const dirs = vi.hoisted(() => new Set<string>(['/documents', '/cache']));
const state = vi.hoisted(() => ({ extractFails: false, moveFails: false, downloads: [] as string[] }));

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { foss: false } } } }));
vi.mock('expo-crypto', () => ({}));
vi.mock('@/shared/platform/voice/model-files', () => ({
  downloadVerified: async (_url: string, file: { path: string }, bytes: number) => {
    state.downloads.push(file.path);
    files.set(file.path, bytes);
  },
}));
vi.mock('@/shared/platform/voice/local-wake-word/sherpa', () => ({
  loadSherpaRuntime: () => ({
    TTS: {},
    Archive: {
      extractTarBz2: async (_source: string, target: string) => {
        if (state.extractFails) {
          return { success: false, message: 'extract failed' };
        }
        const root = `${target.replace(/^file:\/\//, '')}/sherpa-onnx-pocket-tts-int8-2026-01-26`;
        dirs.add(root);
        for (const file of [
          'lm_flow.int8.onnx', 'lm_main.int8.onnx', 'encoder.onnx', 'decoder.int8.onnx',
          'text_conditioner.onnx', 'vocab.json', 'token_scores.json',
        ]) {
          files.set(`${root}/${file}`, 1);
        }
        return { success: true, message: 'ok' };
      },
    },
  }),
}));

function pathOf(parent: string | { path: string }, name?: string) {
  const base = typeof parent === 'string' ? parent : parent.path;
  return name === undefined ? base : `${base}/${name}`;
}

function deleteTree(target: string) {
  for (const dir of [...dirs]) {
    if (dir === target || dir.startsWith(`${target}/`)) dirs.delete(dir);
  }
  for (const file of [...files.keys()]) {
    if (file.startsWith(`${target}/`)) files.delete(file);
  }
}

function moveTree(source: string, target: string) {
  for (const dir of [...dirs]) {
    if (dir === source || dir.startsWith(`${source}/`)) {
      dirs.delete(dir);
      dirs.add(`${target}${dir.slice(source.length)}`);
    }
  }
  for (const file of [...files.keys()]) {
    if (file.startsWith(`${source}/`)) {
      const size = files.get(file)!;
      files.delete(file);
      files.set(`${target}${file.slice(source.length)}`, size);
    }
  }
}

vi.mock('expo-file-system', () => {
  class Directory {
    path: string;
    constructor(parent: string | { path: string }, name?: string) { this.path = pathOf(parent, name); }
    get uri() { return `file://${this.path}`; }
    get exists() { return dirs.has(this.path); }
    get size() { return [...files].filter(([file]) => file.startsWith(`${this.path}/`)).reduce((sum, [, size]) => sum + size, 0); }
    create() { dirs.add(this.path); }
    delete() { deleteTree(this.path); }
    async move(destination: Directory) {
      await Promise.resolve();
      if (state.moveFails && this.path.includes('.installing/')) {
        state.moveFails = false;
        throw new Error('move failed');
      }
      moveTree(this.path, destination.path);
      // Expo updates the moved source object to its new location.
      this.path = destination.path;
    }
    list() {
      const entries: (Directory | File)[] = [];
      for (const dir of dirs) {
        if (dir.startsWith(`${this.path}/`) && !dir.slice(this.path.length + 1).includes('/')) {
          entries.push(new Directory(this.path, dir.slice(this.path.length + 1)));
        }
      }
      for (const file of files.keys()) {
        if (file.startsWith(`${this.path}/`) && !file.slice(this.path.length + 1).includes('/')) {
          entries.push(new File(this.path, file.slice(this.path.length + 1)));
        }
      }
      return entries;
    }
  }
  class File {
    path: string;
    constructor(parent: string | { path: string }, name?: string) { this.path = pathOf(parent, name); }
    get uri() { return `file://${this.path}`; }
    get exists() { return files.has(this.path); }
    get size() { return files.get(this.path); }
    delete() { files.delete(this.path); }
  }
  return { Directory, File, Paths: { document: '/documents', cache: '/cache' } };
});

beforeEach(() => {
  files.clear();
  dirs.clear();
  dirs.add('/documents');
  dirs.add('/cache');
  state.extractFails = false;
  state.moveFails = false;
  state.downloads = [];
});
afterEach(() => vi.clearAllMocks());

describe('Pocket model installation', () => {
  it('verifies model and voice assets in staging before publishing the model', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    assert.equal(models.getLocalTtsModelStatus('pocket-en-2026-01-26'), 'missing');

    await models.installLocalTtsModel('pocket-en-2026-01-26');

    assert.equal(models.getLocalTtsModelStatus('pocket-en-2026-01-26'), 'ready');
    assert.deepEqual(state.downloads.map((file) => file.split('/').pop()), [
      'opencode-tts-pocket-en-2026-01-26.tar.bz2',
      'voice-javert.wav',
      'voice-marius.wav',
    ]);
    assert.ok(files.has('/documents/opencode-tts/pocket-en-2026-01-26/voice-marius.wav'));
    assert.equal(files.has('/documents/opencode-tts/pocket-en-2026-01-26.installing'), false);
  });

  it('replaces an incomplete model only after the replacement validates', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    await models.installLocalTtsModel('pocket-en-2026-01-26');
    files.delete('/documents/opencode-tts/pocket-en-2026-01-26/voice-javert.wav');

    await models.installLocalTtsModel('pocket-en-2026-01-26');

    assert.equal(models.getLocalTtsModelStatus('pocket-en-2026-01-26'), 'ready');
    assert.equal(dirs.has('/documents/opencode-tts/pocket-en-2026-01-26.backup'), false);
  });

  it('keeps an existing model when a repair fails before validation', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    await models.installLocalTtsModel('pocket-en-2026-01-26');
    const voiceFile = '/documents/opencode-tts/pocket-en-2026-01-26/voice-javert.wav';
    files.delete(voiceFile);
    state.extractFails = true;

    await assert.rejects(models.installLocalTtsModel('pocket-en-2026-01-26'), /extract failed/);

    assert.equal(models.getLocalTtsModelStatus('pocket-en-2026-01-26'), 'missing');
    assert.ok(files.has('/documents/opencode-tts/pocket-en-2026-01-26/lm_main.int8.onnx'));
    assert.equal(dirs.has('/documents/opencode-tts/pocket-en-2026-01-26.backup'), false);
  });

  it('restores the previous model when replacement fails after moving it aside', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    await models.installLocalTtsModel('pocket-en-2026-01-26');
    files.delete('/documents/opencode-tts/pocket-en-2026-01-26/voice-javert.wav');
    files.set('/documents/opencode-tts/pocket-en-2026-01-26/preserved-marker', 1);
    state.moveFails = true;

    await assert.rejects(models.installLocalTtsModel('pocket-en-2026-01-26'), /move failed/);

    assert.ok(files.has('/documents/opencode-tts/pocket-en-2026-01-26/preserved-marker'));
    assert.equal(dirs.has('/documents/opencode-tts/pocket-en-2026-01-26.backup'), false);
  });

  it('accounts for known legacy models but preserves them until explicit cleanup', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    const legacyFile = '/documents/opencode-tts/piper-es/es_ES-davefx-medium.onnx';
    const unknownFile = '/documents/opencode-tts/unknown-model/file.bin';
    dirs.add('/documents/opencode-tts/piper-es');
    files.set(legacyFile, 123);
    dirs.add('/documents/opencode-tts/unknown-model');
    files.set(unknownFile, 321);

    await models.cleanupLocalTtsStaging();
    await models.removeLocalTtsModel('pocket-en-2026-01-26');

    assert.equal(models.getLegacyLocalTtsStorageBytes(), 123);
    assert.equal(models.getLocalTtsStorageBytes(), 123);
    assert.ok(files.has(legacyFile));
    assert.ok(files.has(unknownFile));

    await models.removeLegacyLocalTtsModels();

    assert.equal(models.getLegacyLocalTtsStorageBytes(), 0);
    assert.equal(files.has(legacyFile), false);
    assert.ok(files.has(unknownFile));
  });

  it('restores a complete backup after an interrupted replacement', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    await models.installLocalTtsModel('pocket-en-2026-01-26');
    moveTree(
      '/documents/opencode-tts/pocket-en-2026-01-26',
      '/documents/opencode-tts/pocket-en-2026-01-26.backup',
    );

    await models.cleanupLocalTtsStaging();

    assert.equal(models.getLocalTtsModelStatus('pocket-en-2026-01-26'), 'ready');
    assert.equal(dirs.has('/documents/opencode-tts/pocket-en-2026-01-26.backup'), false);
  });
});
