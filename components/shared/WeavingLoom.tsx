import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Animated,
  GestureResponderEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  WARP_COUNT,
  TREADLE_COUNT,
  DH,
} from './weaving-data';
import { LoomFrame, LOOM_TOP_PAD, LOOM_BOTTOM_PAD } from '@/components/shared/LoomFrame';
import { SkiaPatternGrid } from './SkiaPatternGrid';
import { SkiaTreadleGrid } from './SkiaTreadleGrid';
import { LoomZoomSlider } from './LoomZoomSlider';
import { LOOM_SCROLL_PAD, useLoomZoom } from './useLoomZoom';
import { treadleCellAt, warpColumnAt, type TreadleCell } from './draw-stroke';
import { useDrawGestures } from './useDrawGestures';
import {
  SkiaKrokbragdTreadleGrid,
  getKrokbragdTreadleGridWidth,
  getKrokbragdTreadleHitTest,
} from '@/components/krokbragd/SkiaKrokbragdTreadleGrid';
import { SkiaBoundWeaveGrid } from '@/components/pattern-studio/SkiaBoundWeaveGrid';
import { BW_BOX_COUNT, BW_PASS_SHIFT } from '@/components/pattern-studio/bound-weave';

const GRID_GAP = Math.round(1.0 * DH); // ~12px gap between pattern and treadle grid
const BRAND = '#708df4';
// The draw switch's track when off: a neutral grey ("greyed out").
const DRAW_TRACK_OFF = '#C9CED6';

/**
 * Rosepath bound weave mode (see ROSEPATH_BOUND_WEAVE_APP_PLAN.md): the
 * pattern grid and the 4 staggered box columns that replace the normal ones.
 */
export type BoundWeaveLoomProps = {
  boxOn: boolean[][];
  boxColor: string[][];
  /** Bound weave row count (boundWeaveRows, from the 1x size). */
  rows: number;
  /** 1x distance between the box columns' left edges (see boundWeaveColStep). */
  colStep: number;
  onToggleBox: (row: number, col: number) => void;
};

/**
 * Step between the bound weave box columns at 1x. The loom stays exactly the
 * size it is in normal mode; the 4 columns use the room left on the right
 * (always at least 51 px), with Krokbragd's half-box gaps when they fit and
 * narrower gaps when they don't.
 */
export function boundWeaveColStep(screenWidth: number, cellWidth: number) {
  const room = screenWidth - 2 * LOOM_SCROLL_PAD - WARP_COUNT * cellWidth - GRID_GAP;
  return Math.max(DH, Math.min(1.5 * DH, (room - DH) / (BW_BOX_COUNT - 1)));
}

// ── Types ──────────────────────────────────────────────
type Props = {
  currentPattern: number;
  colorWa: string[];
  colorS: string[];
  S: boolean[][];
  pattern: number[][];
  sNum: number;
  cellWidth: number;
  cellHeight: number;
  /** Fixed pixel height for the grid area — keeps layout stable during slider changes */
  gridHeight: number;
  selectedWarpIndex: number;
  /** Current colour — draw mode uses it to decide paint or erase. */
  selectedColor: string;
  /** The pattern's default (uncoloured) warp colour — what an erase slide goes back to. */
  defaultWarpColor: string;
  tapMode: 'thread' | 'row';
  /** Draw mode: a finger slide on the warps or the sidebar draws instead of scrolling. */
  drawMode: boolean;
  onDrawModeChange: (drawMode: boolean) => void;
  /**
   * The page's scroll view (the react-native-gesture-handler one). A draw
   * slide blocks it, so sliding on the sidebar draws instead of scrolling the
   * page. Slides anywhere else still scroll the page.
   */
  pageScrollRef?: React.RefObject<ScrollView | null>;
  /** Bumped by the parent on reset to bring the loom zoom back to 1x. */
  resetKey?: number;
  onColorWarp: (col: number) => void;
  onResetWarp: (col: number) => void;
  onSelectWarp: (col: number) => void;
  onToggleTreadle: (row: number, col: number) => void;
  /** Draw mode: paint (or erase) every warp in `columns` in one go. */
  onDrawWarps: (columns: number[], erase: boolean) => void;
  /** Draw mode: paint (or erase) every sidebar box in `cells` in one go. */
  onDrawTreadles: (cells: TreadleCell[], erase: boolean) => void;
  /**
   * Rosepath bound weave mode: set while the mode is on, missing otherwise.
   * When missing, the loom is exactly the normal one.
   */
  boundWeave?: BoundWeaveLoomProps;
};

