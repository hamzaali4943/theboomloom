import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Dimensions,
  GestureResponderEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { Header } from '@/components/shared/Header';
import { SafeScreen } from '@/components/shared/SafeScreen';
import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

import { DH, KB_WARP_COUNT, PATTERN_ASPECT } from '@/components/krokbragd/krokbragd-data';
import { SkiaKrokbragdGrid } from '@/components/krokbragd/SkiaKrokbragdGrid';
import {
  SkiaKrokbragdTreadleGrid,
  getKrokbragdTreadleGridWidth,
  getKrokbragdTreadleHitTest,
} from '@/components/krokbragd/SkiaKrokbragdTreadleGrid';
import { useKrokbragdState } from '@/components/krokbragd/useKrokbragdState';
import { ColorPickerModal } from '@/components/shared/ColorPickerModal';
import { LOOM_BOTTOM_PAD, LOOM_TOP_PAD, LoomFrame } from '@/components/shared/LoomFrame';
import { LoomZoomSlider } from '@/components/shared/LoomZoomSlider';
import { LOOM_SCROLL_PAD, useLoomZoom } from '@/components/shared/useLoomZoom';
import { useDesignLoad } from '@/context/DesignLoadContext';
import type { KrokbragdSnapshot } from '@/types/saved-design';
import { saveDesign } from '@/utils/saveDesign';

const GRID_GAP = Math.round(1.0 * DH);
// Extra pixels the warp threads reach up into the spike band (passed to
// SkiaKrokbragdGrid as topExtend). Added to loomTopPad so warp threads start
// exactly at the spike base and top and bottom spikes look the same height.
const KB_TOP_EXTEND = 0;
// Horizontal step between the staggered treadle columns, as a share of the
// column width (matches SkiaKrokbragdTreadleGrid: cellWidth + hshift).
const TREADLE_COL_STEP_RATIO = 1 + 8.33 / 16.67;
const TREADLE_NUMBERS = [1, 2, 3];

