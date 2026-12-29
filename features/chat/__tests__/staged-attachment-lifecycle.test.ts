// @vitest-environment happy-dom

import '../../../tests/helpers/native-view-hosts';
import '../../../tests/helpers/native-animation';
import { act, createElement, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChatDraft } from '@/features/chat/ui/use-chat-draft';
import { useComposerSubmission } from '@/features/chat/ui/use-composer-submission';
import { stageSharedFiles } from '@/features/sharing/services/stage-shared-files';
import { AppCoreProvider, type AppCore } from '@/runtime/core';
import { createAppStore } from '@/runtime/core/store';
import { clearWorkspacePresentation } from '@/runtime/presentation/workspace-presentation';
import { i18n } from '@/shared/i18n/index';
import { releaseUnusedStagedAttachments } from '@/shared/platform/staged-attachments';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';
import { deferred, settleReact } from '../../../tests/helpers/controlled-clock';
import { renderHook } from '../../../tests/helpers/render-hook';

const fakeFs = vi.hoisted(() => {
  const files = new Map<string, string>();
  class FakeFile {
    uri: string;
    constructor(...parts: (string | { uri: string } | FakeFile)[]) {
      const [first, ...rest] = parts.map((part) => typeof part === 'string' ? part : part.uri);
      this.uri = rest.length ? `${String(first).replace(/\/+$/, '')}/${rest.join('/')}` : String(first);
    }
    get exists() { return files.has(this.uri); }
    async copy(destination: FakeFile) {
      const data = files.get(this.uri);
      if (data === undefined) throw new Error('ENOENT');
      files.set(destination.uri, data);
    }
    delete() { if (!files.delete(this.uri)) throw new Error('ENOENT'); }
  }
  return { files, File: FakeFile, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo-file-system', () => ({ File: fakeFs.File, Paths: fakeFs.Paths }));
vi.mock('expo/fetch', () => ({ fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args) }));
vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'android' }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US' }] }));
vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('expo-clipboard', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('expo-sharing', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-crypto', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null } }));

const setSendFeedback = () => undefined;
const t = i18n.t;

beforeEach(() => {
  fakeFs.files.clear();
  fakeFs.files.set('file:///cache/ImagePicker/ordinary.jpg', 'jpg');
});
afterEach(() => {
  releaseUnusedStagedAttachments(new Set());
  fakeFs.files.clear();
});

async function staged(filename = 'photo.png', source = `file:///cache/${filename}`) {
  fakeFs.files.set(source, 'png');
  const result = await stageSharedFiles({
    attachments: [{ uri: source, mime: 'image/png', filename }],
    skipped: [],
  });
  result.handoff();
  return result.payload.attachments[0];
}

function mount(owner = 'server:/repo', sessionId: string | null = 's', ensureActiveSession?: () => Promise<string | undefined>) {
  const currentSessionId = sessionId ?? undefined;
  const store = createAppStore({
    settings: { serverUrl: 'http://server', username: '', password: '', directory: '' },
    chatPreferences: {} as never, controlPlaneUrl: '',
  });
  function Core({ children }: PropsWithChildren) {
    return createElement(AppCoreProvider, { core: { store } as AppCore }, children);
  }
  const sendPrompt = vi.fn(async () => true);
  const executeCommand = vi.fn(async () => undefined);
  const executeShell = vi.fn(async () => undefined);
  const selectSession = ensureActiveSession ?? (async () => currentSessionId);
  let input = { owner, sessionId: currentSessionId };
  const driver = renderHook(({ owner, sessionId }: typeof input) => {
    const draft = useChatDraft(owner, sessionId);
    const submission = useComposerSubmission({
      hasActiveProject: true, connectionStatus: 'connected', currentSessionId: sessionId, isV2: true,
      shellCommandAvailable: true, commands: [], executeCommand, executeShell, sendPrompt,
      ensureActiveSession: selectSession, capture: draft.capture, clearRevertPrefill: () => {},
      setSendFeedback, t,
    });
    return { draft, submission };
  }, input, Core);
  return {
    get value() { return driver.result.current; },
    sendPrompt, presentation: store.getState().presentation,
    update(patch: Partial<typeof input>) { input = { ...input, ...patch }; driver.rerender(input); },
    unmount: driver.unmount,
  };
}

const ordinary: PromptAttachment = { uri: 'file:///cache/ImagePicker/ordinary.jpg', mime: 'image/jpeg', filename: 'ordinary.jpg' };

describe('staged composer attachment lifecycle', () => {
  it('keeps a handed-off staged file readable and removes ordinary attachments without deleting their file', async () => {
    const runtime = mount();
    const attachment = await staged();
    act(() => runtime.value.draft.setAttachments([attachment, ordinary]));
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    expect(fakeFs.files.has(ordinary.uri)).toBe(true);

    act(() => runtime.value.draft.setAttachments((current) => current.filter((item) => item.uri !== ordinary.uri)));
    expect(fakeFs.files.has(ordinary.uri)).toBe(true);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);

    act(() => runtime.value.draft.setAttachments((current) => current.filter((item) => item.uri !== attachment.uri)));
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    expect(fakeFs.files.has(ordinary.uri)).toBe(true);
    runtime.unmount();
  });

  it('does not delete a staged file while a duplicate reference remains', async () => {
    const runtime = mount();
    const attachment = await staged();
    act(() => runtime.value.draft.setAttachments([attachment, { ...attachment }]));
    act(() => runtime.value.draft.setAttachments((current) => current.slice(1)));
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    act(() => runtime.value.draft.setAttachments([]));
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('keeps the file readable until submission finishes, then releases it on success', async () => {
    const runtime = mount();
    const attachment = await staged();
    const waiting = deferred<boolean>();
    runtime.sendPrompt.mockImplementationOnce(() => waiting.promise);
    act(() => {
      runtime.value.draft.setDraft('send me');
      runtime.value.draft.setAttachments([attachment]);
    });

    let sending!: Promise<void>;
    act(() => { sending = runtime.value.submission.handleSendPrompt(); });
    await settleReact();
    expect(runtime.sendPrompt).toHaveBeenCalledOnce();
    expect(runtime.value.draft.attachments).toEqual([]);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);

    await act(async () => { waiting.resolve(true); await sending; });
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('pins a staged file across session creation when the user removes the attachment during admission', async () => {
    const creating = deferred<string>();
    const runtime = mount('server:/repo', null, () => creating.promise);
    const attachment = await staged();
    runtime.sendPrompt.mockImplementationOnce(async () => {
      expect(fakeFs.files.has(attachment.uri)).toBe(true);
      return true;
    });
    act(() => {
      runtime.value.draft.setDraft('send me');
      runtime.value.draft.setAttachments([attachment]);
    });

    let sending!: Promise<void>;
    act(() => { sending = runtime.value.submission.handleSendPrompt(); });
    await settleReact();
    expect(runtime.value.draft.attachments).toEqual([attachment]);
    act(() => runtime.value.draft.setAttachments([]));
    expect(runtime.value.draft.attachments).toEqual([]);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);

    await act(async () => { creating.resolve('s'); await sending; });
    expect(runtime.sendPrompt).toHaveBeenCalledOnce();
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('retains a failed submission for recovery and releases the file after dismissal', async () => {
    const runtime = mount();
    const attachment = await staged();
    const waiting = deferred<boolean>();
    runtime.sendPrompt.mockImplementationOnce(() => waiting.promise);
    act(() => {
      runtime.value.draft.setDraft('first');
      runtime.value.draft.setAttachments([attachment]);
    });

    let sending!: Promise<void>;
    act(() => { sending = runtime.value.submission.handleSendPrompt(); });
    await settleReact();
    act(() => runtime.value.draft.setDraft('newer text during send'));
    await act(async () => { waiting.reject(new Error('offline')); await sending; });

    expect(runtime.value.draft.hasFailedInput).toBe(true);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    act(() => runtime.value.draft.dismissFailedInput());
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('restores and recovers a failed staged attachment without deleting it first', async () => {
    const runtime = mount();
    const attachment = await staged();
    const waiting = deferred<boolean>();
    runtime.sendPrompt.mockImplementationOnce(() => waiting.promise);
    act(() => {
      runtime.value.draft.setDraft('first');
      runtime.value.draft.setAttachments([attachment]);
    });

    let sending!: Promise<void>;
    act(() => { sending = runtime.value.submission.handleSendPrompt(); });
    await settleReact();
    act(() => runtime.value.draft.setDraft('newer text during send'));
    await act(async () => { waiting.reject(new Error('offline')); await sending; });

    act(() => runtime.value.draft.recoverFailedInput());
    expect(runtime.value.draft.attachments).toEqual([attachment]);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    act(() => runtime.value.draft.setAttachments([]));
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('moves a staged file between bootstrap and session drafts without premature deletion', async () => {
    const runtime = mount('server:/repo', null);
    const attachment = await staged();
    act(() => runtime.value.draft.setAttachments([attachment]));
    runtime.update({ sessionId: 's' });
    await settleReact();
    expect(runtime.value.draft.attachments).toEqual([attachment]);
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    act(() => runtime.value.draft.setAttachments([]));
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('releases staged files when their connection drafts are removed', async () => {
    const owner = JSON.stringify(['server', '/repo']);
    const runtime = mount(owner, 's');
    const attachment = await staged();
    act(() => runtime.value.draft.setAttachments([attachment]));
    expect(fakeFs.files.has(attachment.uri)).toBe(true);
    clearWorkspacePresentation(runtime.presentation, 'server');
    expect(fakeFs.files.has(attachment.uri)).toBe(false);
    runtime.unmount();
  });

  it('keeps ordinary attachments across successful sends', async () => {
    const runtime = mount();
    fakeFs.files.set('file:///cache/ImagePicker/ordinary.jpg', 'jpg');
    act(() => {
      runtime.value.draft.setDraft('send me');
      runtime.value.draft.setAttachments([ordinary]);
    });
    await act(async () => { await runtime.value.submission.handleSendPrompt(); });
    expect(fakeFs.files.has(ordinary.uri)).toBe(true);
    runtime.unmount();
  });
});
