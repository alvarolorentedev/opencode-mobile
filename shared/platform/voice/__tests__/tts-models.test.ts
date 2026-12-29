import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';

import type { SherpaRuntime } from '@/shared/platform/voice/local-wake-word/types';

const { platform } = vi.hoisted(() => ({ platform: { foss: false } }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { get foss() { return platform.foss; } } } } }));
vi.mock('expo-file-system', () => fakeFileSystem());
vi.mock('expo-crypto', () => ({}));
vi.mock('@/shared/platform/voice/local-wake-word/sherpa', () => ({ loadSherpaRuntime: () => ({ TTS: {} }) }));

function fakeFileSystem() {
  const join = (parent: string | { path: string }, name?: string) => {
    const base = typeof parent === 'string' ? parent : parent.path;
    return name === undefined ? base : `${base}/${name}`;
  };
  class Directory {
    path: string;
    constructor(parent: string | { path: string }, name?: string) {
      this.path = join(parent, name);
    }
    get uri() {
      return this.path.startsWith('file://') ? this.path : `file://${this.path}`;
    }
    get exists() {
      return true;
    }
  }
  class File {
    path: string;
    constructor(parent: string | { path: string }, name?: string) {
      this.path = join(parent, name);
    }
    get uri() {
      return this.path.startsWith('file://') ? this.path : `file://${this.path}`;
    }
    get exists() {
      return true;
    }
  }
  return { Directory, File, Paths: { document: '/documents', cache: '/cache' } };
}

describe('on-device voice model paths', () => {
  it('passes the Pocket file names relative to the model directory', async () => {
    const models = await import('@/shared/platform/voice/tts/models');
    const pocket = models.getLocalTtsModelPaths('pocket-en-2026-01-26');
    assert.ok(pocket);

    assert.equal(pocket.modelDir, 'file:///documents/opencode-tts/pocket-en-2026-01-26');
    assert.equal(pocket.files.lmMain, 'lm_main.int8.onnx');
    assert.equal(pocket.files.encoder, 'encoder.onnx');
    assert.equal(pocket.files.decoder, 'decoder.int8.onnx');
    assert.equal(pocket.files.vocab, 'vocab.json');
    assert.equal(pocket.files.tokenScores, 'token_scores.json');
    assert.equal(
      models.getLocalTtsVoiceReferenceFile('pocket-en-javert'),
      'file:///documents/opencode-tts/pocket-en-2026-01-26/voice-javert.wav',
    );
  });
});

describe('native Sherpa availability', () => {
  it('does not load the excluded native module in FOSS builds', async () => {
    vi.resetModules();
    platform.foss = true;
    const sherpa = await import('@/shared/platform/voice/local-wake-word/sherpa.native');
    const load = vi.fn(() => assert.fail('FOSS must not load the native module.'));

    assert.equal(sherpa.loadSherpaRuntime(load), undefined);
    assert.equal(load.mock.calls.length, 0);
  });

  it('still loads the native module in non-FOSS builds', async () => {
    vi.resetModules();
    platform.foss = false;
    const runtime = { TTS: {} } as SherpaRuntime;
    const sherpa = await import('@/shared/platform/voice/local-wake-word/sherpa.native');

    assert.equal(sherpa.loadSherpaRuntime(() => runtime), runtime);
  });
});
