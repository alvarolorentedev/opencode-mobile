// @vitest-environment happy-dom

import { nativePrimitives } from '../../../tests/helpers/native-view-hosts';
import { act, useMemo } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ConversationOverlay } from '@/features/chat/ui/chat-overlay';
import { ConversationWave, waveAmplitude, wavePath } from '@/features/voice/ui/conversation-wave';
import { renderHook } from '../../../tests/helpers/render-hook';

const native = vi.hoisted(() => ({
  reducedMotion: false, height: 844, fontScale: 1, shared: [] as { value: number }[],
  motionChanged: (_enabled: boolean) => {}, remove: vi.fn(), cancelAnimation: vi.fn(),
  withRepeat: vi.fn((value: number) => value), withTiming: vi.fn((value: number) => value),
  back: undefined as (() => boolean) | undefined,
}));
vi.mock('react-native', async () => ({
  ...(await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'ios' }),
  useWindowDimensions: () => ({ height: native.height, fontScale: native.fontScale, width: 390, scale: 1 }),
  AccessibilityInfo: { addEventListener: (_event: string, handler: typeof native.motionChanged) => {
    native.motionChanged = handler;
    return { remove: native.remove };
  } },
  BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
    native.back = handler;
    return { remove: () => { if (native.back === handler) native.back = undefined; } };
  } },
}));
vi.mock('@/features/chat/ui/content/voice-transcript-window', () => ({ VoiceTranscriptWindow: 'VoiceTranscriptWindow' }));
vi.mock('@/features/updates/index', () => ({ UpdateBlockingSheet: 'UpdateBlockingSheet' }));
vi.mock('react-native-svg', () => ({ default: 'Svg', Defs: 'Defs', LinearGradient: 'Gradient', Path: 'Path', Stop: 'Stop' }));
vi.mock('react-native-enriched-markdown', () => ({ EnrichedMarkdownText: 'EnrichedMarkdownText' }));
vi.mock('react-native-reanimated', () => ({
  default: { createAnimatedComponent: () => 'AnimatedPath' },
  cancelAnimation: native.cancelAnimation, Easing: { linear: 'linear' },
  useReducedMotion: () => native.reducedMotion,
  useSharedValue: (initial: number) => useMemo(() => {
    const value = { value: initial };
    native.shared.push(value);
    return value;
  }, [initial]),
  useAnimatedProps: (getProps: () => unknown) => getProps(),
  withRepeat: native.withRepeat, withTiming: native.withTiming,
}));
vi.mock('@/features/connections/index', () => ({ ServerPicker: 'ServerPicker' }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, usePathname: () => '/' }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-localization', () => ({ getLocales: () => [] }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, args?: { phrase?: string }) => args?.phrase ? `${key}:${args.phrase}` : key, i18n: { language: 'en' } }),
}));
nativePrimitives.insets = { top: 44, bottom: 34, left: 0, right: 0 };

type Element = { type: unknown; props: Record<string, any> };

function mountWave(reducedMotion = false) {
  native.reducedMotion = reducedMotion;
  native.shared = [];
  vi.clearAllMocks();
  let props: Parameters<typeof ConversationWave>[0] = waveProps;
  const runtime = renderHook(ConversationWave, props);
  function update(patch: Partial<typeof props>) {
    props = { ...props, ...patch };
    runtime.rerender(props);
  }
  return { ...native, runtime, update, changeMotion: (enabled: boolean) => act(() => native.motionChanged(enabled)) };
}

const waveProps: Parameters<typeof ConversationWave>[0] = { phase: 'listening', level: 5, tint: '#7AE7C0', accent: '#58D4AB', height: 140 };

