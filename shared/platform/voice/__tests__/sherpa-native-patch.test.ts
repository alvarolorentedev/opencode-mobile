import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';

describe('Sherpa 3.1 native patch', () => {
  const patch = readFileSync('patches/@siteed+sherpa-onnx.rn+3.1.0.patch', 'utf8');

  it('only patches keyword spotting and leaves upstream TTS native files untouched', () => {
    const files = [...patch.matchAll(/^diff --git a\/(\S+) b\//gm)].map((match) => match[1]);
    assert.deepEqual(files, [
      'node_modules/@siteed/sherpa-onnx.rn/android/src/main/kotlin/net/siteed/sherpaonnx/handlers/KWSHandler.kt',
      'node_modules/@siteed/sherpa-onnx.rn/ios/handlers/SherpaOnnxKWSHandler.swift',
    ]);
    assert.doesNotMatch(patch, /Tts\.kt|SherpaOnnxTtsHandler/);
  });

  it('reads a keyword result before another decode can consume it on both platforms', () => {
    assert.match(patch, /decodeCount\+\+[\s\S]*getResult\(stream!!\)[\s\S]*break/);
    assert.match(patch, /SherpaOnnxDecodeKeywordStream[\s\S]*SherpaOnnxGetKeywordResult[\s\S]*break/);
  });
});
