import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { loadSherpaRuntime } from '@/shared/platform/voice/local-wake-word/sherpa';
import { downloadVerified } from '@/shared/platform/voice/model-files';
import {
  getLocalTtsModel,
  getLocalTtsVoice,
  getLocalTtsVoicesForModel,
  LOCAL_TTS_MODELS,
} from '@/shared/platform/voice/tts/catalog';
import type {
  LocalTtsModel,
  LocalTtsModelId,
  LocalTtsModelStatus,
  LocalTtsPocketFiles,
  LocalTtsVoiceId,
} from '@/shared/platform/voice/tts/types';

const ROOT_DIRECTORY = 'opencode-tts';
const LEGACY_LOCAL_TTS_DIRECTORIES = [
  'piper-en',
  'piper-es',
  'piper-hi',
  'piper-de',
  'piper-fr',
  'piper-zh',
  'piper-pt',
  'kokoro-en',
] as const;
const installJobs = new Map<LocalTtsModelId, Promise<void>>();

function rootDirectory() {
  return new Directory(Paths.document, ROOT_DIRECTORY);
}

function modelDirectory(modelId: LocalTtsModelId) {
  return new Directory(rootDirectory(), modelId);
}

function stagingDirectory(modelId: LocalTtsModelId) {
  return new Directory(rootDirectory(), `${modelId}.installing`);
}

function backupDirectory(modelId: LocalTtsModelId) {
  return new Directory(rootDirectory(), `${modelId}.backup`);
}

function legacyModelDirectory(directoryName: (typeof LEGACY_LOCAL_TTS_DIRECTORIES)[number]) {
  return new Directory(rootDirectory(), directoryName);
}

function archiveFile(modelId: LocalTtsModelId) {
  return new File(Paths.cache, `opencode-tts-${modelId}.tar.bz2`);
}

function ensureDirectory(directory: Directory) {
  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }
  return directory;
}

function hasRequiredFiles(directory: Directory, model: LocalTtsModel) {
  if (!Object.values(model.files).every((file) => new File(directory, file).exists)) {
    return false;
  }
  return getLocalTtsVoicesForModel(model.id).every(
    (voice) => new File(directory, voice.referenceAudio.file).exists,
  );
}

function nativeTtsAvailable() {
  return Platform.OS !== 'web' && Boolean(loadSherpaRuntime()?.TTS);
}

export function getLocalTtsModelStatus(modelId: LocalTtsModelId): LocalTtsModelStatus {
  const model = getLocalTtsModel(modelId);
  if (!model || !nativeTtsAvailable()) {
    return 'unsupported';
  }
  if (installJobs.has(modelId)) {
    return 'installing';
  }
  const directory = modelDirectory(modelId);
  if (!directory.exists) {
    return 'missing';
  }
  return hasRequiredFiles(directory, model) ? 'ready' : 'missing';
}

export function getLocalTtsModelStatuses() {
  return Object.fromEntries(
    LOCAL_TTS_MODELS.map((model) => [model.id, getLocalTtsModelStatus(model.id)]),
  ) as Record<LocalTtsModelId, LocalTtsModelStatus>;
}

export type LocalTtsModelPaths = {
  modelDir: string;
  files: LocalTtsPocketFiles;
};

export function getLocalTtsModelPaths(modelId: LocalTtsModelId): LocalTtsModelPaths | undefined {
  const model = getLocalTtsModel(modelId);
  if (!model || getLocalTtsModelStatus(modelId) !== 'ready') {
    return undefined;
  }
  // File names stay relative: native TTS resolves them against modelDir.
  return { modelDir: modelDirectory(modelId).uri, files: model.files };
}

export function getLocalTtsVoiceReferenceFile(voiceId: LocalTtsVoiceId): string | undefined {
  const voice = getLocalTtsVoice(voiceId);
  if (!voice || getLocalTtsModelStatus(voice.modelId) !== 'ready') {
    return undefined;
  }
  return new File(modelDirectory(voice.modelId), voice.referenceAudio.file).uri;
}

async function restoreBackupIfNeeded(model: LocalTtsModel) {
  const backup = backupDirectory(model.id);
  if (!backup.exists) {
    return;
  }
  if (hasRequiredFiles(modelDirectory(model.id), model)) {
    backup.delete();
    return;
  }
  const failedDestination = modelDirectory(model.id);
  if (failedDestination.exists) {
    failedDestination.delete();
  }
  // Directory.move mutates the source object's URI after moving it.
  await backupDirectory(model.id).move(modelDirectory(model.id));
}

export async function cleanupLocalTtsStaging() {
  try {
    const root = rootDirectory();
    if (!root.exists) {
      return;
    }
    for (const model of LOCAL_TTS_MODELS) {
      if (!installJobs.has(model.id)) {
        await restoreBackupIfNeeded(model);
      }
    }
    for (const entry of root.list()) {
      if (!(entry instanceof Directory)) {
        continue;
      }
      if (entry.name.endsWith('.installing')) {
        const modelId = entry.name.slice(0, -'.installing'.length) as LocalTtsModelId;
        if (!installJobs.has(modelId)) {
          entry.delete();
        }
      }
    }
  } catch {
    // Stale staging cleanup is best effort.
  }
}