export function KrokbragdScreen() {
  const scheme = useColorScheme() ?? 'light';
  const [colorPickerVisible, setColorPickerVisible] = useState(false);
  // Yellow row highlight: tap the pattern to mark a row in both grids, tap it
  // again to clear it.
  const [selectedRowIndex, setSelectedRowIndex] = useState(-1);
  const { pendingLoad, clearPendingLoad } = useDesignLoad();

  // Weaving builds from the bottom up, so start the view resting at the bottom
  // of the loom (row 0) instead of the top. Scroll to the end once the content
  // has laid out; the guard keeps later content changes from yanking the view.
  const scrollRef = useRef<ScrollView>(null);
  const didInitialScroll = useRef(false);
  const scrollToBottom = useCallback(() => {
    if (didInitialScroll.current) return;
    didInitialScroll.current = true;
    scrollRef.current?.scrollToEnd({ animated: false });
  }, []);
  // On tab switch the content size may not change (the loom is already laid
  // out), so onContentSizeChange won't fire. Reset the view to the bottom
  // directly on focus. The Krokbragd loom is Skia-rendered and its final
  // height only settles a couple of frames after focus, so a single rAF fires
  // too early and the scroll lands short. Retry over several frames to catch
  // the settled layout.
  const resetViewToBottom = useCallback(() => {
    didInitialScroll.current = false;
    let frame = 0;
    const tick = () => {
      scrollRef.current?.scrollToEnd({ animated: false });
      if (frame++ < 5) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, []);

  const screenWidth = Dimensions.get('window').width;

  // ── 1x sizes ──────────
  // At 1x the whole loom fits the screen width. The zoom slider multiplies
  // these for drawing only; the row count (sNum) always comes from the 1x
  // gridHeight, so zooming never changes the design.
  const naturalTreadleGridWidth = getKrokbragdTreadleGridWidth();
  const cellWidth = useMemo(
    () => Math.floor((screenWidth - 2 * LOOM_SCROLL_PAD - GRID_GAP - naturalTreadleGridWidth) / KB_WARP_COUNT),
    [screenWidth, naturalTreadleGridWidth],
  );
  const gridHeight = useMemo(
    () => Math.round(KB_WARP_COUNT * cellWidth * PATTERN_ASPECT),
    [cellWidth],
  );

  const {
    selectedColor,
    colorWa,
    S,
    colorCells,
    sNum,
    cellHeight,
    colorSequence,
    toggleTreadle,
    setSelectedColor,
    resetAll,
    loadDesign,
    getSnapshot,
  } = useKrokbragdState(gridHeight);

  // The loom window is always the 1x loom height, so zooming never moves the
  // slider and controls below it. When zoomed, the loom scrolls inside it.
  const loomTopPad = LOOM_TOP_PAD + KB_TOP_EXTEND;
  const loomBottomPad = LOOM_BOTTOM_PAD;
  const windowHeight = loomTopPad + gridHeight + loomBottomPad;

  // Loom zoom: 1x–3x, the same slider and behaviour as the other patterns
  // (see useLoomZoom). It replaces the old tap-to-pop-out treadle grid.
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

  // ── Sizes follow the zoom ──────────
  // Both grids grow together, in width and height. The staggered treadle
  // columns keep their shape: their step and offsets are shares of the cell
  // size, so they scale with it.
  const treadleCellWidth = DH * zoom;
  const treadleGridWidth = getKrokbragdTreadleGridWidth(treadleCellWidth);
  const treadleColStep = treadleCellWidth * TREADLE_COL_STEP_RATIO;
  const patternCellWidth = cellWidth * zoom;
  const patternGridWidth = KB_WARP_COUNT * patternCellWidth;
  const totalWidth = patternGridWidth + GRID_GAP + treadleGridWidth;
  const rowHeight = cellHeight * zoom;
  const zoomedGridHeight = gridHeight * zoom;
  const loomCanvasHeight = loomTopPad + zoomedGridHeight + loomBottomPad;

  useFocusEffect(
    useCallback(() => {
      setSelectedRowIndex(-1);
      // Reset the bottom-first view on every re-entry (e.g. switching patterns).
      resetViewToBottom();
      if (pendingLoad?.patternType === 'krokbragd') {
        loadDesign(pendingLoad.snapshot as KrokbragdSnapshot);
        clearPendingLoad();
      }
    }, [pendingLoad, loadDesign, clearPendingLoad, resetViewToBottom]),
  );

  const handleSave = useCallback(() => {
    saveDesign('krokbragd', getSnapshot())
      .then(() => Alert.alert('Saved', 'Design saved to your collection.'))
      .catch((err) => Alert.alert('Cannot Save', err?.message ?? 'Could not save the design.'));
  }, [getSnapshot]);

  // Tap a box in the staggered treadle grid: turn it on or off straight away.
  const handleTreadleTouch = useCallback(
    (e: GestureResponderEvent) => {
      const hit = getKrokbragdTreadleHitTest(
        e.nativeEvent.locationX,
        e.nativeEvent.locationY,
        loomTopPad,
        zoomedGridHeight,
        treadleCellWidth,
        rowHeight,
      );
      if (hit && hit.row >= 0 && hit.row < sNum) {
        toggleTreadle(hit.row, hit.col);
      }
    },
    [loomTopPad, zoomedGridHeight, treadleCellWidth, rowHeight, sNum, toggleTreadle],
  );

  // Tap the pattern: mark or unmark a row (yellow highlight in both grids).
  const handlePatternTouch = useCallback(
    (e: GestureResponderEvent) => {
      const y = e.nativeEvent.locationY;
      const row = Math.floor((loomTopPad + zoomedGridHeight - y) / rowHeight);
      if (row >= 0 && row < sNum) {
        setSelectedRowIndex((prev) => (prev === row ? -1 : row));
      }
    },
    [loomTopPad, zoomedGridHeight, rowHeight, sNum],
  );

  const handleReset = useCallback(() => {
    Alert.alert(
      'Reset Pattern',
      'Are you sure you want to clear the pattern?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            // Reset also brings the zoom back to 1x.
            resetZoom();
            setSelectedRowIndex(-1);
            resetAll();
          },
        },
      ],
    );
  }, [resetAll, resetZoom]);

  const openColorPicker = useCallback(() => setColorPickerVisible(true), []);
  const closeColorPicker = useCallback(() => setColorPickerVisible(false), []);
  const handleSelectColor = useCallback((c: string) => {
    setSelectedColor(c);
    setColorPickerVisible(false);
  }, [setSelectedColor]);

  // Treadle column numbers (1, 2, 3), pinned to the top or bottom edge of the
  // loom window so they stay visible wherever the loom is scrolled. At 1x
  // they sit exactly where they always have; when zoomed they get the page
  // background so they stay readable over the grid. Taps pass through to the
  // treadle boxes underneath.
  const renderTreadleNumbers = (top: number) => (
    <View
      style={{
        position: 'absolute',
        top,
        left: patternGridWidth + GRID_GAP,
        width: treadleGridWidth,
        height: 16,
        zIndex: 2,
        pointerEvents: 'none',
        backgroundColor: zoom > 1 ? Colors[scheme].background : 'transparent',
      }}
    >
      {TREADLE_NUMBERS.map((num, i) => (
        <ThemedText
          key={num}
          style={[
            styles.treadleNum,
            {
              position: 'absolute',
              left: i * treadleColStep,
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
    <SafeScreen>
      <Header
        title="krokbragd"
        subtitle="Scandinavian rug weave"
        hint="always 1, 2, 3. change the colors"
      />

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        onContentSizeChange={scrollToBottom}
      >
        {/* Loom + zoom slider, kept together (same spacing as the other
            patterns). */}
        <View>
          <ScrollView
            ref={hScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.outerScroll}
            onLayout={onHScrollLayout}
            onScroll={onHScroll}
            scrollEventThrottle={16}
            onContentSizeChange={onHContentSizeChange}
          >
            {/* The loom window: fixed at the 1x loom height. The whole loom
                dims during a zoom change. This outer scroll moves it
                left/right; the inner one moves it up/down. */}
            <Animated.View style={{ width: totalWidth, height: windowHeight, opacity: fadeAnim }}>
              {/* Up/down scroll inside the window. Off at 1x, where the loom
                  fits and a drag on it scrolls the page as before. */}
              <ScrollView
                ref={vScrollRef}
                style={{ height: windowHeight }}
                nestedScrollEnabled
                scrollEnabled={zoom > 1}
                showsVerticalScrollIndicator={false}
                onScroll={onVScroll}
                scrollEventThrottle={16}
                onContentSizeChange={onVContentSizeChange}
              >
                <View style={{ position: 'relative', height: loomCanvasHeight }}>
                  {/* LoomFrame SVG behind */}
                  <View style={{ position: 'absolute', top: 0, left: 0, zIndex: 0, pointerEvents: 'none' }}>
                    <LoomFrame
                      loomWidth={patternGridWidth}
                      canvasHeight={loomCanvasHeight}
                      spikeSpacing={patternCellWidth * 2}
                      spikeHeight={18}
                    />
                  </View>

                  {/* Grid area: custom pattern grid + gap + custom treadle grid */}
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
                    <View style={{ flexDirection: 'row' }}>
                      {/* Krokbragd pattern grid (display only, row highlight) */}
                      <Pressable onPress={handlePatternTouch}>
                        <SkiaKrokbragdGrid
                          S={S}
                          colorCells={colorCells}
                          colorWa={colorWa}
                          sNum={sNum}
                          cellWidth={patternCellWidth}
                          cellHeight={rowHeight}
                          gridHeight={zoomedGridHeight}
                          topOffset={loomTopPad}
                          topExtend={KB_TOP_EXTEND}
                          selectedRowIndex={selectedRowIndex}
                        />
                      </Pressable>

                      {/* Gap */}
                      <View style={{ width: GRID_GAP }} />

                      {/* Krokbragd staggered treadle grid — grows with the zoom */}
                      <View style={{ width: treadleGridWidth }}>
                        <Pressable onPress={handleTreadleTouch}>
                          <SkiaKrokbragdTreadleGrid
                            S={S}
                            colorCells={colorCells}
                            sNum={sNum}
                            gridHeight={zoomedGridHeight}
                            topOffset={loomTopPad}
                            selectedRowIndex={selectedRowIndex}
                            cellWidth={treadleCellWidth}
                            cellHeight={rowHeight}
                          />
                        </Pressable>
                      </View>
                    </View>
                  </View>
                </View>
              </ScrollView>

              {/* Treadle numbers: top one above the staggered columns, bottom
                  one just below the grid (window coordinates). */}
              {renderTreadleNumbers(loomTopPad - 26)}
              {renderTreadleNumbers(loomTopPad + gridHeight)}
            </Animated.View>
          </ScrollView>

          <LoomZoomSlider
            value={shownZoom}
            onValueChange={setShownZoom}
            onSlidingComplete={onSlidingComplete}
          />
        </View>

        {/* Current color button sits below the loom, near your focus at the
            bottom of the weave. */}
        <Pressable onPress={openColorPicker} style={styles.colorBtnRow}>
          <View
            style={[
              styles.colorCircle,
              { backgroundColor: selectedColor, borderColor: '#708df4' },
            ]}
          />
          <View>
            <ThemedText style={styles.colorLabel}>current color</ThemedText>
            <ThemedText
              style={[styles.colorHint, { color: Colors[scheme].textSecondary }]}
            >
              tap to customize
            </ThemedText>
          </View>
        </Pressable>

        {/* Color sequence display — only shown once a pattern has been drawn */}
        {colorSequence.length > 0 && (
          <View style={[styles.seqContainer, { backgroundColor: Colors[scheme].surface }]}>
            <ThemedText style={styles.seqHeading}>
              Bar positions, from bottom to top
            </ThemedText>
            <View style={styles.seqBox}>
              <View style={styles.seqRow}>
                {colorSequence.map((group, i) => (
                  <View key={i} style={styles.seqGroup}>
                    <ThemedText style={styles.seqBracket}>(</ThemedText>
                    {group.map((item, j) => (
                      <ThemedText
                        key={j}
                        style={[styles.seqNumber, { color: item.color }]}
                      >
                        {item.treadle}
                      </ThemedText>
                    ))}
                    <ThemedText style={styles.seqBracket}>)</ThemedText>
                  </View>
                ))}
              </View>
            </View>
          </View>
        )}

        <View style={styles.actionRow}>
          <Pressable onPress={handleSave} style={[styles.actionBtn, styles.saveBtn]}>
            <ThemedText style={styles.saveBtnText}>save design</ThemedText>
          </Pressable>
          <Pressable onPress={handleReset} style={[styles.actionBtn, styles.resetBtn]}>
            <ThemedText style={styles.resetText}>reset</ThemedText>
          </Pressable>
        </View>
      </ScrollView>

      {/* Color picker modal */}
      <ColorPickerModal
        visible={colorPickerVisible}
        selectedColor={selectedColor}
        onSelectColor={handleSelectColor}
        onClose={closeColorPicker}
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    paddingTop: 12,
    paddingBottom: 70,
    gap: 16,
  },
  outerScroll: {
    paddingHorizontal: LOOM_SCROLL_PAD,
  },
  colorBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
  },
  colorCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 3,
  },
  colorLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  colorHint: {
    fontSize: 12,
  },
  treadleNum: {
    textAlign: 'center',
    fontWeight: '600',
  },
  seqContainer: {
    marginHorizontal: 16,
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
    gap: 8,
  },
  seqHeading: {
    fontSize: 13,
    fontWeight: '600',
    color: '#708df4',
    textAlign: 'center',
  },
  seqBox: {
    width: '100%',
    borderRadius: 8,
    padding: 10,
    backgroundColor: '#b9c7db',
    alignItems: 'center',
  },
  seqRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  seqGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  seqBracket: {
    color: '#708df4',
    fontSize: 18,
    fontWeight: '700',
  },
  seqNumber: {
    fontSize: 14,
    fontWeight: '700',
    minWidth: 24,
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    height: 48,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveBtn: {
    borderWidth: 2,
    borderColor: '#708df4',
  },
  saveBtnText: {
    color: '#708df4',
    fontSize: 15,
    fontWeight: '700',
  },
  resetBtn: {
    backgroundColor: '#ff3130',
  },
  resetText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
});
