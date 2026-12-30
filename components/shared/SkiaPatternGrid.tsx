import React, { useMemo } from 'react';
import {
  Canvas,
  Path,
  Picture,
  Skia,
  createPicture,
  type SkPath,
} from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { WARP_COUNT } from './weaving-data';
import { INK_CLEAR, INK_PAINT } from './useDrawGestures';
import { useSkiaResumeKey } from '@/hooks/use-skia-resume-key';

// Web default ratio: hw=5, dh=16.5 — warp thread is ~30% of cell width
const WEB_HW = 10;
const WEB_DH = 16.5;

/**
 * Width of a warp thread and the space on each side of it in its cell.
 * Shared with SkiaBoundWeaveGrid, so the warps look the same in both modes.
 */
export function warpThreadSize(cellWidth: number) {
  const warpThreadWidth = Math.max(Math.round((WEB_HW / WEB_DH) * cellWidth), 1);
  return { warpThreadWidth, warpMargin: (cellWidth - warpThreadWidth) / 2 };
}

type Props = {
  pattern: number[][];
  colorWa: string[];
  colorS: string[];
  sNum: number;
  cellWidth: number;
  cellHeight: number;
  /** Content area height — used for bottom-up y calculations */
  gridHeight: number;
  /** Pixels of empty canvas above (and below) the content; canvas height = gridHeight + 2*topOffset */
  topOffset?: number;
  /** Warp column index currently selected (-1 = none) */
  selectedWarpIndex?: number;
  /** Row index to highlight with a ghost line (-1 = none) */
  selectedRowIndex?: number;
  /**
   * Draw-mode ink (see useDrawGestures): per-warp marks drawn on top of the
   * pattern on the UI thread, so a finger slide shows up in the next frame.
   */
  ink?: SharedValue<number[]>;
  /** Colour of INK_PAINT warps (the current colour). */
  inkColor?: SharedValue<string>;
  /** Colour of INK_CLEAR warps (the default warp grey). */
  inkEraseColor?: SharedValue<string>;
};

/**
 * Ink for one mark type: the visible parts of every inked warp. `runs[col]`
 * lists where that warp shows (not covered by weft) as [y, height] pairs, so
 * the ink looks exactly like the warp will once the design is updated.
 */
export function warpInkPath(
  ink: number[] | undefined,
  mark: number,
  runs: number[][],
  cellWidth: number,
  margin: number,
  threadWidth: number,
): SkPath {
  'worklet';
  const path = Skia.Path.Make();
  if (!ink) return path;
  for (let col = 0; col < ink.length; col++) {
    if (ink[col] !== mark) continue;
    const colRuns = runs[col];
    if (!colRuns) continue;
    const x = col * cellWidth + margin;
    for (let i = 0; i < colRuns.length; i += 2) {
      path.addRect(Skia.XYWHRect(x, colRuns[i], threadWidth, colRuns[i + 1]));
    }
  }
  return path;
}

/**
 * Draws the weave pattern grid on a single Skia Canvas.
 * Canvas height = gridHeight + 2*topOffset so LoomFrame spikes show through
 * the transparent top/bottom bands while content sits in the middle.
 */
