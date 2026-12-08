// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ImageAnnotationEditor } from '@/features/sharing/ui/image-annotation-editor';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';

const state = vi.hoisted(() => ({
  loadAsync: vi.fn(),
  prepare: vi.fn(),
  prepareSource: vi.fn(),
  encode: vi.fn(),
  release: vi.fn(),
  normalizedRelease: vi.fn(),
  layout: undefined as ((event: { nativeEvent: { layout: { width: number; height: number } } }) => void) | undefined,
  begin: undefined as ((event: { x: number; y: number }) => void) | undefined,
  update: undefined as ((event: { x: number; y: number }) => void) | undefined,
  finalize: undefined as (() => void) | undefined,
  runOnJS: undefined as boolean | undefined,
  appStateListeners: [] as ((state: string) => void)[],
  toDataURL: vi.fn((callback: (encoded: string) => void) => callback('encoded-png')),
}));

vi.mock('expo-image', async () => {
  const React = await import('react');
  return {
    Image: Object.assign(
      (props: { accessibilityLabel?: string }) => React.createElement('img', { alt: props.accessibilityLabel }),
      { loadAsync: state.loadAsync },
    ),
  };
});
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    AppState: { addEventListener: (_event: string, listener: (state: string) => void) => {
      state.appStateListeners.push(listener);
      return { remove: () => undefined };
    } },
    Pressable: ({ testID, disabled, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, disabled, onClick: onPress }, children),
    StyleSheet: { absoluteFill: {}, create: (value: unknown) => value },
    View: ({ testID, onLayout, children, style }: any) => {
      if (testID === 'annotation-viewport') state.layout = onLayout;
      const fitted = Array.isArray(style) ? style[style.length - 1] : undefined;
      return React.createElement('div', {
        'data-testid': testID,
        'data-left': fitted?.left,
        'data-top': fitted?.top,
        'data-width': fitted?.width,
        'data-height': fitted?.height,
      }, children);
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-gesture-handler', async () => {
  const React = await import('react');
  const gesture = () => {
    const api: any = {};
    api.runOnJS = (value: boolean) => { state.runOnJS = value; return api; };
    api.maxPointers = () => api;
    api.minDistance = () => api;
    api.onBegin = (callback: typeof state.begin) => { state.begin = callback; return api; };
    api.onUpdate = (callback: typeof state.update) => { state.update = callback; return api; };
    api.onFinalize = (callback: typeof state.finalize) => { state.finalize = callback; return api; };
    return api;
  };
  return {
    Gesture: { Pan: gesture },
    GestureDetector: ({ children }: any) => React.createElement('div', null, children),
    GestureHandlerRootView: ({ children }: any) => React.createElement('div', null, children),
  };
});
vi.mock('react-native-svg', async () => {
  const React = await import('react');
  const Svg = React.forwardRef((props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({ toDataURL: state.toDataURL }));
    return React.createElement('div', { 'data-testid': props.testID, 'data-viewbox': props.viewBox }, props.children);
  });
  Svg.displayName = 'MockSvg';
  const Path = (props: { d?: string }) => React.createElement('span', { 'data-d': props.d });
  const SvgImage = ({ onLoad }: { onLoad?: () => void }) => {
    React.useEffect(() => { onLoad?.(); }, [onLoad]);
    return null;
  };
  return { default: Svg, Path, Image: SvgImage };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/sharing/context', () => ({ useMediaSource: () => MEDIA }));
vi.mock('@/shared/platform/attachments', () => ({ prepareAttachmentFile: state.prepare }));
vi.mock('@/features/sharing/services/image-annotation-export', () => ({
  prepareAnnotationSource: state.prepareSource,
  encodeAnnotatedJpeg: state.encode,
}));
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return {
    Button: ({ testID, disabled, onPress, children }: any) => React.createElement('button', { 'data-testid': testID, disabled, onClick: onPress }, children),
  };
});
vi.mock('@/shared/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/portal', async () => {
  const React = await import('react');
  return { ModalSurface: ({ children }: any) => React.createElement('div', null, children) };
});
vi.mock('@/shared/ui/spinner', async () => {
  const React = await import('react');
  return { Spinner: () => React.createElement('span', { 'data-testid': 'annotation-spinner' }) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/ui/cn', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ border: '#000', surface: '#fff', text: '#000', tint: '#0af', muted: '#888' }) }));

const MEDIA = {};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render(attachment: PromptAttachment, onSaved = () => undefined, onCancel = () => undefined) {
  act(() => root.render(createElement(ImageAnnotationEditor, {
    attachment,
    onCancel,
    onSaved,
  })));
}

function click(id: string) {
  const element = host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  if (!element) throw new Error(`Missing ${id}`);
  act(() => element.click());
}

function stroke() {
  act(() => {
    state.begin?.({ x: 10, y: 10 });
    state.update?.({ x: 20, y: 20 });
    state.finalize?.();
  });
}

function layout(width: number, height: number) {
  act(() => state.layout?.({ nativeEvent: { layout: { width, height } } }));
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function canvas() {
  return host.querySelector('[data-testid="annotation-canvas"]');
}

function dimension(name: 'left' | 'top' | 'width' | 'height') {
  return Number(canvas()?.getAttribute(`data-${name}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.layout = undefined;
  state.begin = undefined;
  state.update = undefined;
  state.finalize = undefined;
  state.runOnJS = undefined;
  state.appStateListeners = [];
  state.prepare.mockResolvedValue({ uri: 'file:///cache/preview.jpg', release: state.release });
  state.prepareSource.mockResolvedValue({ uri: 'file:///cache/normalized.png', width: 2048, height: 1024, release: state.normalizedRelease });
  state.encode.mockResolvedValue({ uri: 'data:image/jpeg;base64,AA==', mime: 'image/jpeg', filename: 'photo-annotated.jpg', width: 2048, height: 1024 });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('annotation editor initialization', () => {
  it('uses trusted attachment dimensions without loading the image again', async () => {
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 4000, height: 3000 });

    layout(1000, 1000);
    await flush();

    expect(state.loadAsync).not.toHaveBeenCalled();
    expect(canvas()).not.toBeNull();
    expect(dimension('width')).toBe(1000);
    expect(dimension('height')).toBe(750);
    expect(dimension('left')).toBe(0);
    expect(dimension('top')).toBe(125);
    expect(host.querySelector('[data-testid="annotation-spinner"]')).toBeNull();
    // Drawing updates React state and builds path strings, so the gestures must
    // stay on the JS thread instead of the Reanimated worklet runtime.
    expect(state.runOnJS).toBe(true);
    expect(host.textContent).toContain('chat:annotation.color');
    expect(host.textContent).toContain('chat:annotation.size');
  });

  it('loads portrait dimensions independently before the fitted canvas exists', async () => {
    state.loadAsync.mockResolvedValue({ width: 1000, height: 2000 });
    render({ uri: 'file:///portrait.jpg', mime: 'image/jpeg', filename: 'portrait.jpg' });

    layout(500, 500);
    expect(host.querySelector('[data-testid="annotation-spinner"]')).not.toBeNull();
    await flush();

    expect(state.loadAsync).toHaveBeenCalledWith('file:///cache/preview.jpg', { maxHeight: 2048, maxWidth: 2048 });
    expect(dimension('width')).toBe(250);
    expect(dimension('height')).toBe(500);
    expect(dimension('left')).toBe(125);
    expect(dimension('top')).toBe(0);
  });

  it('fits landscape images and refits when the viewport changes', async () => {
    state.loadAsync.mockResolvedValue({ width: 2000, height: 1000 });
    render({ uri: 'file:///landscape.jpg', mime: 'image/jpeg', filename: 'landscape.jpg' });

    layout(500, 500);
    await flush();
    expect(dimension('width')).toBe(500);
    expect(dimension('height')).toBe(250);

    layout(1000, 400);
    expect(dimension('width')).toBe(800);
    expect(dimension('height')).toBe(400);
    expect(dimension('left')).toBe(100);
    expect(dimension('top')).toBe(0);
  });

  it('reports an undecodable image without mounting the canvas', async () => {
    state.loadAsync.mockRejectedValue(new Error('decode failed'));
    render({ uri: 'file:///broken.jpg', mime: 'image/jpeg', filename: 'broken.jpg' });

    layout(500, 500);
    await flush();

    expect(canvas()).toBeNull();
    expect(host.textContent).toContain('chat:attachments.previewFailed');
  });

  it('reports unavailable source content without mounting the canvas', async () => {
    state.prepare.mockRejectedValue(new Error('unavailable'));
    render({ uri: 'media:abc', mime: 'image/png', filename: 'gone.png' });

    layout(500, 500);
    await flush();

    expect(state.loadAsync).not.toHaveBeenCalled();
    expect(canvas()).toBeNull();
    expect(host.textContent).toContain('chat:attachments.previewFailed');
  });

  it('ignores a late image result after the editor is cancelled and releases its file', async () => {
    let resolvePrepare!: (file: { uri: string; release: () => void }) => void;
    state.prepare.mockReturnValue(new Promise((resolve) => { resolvePrepare = resolve; }));
    render({ uri: 'file:///late.jpg', mime: 'image/jpeg', filename: 'late.jpg' });

    act(() => root.unmount());
    await act(async () => { resolvePrepare({ uri: 'file:///cache/late.jpg', release: state.release }); });

    expect(state.release).toHaveBeenCalledOnce();
    expect(state.loadAsync).not.toHaveBeenCalled();
  });

  it('requires both the prepared image and a measured viewport before showing the canvas', async () => {
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 1000, height: 1000 });

    await flush();
    expect(host.querySelector('[data-testid="annotation-spinner"]')).not.toBeNull();
    expect(canvas()).toBeNull();

    layout(400, 400);
    expect(canvas()).not.toBeNull();
    expect(host.querySelector('[data-testid="annotation-spinner"]')).toBeNull();
  });

  it('keeps a timed-out export from interfering with the next attempt', async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<{ uri: string; width: number; height: number; release: () => void }>();
    const firstRelease = vi.fn();
    const onSaved = vi.fn();
    state.prepareSource.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
      uri: 'file:///cache/second.png', width: 2048, height: 1024, release: vi.fn(),
    });
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 2048, height: 1024 }, onSaved);
    layout(500, 500);
    await flush();
    stroke();
    click('annotation-save');
    await flush();
    expect(state.prepareSource).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(10_000));
    expect(host.textContent).toContain('chat:annotation.failed');

    click('annotation-save');
    await flush();
    expect(state.encode).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();

    await act(async () => { first.resolve({ uri: 'file:///cache/first.png', width: 2048, height: 1024, release: firstRelease }); });
    expect(firstRelease).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('exports the flattened copy through a matching viewBox so density scaling cannot crop it', async () => {
    const callbacks: ((encoded: string) => void)[] = [];
    state.toDataURL.mockImplementation((callback) => { callbacks.push(callback); });
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 2048, height: 1024 });
    layout(500, 500);
    await flush();
    stroke();
    click('annotation-save');
    await flush();

    // Android multiplies numeric SVG lengths by screen density; the viewBox
    // maps those units onto the raw-pixel export bitmap instead of clipping it.
    expect(host.querySelector('[data-viewbox="0 0 2048 1024"]')).not.toBeNull();
    act(() => callbacks[0]('current-png'));
    await flush();
    expect(state.encode).toHaveBeenCalledOnce();
  });

  it('ignores a late SVG callback after a retry has started', async () => {
    vi.useFakeTimers();
    const callbacks: ((encoded: string) => void)[] = [];
    state.toDataURL.mockImplementation((callback) => { callbacks.push(callback); });
    const firstRelease = vi.fn();
    const secondRelease = vi.fn();
    const onSaved = vi.fn();
    state.prepareSource
      .mockResolvedValueOnce({ uri: 'file:///cache/first.png', width: 2048, height: 1024, release: firstRelease })
      .mockResolvedValueOnce({ uri: 'file:///cache/second.png', width: 2048, height: 1024, release: secondRelease });
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 2048, height: 1024 }, onSaved);
    layout(500, 500);
    await flush();
    stroke();

    click('annotation-save');
    await flush();
    expect(callbacks).toHaveLength(1);

    act(() => vi.advanceTimersByTime(10_000));
    expect(firstRelease).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('chat:annotation.failed');

    click('annotation-save');
    await flush();
    expect(callbacks).toHaveLength(2);
    expect(state.encode).not.toHaveBeenCalled();

    act(() => callbacks[0]('stale-png'));
    await flush();
    expect(state.encode).not.toHaveBeenCalled();
    expect(secondRelease).not.toHaveBeenCalled();
    expect((host.querySelector('[data-testid="annotation-save"]') as HTMLButtonElement).disabled).toBe(true);

    act(() => callbacks[1]('current-png'));
    await flush();
    expect(state.encode).toHaveBeenCalledOnce();
    expect(state.encode).toHaveBeenCalledWith('current-png', 'photo.jpg', expect.any(AbortSignal));
    expect(onSaved).toHaveBeenCalledOnce();
    expect(secondRelease).toHaveBeenCalledOnce();
  });

  it.each(['cancel', 'background'] as const)('releases the active export once on %s and ignores its late callback', async (exit) => {
    const callbacks: ((encoded: string) => void)[] = [];
    state.toDataURL.mockImplementation((callback) => { callbacks.push(callback); });
    const release = vi.fn();
    const onSaved = vi.fn();
    const onCancel = vi.fn();
    state.prepareSource.mockResolvedValueOnce({ uri: 'file:///cache/normalized.png', width: 2048, height: 1024, release });
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 2048, height: 1024 }, onSaved, onCancel);
    layout(500, 500);
    await flush();
    stroke();
    click('annotation-save');
    await flush();
    expect(callbacks).toHaveLength(1);

    if (exit === 'cancel') click('annotation-cancel');
    else act(() => state.appStateListeners.forEach((listener) => listener('background')));
    await flush();
    expect(release).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledTimes(exit === 'cancel' ? 1 : 0);

    act(() => callbacks[0]('late-png'));
    await flush();
    expect(state.encode).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('annotation drawing', () => {
  it('keeps every point when renders happen between pointer moves', async () => {
    render({ uri: 'file:///photo.jpg', mime: 'image/jpeg', filename: 'photo.jpg', width: 1000, height: 1000 });
    layout(500, 500);
    await flush();

    // Each act() commits a render, like separate native pointer events do; the
    // gesture and its buffer must survive them.
    act(() => state.begin?.({ x: 10, y: 10 }));
    act(() => state.update?.({ x: 60, y: 60 }));
    act(() => state.update?.({ x: 110, y: 110 }));
    act(() => state.finalize?.());

    expect((host.querySelector('[data-testid="annotation-save"]') as HTMLButtonElement).disabled).toBe(false);
    const committed = [...host.querySelectorAll('[data-d]')].map((node) => node.getAttribute('data-d'));
    expect(committed.at(-1)).toContain('Q');
  });
});
