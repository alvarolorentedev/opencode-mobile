// Annotation coordinates are normalized to the upright image, so they survive
// screen size, insets, zoom and the final render resolution.
export type AnnotationInk = 'white' | 'black' | 'red' | 'yellow' | 'green' | 'blue';

export const ANNOTATION_INKS: { ink: AnnotationInk; color: string }[] = [
  { ink: 'red', color: '#FF3B30' },
  { ink: 'yellow', color: '#FFCC00' },
  { ink: 'green', color: '#34C759' },
  { ink: 'blue', color: '#0A84FF' },
  { ink: 'white', color: '#FFFFFF' },
  { ink: 'black', color: '#000000' },
];

// Stroke width is a fraction of the image's shorter edge, matching the desktop
// and Android annotation behavior instead of a fixed screen-space width.
export const ANNOTATION_WIDTHS = [0.004, 0.01, 0.018] as const;
const DEFAULT_ANNOTATION_WIDTH = ANNOTATION_WIDTHS[1];

export type AnnotationPoint = { x: number; y: number };
type AnnotationStroke = { ink: AnnotationInk; width: number; points: AnnotationPoint[] };
export type AnnotationDrawing = { ink: AnnotationInk; width: number; strokes: AnnotationStroke[] };

export const EMPTY_DRAWING: AnnotationDrawing = { ink: 'red', width: DEFAULT_ANNOTATION_WIDTH, strokes: [] };

export function annotationColor(ink: AnnotationInk) {
  return ANNOTATION_INKS.find((entry) => entry.ink === ink)?.color ?? '#FF3B30';
}

export function clampPoint(point: AnnotationPoint): AnnotationPoint {
  return { x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) };
}

export function pointFromDisplay(x: number, y: number, width: number, height: number): AnnotationPoint {
  if (width <= 0 || height <= 0) return { x: 0, y: 0 };
  return clampPoint({ x: x / width, y: y / height });
}

export function annotationStrokeWidthPx(width: number, displayWidth: number, displayHeight: number) {
  return Math.max(1, width * Math.min(displayWidth, displayHeight));
}

export function addStroke(drawing: AnnotationDrawing, points: AnnotationPoint[]): AnnotationDrawing {
  if (!points.length) return drawing;
  return { ...drawing, strokes: [...drawing.strokes, { ink: drawing.ink, width: drawing.width, points }] };
}

export function undoStroke(drawing: AnnotationDrawing): AnnotationDrawing {
  return drawing.strokes.length ? { ...drawing, strokes: drawing.strokes.slice(0, -1) } : drawing;
}

export function clearStrokes(drawing: AnnotationDrawing): AnnotationDrawing {
  return drawing.strokes.length ? { ...drawing, strokes: [] } : drawing;
}

// A single tap becomes a zero-length subpath, which renders as a dot with a
// round line cap. Quadratic segments mirror the Android freehand smoothing.
export function strokePath(points: AnnotationPoint[], width: number, height: number) {
  const scaled = points.map((point) => ({ x: point.x * width, y: point.y * height }));
  const first = scaled[0];
  if (!first) return '';
  if (scaled.length === 1) return `M${first.x},${first.y} L${first.x},${first.y}`;
  let path = `M${first.x},${first.y}`;
  for (let index = 1; index < scaled.length - 1; index += 1) {
    const current = scaled[index]!;
    const next = scaled[index + 1]!;
    path += ` Q${current.x},${current.y} ${(current.x + next.x) / 2},${(current.y + next.y) / 2}`;
  }
  const last = scaled[scaled.length - 1]!;
  return `${path} L${last.x},${last.y}`;
}

// Long edge of the flattened copy. The composer already normalizes oversized
// images to this width; rendering larger would only add memory.
export const ANNOTATION_MAX_PIXEL = 2048;

export function annotationRenderSize(width: number, height: number) {
  const longest = Math.max(width, height);
  if (longest <= ANNOTATION_MAX_PIXEL) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const scale = ANNOTATION_MAX_PIXEL / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function annotatedFileName(filename: string | undefined) {
  const base = (filename || 'image').replace(/\.[^.]+$/, '').replace(/[^\w.-]/g, '_') || 'image';
  return `${base}-annotated.jpg`;
}
