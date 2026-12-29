import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  tts: undefined as undefined | {
    initialize: ReturnType<typeof vi.fn>;
    generateSpeech: ReturnType<typeof vi.fn>;
    stopSpeech: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  },
}));

vi.mock('@/shared/platform/voice/local-wake-word/sherpa', () => ({
  loadSherpaRuntime: () => ({ TTS: mocks.tts }),
}));
vi.mock('@/shared/platform/voice/tts/models', () => ({
  getLocalTtsModelPaths: () => ({
    modelDir: 'file:///models/pocket',
    files: {
      lmFlow: 'lm_flow.int8.onnx',
      lmMain: 'lm_main.int8.onnx',
      encoder: 'encoder.onnx',
      decoder: 'decoder.int8.onnx',
      textConditioner: 'text_conditioner.onnx',
      vocab: 'vocab.json',
      tokenScores: 'token_scores.json',
    },
  }),
  getLocalTtsModelStatus: () => 'ready',
  getLocalTtsVoiceReferenceFile: () => 'file:///models/pocket/voice-javert.wav',
}));
vi.mock('@/shared/platform/voice/tts/player', () => ({
  deleteLocalTtsFile: mocks.deleteFile,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function loadRuntime() {
  vi.resetModules();
  mocks.deleteFile.mockReset();
  const tts = {
    initialize: vi.fn(async (_config: Record<string, unknown>) => ({ success: true, sampleRate: 24_000, numSpeakers: 1 })),
    generateSpeech: vi.fn(async (
      _text: string,
      options: Record<string, unknown>,
    ): Promise<{ success: boolean; filePath?: string }> => ({
      success: true,
      filePath: `/cache/${String(options.fileNamePrefix)}_123.wav`,
    })),
    stopSpeech: vi.fn(async () => ({ stopped: true })),
    release: vi.fn(async () => ({ released: true })),
  };
  mocks.tts = tts;
  const runtime = await import('@/shared/platform/voice/tts/runtime');
  return { runtime, tts };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Pocket TTS runtime', () => {
  it('uses the public Pocket configuration and a unique per-generation prefix', async () => {
    const { runtime, tts } = await loadRuntime();
    const first = await runtime.generateLocalTtsChunk('pocket-en-javert', 'hello');
    const second = await runtime.generateLocalTtsChunk('pocket-en-javert', 'world');

    assert.equal(tts.initialize.mock.calls.length, 1);
    const config = tts.initialize.mock.calls[0][0];
    assert.equal(config.ttsModelType, 'pocket');
    assert.equal(config.modelDir, 'file:///models/pocket');
    assert.equal(config.lmFlowFile, 'lm_flow.int8.onnx');
    assert.equal(config.tokenScoresFile, 'token_scores.json');
    assert.equal(config.provider, undefined);

    const firstOptions = tts.generateSpeech.mock.calls[0][1];
    const secondOptions = tts.generateSpeech.mock.calls[1][1];
    assert.equal(firstOptions.playAudio, false);
    assert.equal(firstOptions.referenceAudioFile, 'file:///models/pocket/voice-javert.wav');
    assert.equal(firstOptions.speakingRate, undefined);
    assert.equal(firstOptions.speakerId, undefined);
    assert.notEqual(firstOptions.fileNamePrefix, secondOptions.fileNamePrefix);
    assert.notEqual(first, second);

    await runtime.releaseLocalTtsRuntime();
    assert.equal(tts.release.mock.calls.length, 1);
  });

  it('ignores a delayed cancellation from an older speech run', async () => {
    const { runtime, tts } = await loadRuntime();
    const native = deferred<{ success: boolean; filePath?: string }>();
    tts.generateSpeech.mockReturnValueOnce(native.promise);

    const pending = runtime.generateLocalTtsChunk('pocket-en-javert', 'new run', { runId: 2 });
    await vi.waitFor(() => assert.equal(tts.generateSpeech.mock.calls.length, 1));
    runtime.stopLocalTtsGeneration(1);

    assert.equal(tts.stopSpeech.mock.calls.length, 0);
    const prefix = String(tts.generateSpeech.mock.calls[0][1].fileNamePrefix);
    native.resolve({ success: true, filePath: `/cache/${prefix}_123.wav` });
    assert.equal(await pending, `/cache/${prefix}_123.wav`);
    await runtime.releaseLocalTtsRuntime();
  });

  it('rejects a stopped caller immediately but waits for native inference before release', async () => {
    const { runtime, tts } = await loadRuntime();
    const native = deferred<{ success: boolean; filePath?: string }>();
    tts.generateSpeech.mockReturnValueOnce(native.promise);

    const pending = runtime.generateLocalTtsChunk('pocket-en-javert', 'long answer');
    await vi.waitFor(() => assert.equal(tts.generateSpeech.mock.calls.length, 1));
    runtime.stopLocalTtsGeneration(7);

    await assert.rejects(pending, /cancelled/);
    assert.equal(tts.stopSpeech.mock.calls.length, 1);

    const releasing = runtime.releaseLocalTtsRuntime();
    await Promise.resolve();
    assert.equal(tts.release.mock.calls.length, 0, 'native TTS must not be released while generation is outstanding');

    native.resolve({
      success: true,
      filePath: `/cache/${tts.generateSpeech.mock.calls[0][1].fileNamePrefix}_123.wav`,
    });
    await releasing;
    assert.equal(mocks.deleteFile.mock.calls.length, 1);
    assert.equal(tts.release.mock.calls.length, 1);
  });

  it('fails a new local request immediately while a cancelled generation is still draining', async () => {
    const { runtime, tts } = await loadRuntime();
    tts.generateSpeech.mockReturnValueOnce(new Promise(() => {}));

    const pending = runtime.generateLocalTtsChunk('pocket-en-javert', 'first');
    await vi.waitFor(() => assert.equal(tts.generateSpeech.mock.calls.length, 1));
    runtime.stopLocalTtsGeneration();
    await assert.rejects(pending, /cancelled/);

    await assert.rejects(
      runtime.generateLocalTtsChunk('pocket-en-javert', 'second'),
      /still finishing/,
    );
    assert.equal(tts.generateSpeech.mock.calls.length, 1);
  });

  it('times out an unresponsive generation without releasing or blocking another request on it', async () => {
    vi.useFakeTimers();
    const { runtime, tts } = await loadRuntime();
    tts.generateSpeech.mockReturnValueOnce(new Promise(() => {}));

    const pending = runtime.generateLocalTtsChunk('pocket-en-javert', 'never finishes');
    await vi.waitFor(() => assert.equal(tts.generateSpeech.mock.calls.length, 1));
    const rejection = assert.rejects(pending, /took too long/);
    await vi.advanceTimersByTimeAsync(60_000);
    await rejection;

    await assert.rejects(
      runtime.generateLocalTtsChunk('pocket-en-javert', 'next'),
      /still finishing/,
    );
    assert.equal(tts.release.mock.calls.length, 0);
  });

  it('rejects local speech immediately while release is waiting on unresolved initialization', async () => {
    const { runtime, tts } = await loadRuntime();
    const waiting = deferred<{ success: boolean; sampleRate: number; numSpeakers: number }>();
    tts.initialize.mockReturnValueOnce(waiting.promise);

    const first = runtime.generateLocalTtsChunk('pocket-en-javert', 'first');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(tts.initialize.mock.calls.length, 1);

    const releasing = runtime.releaseLocalTtsRuntime();
    await assert.rejects(
      runtime.generateLocalTtsChunk('pocket-en-javert', 'second'),
      /being released/,
    );
    assert.equal(tts.initialize.mock.calls.length, 1);

    waiting.resolve({ success: true, sampleRate: 24_000, numSpeakers: 1 });
    await assert.rejects(first, /released/);
    await releasing;
    assert.equal(tts.release.mock.calls.length, 1);
  });

  it('does not restart the initialization timeout for later requests', async () => {
    vi.useFakeTimers();
    const { runtime, tts } = await loadRuntime();
    tts.initialize.mockReturnValueOnce(new Promise(() => {}));

    const first = runtime.generateLocalTtsChunk('pocket-en-javert', 'first');
    await Promise.resolve();
    await Promise.resolve();
    const firstRejection = assert.rejects(first, /took too long/);
    await vi.advanceTimersByTimeAsync(20_000);
    await firstRejection;

    await assert.rejects(
      runtime.generateLocalTtsChunk('pocket-en-javert', 'second'),
      /took too long/,
    );
    assert.equal(tts.initialize.mock.calls.length, 1);
  });

  it('releases a model whose initialization finishes after teardown', async () => {
    const { runtime, tts } = await loadRuntime();
    const waiting = deferred<{ success: boolean; sampleRate: number; numSpeakers: number }>();
    tts.initialize.mockReturnValueOnce(waiting.promise);

    const pending = runtime.generateLocalTtsChunk('pocket-en-javert', 'hello');
    await vi.waitFor(() => assert.equal(tts.initialize.mock.calls.length, 1));
    const released = runtime.releaseLocalTtsRuntime();
    waiting.resolve({ success: true, sampleRate: 24_000, numSpeakers: 1 });

    await assert.rejects(pending, /released/);
    await released;
    assert.equal(tts.release.mock.calls.length, 1);
    assert.equal(tts.generateSpeech.mock.calls.length, 0);
  });
});
