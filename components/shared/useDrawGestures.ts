/**
 * useDrawGestures — draw mode's finger slides, with instant ink.
 * See DRAW_MODE_PLAN.md (what draw mode does) and section 10 there (why ink).
 *
 * Drawing used to go finger → JS → reducer → React re-render → full Skia
 * redraw for every warp or box crossed. The JS thread couldn't keep up with
 * the finger, so colour landed late and in bursts.
 *
 * Now the gestures run on the UI thread (Reanimated worklets). Each warp or
 * box the finger crosses is marked straight away in an "ink" shared value,
 * which the Skia grids draw on top of the loom in the very next frame — no
 * React in between. The design itself is updated on the JS thread:
 *   - warps:   once, when the finger lifts (the ink IS the pattern grid, so
 *              nothing else needs to change while drawing);
 *   - sidebar: a few times a second while sliding (so the pattern on the
 *              left keeps up) and once more when the finger lifts.
 * When the loom has re-rendered with the final design, the ink is cleared
 * one frame later. The ink looks exactly like the final result, so the
 * hand-over can't be seen.
 *
 * First touch decides paint or erase, judged on what the user SEES (ink
 * included): sidebar — start on a filled box → erase; warps — start on a warp
 * already in the current colour → erase (back to grey). A touch that never
 * leaves its first warp or box is a normal tap.
 *
 * Warps: a slide colours exactly the warps from its start to the finger, so
 * sliding back (without lifting) undoes the warps left behind. Sidebar: each
 * row takes the box where the finger crosses its middle (draw-stroke.ts).
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ScrollView } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import {
  columnsFromTo,
  newPaintTrack,
  paintSlideEnd,
  paintSlideStep,
  sameColor,
  treadleCellAt,
  treadleCellsBetween,
  warpColumnAt,
  type PaintTrack,
  type TreadleCell,
  type TreadleGeometry,
} from './draw-stroke';
import { MAX_WEFT, TREADLE_COUNT, WARP_COUNT } from './weaving-data';

// Ink marks, per warp (warpInk[col]) and per sidebar box
// (treadleInk[row * TREADLE_COUNT + col]).
export const INK_NONE = 0;
/** Drawn in the current colour. */
export const INK_PAINT = 1;
/** Warp: back to grey. Sidebar box: emptied. */
export const INK_CLEAR = 2;

// Sidebar slides send their boxes to the design at most this often.
const TREADLE_FLUSH_MS = 100;
// If a slide changed nothing, no re-render comes to trigger the ink clear;
// clear it after this long instead (it matches the design anyway).
const INK_CLEAR_FALLBACK_MS = 1000;

function emptyWarpInk(): number[] {
  'worklet';
  return new Array(WARP_COUNT).fill(INK_NONE);
}

function emptyTreadleInk(): number[] {
  'worklet';
  return new Array(MAX_WEFT * TREADLE_COUNT).fill(INK_NONE);
}

// Ink for one sidebar box: paint fills it and empties the rest of its row
// (one box per row); erase empties just that box.
function inkTreadleBox(ink: number[], row: number, col: number, erase: boolean) {
  'worklet';
  const base = row * TREADLE_COUNT;
  if (erase) {
    ink[base + col] = INK_CLEAR;
  } else {
    for (let k = 0; k < TREADLE_COUNT; k++) ink[base + k] = k === col ? INK_PAINT : INK_CLEAR;
  }
}

type WarpStroke = {
  start: number;
  /** The warp under the finger now. */
  last: number;
  /** Turns on when the finger reaches a second warp; a touch that never does is a tap. */
  live: boolean;
  erase: boolean;
  /**
   * The warp ink as it was when the slide began. Warps the finger slides
   * back off go back to this (their look from before the slide).
   */
  base: number[];
};

type TreadleStroke = {
  /** null while the finger is still in the spike band above/below the rows. */
  start: TreadleCell | null;
  /** The last box the finger was on (kept while it's above/below the rows). */
  last: TreadleCell | null;
  live: boolean;
  erase: boolean;
  /** The finger's path, for the middle-of-the-row rule (paint slides). */
  track: PaintTrack | null;
  /** Boxes not yet sent to the design, flattened: [row, col, row, col, …]. */
  pending: number[];
  lastFlush: number;
};

