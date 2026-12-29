import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import * as catalog from '@/shared/platform/voice/tts/catalog';

describe('on-device voice catalog', () => {
  it('ships one Pocket English model with two fixed reference voices', () => {
    assert.equal(catalog.LOCAL_TTS_MODELS.length, 1);
    assert.equal(catalog.LOCAL_TTS_VOICES.length, 2);

    const model = catalog.LOCAL_TTS_MODELS[0];
    assert.equal(model.id, 'pocket-en-2026-01-26');
    assert.equal(model.family, 'pocket');
    assert.match(model.tarballSha256, /^[a-f0-9]{64}$/);
    assert.equal(model.tarballBytes, 98_337_865);
    assert.equal(Object.keys(model.files).length, 7);

    for (const voice of catalog.getLocalTtsVoicesForModel(model.id)) {
      assert.equal(voice.modelId, model.id);
      assert.equal(voice.languageCode, 'en');
      assert.match(voice.sampleText, /^[\x20-\x7E]+$/);
      assert.equal(voice.supportsSpeakingRate, false);
      assert.match(voice.referenceAudio.sha256, /^[a-f0-9]{64}$/);
      assert.ok(voice.referenceAudio.bytes > 400_000);
      assert.match(voice.referenceAudio.url, /\/voice-donations\/(Butter|Selfie)\.wav$/);
    }

    assert.equal(catalog.localTtsModelDownloadBytes(model), 98_337_865 + 480_044 * 2);
    assert.equal(catalog.getLocalTtsVoice('not-a-voice'), undefined);
    assert.equal(catalog.getLocalTtsModel('piper-en'), undefined);
  });

  it('matches voice language without claiming other catalog languages', () => {
    const voice = catalog.getLocalTtsVoice('pocket-en-javert');
    assert.ok(voice);
    assert.equal(catalog.isLocalTtsVoiceLanguageCompatible(voice, 'en-US'), true);
    assert.equal(catalog.isLocalTtsVoiceLanguageCompatible(voice, 'en'), true);
    assert.equal(catalog.isLocalTtsVoiceLanguageCompatible(voice, 'es-ES'), false);
    assert.equal(catalog.isLocalTtsVoiceLanguageCompatible(voice), true);
  });
});