export const SkiaPatternGrid = React.memo(function SkiaPatternGrid({
  pattern,
  colorWa,
  colorS,
  sNum,
  cellWidth,
  cellHeight,
  gridHeight,
  topOffset = 0,
  selectedWarpIndex: _selectedWarpIndex = -1,
  selectedRowIndex = -1,
  ink,
  inkColor,
  inkEraseColor,
}: Props) {
  const resumeKey = useSkiaResumeKey();
  const width = WARP_COUNT * cellWidth;
  // Canvas is taller than the content area so top/bottom bands stay transparent
  const height = gridHeight + 2 * topOffset;

  // Standard warp width: web default ratio hw=5/dh=16.5 scaled to current cellWidth
  const { warpThreadWidth, warpMargin } = warpThreadSize(cellWidth);
  const weftThreadHeight = cellHeight;

  const picture = useMemo(() => {
    return createPicture(
      (canvas) => {
        const paint = Skia.Paint();

        // Draw from bottom up, matching web: y = height - cellHeight * (n + 1)
        // Row index n=0 is the bottom-most row.

        // Content draws from bottom up; row n bottom-edge = topOffset + gridHeight - n*cellHeight
        // ── Draw warp threads (base layer) ──
        // One rect per warp over all the rows (the wefts are drawn on top),
        // each colour converted once.
        const contentTop = topOffset + gridHeight - cellHeight * sNum;
        const contentHeight = cellHeight * sNum;
        for (let col = 0; col < WARP_COUNT; col++) {
          paint.setColor(Skia.Color(colorWa[col]));
          canvas.drawRect(
            Skia.XYWHRect(
              col * cellWidth + warpMargin,
              contentTop,
              warpThreadWidth,
              contentHeight,
            ),
            paint,
          );
        }

        // ── Draw weft threads (on top where pattern === 0) ──
        const weftWidth = 2 * cellWidth - warpThreadWidth;
        for (let n = 0; n < sNum; n++) {
          const patternRow = pattern[n];
          const y = topOffset + gridHeight - cellHeight * (n + 1);
          paint.setColor(Skia.Color(colorS[n]));

          for (let col = 0; col < WARP_COUNT; col++) {
            if (patternRow[col] === 0) {
              canvas.drawRect(
                Skia.XYWHRect(
                  col * cellWidth - warpMargin,
                  y,
                  weftWidth,
                  weftThreadHeight,
                ),
                paint,
              );
            }
          }
        }

        // ── Selected row ghost line highlight ──
        if (selectedRowIndex >= 0 && selectedRowIndex < sNum) {
          const rowY = topOffset + gridHeight - cellHeight * (selectedRowIndex + 1);

          paint.setColor(Skia.Color('rgba(255, 200, 0, 0.25)'));
          canvas.drawRect(
            Skia.XYWHRect(0, rowY, width, cellHeight),
            paint,
          );

          paint.setColor(Skia.Color('rgba(255, 160, 0, 0.8)'));
          canvas.drawRect(Skia.XYWHRect(0, rowY, width, 1), paint);
          canvas.drawRect(Skia.XYWHRect(0, rowY + cellHeight - 1, width, 1), paint);
        }
      },
      { x: 0, y: 0, width, height },
    );
  }, [
    pattern, colorWa, colorS, sNum, cellWidth, cellHeight,
    warpMargin, warpThreadWidth, weftThreadHeight,
    topOffset, gridHeight,
    selectedRowIndex, width, height,
  ]);

  // Where each warp shows (not covered by weft), as [y, height] pairs per
  // column — the shapes the draw-mode ink fills in.
  const warpRuns = useMemo(() => {
    const runs: number[][] = [];
    for (let col = 0; col < WARP_COUNT; col++) {
      const colRuns: number[] = [];
      let start = -1;
      for (let n = 0; n <= sNum; n++) {
        const shows = n < sNum && pattern[n][col] !== 0;
        if (shows && start < 0) {
          start = n;
        } else if (!shows && start >= 0) {
          // Rows start … n-1: from the top of row n-1 down to the bottom of row start.
          colRuns.push(topOffset + gridHeight - cellHeight * n, cellHeight * (n - start));
          start = -1;
        }
      }
      runs.push(colRuns);
    }
    return runs;
  }, [pattern, sNum, cellHeight, gridHeight, topOffset]);

  const inkPaintPath = useDerivedValue(
    () => warpInkPath(ink?.get(), INK_PAINT, warpRuns, cellWidth, warpMargin, warpThreadWidth),
    [ink, warpRuns, cellWidth, warpMargin, warpThreadWidth],
  );
  const inkErasePath = useDerivedValue(
    () => warpInkPath(ink?.get(), INK_CLEAR, warpRuns, cellWidth, warpMargin, warpThreadWidth),
    [ink, warpRuns, cellWidth, warpMargin, warpThreadWidth],
  );

  return (
    <Canvas key={resumeKey} style={{ width, height }}>
      <Picture picture={picture} />
      {ink && inkColor && inkEraseColor && (
        <>
          <Path path={inkPaintPath} color={inkColor} />
          <Path path={inkErasePath} color={inkEraseColor} />
        </>
      )}
    </Canvas>
  );
});
