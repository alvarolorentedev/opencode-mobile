// @vitest-environment happy-dom

import '../../../tests/helpers/native-primitives';
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useChatViewActions } from '@/features/chat/ui/use-chat-view-actions';
import { UpdatesContext } from '@/features/updates/context';
import type { UpdatesContextValue } from '@/features/updates/model/types';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { ComposerOrigin } from '@/features/chat/ui/use-chat-draft';
import { renderHook } from '../../../tests/helpers/render-hook';

const native = vi.hoisted(() => ({
  platform: 'ios', foss: false, actionSheet: vi.fn(), launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(), requestMediaLibraryPermissionsAsync: vi.fn(), getDocumentAsync: vi.fn(),
}));
vi.mock('react-native', async () => ({
  ...(await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform(native),
  ActionSheetIOS: { showActionSheetWithOptions: native.actionSheet },
}));
vi.mock('expo-constants', () => ({ default: { get expoConfig() { return { extra: { foss: native.foss } }; } } }));
vi.mock('expo-image-picker', () => ({
  launchCameraAsync: native.launchCameraAsync,
  launchImageLibraryAsync: native.launchImageLibraryAsync,
  requestMediaLibraryPermissionsAsync: native.requestMediaLibraryPermissionsAsync,
}));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: native.getDocumentAsync }));
vi.mock('expo-localization', () => ({ getLocales: () => [] }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-file-system', () => ({}));

async function mount({
  platform = 'ios',
  foss = false,
  choice = 0,
  images = [],
  cameraImages,
  imageCanceled = false,
  files = [],
  initialAttachments = [],
  origin = { owner: 'workspace', sessionId: 'session-1' } as ComposerOrigin,
}: {
  platform?: string;
  foss?: boolean;
  choice?: number;
  images?: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number }[];
  cameraImages?: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number }[];
  imageCanceled?: boolean;
  files?: { uri: string; name: string; mimeType?: string; size?: number }[];
  initialAttachments?: { uri: string; mime?: string; filename?: string }[];
  origin?: ComposerOrigin;
} = {}) {
  native.platform = platform;
  native.foss = foss;
  const attachments: { origin: ComposerOrigin; uri: string; mime?: string; filename?: string }[] =
    initialAttachments.map((item) => ({ origin, ...item }));
  const { actionSheet, launchCameraAsync, launchImageLibraryAsync, requestMediaLibraryPermissionsAsync, getDocumentAsync } = native;
  actionSheet.mockReset().mockImplementation((_options: unknown, callback: (index: number) => void) => callback(choice));
  launchImageLibraryAsync.mockReset().mockResolvedValue({ canceled: imageCanceled, assets: imageCanceled ? null : images });
  launchCameraAsync.mockReset().mockResolvedValue({ canceled: imageCanceled, assets: imageCanceled ? null : cameraImages ?? images });
  requestMediaLibraryPermissionsAsync.mockReset();
  getDocumentAsync.mockReset().mockResolvedValue({ canceled: false, assets: files });
  const release = vi.fn();
  const appendAttachments = vi.fn((target: ComposerOrigin, items: { uri: string; mime?: string; filename?: string }[]) => {
    items.forEach((item) => {
      if (!attachments.some((seen) => seen.uri === item.uri)) attachments.push({ origin: target, ...item });
    });
  });
  const setSendFeedback = vi.fn();
  const updates = { block: () => release } as unknown as UpdatesContextValue;
  const props = {
    t: (key: string) => key,
    chatPreferences: defaultChatPreferences,
    conversationActive: false,
    abortSession: vi.fn(),
    toggleConversationMode: vi.fn(),
    composerOrigin: origin,
    appendAttachments,
    setSendFeedback,
    setIsStoppingSession: vi.fn(),
    setSpeakingMessageId: vi.fn(),
    setVoiceFeedback: vi.fn(),
  };
  const runtime = renderHook(useChatViewActions, props, ({ children }) => createElement(UpdatesContext.Provider, { value: updates }, children));
  return { runtime, props, actionSheet, launchCameraAsync, launchImageLibraryAsync, requestMediaLibraryPermissionsAsync, getDocumentAsync, release, attachments: () => attachments, appendAttachments, setSendFeedback };
}