describe('conversation ribbon', () => {
  it('bounds microphone amplitude and ignores the microphone outside command capture', async () => {
    expect(waveAmplitude('listening', -2)).toBe(0.1);
    expect(waveAmplitude('listening', NaN)).toBe(0.1);
    expect(waveAmplitude('listening', Infinity)).toBe(0.1);
    expect(waveAmplitude('listening', 10)).toBe(1);
    expect(waveAmplitude('listening', 100)).toBe(1);
    expect(waveAmplitude('listening', 2)).toBeLessThan(waveAmplitude('listening', 8));
    for (const phase of ['off', 'armed', 'submitting', 'waiting', 'speaking'] as const) {
      expect(waveAmplitude(phase, 0)).toBe(waveAmplitude(phase, 10));
    }
    expect(waveAmplitude('off', 10)).toBe(0);
    expect(waveAmplitude('speaking', 0)).toBeGreaterThan(waveAmplitude('waiting', 0));
  });

  it('keeps all curves within the viewport, tapers the ends and loops without a jump', async () => {
    const points = (path: string) => path.trim().split(' ').map((point) => point.slice(1).split(',').map(Number));
    for (const offset of [0, 0.6, 1.2]) {
      for (const progress of [0, 1, Math.PI * 2, Math.PI * 4]) {
        const curve = points(wavePath(1, progress, offset));
        expect(curve).toHaveLength(65);
        expect(curve[0]).toEqual([0, 70]);
        expect(curve.at(-1)).toEqual([360, 70]);
        for (const [x, y] of curve) {
          expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
          expect(y).toBeGreaterThanOrEqual(20);
          expect(y).toBeLessThanOrEqual(120);
        }
      }
      const first = points(wavePath(1, 0, offset));
      const last = points(wavePath(1, Math.PI * 4, offset));
      first.forEach((point, index) => expect(point[1]).toBeCloseTo(last[index][1], 10));
    }
  });

  it('interpolates meter changes without restarting the travelling wave and cleans up on exit', async () => {
    const wave = mountWave();
    const root = wave.runtime.result.current;
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(wave.withRepeat).toHaveBeenCalledTimes(1);
    wave.update({ level: 9 });
    expect(wave.shared[1].value).toBeCloseTo(0.91);
    expect(wave.withRepeat).toHaveBeenCalledTimes(1);
    wave.update({ phase: 'off' });
    expect(wave.shared.map((value: { value: number }) => value.value)).toEqual([0, 0]);
    wave.cancelAnimation.mockClear();
    wave.runtime.unmount();
    expect(wave.cancelAnimation).toHaveBeenCalledWith(wave.shared[0]);
    expect(wave.cancelAnimation).toHaveBeenCalledWith(wave.shared[1]);
    expect(wave.remove).toHaveBeenCalledOnce();
  });

  it('renders a still ribbon with reduced motion, including changes while mounted', async () => {
    const wave = mountWave(true);
    expect(wave.withRepeat).not.toHaveBeenCalled();
    expect(wave.withTiming).not.toHaveBeenCalled();
    const stillAmplitude = wave.shared[1].value;
    wave.update({ level: 10, phase: 'speaking' });
    expect(wave.shared[1].value).toBe(stillAmplitude);
    wave.changeMotion(false);
    expect(wave.withRepeat).toHaveBeenCalledOnce();
    wave.changeMotion(true);
    expect(wave.shared[0].value).toBe(0);
    wave.update({ phase: 'off' });
    expect(wave.shared[1].value).toBe(0);
    wave.runtime.unmount();
  });
});

function descendants(root: any): any[] {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap(descendants);
  return [root, ...descendants(root.props?.children)];
}

function renderOverlay(patch: Partial<Parameters<typeof ConversationOverlay>[0]> = {}) {
  const onStop = vi.fn();
  const props = {
    connectionStatus: 'connected' as const, inputPhase: 'armed' as const, insetsTop: 44,
    level: 7, onStop, phase: 'armed' as const, sessionTitle: 'Refine the home screen',
    wakePhrase: 'hey code', working: false, ...patch,
  };
  const runtime = renderHook(ConversationOverlay, props);
  return { runtime, onStop, nodes: () => descendants(runtime.result.current) };
}

describe('conversation overlay', () => {
  it('keeps the voice cue and reports working independently of input', () => {
    const view = renderOverlay({ working: true });
    expect(view.nodes().some((node) => node.props.children === 'chat:overlay.phaseArmed:hey code')).toBe(true);
    expect(view.nodes().some((node) => node.props.children === 'chat:overlay.working')).toBe(true);
    const end = view.nodes().find((node) => node.props.testID === 'conversation-end');
    end.props.onPress();
    expect(view.onStop).toHaveBeenCalledOnce();
  });

  it('pauses the cue for pending requests and opens review', () => {
    const view = renderOverlay({ working: true, currentPendingPermissions: [{ id: 'permission' } as any] });
    expect(view.nodes().some((node) => node.props.children === 'chat:overlay.micPaused')).toBe(true);
    expect(view.nodes().some((node) => node.props.children === 'chat:overlay.working')).toBe(false);
    const review = view.nodes().find((node) => node.props.children === 'chat:overlay.reviewAction');
    expect(review).toBeDefined();
    const button = view.nodes().find((node) => node.props.onPress && descendants(node).includes(review));
    act(() => button.props.onPress());
    expect(view.nodes().some((node) => node.props.visible === true && node.props.title === 'chat:overlay.approvalNeeded')).toBe(true);
  });

  it('dismisses help before stopping on Back', () => {
    const view = renderOverlay();
    const help = view.nodes().find((node) => node.props.accessibilityLabel === 'chat:overlay.voiceCommands');
    act(() => help.props.onPress());
    act(() => { expect(native.back?.()).toBe(true); });
    expect(view.onStop).not.toHaveBeenCalled();
    act(() => { expect(native.back?.()).toBe(true); });
    expect(view.onStop).toHaveBeenCalledOnce();
  });
});
