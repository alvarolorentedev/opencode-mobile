import { ActionSheetIOS, Platform } from 'react-native';
import Constants from 'expo-constants';
import type { Dispatch, SetStateAction } from 'react';

import { useUpdates } from '@/features/updates/context';
import type { TranscriptEntry } from '@/shared/presentation/format';
import { pickedAttachment } from '@/shared/platform/attachments';
import { speakText, stopSpeaking } from '@/shared/platform/voice/speech-output';
import { getSpeechPlayback } from '@/shared/platform/voice/speech-config';
import type { ChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { ComposerOrigin } from '@/features/chat/ui/use-chat-draft';
import { ATTACHMENT_SOURCE_LABEL, attachmentSources, type AttachmentSource } from '@/features/chat/model/attachment-source';

type Attachment = { uri: string; mime?: string; filename?: string };
type PickerAsset = { uri: string; base64?: string; mimeType?: string; name: string; size?: number; width?: number; height?: number };

function attachmentSourceOptions() {
  return attachmentSources({ platform: Platform.OS, foss: Constants.expoConfig?.extra?.foss === true });
}

function pickerAssets(assets: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number; width?: number; height?: number }[]): PickerAsset[] {
  return assets.map((asset) => ({
    uri: asset.uri,
    name: asset.fileName ?? 'photo.jpg',
    mimeType: asset.mimeType ?? undefined,
    size: asset.fileSize ?? undefined,
    width: asset.width,
    height: asset.height,
  }));
}

const CAMERA_PERMISSION = /permission|reject/i;

type ChatViewActionsInput = {
  t: (key: string) => string;
  chatPreferences: ChatPreferences;
  conversationActive: boolean;
  currentSessionId?: string;
  speakingMessageId?: string;
  abortSession: (sessionId: string) => Promise<void>;
  toggleConversationMode: () => Promise<void>;
  composerOrigin: ComposerOrigin;
  appendAttachments: (origin: ComposerOrigin, items: Attachment[]) => void;
  setSendFeedback: Dispatch<SetStateAction<string | undefined>>;
  setIsStoppingSession: Dispatch<SetStateAction<boolean>>;
  setSpeakingMessageId: Dispatch<SetStateAction<string | undefined>>;
  setVoiceFeedback: Dispatch<SetStateAction<string | undefined>>;
};

export function useChatViewActions({
  t,
  chatPreferences,
  conversationActive,
  currentSessionId,
  speakingMessageId,
  abortSession,
  toggleConversationMode,
  composerOrigin,
  appendAttachments,
  setSendFeedback,
  setIsStoppingSession,
  setSpeakingMessageId,
  setVoiceFeedback,
}: ChatViewActionsInput) {
  const { block } = useUpdates();
  async function handleSpeakEntry(entry: TranscriptEntry) {
    if (speakingMessageId === entry.id) {
      await stopSpeaking().catch(() => undefined);
      setSpeakingMessageId(undefined);
      return;
    }

    if (conversationActive) {
      setVoiceFeedback(t('chat:view.stopConversationBeforePlay'));
      return;
    }

    const started = await speakText({
      language: chatPreferences.speechLocale,
      onDone: () => {
        setSpeakingMessageId((current) => (current === entry.id ? undefined : current));
      },
      onEngineFallback: () => {
        setVoiceFeedback(t('chat:view.ttsFallback'));
      },
      onError: () => {
        setVoiceFeedback(t('chat:view.unableToPlay'));
        setSpeakingMessageId(undefined);
      },
      onStart: () => setSpeakingMessageId(entry.id),
      playback: getSpeechPlayback(chatPreferences),
      rate: chatPreferences.speechRate,
      text: entry.text,
    });

    if (!started) {
      setVoiceFeedback(t('chat:view.noReadableText'));
    }
  }

  async function pickPhotos(): Promise<PickerAsset[] | undefined> {
    const picker = await import('expo-image-picker');
    const result = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true });
    if (result.canceled || !result.assets?.length) return undefined;
    return pickerAssets(result.assets);
  }

  async function capturePhoto(): Promise<PickerAsset[] | undefined> {
    const picker = await import('expo-image-picker');
    // The OS camera keeps each platform's own capture screen. Picker assets are
    // upright, and the existing resize/encode step normalizes orientation before
    // the bytes leave the device.
    const result = await picker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
    if (result.canceled || !result.assets?.length) return undefined;
    return pickerAssets(result.assets);
  }

  async function pickFiles(): Promise<PickerAsset[] | undefined> {
    const picker = await import('expo-document-picker');
    const result = await picker.getDocumentAsync({ base64: Platform.OS === 'web', multiple: true, copyToCacheDirectory: true });
    if (result.canceled || !result.assets?.length) return undefined;
    return result.assets;
  }

  // iOS keeps its native action sheet. Android renders the equivalent sheet in
  // the composer and passes the choice directly, so only iOS reaches here.
  async function chooseSource(anchor?: number): Promise<AttachmentSource | undefined> {
    if (Platform.OS !== 'ios') return 'files';
    const choices = attachmentSourceOptions();
    const choice = await new Promise<number>((resolve) => {
      ActionSheetIOS.showActionSheetWithOptions({
        anchor,
        cancelButtonIndex: choices.length,
        options: [...choices.map((source) => t(ATTACHMENT_SOURCE_LABEL[source])), t('common:actions.cancel')],
      }, resolve);
    });
    return choices[choice];
  }

  async function handleAttach(requested?: AttachmentSource, anchor?: number) {
    // The origin is captured before any await: a camera or picker that finishes
    // after switching chats must not write into the chat showing now.
    const origin = composerOrigin;
    let source = requested;
    const release = block();
    try {
      source ??= await chooseSource(anchor);
      if (!source) return;
      const assets = source === 'camera' ? await capturePhoto() : source === 'photos' ? await pickPhotos() : await pickFiles();
      if (!assets?.length) return;
      if (assets.some((asset) => typeof asset.size === 'number' && asset.size > 10 * 1024 * 1024)) {
        setSendFeedback(t('chat:view.fileTooLarge'));
        return;
      }
      setSendFeedback(undefined);
      appendAttachments(origin, assets.map(pickedAttachment));
    } catch (error) {
      // A denied camera permission is a setting, not a failed attachment; the
      // rest of the picker failures keep the existing message.
      const deniedCamera = source === 'camera' && CAMERA_PERMISSION.test(`${error instanceof Error ? `${error.name} ${error.message}` : String(error)}`);
      setSendFeedback(deniedCamera ? t('chat:composer.cameraUnavailable') : error instanceof Error ? error.message : t('chat:view.couldNotAttach'));
    } finally { release(); }
  }

  async function handleAbort() {
    if (!currentSessionId) {
      return;
    }

    setIsStoppingSession(true);
    try {
      await abortSession(currentSessionId);
    } catch (error) {
      setSendFeedback(error instanceof Error ? error.message : t('chat:view.couldNotStopSession'));
    } finally {
      setIsStoppingSession(false);
    }
  }

  function handleStopConversation() {
    void toggleConversationMode();
  }

  return {
    handleSpeakEntry,
    handleAttach,
    handleAbort,
    handleStopConversation,
  };
}
