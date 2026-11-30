import { base64 } from '@scure/base';
import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Svg, { Image as SvgImage, Path } from 'react-native-svg';

import { useMediaSource } from '@/features/sharing/context';
import {
  ANNOTATION_INKS,
  ANNOTATION_WIDTHS,
  EMPTY_DRAWING,
  addStroke,
  annotatedFileName,
  annotationColor,
  annotationRenderSize,
  annotationStrokeWidthPx,
  clearStrokes,
  pointFromDisplay,
  strokePath,
  undoStroke,
  type AnnotationDrawing,
  type AnnotationPoint,
} from '@/features/sharing/model/image-annotation';
import { prepareAttachmentBytes, prepareAttachmentFile } from '@/shared/platform/attachments';
import type { PromptAttachment } from '@/shared/protocol/opencode/prompt-inbox';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ModalSurface } from '@/shared/ui/portal';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { usePalette } from '@/shared/ui/theme/use-palette';

const SAVE_TIMEOUT_MS = 10_000;

type Props = {
  attachment: PromptAttachment;
  onCancel: () => void;
  onSaved: (annotation: PromptAttachment) => void;
};

// Marks up a copy of one composer image. The original file and attachment are
// never modified; the flattened copy replaces the attachment only after the
// user saves.
export function ImageAnnotationEditor({ attachment, onCancel, onSaved }: Props) {
  const { t } = useTranslation();
  const palette = usePalette();
  const media = useMediaSource();
  const [imageUri, setImageUri] = useState<string>();
  const [intrinsic, setIntrinsic] = useState<{ width: number; height: number }>();
  const [viewport, setViewport] = useState<{ width: number; height: number }>();
  const [drawing, setDrawing] = useState<AnnotationDrawing>(EMPTY_DRAWING);
  const [live, setLive] = useState<AnnotationPoint[]>([]);
  const [failure, setFailure] = useState(false);
  const [saving, setSaving] = useState(false);
  const surface = useRef<Svg>(null);
  const [surfaceReady, setSurfaceReady] = useState(false);
  const [surfaceSize, setSurfaceSize] = useState<{ width: number; height: number }>();
  const committed = useRef(false);
  // Latest callbacks, so the export effect only depends on the render state it
  // owns and a parent re-render cannot cancel an in-flight save.
  const latest = useRef({ onSaved, filename: attachment.filename });
  useEffect(() => { latest.current = { onSaved, filename: attachment.filename }; });

  useEffect(() => {
    let cancelled = false;
    let release: (() => void) | undefined;
    const controller = new AbortController();
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') controller.abort(); });
    void prepareAttachmentFile(attachment, { ...media, signal: controller.signal })
      .then((file) => {
        release = file.release;
        if (cancelled) file.release();
        else setImageUri(file.uri);
      })
      .catch(() => { if (!cancelled) setFailure(true); });
    return () => { cancelled = true; controller.abort(); subscription.remove(); release?.(); };
  }, [attachment, media]);

  const fitted = fitImage(intrinsic, viewport);

  // One mutable buffer per fitted layout, owned by the gesture object instead of
  // a component ref, so stroke points never cross a React render boundary.
  const pan = useMemo(() => {
    const buffer = { points: [] as AnnotationPoint[] };
    return Gesture.Pan()
      .maxPointers(1)
      .minDistance(0)
      .onBegin((event) => {
        if (!fitted) return;
        buffer.points = [pointFromDisplay(event.x, event.y, fitted.width, fitted.height)];
        setLive(buffer.points);
      })
      .onUpdate((event) => {
        if (!fitted) return;
        const point = pointFromDisplay(event.x, event.y, fitted.width, fitted.height);
        const previous = buffer.points[buffer.points.length - 1];
        // Keep the flattened path bounded without visible quality loss.
        if (previous && Math.abs(previous.x - point.x) < 0.0015 && Math.abs(previous.y - point.y) < 0.0015) return;
        buffer.points = [...buffer.points, point];
        setLive(buffer.points);
      })
      .onFinalize(() => {
        const finished = buffer.points;
        buffer.points = [];
        setLive([]);
        if (finished.length) setDrawing((current) => addStroke(current, finished));
      });
  }, [fitted]);

  const save = useCallback(() => {
    if (saving || !intrinsic || !drawing.strokes.length) return;
    setSaving(true);
    setFailure(false);
    setSurfaceReady(false);
    setSurfaceSize(annotationRenderSize(intrinsic.width, intrinsic.height));
  }, [drawing.strokes.length, intrinsic, saving]);

  // The offscreen surface carries the same strokes over the real pixels; its
  // SVG view is the only thing exported, so no extra rasterizer is involved.
  useEffect(() => {
    if (!saving || !surfaceReady || !surfaceSize || committed.current) return;
    const svg = surface.current;
    if (!svg) return;
    committed.current = true;
    let cancelled = false;
    const timer = setTimeout(() => { if (!cancelled) { setSaving(false); setFailure(true); committed.current = false; } }, SAVE_TIMEOUT_MS);
    svg.toDataURL((encoded: string) => {
      void (async () => {
        let release: (() => void) | undefined;
        try {
          const bytes = base64.decode(encoded);
          const file = await prepareAttachmentBytes(bytes, 'image/png', 'annotation.png');
          release = file.release;
          const manipulator = await import('expo-image-manipulator');
          const jpeg = await manipulator.manipulateAsync(file.uri, [{ resize: { width: surfaceSize.width } }], {
            compress: 0.8,
            format: manipulator.SaveFormat.JPEG,
            base64: true,
          });
          if (!cancelled && jpeg.base64) {
            latest.current.onSaved({ uri: `data:image/jpeg;base64,${jpeg.base64}`, mime: 'image/jpeg', filename: annotatedFileName(latest.current.filename) });
          }
        } catch {
          if (!cancelled) { setFailure(true); setSaving(false); committed.current = false; }
        } finally {
          clearTimeout(timer);
          release?.();
        }
      })();
    }, surfaceSize);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [saving, surfaceReady, surfaceSize]);

  const renderSize = surfaceSize;
  const width = drawing.width;

  return (
    <ModalSurface accessibilityLabel={t('chat:annotation.title')} animationType="fade" onRequestClose={onCancel} presentationStyle="fullScreen" statusBarTranslucent visible>
      <GestureHandlerRootView style={styles.root}>
      <View style={styles.root} className={cn('bg-background')}>
        <View style={[styles.header, { borderBottomColor: palette.border, backgroundColor: palette.surface }]}>
          <Button accessibilityLabel={t('common:actions.cancel')} disabled={saving} onPress={onCancel} size="icon" testID="annotation-cancel" variant="ghost"><Icon color={palette.text} name="close" size={24} /></Button>
          <Text className={cn('text-foreground flex-1 px-2')} numberOfLines={1} variant="title">{t('chat:annotation.title')}</Text>
          <Button accessibilityLabel={t('chat:annotation.undo')} disabled={saving || !drawing.strokes.length} onPress={() => setDrawing(undoStroke)} size="icon" testID="annotation-undo" variant="ghost"><Icon color={palette.text} name="undo-variant" size={22} /></Button>
          <Button accessibilityLabel={t('chat:annotation.clear')} disabled={saving || !drawing.strokes.length} onPress={() => setDrawing(clearStrokes)} size="icon" testID="annotation-clear" variant="ghost"><Icon color={palette.text} name="delete-sweep-outline" size={22} /></Button>
        </View>
        <View onLayout={(event) => setViewport({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })} style={styles.viewport}>
          {failure && !imageUri ? <Text accessibilityRole="alert" className={cn('text-destructive text-center px-6')}>{t('chat:attachments.previewFailed')}</Text> : null}
          {!imageUri && !failure ? <Spinner /> : null}
          {imageUri && fitted ? (
            <GestureDetector gesture={pan}>
              <View style={[styles.fitted, { left: fitted.left, top: fitted.top, width: fitted.width, height: fitted.height }]} testID="annotation-canvas">
                <Image accessibilityLabel={attachment.filename} contentFit="fill" onLoad={(event) => setIntrinsic({ width: event.source.width, height: event.source.height })} source={{ uri: imageUri }} style={StyleSheet.absoluteFill} />
                <Svg height={fitted.height} width={fitted.width} style={StyleSheet.absoluteFill}>
                  {drawing.strokes.map((stroke, index) => (
                    <Path key={`stroke-${index}`} d={strokePath(stroke.points, fitted.width, fitted.height)} fill="none" stroke={annotationColor(stroke.ink)} strokeLinecap="round" strokeLinejoin="round" strokeWidth={annotationStrokeWidthPx(stroke.width, fitted.width, fitted.height)} />
                  ))}
                  {live.length ? <Path d={strokePath(live, fitted.width, fitted.height)} fill="none" stroke={annotationColor(drawing.ink)} strokeLinecap="round" strokeWidth={annotationStrokeWidthPx(drawing.width, fitted.width, fitted.height)} /> : null}
                </Svg>
              </View>
            </GestureDetector>
          ) : null}
        </View>
        {failure ? <Text accessibilityRole="alert" className={cn('text-destructive px-4 pb-2')} variant="label">{t('chat:annotation.failed')}</Text> : null}
        <View style={[styles.toolbar, { borderTopColor: palette.border, backgroundColor: palette.surface }]}>
          <View className={cn('flex-row items-center gap-2 px-3')}>
            {ANNOTATION_INKS.map((entry) => (
              <Pressable
                key={entry.ink}
                accessibilityLabel={t(`chat:annotation.inks.${entry.ink}`)}
                accessibilityRole="button"
                accessibilityState={{ selected: drawing.ink === entry.ink }}
                disabled={saving}
                onPress={() => setDrawing((current) => ({ ...current, ink: entry.ink }))}
                style={[styles.ink, { backgroundColor: entry.color, borderColor: drawing.ink === entry.ink ? palette.tint : palette.border, borderWidth: drawing.ink === entry.ink ? 3 : 1 }]}
                testID={`annotation-ink-${entry.ink}`}
              />
            ))}
          </View>
          <View className={cn('flex-row items-center gap-2 px-3')}>
            {ANNOTATION_WIDTHS.map((candidate) => (
              <Pressable
                key={candidate}
                accessibilityLabel={t('chat:annotation.width', { percent: Math.round(candidate * 100) })}
                accessibilityRole="button"
                accessibilityState={{ selected: width === candidate }}
                disabled={saving}
                onPress={() => setDrawing((current) => ({ ...current, width: candidate }))}
                style={[styles.width, { borderColor: width === candidate ? palette.tint : palette.border }]}
                testID={`annotation-width-${candidate}`}
              >
                <View style={{ backgroundColor: palette.text, borderRadius: 8, height: Math.max(2, candidate * 120), width: Math.max(2, candidate * 120) }} />
              </Pressable>
            ))}
            <View className={cn('flex-1')} />
            <Button disabled={saving || !drawing.strokes.length} testID="annotation-save" variant="default" onPress={save}>
              {saving ? <Spinner size="small" /> : null}
              <Text>{t('chat:annotation.save')}</Text>
            </Button>
          </View>
        </View>
        {saving && renderSize ? (
          <View pointerEvents="none" style={styles.offscreen}>
            <Svg ref={surface} height={renderSize.height} width={renderSize.width}>
              <SvgImage height={renderSize.height} href={{ uri: imageUri }} onLoad={() => setSurfaceReady(true)} preserveAspectRatio="none" width={renderSize.width} x={0} y={0} />
              {drawing.strokes.map((stroke, index) => (
                <Path key={`export-${index}`} d={strokePath(stroke.points, renderSize.width, renderSize.height)} fill="none" stroke={annotationColor(stroke.ink)} strokeLinecap="round" strokeLinejoin="round" strokeWidth={annotationStrokeWidthPx(stroke.width, renderSize.width, renderSize.height)} />
              ))}
            </Svg>
          </View>
        ) : null}
      </View>
      </GestureHandlerRootView>
    </ModalSurface>
  );
}

// Contain-fit inside the viewport. The overlay is exactly the drawn image, so
// normalized points map to the same place on screen and in the exported copy.
function fitImage(intrinsic: { width: number; height: number } | undefined, viewport: { width: number; height: number } | undefined) {
  if (!intrinsic || !viewport || intrinsic.width <= 0 || intrinsic.height <= 0) return undefined;
  const scale = Math.min(viewport.width / intrinsic.width, viewport.height / intrinsic.height);
  const width = intrinsic.width * scale;
  const height = intrinsic.height * scale;
  return { left: (viewport.width - width) / 2, top: (viewport.height - height) / 2, width, height };
}

const styles = StyleSheet.create({
  fitted: { position: 'absolute', overflow: 'hidden' },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, borderBottomWidth: 1 },
  ink: { height: 28, width: 28, borderRadius: 14 },
  offscreen: { position: 'absolute', left: -100000, top: 0, opacity: 0 },
  root: { flex: 1 },
  toolbar: { borderTopWidth: 1, gap: 10, paddingBottom: 16, paddingTop: 10 },
  viewport: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  width: { alignItems: 'center', borderWidth: 1, borderRadius: 10, height: 40, justifyContent: 'center', width: 40 },
});
