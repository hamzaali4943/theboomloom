import React, { useMemo } from 'react';
import {
  Canvas,
  Path,
  Picture,
  Skia,
  PaintStyle,
  createPicture,
  type SkPath,
} from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { TREADLE_COUNT, DH, ROW_HEIGHT, TREADLING_BG, GRID_BORDER } from './weaving-data';
import { INK_CLEAR, INK_NONE, INK_PAINT } from './useDrawGestures';
import { useSkiaResumeKey } from '@/hooks/use-skia-resume-key';

/**
 * Draw-mode ink boxes for one mark type (or every inked box when mark is
 * INK_NONE, for the outlines). ink[row * TREADLE_COUNT + col].
 */
function treadleInkPath(
  ink: number[] | undefined,
  mark: number,
  sNum: number,
  cellWidth: number,
  cellHeight: number,
  topOffset: number,
  gridHeight: number,
): SkPath {
  'worklet';
  const path = Skia.Path.Make();
  if (!ink) return path;
  for (let n = 0; n < sNum; n++) {
    for (let col = 0; col < TREADLE_COUNT; col++) {
      const m = ink[n * TREADLE_COUNT + col];
      if (m === INK_NONE || (mark !== INK_NONE && m !== mark)) continue;
      const y = topOffset + gridHeight - cellHeight * (n + 1);
      path.addRect(Skia.XYWHRect(col * cellWidth, y, cellWidth, cellHeight));
    }
  }
  return path;
}

type Props = {
  S: boolean[][];
  colorS: string[];
  sNum: number;
  /** Content area height — used for bottom-up y calculations */
  gridHeight: number;
  /** Pixels of empty canvas above (and below) the content; canvas height = gridHeight + 2*topOffset */
  topOffset?: number;
  /** Row index to highlight (-1 = none) — mirrors the pattern grid selection */
  selectedRowIndex?: number;
  /** Width of each treadle column. Defaults to DH; grows with the loom zoom slider. */
  cellWidth?: number;
  /** Height of each row. Defaults to ROW_HEIGHT; grows with the loom zoom slider. */
  cellHeight?: number;
  /**
   * Draw-mode ink (see useDrawGestures): per-box marks drawn on top on the UI
   * thread, so a finger slide shows up in the next frame.
   */
  ink?: SharedValue<number[]>;
  /** Colour of INK_PAINT boxes (the current colour). */
  inkColor?: SharedValue<string>;
};

/**
 * Draws the treadling grid on a single Skia Canvas.
 * Canvas height = gridHeight + 2*topOffset so LoomFrame spikes show through
 * the transparent top/bottom bands while content sits in the middle.
 */
export const SkiaTreadleGrid = React.memo(function SkiaTreadleGrid({
  S,
  colorS,
  sNum,
  gridHeight,
  topOffset = 0,
  selectedRowIndex = -1,
  cellWidth = DH,
  cellHeight = ROW_HEIGHT,
  ink,
  inkColor,
}: Props) {
  const resumeKey = useSkiaResumeKey();
  const width = TREADLE_COUNT * cellWidth;
  const height = gridHeight + 2 * topOffset;

  const picture = useMemo(() => {
    return createPicture(
      (canvas) => {
        const paint = Skia.Paint();
        const borderColor = Skia.Color(GRID_BORDER);
        const bgColor = Skia.Color(TREADLING_BG);

        // Draw from bottom up, matching web: y = height - cellHeight * (n + 1)
        // Row index n=0 is the bottom-most row.

        // Content draws from bottom up inside the content band [topOffset, topOffset+gridHeight]
        // ── Draw cell fills ──
        for (let n = 0; n < sNum; n++) {
          const sRow = S[n];
          const y = topOffset + gridHeight - cellHeight * (n + 1);
          const rowColor = Skia.Color(colorS[n]);

          for (let col = 0; col < TREADLE_COUNT; col++) {
            const x = col * cellWidth;

            if (sRow[col]) {
              paint.setColor(rowColor);
            } else {
              paint.setColor(bgColor);
            }

            canvas.drawRect(
              Skia.XYWHRect(x, y, cellWidth, cellHeight),
              paint,
            );
          }
        }

        // ── Draw grid borders ──
        paint.setColor(borderColor);
        paint.setStrokeWidth(0.5);
        paint.setStyle(PaintStyle.Stroke);

        // Horizontal lines (only for the rows that have content)
        for (let n = 0; n <= sNum; n++) {
          const y = topOffset + gridHeight - cellHeight * n;
          canvas.drawLine(0, y, width, y, paint);
        }

        // Vertical lines (full height of content area)
        const contentTop = topOffset + gridHeight - cellHeight * sNum;
        for (let col = 0; col <= TREADLE_COUNT; col++) {
          const x = col * cellWidth;
          canvas.drawLine(x, contentTop, x, topOffset + gridHeight, paint);
        }

        // ── Selected row highlight (mirrors pattern grid selection) ──
        if (selectedRowIndex >= 0 && selectedRowIndex < sNum) {
          const rowY = topOffset + gridHeight - cellHeight * (selectedRowIndex + 1);
          paint.setStyle(PaintStyle.Fill);
          paint.setColor(Skia.Color('rgba(255, 200, 0, 0.25)'));
          canvas.drawRect(Skia.XYWHRect(0, rowY, width, cellHeight), paint);
          paint.setColor(Skia.Color('rgba(255, 160, 0, 0.8)'));
          canvas.drawRect(Skia.XYWHRect(0, rowY, width, 1), paint);
          canvas.drawRect(Skia.XYWHRect(0, rowY + cellHeight - 1, width, 1), paint);
        }
      },
      { x: 0, y: 0, width, height },
    );
  }, [S, colorS, sNum, cellHeight, cellWidth, topOffset, gridHeight, selectedRowIndex, width, height]);

  // Draw-mode ink: filled boxes, emptied boxes, and their outlines redrawn on
  // top so the grid lines stay crisp.
  const inkFillPath = useDerivedValue(
    () => treadleInkPath(ink?.get(), INK_PAINT, sNum, cellWidth, cellHeight, topOffset, gridHeight),
    [ink, sNum, cellWidth, cellHeight, topOffset, gridHeight],
  );
  const inkEmptyPath = useDerivedValue(
    () => treadleInkPath(ink?.get(), INK_CLEAR, sNum, cellWidth, cellHeight, topOffset, gridHeight),
    [ink, sNum, cellWidth, cellHeight, topOffset, gridHeight],
  );
  const inkOutlinePath = useDerivedValue(
    () => treadleInkPath(ink?.get(), INK_NONE, sNum, cellWidth, cellHeight, topOffset, gridHeight),
    [ink, sNum, cellWidth, cellHeight, topOffset, gridHeight],
  );

  return (
    <Canvas key={resumeKey} style={{ width, height }}>
      <Picture picture={picture} />
      {ink && inkColor && (
        <>
          <Path path={inkFillPath} color={inkColor} />
          <Path path={inkEmptyPath} color={TREADLING_BG} />
          <Path path={inkOutlinePath} color={GRID_BORDER} style="stroke" strokeWidth={0.5} />
        </>
      )}
    </Canvas>
  );
});