type Options = {
  /** Sidebar drawing on (draw mode). */
  drawMode: boolean;
  /** Warp drawing on (draw mode + warp mode). */
  warpDrawEnabled: boolean;
  /** The page's gesture-handler ScrollView; a draw slide blocks it. */
  pageScrollRef?: React.RefObject<ScrollView | null>;
  patternCellWidth: number;
  treadleGeometry: TreadleGeometry;
  colorWa: string[];
  S: boolean[][];
  selectedColor: string;
  /** Warp colour an erase slide goes back to. */
  defaultWarpColor: string;
  tapWarp: (col: number) => void;
  tapTreadle: (cell: TreadleCell) => void;
  onDrawWarps: (columns: number[], erase: boolean) => void;
  onDrawTreadles: (cells: TreadleCell[], erase: boolean) => void;
};

export function useDrawGestures({
  drawMode,
  warpDrawEnabled,
  pageScrollRef,
  patternCellWidth,
  treadleGeometry,
  colorWa,
  S,
  selectedColor,
  defaultWarpColor,
  tapWarp,
  tapTreadle,
  onDrawWarps,
  onDrawTreadles,
}: Options) {
  // ── What the UI thread needs to know (copied over on every change) ──
  // Copies, so the design's own arrays are never shared (and frozen) by the
  // worklet runtime.
  const geometry = useSharedValue({ patternCellWidth, treadle: treadleGeometry });
  const colorWaShared = useSharedValue<string[]>([]);
  const sShared = useSharedValue<boolean[][]>([]);
  const inkColor = useSharedValue(selectedColor);
  const warpEraseColor = useSharedValue(defaultWarpColor);

  useEffect(() => {
    geometry.set({ patternCellWidth, treadle: { ...treadleGeometry } });
  }, [geometry, patternCellWidth, treadleGeometry]);
  useEffect(() => {
    colorWaShared.set(colorWa.slice());
  }, [colorWaShared, colorWa]);
  useEffect(() => {
    sShared.set(S.map((row) => row.slice()));
  }, [sShared, S]);
  useEffect(() => {
    inkColor.set(selectedColor);
  }, [inkColor, selectedColor]);
  useEffect(() => {
    warpEraseColor.set(defaultWarpColor);
  }, [warpEraseColor, defaultWarpColor]);

  // ── Ink and the slide in progress (UI thread) ──
  const warpInk = useSharedValue<number[]>(emptyWarpInk());
  const treadleInk = useSharedValue<number[]>(emptyTreadleInk());
  const warpStroke = useSharedValue<WarpStroke | null>(null);
  const treadleStroke = useSharedValue<TreadleStroke | null>(null);

  // ── JS side: update the design, then clear the ink ──
  // Latest callbacks, so the gestures (built once per mode) never go stale.
  const latest = useRef({ tapWarp, tapTreadle, onDrawWarps, onDrawTreadles });
  useLayoutEffect(() => {
    latest.current = { tapWarp, tapTreadle, onDrawWarps, onDrawTreadles };
  });

  // Clears the ink on the UI thread — unless a new slide has started, in
  // which case that slide's own end clears it later.
  const clearInk = useCallback(() => {
    scheduleOnUI(() => {
      'worklet';
      if (warpStroke.get() || treadleStroke.get()) return;
      warpInk.set(emptyWarpInk());
      treadleInk.set(emptyTreadleInk());
    });
  }, [warpStroke, treadleStroke, warpInk, treadleInk]);

  const clearPending = useRef(false);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopClearTimer = useCallback(() => {
    if (clearTimer.current) {
      clearTimeout(clearTimer.current);
      clearTimer.current = null;
    }
  }, []);
  useEffect(() => stopClearTimer, [stopClearTimer]);

  // Call just before sending a slide's last update to the design.
  const scheduleInkClear = useCallback(() => {
    clearPending.current = true;
    stopClearTimer();
    clearTimer.current = setTimeout(() => {
      clearTimer.current = null;
      clearPending.current = false;
      clearInk();
    }, INK_CLEAR_FALLBACK_MS);
  }, [clearInk, stopClearTimer]);

  // The loom has re-rendered with the slide's final design: drop the ink a
  // frame later, once Skia has painted the new design underneath it.
  useEffect(() => {
    if (!clearPending.current) return;
    clearPending.current = false;
    stopClearTimer();
    requestAnimationFrame(clearInk);
  }, [colorWa, S, clearInk, stopClearTimer]);

  const commitWarps = useCallback(
    (cols: number[], erase: boolean) => {
      scheduleInkClear();
      latest.current.onDrawWarps(cols, erase);
    },
    [scheduleInkClear],
  );

  const commitTreadles = useCallback(
    (flat: number[], erase: boolean, final: boolean) => {
      if (final) scheduleInkClear();
      if (flat.length === 0) return;
      const cells: TreadleCell[] = [];
      for (let i = 0; i < flat.length; i += 2) cells.push({ row: flat[i], col: flat[i + 1] });
      latest.current.onDrawTreadles(cells, erase);
    },
    [scheduleInkClear],
  );

  // Taps also clear any ink left over from a slide whose clear was skipped
  // because this touch had already begun (else that ink could hide the tap).
  const tapWarpOnJS = useCallback(
    (col: number) => {
      scheduleInkClear();
      latest.current.tapWarp(col);
    },
    [scheduleInkClear],
  );
  const tapTreadleOnJS = useCallback(
    (row: number, col: number) => {
      scheduleInkClear();
      latest.current.tapTreadle({ row, col });
    },
    [scheduleInkClear],
  );

  // ── The gestures (UI thread) ──
  // Slide across the warps. On only in draw mode + warp mode.
  const warpDrawGesture = useMemo(() => {
    const gesture = Gesture.Pan()
      .enabled(warpDrawEnabled)
      .minDistance(0)
      .maxPointers(1)
      .onBegin((e) => {
        'worklet';
        const col = warpColumnAt(e.x, geometry.get().patternCellWidth, WARP_COUNT);
        warpStroke.set({ start: col, last: col, live: false, erase: false, base: [] });
      })
      .onUpdate((e) => {
        'worklet';
        const stroke = warpStroke.get();
        if (!stroke) return;
        const col = warpColumnAt(e.x, geometry.get().patternCellWidth, WARP_COUNT);
        if (col === stroke.last) return;

        let erase = stroke.erase;
        let base = stroke.base;
        if (!stroke.live) {
          // Second warp reached: a slide, not a tap. Paint or erase depends
          // on what the first warp looks like right now.
          const startMark = warpInk.get()[stroke.start];
          const shown =
            startMark === INK_PAINT
              ? inkColor.get()
              : startMark === INK_CLEAR
                ? warpEraseColor.get()
                : colorWaShared.get()[stroke.start];
          erase = sameColor(shown, inkColor.get());
          base = warpInk.get().slice();
        }

        // Only the warps from the start to the finger are coloured (or
        // erased). Sliding back gives the warps left behind their look from
        // before the slide, so the finger can undo as it goes.
        const ink = base.slice();
        const mark = erase ? INK_CLEAR : INK_PAINT;
        const lo = Math.min(stroke.start, col);
        const hi = Math.max(stroke.start, col);
        for (let c = lo; c <= hi; c++) ink[c] = mark;
        warpInk.set(ink);
        warpStroke.set({ start: stroke.start, last: col, live: true, erase, base });
      })
      .onFinalize(() => {
        'worklet';
        const stroke = warpStroke.get();
        warpStroke.set(null);
        if (!stroke) return;
        if (stroke.live) {
          scheduleOnRN(commitWarps, columnsFromTo(stroke.start, stroke.last), stroke.erase);
        } else {
          scheduleOnRN(tapWarpOnJS, stroke.start);
        }
      });
    if (pageScrollRef) {
      gesture.blocksExternalGesture(
        pageScrollRef as unknown as React.RefObject<React.ComponentType>,
      );
    }
    return gesture;
  }, [
    warpDrawEnabled, pageScrollRef, geometry, warpStroke, warpInk, inkColor,
    warpEraseColor, colorWaShared, commitWarps, tapWarpOnJS,
  ]);

  // Slide up or down the sidebar. On in draw mode (warp or weft mode, the
  // same as sidebar taps).
  const treadleDrawGesture = useMemo(() => {
    const gesture = Gesture.Pan()
      .enabled(drawMode)
      .minDistance(0)
      .maxPointers(1)
      .onBegin((e) => {
        'worklet';
        // null if the finger starts in the spike band; the slide then starts
        // at the first box it reaches.
        const cell = treadleCellAt(e.x, e.y, geometry.get().treadle);
        treadleStroke.set({
          start: cell,
          last: cell,
          live: false,
          erase: false,
          track: cell ? newPaintTrack(e.x, e.y, cell.row) : null,
          pending: [],
          lastFlush: 0,
        });
      })
      .onUpdate((e) => {
        'worklet';
        const stroke = treadleStroke.get();
        if (!stroke) return;
        const g = geometry.get().treadle;
        const cell = treadleCellAt(e.x, e.y, g);
        const start = stroke.start;
        const last = stroke.last;
        if (!start || !last || !stroke.track) {
          // Started in the spike band: the slide starts at the first box.
          if (cell) {
            treadleStroke.set({
              ...stroke,
              start: cell,
              last: cell,
              track: newPaintTrack(e.x, e.y, cell.row),
            });
          }
          return;
        }
        const moved = cell !== null && (cell.row !== last.row || cell.col !== last.col);
        if (!stroke.live && !moved) {
          // Still on the first box (or off the rows): could be a tap. Just
          // follow the finger.
          treadleStroke.set({ ...stroke, track: { ...stroke.track, x: e.x, y: e.y } });
          return;
        }

        let erase = stroke.erase;
        const boxes: TreadleCell[] = [];
        if (!stroke.live) {
          // Second box reached: a slide, not a tap. Erase if the first box
          // looks filled right now. Either way the first box counts.
          const mark = treadleInk.get()[start.row * TREADLE_COUNT + start.col];
          erase =
            mark === INK_PAINT
              ? true
              : mark === INK_CLEAR
                ? false
                : sShared.get()[start.row]?.[start.col] === true;
          boxes.push(start);
        }

        let track = stroke.track;
        if (erase) {
          // Erase: every box slid over (one per row on a fast slide).
          if (cell && moved) {
            const crossed = treadleCellsBetween(last, cell);
            for (let i = 0; i < crossed.length; i++) boxes.push(crossed[i]);
          }
        } else {
          // Paint: each row gets the box the finger is on when it crosses
          // the row's middle, so clipping a corner on a diagonal doesn't
          // count (see draw-stroke.ts).
          const step = paintSlideStep(track, e.x, e.y, g);
          for (let i = 0; i < step.cells.length; i++) boxes.push(step.cells[i]);
          track = step.track;
        }

        let pending = stroke.pending;
        if (boxes.length > 0) {
          const ink = treadleInk.get().slice();
          pending = pending.slice();
          for (let i = 0; i < boxes.length; i++) {
            inkTreadleBox(ink, boxes[i].row, boxes[i].col, erase);
            pending.push(boxes[i].row, boxes[i].col);
          }
          treadleInk.set(ink);
        }

        // Send the boxes to the design a few times a second, so the pattern
        // on the left keeps up without flooding the JS thread.
        const now = Date.now();
        const flush = pending.length > 0 && now - stroke.lastFlush >= TREADLE_FLUSH_MS;
        if (flush) scheduleOnRN(commitTreadles, pending, erase, false);
        treadleStroke.set({
          start,
          last: cell ?? last,
          live: true,
          erase,
          track,
          pending: flush ? [] : pending,
          lastFlush: flush ? now : stroke.lastFlush,
        });
      })
      .onFinalize(() => {
        'worklet';
        const stroke = treadleStroke.get();
        treadleStroke.set(null);
        if (!stroke) return;
        if (stroke.live) {
          let pending = stroke.pending;
          if (!stroke.erase && stroke.track) {
            // Lifted before reaching the middle of the last row: that row
            // still gets the box under the finger.
            const end = paintSlideEnd(stroke.track, geometry.get().treadle);
            if (end) {
              const ink = treadleInk.get().slice();
              inkTreadleBox(ink, end.row, end.col, false);
              treadleInk.set(ink);
              pending = pending.concat([end.row, end.col]);
            }
          }
          scheduleOnRN(commitTreadles, pending, stroke.erase, true);
        } else if (stroke.start) {
          scheduleOnRN(tapTreadleOnJS, stroke.start.row, stroke.start.col);
        }
      });
    if (pageScrollRef) {
      gesture.blocksExternalGesture(
        pageScrollRef as unknown as React.RefObject<React.ComponentType>,
      );
    }
    return gesture;
  }, [
    drawMode, pageScrollRef, geometry, treadleStroke, treadleInk, sShared,
    commitTreadles, tapTreadleOnJS,
  ]);

  return {
    warpDrawGesture,
    treadleDrawGesture,
    /** Per-warp ink marks, for SkiaPatternGrid. */
    warpInk,
    /** Per-box ink marks, for SkiaTreadleGrid. */
    treadleInk,
    /** Colour of INK_PAINT marks (the current colour). */
    inkColor,
    /** Colour of INK_CLEAR warp marks (the default warp grey). */
    warpEraseColor,
  };
}