export async function installLocalTtsModel(modelId: LocalTtsModelId): Promise<void> {
  const model = getLocalTtsModel(modelId);
  if (!model) {
    throw new Error('Unknown on-device voice model.');
  }
  if (!nativeTtsAvailable()) {
    throw new Error('On-device speech is not supported in this build.');
  }

  const runtime = loadSherpaRuntime();
  if (!runtime?.TTS || !runtime.Archive) {
    throw new Error('The on-device speech runtime is not available in this build.');
  }

  const existingJob = installJobs.get(modelId);
  if (existingJob) {
    await existingJob;
    return;
  }

  const job = (async () => {
    if (getLocalTtsModelStatus(modelId) === 'ready') {
      return;
    }
    ensureDirectory(rootDirectory());
    await restoreBackupIfNeeded(model);
    if (hasRequiredFiles(modelDirectory(modelId), model)) {
      return;
    }

    const staging = stagingDirectory(modelId);
    if (staging.exists) {
      staging.delete();
    }
    ensureDirectory(staging);

    const archive = archiveFile(modelId);
    if (archive.exists) {
      archive.delete();
    }

    try {
      await downloadVerified(
        model.tarballUrl,
        archive,
        model.tarballBytes,
        model.tarballSha256,
        'voice model',
      );

      const extracted = await runtime.Archive.extractTarBz2(archive.uri, staging.uri);
      if (!extracted.success) {
        throw new Error(extracted.message || 'Could not extract the voice model.');
      }

      const extractedDirectory = new Directory(staging, model.archiveDir);
      if (!extractedDirectory.exists) {
        throw new Error('The voice model archive was incomplete.');
      }
      const testAudio = new Directory(extractedDirectory, 'test_wavs');
      if (testAudio.exists) {
        testAudio.delete();
      }

      for (const voice of getLocalTtsVoicesForModel(modelId)) {
        await downloadVerified(
          voice.referenceAudio.url,
          new File(extractedDirectory, voice.referenceAudio.file),
          voice.referenceAudio.bytes,
          voice.referenceAudio.sha256,
          `${voice.label} reference voice`,
        );
      }

      if (!hasRequiredFiles(extractedDirectory, model)) {
        throw new Error('The voice model archive was incomplete.');
      }

      const staleBackup = backupDirectory(modelId);
      if (staleBackup.exists) {
        staleBackup.delete();
      }
      const existing = modelDirectory(modelId);
      if (existing.exists) {
        await existing.move(backupDirectory(modelId));
      }
      try {
        await extractedDirectory.move(modelDirectory(modelId));
        if (!hasRequiredFiles(modelDirectory(modelId), model)) {
          throw new Error('The voice model could not be installed.');
        }
      } catch (error) {
        const failedDestination = modelDirectory(modelId);
        if (failedDestination.exists) {
          failedDestination.delete();
        }
        const savedBackup = backupDirectory(modelId);
        if (savedBackup.exists) {
          await savedBackup.move(modelDirectory(modelId));
        }
        throw error;
      }
      const backup = backupDirectory(modelId);
      if (backup.exists) {
        backup.delete();
      }
    } finally {
      try {
        if (archive.exists) {
          archive.delete();
        }
      } catch {
        // Cache cleanup is best effort.
      }
      try {
        if (staging.exists) {
          staging.delete();
        }
      } catch {
        // A failed staging cleanup must not hide the install result.
      }
    }
  })().finally(() => {
    installJobs.delete(modelId);
  });

  installJobs.set(modelId, job);
  await job;
}

export async function removeLocalTtsModel(modelId: LocalTtsModelId): Promise<void> {
  const directory = modelDirectory(modelId);
  if (directory.exists) {
    directory.delete();
  }
  for (const extra of [stagingDirectory(modelId), backupDirectory(modelId)]) {
    if (extra.exists) {
      extra.delete();
    }
  }
}

export function getLegacyLocalTtsStorageBytes() {
  try {
    return LEGACY_LOCAL_TTS_DIRECTORIES.reduce((total, directoryName) => {
      const directory = legacyModelDirectory(directoryName);
      return total + (directory.exists ? (directory.size ?? 0) : 0);
    }, 0);
  } catch {
    return 0;
  }
}

export function getLocalTtsStorageBytes() {
  try {
    const current = LOCAL_TTS_MODELS.reduce((total, model) => {
      const directory = modelDirectory(model.id);
      return total + (directory.exists ? (directory.size ?? 0) : 0);
    }, 0);
    return current + getLegacyLocalTtsStorageBytes();
  } catch {
    return 0;
  }
}

export async function removeLegacyLocalTtsModels() {
  for (const directoryName of LEGACY_LOCAL_TTS_DIRECTORIES) {
    const directory = legacyModelDirectory(directoryName);
    if (directory.exists) {
      directory.delete();
    }
  }
}
