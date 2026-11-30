import { describe, expect, it } from 'vitest';

import {
  ANNOTATION_WIDTHS,
  EMPTY_DRAWING,
  addStroke,
  annotatedFileName,
  annotationRenderSize,
  annotationStrokeWidthPx,
  clampPoint,
  clearStrokes,
  pointFromDisplay,
  strokePath,
  undoStroke,
} from '@/features/sharing/model/image-annotation';

describe('image annotation geometry', () => {
  it('maps display coordinates into the fitted image and clamps overshoot', () => {
    expect(pointFromDisplay(50, 25, 200, 100)).toEqual({ x: 0.25, y: 0.25 });
    expect(pointFromDisplay(-10, 150, 200, 100)).toEqual({ x: 0, y: 1 });
    expect(pointFromDisplay(10, 10, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(clampPoint({ x: 2, y: -1 })).toEqual({ x: 1, y: 0 });
  });

  it('scales stroke width with the shorter image edge instead of the screen', () => {
    expect(annotationStrokeWidthPx(0.01, 400, 200)).toBe(2);
    expect(annotationStrokeWidthPx(0.01, 2000, 2000)).toBe(20);
    expect(annotationStrokeWidthPx(0, 10, 10)).toBe(1);
  });

  it('records, undoes and clears strokes with the drawing tool', () => {
    const added = addStroke({ ...EMPTY_DRAWING, ink: 'blue', width: ANNOTATION_WIDTHS[2] }, [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }]);

    expect(added.strokes).toHaveLength(1);
    expect(added.strokes[0]).toMatchObject({ ink: 'blue', width: ANNOTATION_WIDTHS[2] });
    expect(addStroke(added, [])).toBe(added);
    expect(undoStroke(added).strokes).toHaveLength(0);
    expect(undoStroke(EMPTY_DRAWING)).toBe(EMPTY_DRAWING);
    expect(clearStrokes(added).strokes).toHaveLength(0);
  });

  it('builds a smoothed path in image pixels and a dot for a tap', () => {
    expect(strokePath([{ x: 0.5, y: 0.5 }], 100, 200)).toBe('M50,100 L50,100');
    expect(strokePath([{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }], 100, 100))
      .toBe('M0,0 Q50,50 75,75 L100,100');
    expect(strokePath([], 100, 100)).toBe('');
  });

  it('bounds the flattened copy without upscaling small images', () => {
    expect(annotationRenderSize(1200, 800)).toEqual({ width: 1200, height: 800 });
    expect(annotationRenderSize(4096, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(annotationRenderSize(100, 4000)).toEqual({ width: 51, height: 2048 });
    expect(annotationRenderSize(0, 0)).toEqual({ width: 1, height: 1 });
  });

  it('keeps the original extension out of the annotated filename', () => {
    expect(annotatedFileName('Screenshot 2026-11-29.png')).toBe('Screenshot_2026-11-29-annotated.jpg');
    expect(annotatedFileName(undefined)).toBe('image-annotated.jpg');
  });
});
