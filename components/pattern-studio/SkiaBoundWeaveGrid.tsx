/**
 * SkiaBoundWeaveGrid — the pattern grid in Rosepath bound weave mode.
 * See ROSEPATH_BOUND_WEAVE_APP_PLAN.md section 3 (and bound-weave.ts for the
 * shapes).
 *
 * Drawn in 3 layers:
 *   1. the warp threads, the same as normal mode (width, colours, length);
 *   2. draw-mode warp ink (see useDrawGestures), full length;
 *   3. the squares: every row's 4 passes woven inside that one row, the rows
 *      touching; then the yellow row highlight.
 * The ink sits under the squares, so it shows exactly where the warp shows:
 * between and beside the squares, and on the 2 edge threads.
 */

import React, { useMemo } from 'react';
import { PixelRatio } from 'react-native';
import {
  Canvas,
  Path,
  Picture,
  Skia,
  createPicture,
  type SkCanvas,
  type SkPaint,
} from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';

import { WARP_COUNT } from '@/components/shared/weaving-data';
import { warpInkPath, warpThreadSize } from '@/components/shared/SkiaPatternGrid';
import { INK_CLEAR, INK_PAINT } from '@/components/shared/useDrawGestures';
import { useSkiaResumeKey } from '@/hooks/use-skia-resume-key';
import { THREAD_LAYOUT, squareShapes, type BoundWeaveShape } from './bound-weave';

type Props = {
  /** Box on/off [row][box] and colours [row][box]. */
  boxOn: boolean[][];
  boxColor: string[][];
  /** Bound weave rows (from the 1x size). */
  rows: number;
  /** Rows the warps run over: normal mode's row count, so the warps look the same in both modes. */
  warpRows: number;
  colorWa: string[];
  cellWidth: number;
  cellHeight: number;
  /** Content area height — rows are drawn from its bottom up. */
  gridHeight: number;
  /** Empty canvas above (and below) the content; canvas height = gridHeight + 2*topOffset. */
  topOffset?: number;
  /** Row to highlight (-1 = none). */
  selectedRowIndex?: number;
  /** Draw-mode warp ink (see SkiaPatternGrid). */
  ink?: SharedValue<number[]>;
  inkColor?: SharedValue<string>;
  inkEraseColor?: SharedValue<string>;
};

// Square edges on whole screen pixels: an edge in the middle of a pixel paints
// it halfway and leaves faint lines between squares (plan section 3.5).
const px = (v: number) => PixelRatio.roundToNearestPixel(v);

function drawShape(canvas: SkCanvas, paint: SkPaint, shape: BoundWeaveShape) {
  paint.setColor(Skia.Color(shape.color));
  if (shape.kind === 'rect') {
    canvas.drawRect(Skia.XYWHRect(shape.x, shape.y, shape.w, shape.h), paint);
    return;
  }
  const p = shape.points;
  const path = Skia.Path.Make();
  path.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]);
  path.close();
  canvas.drawPath(path, paint);
}

export const SkiaBoundWeaveGrid = React.memo(function SkiaBoundWeaveGrid({
  boxOn,
  boxColor,
  rows,
  warpRows,
  colorWa,
  cellWidth,
  cellHeight,
  gridHeight,
  topOffset = 0,
  selectedRowIndex = -1,
  ink,
  inkColor,
  inkEraseColor,
}: Props) {
  const resumeKey = useSkiaResumeKey();
  const width = WARP_COUNT * cellWidth;
  const height = gridHeight + 2 * topOffset;
  const { warpThreadWidth, warpMargin } = warpThreadSize(cellWidth);
  // The warps run over the same rows as in normal mode.
  const warpTop = topOffset + gridHeight - cellHeight * warpRows;
  const warpLength = cellHeight * warpRows;

  // ── 1. Warp threads ──
  const warpPicture = useMemo(
    () =>
      createPicture(
        (canvas) => {
          const paint = Skia.Paint();
          for (let col = 0; col < WARP_COUNT; col++) {
            paint.setColor(Skia.Color(colorWa[col]));
            canvas.drawRect(
              Skia.XYWHRect(col * cellWidth + warpMargin, warpTop, warpThreadWidth, warpLength),
              paint,
            );
          }
        },
        { x: 0, y: 0, width, height },
      ),
    [colorWa, cellWidth, warpMargin, warpThreadWidth, warpTop, warpLength, width, height],
  );

  // ── 2. Draw-mode warp ink: each inked warp, full length ──
  const inkRuns = useMemo(
    () => Array.from({ length: WARP_COUNT }, () => [warpTop, warpLength]),
    [warpTop, warpLength],
  );
  const inkPaintPath = useDerivedValue(
    () => warpInkPath(ink?.get(), INK_PAINT, inkRuns, cellWidth, warpMargin, warpThreadWidth),
    [ink, inkRuns, cellWidth, warpMargin, warpThreadWidth],
  );
  const inkErasePath = useDerivedValue(
    () => warpInkPath(ink?.get(), INK_CLEAR, inkRuns, cellWidth, warpMargin, warpThreadWidth),
    [ink, inkRuns, cellWidth, warpMargin, warpThreadWidth],
  );

  // ── 3. Squares and the row highlight ──
  const squaresPicture = useMemo(
    () =>
      createPicture(
        (canvas) => {
          const paint = Skia.Paint();
          paint.setAntiAlias(true); // smooth slanted point edges
          const bottom = topOffset + gridHeight;
          // Row edges, rounded once each, so neighbouring rows share an edge
          // exactly (no gap, no overlap).
          const rowEdge: number[] = [];
          for (let k = 0; k <= rows; k++) rowEdge.push(px(bottom - k * cellHeight));

          // Thread 0 and thread 39 are the edge threads: never woven.
          for (let l = 1; l < WARP_COUNT - 1; l++) {
            const layout = THREAD_LAYOUT[l - 1];
            const x0 = px(l * cellWidth);
            const x1 = px((l + 1) * cellWidth);
            for (let k = 0; k < rows; k++) {
              const shapes = squareShapes(
                layout, boxOn[k], boxColor[k], x0, x1, rowEdge[k + 1], rowEdge[k],
              );
              for (let i = 0; i < shapes.length; i++) drawShape(canvas, paint, shapes[i]);
            }
          }

          // Selected row highlight (weft mode), as in the other grids.
          if (selectedRowIndex >= 0 && selectedRowIndex < rows) {
            const rowY = bottom - cellHeight * (selectedRowIndex + 1);
            paint.setColor(Skia.Color('rgba(255, 200, 0, 0.25)'));
            canvas.drawRect(Skia.XYWHRect(0, rowY, width, cellHeight), paint);
            paint.setColor(Skia.Color('rgba(255, 160, 0, 0.8)'));
            canvas.drawRect(Skia.XYWHRect(0, rowY, width, 1), paint);
            canvas.drawRect(Skia.XYWHRect(0, rowY + cellHeight - 1, width, 1), paint);
          }
        },
        { x: 0, y: 0, width, height },
      ),
    [boxOn, boxColor, rows, cellWidth, cellHeight, topOffset, gridHeight, selectedRowIndex, width, height],
  );

  return (
    <Canvas key={resumeKey} style={{ width, height }}>
      <Picture picture={warpPicture} />
      {ink && inkColor && inkEraseColor && (
        <>
          <Path path={inkPaintPath} color={inkColor} />
          <Path path={inkErasePath} color={inkEraseColor} />
        </>
      )}
      <Picture picture={squaresPicture} />
    </Canvas>
  );
});