// ── Main Loom Component ────────────────────────────────
export const WeavingLoom = React.memo(function WeavingLoom({
  currentPattern,
  colorWa,
  colorS,
  S,
  pattern,
  sNum,
  cellWidth,
  cellHeight,
  gridHeight,
  selectedWarpIndex,
  selectedColor,
  defaultWarpColor,
  tapMode,
  drawMode,
  onDrawModeChange,
  pageScrollRef,
  resetKey = 0,
  onColorWarp,
  onResetWarp,
  onSelectWarp,
  onToggleTreadle,
  onDrawWarps,
  onDrawTreadles,
  boundWeave,
}: Props) {
  const scheme = useColorScheme() ?? 'light';
  const [selectedRowIndex, setSelectedRowIndex] = useState(-1);
  // The loom window is always the 1x loom height, so zooming never moves the
  // slider and controls below it. When zoomed, the loom scrolls inside it.
  const loomTopPad = LOOM_TOP_PAD;
  const loomBottomPad = LOOM_BOTTOM_PAD;
  const windowHeight = loomTopPad + gridHeight + loomBottomPad;

  // Loom zoom: 1x–3x, set by the slider under the loom (shared with
  // Krokbragd — see useLoomZoom for how the zoom change, fade and scrolling
  // work).
  const {
    zoom,
    shownZoom,
    setShownZoom,
    fadeAnim,
    hScrollRef,
    vScrollRef,
    onHScrollLayout,
    onHScroll,
    onHContentSizeChange,
    onVScroll,
    onVContentSizeChange,
    onSlidingComplete,
    resetZoom,
  } = useLoomZoom({ windowHeight, topPad: loomTopPad });

  // Leaving weft mode clears the selected row. The zoom is kept, so switching
  // between warp and weft doesn't lose the user's place on the loom.
  useEffect(() => {
    if (tapMode === 'thread') setSelectedRowIndex(-1);
  }, [tapMode]);

  // Reset brings the zoom back to 1x, even if the mode didn't change.
  useEffect(() => {
    if (resetKey > 0) resetZoom();
  }, [resetKey, resetZoom]);

  // ── Cell sizes follow the zoom ──────────
  // At 1x the whole loom fits the screen (the parent sizes cellWidth and
  // gridHeight for that). Treadle boxes grow from 11.5 × 10 px at 1x to
  // 34.5 × 30 px at 3x. Only the drawing grows: the number of rows (sNum) comes
  // from the parent's 1x gridHeight and never changes with the zoom, so the
  // zoomed sizes must never be passed back up.
  const treadleCellWidth = DH * zoom;
  // Bound weave: 4 staggered box columns, their step scaled with the zoom.
  const boxColStep = boundWeave ? boundWeave.colStep * zoom : 0;
  const treadleGridWidth = boundWeave
    ? getKrokbragdTreadleGridWidth(treadleCellWidth, BW_BOX_COUNT, boxColStep)
    : TREADLE_COUNT * treadleCellWidth;
  // Rows that can be tapped and highlighted in weft mode.
  const rowCount = boundWeave ? boundWeave.rows : sNum;
  const patternCellWidth = cellWidth * zoom;

  const patternGridWidth = WARP_COUNT * patternCellWidth;
  const totalWidth = patternGridWidth + GRID_GAP + treadleGridWidth;

  const rowHeight = cellHeight * zoom;
  const zoomedGridHeight = gridHeight * zoom;
  const loomCanvasHeight = loomTopPad + zoomedGridHeight + loomBottomPad;

  // ── Where is the finger (shared by taps and draw slides) ──────────
  // Row 0 is the bottom row of the grid; the grid starts loomTopPad px down
  // the canvas. Same maths at every zoom level.
  const treadleGeometry = useMemo(
    () => ({
      cellWidth: treadleCellWidth,
      rowHeight,
      topPad: loomTopPad,
      gridHeight: zoomedGridHeight,
      rowCount: sNum,
      treadleCount: TREADLE_COUNT,
    }),
    [treadleCellWidth, rowHeight, loomTopPad, zoomedGridHeight, sNum],
  );

  // ── Taps ──────────────────────────────────────────────────────────
  // Tap a warp: colour it; tap the same warp again: back to grey.
  const tapWarp = useCallback(
    (col: number) => {
      if (col === selectedWarpIndex) {
        onResetWarp(col);
      } else {
        // Apply current color and track selection (no visual highlight)
        onColorWarp(col);
        onSelectWarp(col);
      }
    },
    [selectedWarpIndex, onResetWarp, onColorWarp, onSelectWarp],
  );

  // Tap a sidebar box: turn it on (or off if it already is).
  const tapTreadle = useCallback(
    (cell: TreadleCell) => onToggleTreadle(cell.row, cell.col),
    [onToggleTreadle],
  );

  // Touch handler for treadling grid (scroll mode taps)
  const handleTreadleTouch = useCallback(
    (e: GestureResponderEvent) => {
      const cell = treadleCellAt(
        e.nativeEvent.locationX,
        e.nativeEvent.locationY,
        treadleGeometry,
      );
      if (cell) tapTreadle(cell);
    },
    [treadleGeometry, tapTreadle],
  );

  // Touch handler for pattern grid — behaviour depends on tapMode
  const handlePatternTouch = useCallback(
    (e: GestureResponderEvent) => {
      const x = e.nativeEvent.locationX;
      const y = e.nativeEvent.locationY;

      if (tapMode === 'thread') {
        tapWarp(warpColumnAt(x, patternCellWidth, WARP_COUNT));
      } else {
        // Row mode: tap selects/deselects a weft row (highlights both grids).
        const row = Math.floor((loomTopPad + zoomedGridHeight - y) / rowHeight);
        if (row >= 0 && row < rowCount) {
          setSelectedRowIndex((prev) => (prev === row ? -1 : row));
        }
      }
    },
    [tapMode, tapWarp, patternCellWidth, rowHeight, loomTopPad, zoomedGridHeight, rowCount],
  );

  // Bound weave: a tap on a box turns it on in the current colour, or off.
  // Taps only, in scroll and draw mode alike (no sidebar drawing in this
  // mode yet — plan decision D3).
  const handleBoxTouch = useCallback(
    (e: GestureResponderEvent) => {
      if (!boundWeave) return;
      const hit = getKrokbragdTreadleHitTest(
        e.nativeEvent.locationX,
        e.nativeEvent.locationY,
        loomTopPad,
        zoomedGridHeight,
        treadleCellWidth,
        rowHeight,
        BW_BOX_COUNT,
        BW_PASS_SHIFT,
        boxColStep,
      );
      if (hit && hit.row >= 0 && hit.row < boundWeave.rows) {
        boundWeave.onToggleBox(hit.row, hit.col);
      }
    },
    [boundWeave, loomTopPad, zoomedGridHeight, treadleCellWidth, rowHeight, boxColStep],
  );

  // ── Draw mode (see DRAW_MODE_PLAN.md) ─────────────────────────────
  // Finger slides on the warps (warp mode) or the sidebar paint everything
  // they cross. The gestures run on the UI thread and show "ink" in the next
  // frame; the design is updated behind it (see useDrawGestures).
  const {
    warpDrawGesture,
    treadleDrawGesture,
    warpInk,
    treadleInk,
    inkColor,
    warpEraseColor,
  } = useDrawGestures({
    // Sidebar drawing: off in bound weave mode, where the boxes take taps only.
    drawMode: drawMode && !boundWeave,
    warpDrawEnabled: drawMode && tapMode === 'thread',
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
  });

  // Treadle column numbers
  const treadleNumbers = useMemo(
    () => Array.from({ length: TREADLE_COUNT }, (_, i) =>
      currentPattern === 0 ? (i % 2) + 1 : i + 1,
    ),
    [currentPattern],
  );

  // Treadle column numbers, pinned to the top or bottom edge of the loom
  // window so they stay visible wherever the loom is scrolled. At 1x they sit
  // exactly where they always have (in the clean band between the loom spikes
  // and the grid); when zoomed they get the page background so they stay
  // readable over the grid. Taps pass through to the treadle box underneath.
  // Bound weave: one number over each staggered box column (1–4).
  const renderTreadleNumbers = (top: number) => (
    <View
      style={[
        styles.numbersRow,
        {
          position: 'absolute',
          top,
          left: patternGridWidth + GRID_GAP,
          zIndex: 2,
          pointerEvents: 'none',
          backgroundColor: zoom > 1 ? Colors[scheme].background : 'transparent',
        },
        boundWeave && { width: treadleGridWidth },
      ]}
    >
      {treadleNumbers.map((num, i) => (
        <ThemedText
          key={i}
          style={[
            styles.treadleNum,
            boundWeave && { position: 'absolute', left: i * boxColStep },
            {
              width: treadleCellWidth,
              color: Colors[scheme].textSecondary,
              fontSize: Math.max(DH - 1, 8),
              lineHeight: 14,
            },
          ]}
        >
          {num}
        </ThemedText>
      ))}
    </View>
  );

  return (
    <View>
      <ScrollView
        ref={hScrollRef}
        horizontal
        // Draw mode: the loom stays still so a slide draws instead of moving it.
        scrollEnabled={!drawMode}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.outerScroll}
        onLayout={onHScrollLayout}
        onScroll={onHScroll}
        scrollEventThrottle={16}
        onContentSizeChange={onHContentSizeChange}
      >
        {/* The loom window: fixed at the 1x loom height. The whole loom
            (frame, numbers, both grids) dims during a zoom change. This outer
            scroll moves it left/right; the inner one moves it up/down. */}
        <Animated.View style={{ width: totalWidth, height: windowHeight, opacity: fadeAnim }}>
          {/* Up/down scroll inside the window. nestedScrollEnabled lets it
              work inside the page's own up/down scroll on Android. At 1x the
              loom fits the window, so it is switched off and a drag on the
              loom scrolls the page as before. */}
          <ScrollView
            ref={vScrollRef}
            style={{ height: windowHeight }}
            nestedScrollEnabled
            scrollEnabled={zoom > 1 && !drawMode}
            showsVerticalScrollIndicator={false}
            onScroll={onVScroll}
            scrollEventThrottle={16}
            onContentSizeChange={onVContentSizeChange}
          >
            {/* Loom frame + grid area — full zoomed loom height with grid inset */}
            <View style={{ position: 'relative', height: loomCanvasHeight }}>
              {/* LoomFrame SVG — spikes protrude above and below the grid, matching web */}
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  zIndex: 0,
                  pointerEvents: 'none',
                }}
              >
                <LoomFrame
                  loomWidth={patternGridWidth}
                  canvasHeight={loomCanvasHeight}
                  spikeSpacing={patternCellWidth * 2}
                />
              </View>

              {/* Grid area: pattern + gap + treadling.
                  Canvases span loomCanvasHeight (same as LoomFrame) so spikes
                  show through the transparent top/bottom bands. */}
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: loomCanvasHeight,
                  zIndex: 1,
                }}
              >
                {/* Pattern grid + gap + treadle grid, side by side. Both grids
                    grow together, in width and height, with the zoom slider. */}
                <View style={{ flexDirection: 'row' }}>
                  {/* Pattern grid. Scroll mode: taps. Draw mode + warp mode:
                      the draw gesture handles slides and taps, so the
                      Pressable is switched off (no double tap). */}
                  <GestureDetector gesture={warpDrawGesture}>
                    <View collapsable={false}>
                      <Pressable
                        onPress={handlePatternTouch}
                        disabled={drawMode && tapMode === 'thread'}
                      >
                        {boundWeave ? (
                          <SkiaBoundWeaveGrid
                            boxOn={boundWeave.boxOn}
                            boxColor={boundWeave.boxColor}
                            rows={boundWeave.rows}
                            warpRows={sNum}
                            colorWa={colorWa}
                            cellWidth={patternCellWidth}
                            cellHeight={rowHeight}
                            gridHeight={zoomedGridHeight}
                            topOffset={loomTopPad}
                            selectedRowIndex={selectedRowIndex}
                            ink={warpInk}
                            inkColor={inkColor}
                            inkEraseColor={warpEraseColor}
                          />
                        ) : (
                          <SkiaPatternGrid
                            pattern={pattern}
                            colorWa={colorWa}
                            colorS={colorS}
                            sNum={sNum}
                            cellWidth={patternCellWidth}
                            cellHeight={rowHeight}
                            gridHeight={zoomedGridHeight}
                            topOffset={loomTopPad}
                            selectedWarpIndex={selectedWarpIndex}
                            selectedRowIndex={selectedRowIndex}
                            ink={warpInk}
                            inkColor={inkColor}
                            inkEraseColor={warpEraseColor}
                          />
                        )}
                      </Pressable>
                    </View>
                  </GestureDetector>

                  {/* Gap */}
                  <View style={{ width: GRID_GAP }} />

                  {/* Treadling grid (touch area) — grows with the zoom for
                      easier tapping. In draw mode the draw gesture handles
                      slides and taps. Bound weave: the 4 staggered box
                      columns, taps only (the draw gesture is off). */}
                  <GestureDetector gesture={treadleDrawGesture}>
                    <View collapsable={false} style={{ width: treadleGridWidth }}>
                      {boundWeave ? (
                        <Pressable onPress={handleBoxTouch}>
                          <SkiaKrokbragdTreadleGrid
                            S={boundWeave.boxOn}
                            colorCells={boundWeave.boxColor}
                            sNum={boundWeave.rows}
                            gridHeight={zoomedGridHeight}
                            topOffset={loomTopPad}
                            selectedRowIndex={selectedRowIndex}
                            cellWidth={treadleCellWidth}
                            cellHeight={rowHeight}
                            columnCount={BW_BOX_COUNT}
                            vshiftRatio={BW_PASS_SHIFT}
                            colStep={boxColStep}
                          />
                        </Pressable>
                      ) : (
                        <Pressable onPress={handleTreadleTouch} disabled={drawMode}>
                          <SkiaTreadleGrid
                            S={S}
                            colorS={colorS}
                            sNum={sNum}
                            gridHeight={zoomedGridHeight}
                            topOffset={loomTopPad}
                            selectedRowIndex={selectedRowIndex}
                            cellWidth={treadleCellWidth}
                            cellHeight={rowHeight}
                            ink={treadleInk}
                            inkColor={inkColor}
                          />
                        </Pressable>
                      )}
                    </View>
                  </GestureDetector>
                </View>
              </View>
            </View>
          </ScrollView>

          {/* Treadle numbers: top one between the spikes and the grid top,
              bottom one just below the grid (window coordinates). */}
          {renderTreadleNumbers(loomTopPad - 16)}
          {renderTreadleNumbers(loomTopPad + gridHeight)}
        </Animated.View>
      </ScrollView>

      {/* Zoom slider — works in both warp and weft mode and grows both grids
          in width and height. The label follows the finger; the loom changes
          when the finger lifts. */}
      <LoomZoomSlider
        value={shownZoom}
        onValueChange={setShownZoom}
        onSlidingComplete={onSlidingComplete}
      >
        {/* Draw switch. Off (normal): a slide moves the page or the zoomed
            loom. On: a slide on the warps or the sidebar colours everything
            it crosses. Greyed out when off, brand blue when on; the label
            can be tapped too. */}
        <View style={styles.drawSwitch}>
          <Pressable
            onPress={() => onDrawModeChange(!drawMode)}
            hitSlop={10}
            accessible={false}
          >
            <ThemedText
              style={[
                styles.drawLabel,
                { color: drawMode ? BRAND : Colors[scheme].textSecondary },
              ]}
            >
              draw
            </ThemedText>
          </Pressable>
          <Switch
            value={drawMode}
            onValueChange={onDrawModeChange}
            trackColor={{ false: DRAW_TRACK_OFF, true: BRAND }}
            thumbColor="#ffffff"
            ios_backgroundColor={DRAW_TRACK_OFF}
            accessibilityLabel="Draw mode"
            accessibilityHint="When on, slide a finger on the warps or the sidebar to color them"
          />
        </View>
      </LoomZoomSlider>
    </View>
  );
});

const styles = StyleSheet.create({
  outerScroll: {
    paddingHorizontal: LOOM_SCROLL_PAD,
  },
  drawSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  // Same size and weight as the "zoom" label; lineHeight overrides
  // ThemedText's default 24 so it sits centred with the switch.
  drawLabel: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
  numbersRow: {
    flexDirection: 'row',
    height: 16,
  },
  treadleNum: {
    textAlign: 'center',
    fontWeight: '600',
  },
});