describe('chat attachment picker', () => {
  it('offers camera, photos or files on iOS and adds selected images through the attachment pipeline', async () => {
    const existing = { uri: 'file:///already-added.png', mime: 'image/png', filename: 'already-added.png' };
    const app = await mount({
      choice: 1,
      images: [
        { uri: 'file:///new.png', fileName: 'screenshot.png', mimeType: 'image/png', fileSize: 1024 },
        { uri: existing.uri, fileName: 'duplicate.png', mimeType: 'image/png', fileSize: 1024 },
      ],
      initialAttachments: [existing],
    });

    await act(() => app.runtime.result.current.handleAttach(undefined, 42));

    expect(app.actionSheet.mock.calls[0][0]).toMatchObject({
      anchor: 42,
      cancelButtonIndex: 3,
      options: ['chat:composer.takePhoto', 'chat:composer.photoLibrary', 'chat:composer.chooseFiles', 'common:actions.cancel'],
    });
    expect(app.launchImageLibraryAsync).toHaveBeenCalledWith({ mediaTypes: ['images'], allowsMultipleSelection: true });
    expect(app.attachments()).toEqual([
      { origin: { owner: 'workspace', sessionId: 'session-1' }, ...existing },
      { origin: { owner: 'workspace', sessionId: 'session-1' }, uri: 'file:///new.png', mime: 'image/png', filename: 'screenshot.png', bytes: 1024 },
    ]);
    expect(app.getDocumentAsync).not.toHaveBeenCalled();
    expect(app.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
    expect(app.setSendFeedback).toHaveBeenCalledWith(undefined);
    expect(app.release).toHaveBeenCalledOnce();
  });

  it('captures a photo without sending it and keeps it in the origin composer', async () => {
    const origin = { owner: 'workspace', sessionId: 'session-a' };
    const app = await mount({
      choice: 0,
      cameraImages: [{ uri: 'file:///camera.jpg', fileName: 'camera.jpg', mimeType: 'image/jpeg', fileSize: 2048 }],
      origin,
    });

    await act(() => app.runtime.result.current.handleAttach(undefined, 12));

    expect(app.launchCameraAsync).toHaveBeenCalledWith({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
    expect(app.appendAttachments).toHaveBeenCalledWith(origin, [{ uri: 'file:///camera.jpg', mime: 'image/jpeg', filename: 'camera.jpg', bytes: 2048 }]);
    expect(app.launchImageLibraryAsync).not.toHaveBeenCalled();
  });

  it('reports a denied camera permission instead of a generic picker failure', async () => {
    const app = await mount({ choice: 0 });
    app.launchCameraAsync.mockRejectedValueOnce(Object.assign(new Error('User rejected permissions'), { name: 'PermissionError' }));

    await act(() => app.runtime.result.current.handleAttach(undefined));

    expect(app.setSendFeedback).toHaveBeenCalledWith('chat:composer.cameraUnavailable');
    expect(app.attachments()).toEqual([]);
    expect(app.release).toHaveBeenCalledOnce();
  });

  it('omits camera capture where the FOSS build drops the permission', async () => {
    const iosApp = await mount({ foss: true });

    await act(() => iosApp.runtime.result.current.handleAttach(undefined));

    expect(iosApp.actionSheet.mock.calls[0][0]).toMatchObject({
      cancelButtonIndex: 2,
      options: ['chat:composer.photoLibrary', 'chat:composer.chooseFiles', 'common:actions.cancel'],
    });
    expect(iosApp.launchCameraAsync).not.toHaveBeenCalled();

    const android = await mount({ platform: 'android', foss: true, files: [{ uri: 'file:///notes.txt', name: 'notes.txt', mimeType: 'text/plain', size: 4 }] });
    await act(() => android.runtime.result.current.handleAttach());
    expect(android.getDocumentAsync).toHaveBeenCalled();
    expect(android.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('rejects an oversized library image and releases the update blocker', async () => {
    const app = await mount({ images: [{ uri: 'file:///large.png', fileName: 'large.png', fileSize: 10 * 1024 * 1024 + 1 }] });

    await act(() => app.runtime.result.current.handleAttach());

    expect(app.setSendFeedback).toHaveBeenCalledWith('chat:view.fileTooLarge');
    expect(app.attachments()).toEqual([]);
    expect(app.release).toHaveBeenCalledOnce();
  });

  it('rejects an oversized captured photo before it reaches the composer', async () => {
    const app = await mount({
      choice: 0,
      cameraImages: [{ uri: 'file:///camera.jpg', fileName: 'camera.jpg', mimeType: 'image/jpeg', fileSize: 10 * 1024 * 1024 + 1 }],
    });

    await act(() => app.runtime.result.current.handleAttach(undefined));

    expect(app.setSendFeedback).toHaveBeenCalledWith('chat:view.fileTooLarge');
    expect(app.appendAttachments).not.toHaveBeenCalled();
  });

  it('leaves attachments unchanged when the iOS chooser or picker is canceled', async () => {
    const fromSheet = await mount({ choice: 3 });
    await act(() => fromSheet.runtime.result.current.handleAttach());
    expect(fromSheet.launchImageLibraryAsync).not.toHaveBeenCalled();
    expect(fromSheet.getDocumentAsync).not.toHaveBeenCalled();
    expect(fromSheet.release).toHaveBeenCalledOnce();

    const canceledCamera = await mount({ choice: 0, imageCanceled: true });
    await act(() => canceledCamera.runtime.result.current.handleAttach(undefined));
    expect(canceledCamera.attachments()).toEqual([]);
    expect(canceledCamera.appendAttachments).not.toHaveBeenCalled();
    expect(canceledCamera.setSendFeedback).not.toHaveBeenCalled();

    const canceledPicker = await mount({ imageCanceled: true });
    await act(() => canceledPicker.runtime.result.current.handleAttach());
    expect(canceledPicker.attachments()).toEqual([]);
    expect(canceledPicker.setSendFeedback).not.toHaveBeenCalled();
  });

  it('keeps Choose Files and non-iOS platforms on the document picker, and routes Android sources directly', async () => {
    const iosFiles = await mount({ choice: 2, files: [{ uri: 'file:///notes.txt', name: 'notes.txt', mimeType: 'text/plain', size: 4 }] });
    await act(() => iosFiles.runtime.result.current.handleAttach());
    expect(iosFiles.getDocumentAsync).toHaveBeenCalledWith({ base64: false, multiple: true, copyToCacheDirectory: true });
    expect(iosFiles.attachments()[0]).toMatchObject({ uri: 'file:///notes.txt', mime: 'text/plain', filename: 'notes.txt' });

    for (const [platform, base64] of [['android', false], ['web', true]] as const) {
      const app = await mount({ platform, files: [{ uri: 'file:///notes.txt', name: 'notes.txt', mimeType: 'text/plain', size: 4 }] });
      await act(() => app.runtime.result.current.handleAttach());
      expect(app.actionSheet).not.toHaveBeenCalled();
      expect(app.getDocumentAsync).toHaveBeenCalledWith({ base64, multiple: true, copyToCacheDirectory: true });
      expect(app.attachments()).toHaveLength(1);
    }

    const androidPhotos = await mount({ platform: 'android', images: [{ uri: 'file:///photo.png', fileName: 'photo.png', mimeType: 'image/png', fileSize: 4 }] });
    await act(() => androidPhotos.runtime.result.current.handleAttach('photos'));
    expect(androidPhotos.launchImageLibraryAsync).toHaveBeenCalledOnce();
    expect(androidPhotos.getDocumentAsync).not.toHaveBeenCalled();
    expect(androidPhotos.attachments()).toHaveLength(1);
  });

  it('keeps the captured origin when the composer switched while the picker was open', async () => {
    const origin = { owner: 'workspace', sessionId: 'session-a' };
    const app = await mount({ choice: 1, images: [{ uri: 'file:///late.png', fileName: 'late.png', mimeType: 'image/png', fileSize: 4 }], origin });
    let resolvePicker: (value: unknown) => void = () => undefined;
    app.launchImageLibraryAsync.mockReturnValueOnce(new Promise((resolve) => { resolvePicker = resolve; }));

    const pending = app.runtime.result.current.handleAttach();
    // The hook re-renders under a different origin before the picker resolves.
    app.runtime.rerender({ ...app.props, composerOrigin: { owner: 'workspace', sessionId: 'session-b' } });
    resolvePicker({ canceled: false, assets: [{ uri: 'file:///late.png', fileName: 'late.png', mimeType: 'image/png', fileSize: 4 }] });
    await act(async () => { await pending; });

    expect(app.appendAttachments).toHaveBeenCalledWith(origin, [{ uri: 'file:///late.png', mime: 'image/png', filename: 'late.png', bytes: 4 }]);
  });
});
