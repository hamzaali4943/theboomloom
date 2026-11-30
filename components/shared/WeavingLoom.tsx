import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  GestureResponderEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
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

const GRID_GAP = Math.round(1.0 * DH); // ~12px gap between pattern and treadle grid
const MAX_ZOOM = 4;
// Horizontal padding of the loom's scroll area (styles.outerScroll).
const LOOM_SCROLL_PAD = 8;
// Zoom transition (see handleSlidingComplete): dim, apply the zoom, fade back in.
const ZOOM_FADE_OUT_MS = 100;
const ZOOM_FADE_IN_MS = 150;
const ZOOM_DIM_OPACITY = 0.15;
// Fade back in after this long even if the redraw never reports back.
const ZOOM_FADE_FALLBACK_MS = 400;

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
  tapMode: 'thread' | 'row';
  /** Bumped by the parent on reset to bring the loom zoom back to 1x. */
  resetKey?: number;
  onColorWarp: (col: number) => void;
  onResetWarp: (col: number) => void;
  onSelectWarp: (col: number) => void;
  onToggleTreadle: (row: number, col: number) => void;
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
  tapMode,
  resetKey = 0,
  onColorWarp,
  onResetWarp,
  onSelectWarp,
  onToggleTreadle,
}: Props) {
  const scheme = useColorScheme() ?? 'light';
  const [selectedRowIndex, setSelectedRowIndex] = useState(-1);
  // Loom zoom: 1x–4x, set by the slider under the loom. It widens the pattern
  // grid and the treadle grid together so every cell is easier to tap. Only
  // widths grow — row height stays put, so the two grids stay aligned and the
  // page layout doesn't shift.
  //   zoom      — what the loom is drawn at.
  //   shownZoom — what the slider and its label show. It follows the finger
  //               while dragging; zoom only catches up when the finger lifts.
  const [zoom, setZoom] = useState(1);
  const [shownZoom, setShownZoom] = useState(1);

  // Zoom transition. Skia redraws the grids from scratch whenever their width
  // changes, which flickers. So the loom dims, the new zoom is applied while
  // it's dim, and it fades back in once it has been redrawn and scrolled.
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const waitingForFadeIn = useRef(false);
  const fadeInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Horizontal scroll bookkeeping, used to keep the middle of the view in place
  // when the zoom changes.
  const loomScrollRef = useRef<ScrollView>(null);
  const scrollXRef = useRef(0);
  const viewportWidthRef = useRef(0);
  const pendingScrollX = useRef<number | null>(null);

  const clearFadeInTimer = useCallback(() => {
    if (fadeInTimer.current) {
      clearTimeout(fadeInTimer.current);
      fadeInTimer.current = null;
    }
  }, []);

  // Clear the safety timer if the screen goes away mid-transition.
  useEffect(() => clearFadeInTimer, [clearFadeInTimer]);

  // Bring the loom back to full strength — once per zoom change.
  const fadeIn = useCallback(() => {
    if (!waitingForFadeIn.current) return;
    waitingForFadeIn.current = false;
    clearFadeInTimer();
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: ZOOM_FADE_IN_MS,
      useNativeDriver: true,
    }).start();
  }, [fadeAnim, clearFadeInTimer]);

  // Back to 1x, with the view returned to the left edge. Cancels any zoom
  // transition still running (its fade-out callback sees finished: false).
  const resetZoom = useCallback(() => {
    waitingForFadeIn.current = false;
    clearFadeInTimer();
    fadeAnim.stopAnimation();
    fadeAnim.setValue(1);
    pendingScrollX.current = 0;
    setZoom(1);
    setShownZoom(1);
  }, [fadeAnim, clearFadeInTimer]);

  // Leaving weft mode clears the selected row. The zoom is kept, so switching
  // between warp and weft doesn't lose the user's place on the loom.
  useEffect(() => {
    if (tapMode === 'thread') setSelectedRowIndex(-1);
  }, [tapMode]);

  // Reset brings the zoom back to 1x, even if the mode didn't change.
  useEffect(() => {
    if (resetKey > 0) resetZoom();
  }, [resetKey, resetZoom]);

  // ── Cell widths follow the zoom ──────────
  // At 1x the whole loom fits the screen (the parent sizes cellWidth for that).
  // Treadle cells grow from DH (11.5px) at 1x to 46px at 4x.
  const treadleCellWidth = DH * zoom;
  const treadleGridWidth = TREADLE_COUNT * treadleCellWidth;
  const patternCellWidth = cellWidth * zoom;

  const patternGridWidth = WARP_COUNT * patternCellWidth;
  const totalWidth = patternGridWidth + GRID_GAP + treadleGridWidth;

  // Finger lifted off the slider: dim the loom, then apply the new zoom.
  // The scroll target keeps the point in the middle of the screen in the
  // middle once the grids have spread out; the scroll itself (and the fade
  // back in) happens in handleContentSizeChange, after the grids have laid out.
  const handleSlidingComplete = useCallback(
    (next: number) => {
      setShownZoom(next);
      if (next === zoom) {
        // Dragged back to where the loom already is — cancel any transition
        // still dimming (its callback sees finished: false) and undim.
        if (waitingForFadeIn.current) {
          fadeAnim.stopAnimation();
          fadeIn();
        }
        return;
      }
      const viewport = viewportWidthRef.current;
      const centre = scrollXRef.current + viewport / 2 - LOOM_SCROLL_PAD;
      const target = centre * (next / zoom) + LOOM_SCROLL_PAD - viewport / 2;

      waitingForFadeIn.current = true;
      Animated.timing(fadeAnim, {
        toValue: ZOOM_DIM_OPACITY,
        duration: ZOOM_FADE_OUT_MS,
        useNativeDriver: true,
      }).start(({ finished }) => {
        // Interrupted by a newer zoom or by Reset — that one takes over.
        if (!finished) return;
        pendingScrollX.current = target;
        setZoom(next);
        // Safety net: never leave the loom dimmed if no redraw reports back.
        clearFadeInTimer();
        fadeInTimer.current = setTimeout(fadeIn, ZOOM_FADE_FALLBACK_MS);
      });
    },
    [zoom, fadeAnim, fadeIn, clearFadeInTimer],
  );

  // Runs every time the loom changes width. Scrolls to the zoom's target if one
  // is waiting, and always keeps the view inside the loom. A fast slider drag
  // can use up the target early, and Android doesn't pull the view back when
  // the content shrinks, so without this clamp the view can be left scrolled
  // past the end (an empty gap on the right, e.g. after 4x → 1x).
  const handleContentSizeChange = useCallback((contentWidth: number) => {
    const maxX = Math.max(0, contentWidth - viewportWidthRef.current);
    const zoomApplied = pendingScrollX.current !== null;
    const wanted = pendingScrollX.current ?? scrollXRef.current;
    pendingScrollX.current = null;
    const x = Math.min(Math.max(0, wanted), maxX);
    scrollXRef.current = x;
    loomScrollRef.current?.scrollTo({ x, animated: false });
    // The new zoom is drawn and in place: give Skia a frame to paint, then
    // fade back in (fadeIn does nothing unless a zoom transition is waiting).
    if (zoomApplied) requestAnimationFrame(fadeIn);
  }, [fadeIn]);

  // Use fixed gridHeight for the outer container so layout doesn't shift
  const loomTopPad = LOOM_TOP_PAD;
  const loomBottomPad = LOOM_BOTTOM_PAD;
  const loomCanvasHeight = loomTopPad + gridHeight + loomBottomPad;

  // Touch handler for treadling grid — content draws from bottom up
  const handleTreadleTouch = useCallback(
    (e: GestureResponderEvent) => {
      const x = e.nativeEvent.locationX;
      const y = e.nativeEvent.locationY;
      const col = Math.floor(x / treadleCellWidth);
      // Row n=0 is at the bottom of the content band; content starts at loomTopPad in canvas
      const row = Math.floor((loomTopPad + gridHeight - y) / cellHeight);
      if (
        col >= 0 &&
        col < TREADLE_COUNT &&
        row >= 0 &&
        row < sNum
      ) {
        onToggleTreadle(row, col);
      }
    },
    [treadleCellWidth, cellHeight, loomTopPad, gridHeight, sNum, onToggleTreadle],
  );

  // Touch handler for pattern grid — behaviour depends on tapMode
  const handlePatternTouch = useCallback(
    (e: GestureResponderEvent) => {
      const x = e.nativeEvent.locationX;
      const y = e.nativeEvent.locationY;

      if (tapMode === 'thread') {
        // Thread mode: tap colors that warp column; tap same column again to deselect
        const col = Math.floor(x / patternCellWidth);
        if (col >= 0 && col < WARP_COUNT) {
          if (col === selectedWarpIndex) {
            // Same thread tapped again → reset color back to default
            onResetWarp(col);
          } else {
            // New thread → apply current color and track selection (no visual highlight)
            onColorWarp(col);
            onSelectWarp(col);
          }
        }
      } else {
        // Row mode: tap selects/deselects a weft row (highlights both grids).
        const row = Math.floor((loomTopPad + gridHeight - y) / cellHeight);
        if (row >= 0 && row < sNum) {
          setSelectedRowIndex((prev) => (prev === row ? -1 : row));
        }
      }
    },
    [tapMode, selectedWarpIndex, patternCellWidth, cellHeight, loomTopPad, gridHeight, sNum, onColorWarp, onResetWarp, onSelectWarp],
  );

  // Treadle column numbers
  const treadleNumbers = useMemo(
    () => Array.from({ length: TREADLE_COUNT }, (_, i) =>
      currentPattern === 0 ? (i % 2) + 1 : i + 1,
    ),
    [currentPattern],
  );

  return (
    <View>
      <ScrollView
        ref={loomScrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.outerScroll}
        onLayout={(e) => {
          viewportWidthRef.current = e.nativeEvent.layout.width;
        }}
        onScroll={(e) => {
          scrollXRef.current = e.nativeEvent.contentOffset.x;
        }}
        scrollEventThrottle={16}
        onContentSizeChange={handleContentSizeChange}
      >
        {/* Whole loom (frame, numbers, both grids) dims during a zoom change. */}
        <Animated.View style={{ width: totalWidth, opacity: fadeAnim }}>
          {/* Loom frame + pattern grid area — full loom height with grid inset */}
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

            {/* Treadle column numbers (top) — positioned in the clean space
                between loom spikes (end at y=26) and grid top (y=loomTopPad). */}
            <View
              style={[
                styles.numbersRow,
                {
                  position: 'absolute',
                  top: loomTopPad - 16,
                  left: patternGridWidth + GRID_GAP,
                  zIndex: 2,
                },
              ]}
            >
              {treadleNumbers.map((num, i) => (
                <ThemedText
                  key={i}
                  style={[
                    styles.treadleNum,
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
                  widen together with the zoom slider. */}
              <View style={{ flexDirection: 'row' }}>
                {/* Pattern grid — tap to open floater */}
                <Pressable onPress={handlePatternTouch}>
                  <SkiaPatternGrid
                    pattern={pattern}
                    colorWa={colorWa}
                    colorS={colorS}
                    sNum={sNum}
                    cellWidth={patternCellWidth}
                    cellHeight={cellHeight}
                    gridHeight={gridHeight}
                    topOffset={loomTopPad}
                    selectedWarpIndex={selectedWarpIndex}
                    selectedRowIndex={selectedRowIndex}
                  />
                </Pressable>

                {/* Gap */}
                <View style={{ width: GRID_GAP }} />

                {/* Treadling grid (touch area) — widens with the zoom for easier tapping */}
                <View style={{ width: treadleGridWidth }}>
                  <Pressable onPress={handleTreadleTouch}>
                    <SkiaTreadleGrid
                      S={S}
                      colorS={colorS}
                      sNum={sNum}
                      gridHeight={gridHeight}
                      topOffset={loomTopPad}
                      selectedRowIndex={selectedRowIndex}
                      cellWidth={treadleCellWidth}
                    />
                  </Pressable>
                </View>
              </View>
            </View>

            {/* Treadle column numbers (bottom) — positioned just below the grid */}
            <View
              style={[
                styles.numbersRow,
                {
                  position: 'absolute',
                  top: loomTopPad + gridHeight,
                  left: patternGridWidth + GRID_GAP,
                  zIndex: 2,
                },
              ]}
            >
              {treadleNumbers.map((num, i) => (
                <ThemedText
                  key={i}
                  style={[
                    styles.treadleNum,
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
          </View>
        </Animated.View>
      </ScrollView>

      {/* Zoom slider — works in both warp and weft mode and widens both grids.
          The label follows the finger; the loom changes when the finger lifts. */}
      <View style={styles.zoomRow}>
        <ThemedText style={[styles.zoomText, { color: Colors[scheme].textSecondary }]}>
          zoom
        </ThemedText>
        <Slider
          style={styles.zoomSlider}
          minimumValue={1}
          maximumValue={MAX_ZOOM}
          step={0.5}
          value={shownZoom}
          onValueChange={setShownZoom}
          onSlidingComplete={handleSlidingComplete}
          minimumTrackTintColor="#708df4"
          maximumTrackTintColor="#C4E9F2"
          thumbTintColor="#708df4"
        />
        <ThemedText style={[styles.zoomText, styles.zoomValue, { color: Colors[scheme].textSecondary }]}>
          {shownZoom}x
        </ThemedText>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outerScroll: {
    paddingHorizontal: LOOM_SCROLL_PAD,
  },
  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginTop: 4,
    gap: 8,
  },
  zoomSlider: {
    flex: 1,
    height: 40,
  },
  zoomText: {
    fontSize: 13,
    fontWeight: '600',
  },
  zoomValue: {
    width: 36,
    textAlign: 'right',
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
