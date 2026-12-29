import type { SpeechFallbackReason } from '@/shared/platform/voice/speech-types';

export type LocalTtsModelId = 'pocket-en-2026-01-26';

export type LocalTtsVoiceId = 'pocket-en-javert' | 'pocket-en-marius';

export type LocalTtsModelStatus = 'unsupported' | 'missing' | 'installing' | 'ready' | 'error';

export type LocalTtsLicense = {
  label: string;
  url: string;
};

export type LocalTtsPocketFiles = {
  lmFlow: string;
  lmMain: string;
  encoder: string;
  decoder: string;
  textConditioner: string;
  vocab: string;
  tokenScores: string;
};

export type LocalTtsModel = {
  id: LocalTtsModelId;
  family: 'pocket';
  vendor: string;
  tarballUrl: string;
  tarballBytes: number;
  tarballSha256: string;
  archiveDir: string;
  files: LocalTtsPocketFiles;
  license: LocalTtsLicense;
};

export type LocalTtsVoice = {
  id: LocalTtsVoiceId;
  modelId: LocalTtsModelId;
  label: string;
  languageCode: string;
  locale: string;
  languageLabel: string;
  sampleText: string;
  referenceAudio: {
    file: string;
    url: string;
    bytes: number;
    sha256: string;
  };
  supportsSpeakingRate: false;
  license: LocalTtsLicense;
};

export class LocalTtsUnavailableError extends Error {
  readonly reason: SpeechFallbackReason;

  constructor(reason: SpeechFallbackReason, message?: string) {
    super(message ?? 'On-device speech is unavailable.');
    this.name = 'LocalTtsUnavailableError';
    this.reason = reason;
  }
}
