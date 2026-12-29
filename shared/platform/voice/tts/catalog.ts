import type {
  LocalTtsModel,
  LocalTtsModelId,
  LocalTtsVoice,
} from '@/shared/platform/voice/tts/types';

const VOICE_REPOSITORY_COMMIT = '323332d33f997de8394f24a193e1a76df720e01a';
const VOICE_REPOSITORY_ROOT = `https://huggingface.co/kyutai/tts-voices/resolve/${VOICE_REPOSITORY_COMMIT}/voice-donations`;

const POCKET_LICENSE = {
  label: 'Pocket TTS weights (CC BY 4.0)',
  url: 'https://huggingface.co/kyutai/pocket-tts',
};

const POCKET_VOICE_LICENSE = {
  label: 'Kyutai voice donation (CC0)',
  url: 'https://huggingface.co/kyutai/tts-voices',
};

export const LOCAL_TTS_MODELS: LocalTtsModel[] = [
  {
    id: 'pocket-en-2026-01-26',
    family: 'pocket',
    vendor: 'Kyutai Pocket TTS',
    tarballUrl:
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2',
    tarballBytes: 98_337_865,
    tarballSha256: 'f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293',
    archiveDir: 'sherpa-onnx-pocket-tts-int8-2026-01-26',
    files: {
      lmFlow: 'lm_flow.int8.onnx',
      lmMain: 'lm_main.int8.onnx',
      encoder: 'encoder.onnx',
      decoder: 'decoder.int8.onnx',
      textConditioner: 'text_conditioner.onnx',
      vocab: 'vocab.json',
      tokenScores: 'token_scores.json',
    },
    license: POCKET_LICENSE,
  },
];

export const LOCAL_TTS_VOICES: LocalTtsVoice[] = [
  {
    id: 'pocket-en-javert',
    modelId: 'pocket-en-2026-01-26',
    label: 'Javert',
    languageCode: 'en',
    locale: 'en-US',
    languageLabel: 'English',
    sampleText: 'Voice playback is working.',
    referenceAudio: {
      file: 'voice-javert.wav',
      url: `${VOICE_REPOSITORY_ROOT}/Butter.wav`,
      bytes: 480_044,
      sha256: 'b889e080eec3efa824bddaf875b4f531d75464f88128d08941ae648d9d3ade70',
    },
    supportsSpeakingRate: false,
    license: POCKET_VOICE_LICENSE,
  },
  {
    id: 'pocket-en-marius',
    modelId: 'pocket-en-2026-01-26',
    label: 'Marius',
    languageCode: 'en',
    locale: 'en-US',
    languageLabel: 'English',
    sampleText: 'Voice playback is working.',
    referenceAudio: {
      file: 'voice-marius.wav',
      url: `${VOICE_REPOSITORY_ROOT}/Selfie.wav`,
      bytes: 480_044,
      sha256: '076968c3122520f3412eb7090e8c1c3f75fe57be1e24a2f96465583d84c71e16',
    },
    supportsSpeakingRate: false,
    license: POCKET_VOICE_LICENSE,
  },
];

export function getLocalTtsModel(id: unknown): LocalTtsModel | undefined {
  return typeof id === 'string' ? LOCAL_TTS_MODELS.find((model) => model.id === id) : undefined;
}

export function getLocalTtsVoice(id: unknown): LocalTtsVoice | undefined {
  return typeof id === 'string' ? LOCAL_TTS_VOICES.find((voice) => voice.id === id) : undefined;
}

export function getLocalTtsVoicesForModel(modelId: LocalTtsModelId) {
  return LOCAL_TTS_VOICES.filter((voice) => voice.modelId === modelId);
}

export function isLocalTtsVoiceLanguageCompatible(voice: LocalTtsVoice, language?: string) {
  if (!language) {
    return true;
  }
  return language.toLowerCase().replace(/_/g, '-').split('-')[0] === voice.languageCode;
}

export function localTtsModelDownloadBytes(model: LocalTtsModel) {
  return getLocalTtsVoicesForModel(model.id).reduce(
    (total, voice) => total + voice.referenceAudio.bytes,
    model.tarballBytes,
  );
}

export function localTtsSizeLabel(bytes: number) {
  return `~${Math.round(bytes / 1_000_000)} MB`;
}
