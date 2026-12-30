/**
 * PatternStudioScreen — the single screen behind Plain, 2/2 Twill, Diamond,
 * Waffle and Rosepath.
 *
 * These patterns share one state engine (useWeavingState): 40 warps,
 * 4 treadles, one treadle active per row, one weft colour per row. They
 * differed only in a pattern index and a few labels, so they are driven from
 * here instead of four near-identical copies.
 *
 * Each tab route is a thin wrapper that supplies the props below, e.g.
 *   <PatternStudioScreen patternType="waffle" patternIndex={3} … />
 *
 * NOT used by Monk's Belt (different snapshot shape — see WAFFLE_PATTERN_PLAN
 * §5) or Krokbragd (different grid, treadle count, colour model and renderer).
 *
 * Rosepath also has bound weave mode (boundWeaveOption, see
 * ROSEPATH_BOUND_WEAVE_APP_PLAN.md): a switch under the warp / weft control
 * swaps the loom for 4 box columns per row, each box with its own colour. The
 * two modes keep separate patterns but share the warps and the current colour.
 */

import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Dimensions, Pressable, StyleSheet, Switch, View } from 'react-native';
import type { ScrollView as RNScrollView } from 'react-native';
// The gesture-handler ScrollView, so a draw-mode slide on the loom can stop
// the page from scrolling (see WeavingLoom pageScrollRef).
import { ScrollView } from 'react-native-gesture-handler';

import { SafeScreen } from '@/components/shared/SafeScreen';
import { Header } from '@/components/shared/Header';
import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

import { useWeavingState } from '@/components/pattern-studio/useWeavingState';
import { DEFAULT_WARP_COLOR, type PatternIndex } from '@/components/pattern-studio/pattern-data';
import { WARP_COUNT, TREADLE_COUNT, DH, PATTERN_ASPECT } from '@/components/shared/weaving-data';
import { ColorPickerModal } from '@/components/shared/ColorPickerModal';
import { ColorAllWarpsButton } from '@/components/shared/ColorAllWarpsButton';
import {
  WeavingLoom,
  boundWeaveColStep,
  type BoundWeaveLoomProps,
} from '@/components/shared/WeavingLoom';
import { TreadlingSequence } from '@/components/shared/TreadlingSequence';
import { ColorSequence } from '@/components/shared/ColorSequence';
import { boundWeaveRows } from '@/components/pattern-studio/bound-weave';
import { useBoundWeaveState } from '@/components/pattern-studio/useBoundWeaveState';
import { useDesignLoad } from '@/context/DesignLoadContext';
import { saveDesign } from '@/utils/saveDesign';
import type {
  BoundWeaveSnapshot,
  PatternType,
  WeavingSnapshot,
} from '@/types/saved-design';

const TREADLE_WIDTH = TREADLE_COUNT * DH;
const GRID_GAP = Math.round(1.5 * DH);

// Rosepath bound weave mode: its own saved-design type, and the switch's look
// (client's choice: no text on it, grey when off, black when on).
const BOUND_WEAVE_TYPE: PatternType = 'rosepath-bound-weave';
const BOUND_WEAVE_TRACK_OFF = '#C4C4C4';
const BOUND_WEAVE_TRACK_ON = '#000000';
// The client's note under the switch, word for word.
const BOUND_WEAVE_NOTE =
  'When rosepath is beaten down firmly, it can be used to make figures and ' +
  'motifs like krokbragd. Use bound weave mode to design these patterns.';

type Props = {
  /** Which saved-design bucket this screen reads and writes. */
  patternType: PatternType;
  /** Index into PATTERN_ROWS — 0 plain, 1 twill, 2 diamond, 3 waffle. */
  patternIndex: PatternIndex;
  title: string;
  subtitle: string;
  /** Optional weaving instruction shown in the header under the subtitle. */
  hint?: string;
  /** Rosepath only: show the bound weave mode switch. */
  boundWeaveOption?: boolean;
};

export function PatternStudioScreen({
  patternType,
  patternIndex,
  title,
  subtitle,
  hint,
  boundWeaveOption = false,
}: Props) {
  const scheme = useColorScheme() ?? 'light';
  const [colorPickerVisible, setColorPickerVisible] = useState(false);
  const [tapMode, setTapMode] = useState<'thread' | 'row'>('thread');
  // Draw switch under the loom. Starts off (normal scrolling) every time.
  const [drawMode, setDrawMode] = useState(false);
  // Rosepath bound weave mode. Starts off; kept when leaving and re-entering
  // the tab, and on Reset.
  const [boundWeave, setBoundWeave] = useState(false);
  const boundWeaveOn = boundWeaveOption && boundWeave;
  // Bumped on reset to force the treadle grid back to collapsed.
  const [resetKey, setResetKey] = useState(0);
  const { pendingLoad, clearPendingLoad } = useDesignLoad();

  // Weaving builds from the bottom up, so start the view resting at the bottom
  // of the loom (row 0) instead of the top. Scroll to the end once the content
  // has laid out; the guard keeps later content changes from yanking the view.
  const scrollRef = useRef<RNScrollView>(null);
  const didInitialScroll = useRef(false);
  const scrollToBottom = useCallback(() => {
    if (didInitialScroll.current) return;
    didInitialScroll.current = true;
    scrollRef.current?.scrollToEnd({ animated: false });
  }, []);
  // On tab switch the content size may not change (the loom is already laid
  // out), so onContentSizeChange won't fire. Reset the view to the bottom
  // directly on focus after layout has settled.
  const resetViewToBottom = useCallback(() => {
    didInitialScroll.current = false;
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
  }, []);

  const screenWidth = Dimensions.get('window').width;
  const cellWidth = useMemo(
    () => Math.floor((screenWidth - 16 - GRID_GAP - TREADLE_WIDTH) / WARP_COUNT),
    [screenWidth],
  );
  const gridHeight = useMemo(
    () => Math.round(WARP_COUNT * cellWidth * PATTERN_ASPECT),
    [cellWidth],
  );

  const {
    selectedColor,
    loomData,
    treadlingSequence,
    colorWarp,
    resetWarp,
    colorAllWarps,
    drawWarps,
    drawTreadles,
    toggleTreadle,
    setSelectedColor,
    setSelectedWarp,
    resetAll,
    loadDesign,
    loadWarps,
    getSnapshot,
  } = useWeavingState(gridHeight, patternIndex);

  // ── Bound weave mode (Rosepath) ──
  // Row count and box column step from the 1x sizes; the loom scales them.
  const boundWeaveRowCount = useMemo(
    () => boundWeaveRows(gridHeight, loomData.cellHeight),
    [gridHeight, loomData.cellHeight],
  );
  const boxColStep = useMemo(
    () => boundWeaveColStep(screenWidth, cellWidth),
    [screenWidth, cellWidth],
  );
  const {
    boxOn,
    boxColor,
    colorSequence,
    toggleBox,
    resetBoxes,
    loadBoxes,
    getBoxes,
  } = useBoundWeaveState(boundWeaveRowCount);
  // A box tap uses the current colour (one current colour for both modes).
  const toggleBoxInColor = useCallback(
    (row: number, col: number) => toggleBox(row, col, selectedColor),
    [toggleBox, selectedColor],
  );
  const boundWeaveLoom = useMemo<BoundWeaveLoomProps | undefined>(
    () =>
      boundWeaveOn
        ? {
            boxOn,
            boxColor,
            rows: boundWeaveRowCount,
            colStep: boxColStep,
            onToggleBox: toggleBoxInColor,
          }
        : undefined,
    [boundWeaveOn, boxOn, boxColor, boundWeaveRowCount, boxColStep, toggleBoxInColor],
  );
  const toggleBoundWeave = useCallback(() => setBoundWeave((on) => !on), []);

  // When this screen gains focus and a design for this pattern is pending,
  // restore it.
  useFocusEffect(
    useCallback(() => {
      // Re-entering the tab defaults to warp mode and scroll mode.
      setTapMode('thread');
      setDrawMode(false);
      // Reset the bottom-first view on every re-entry (e.g. switching patterns).
      resetViewToBottom();
      if (pendingLoad?.patternType === patternType) {
        loadDesign(pendingLoad.snapshot as WeavingSnapshot);
        // A normal Rosepath design opens in normal mode.
        setBoundWeave(false);
        clearPendingLoad();
      } else if (boundWeaveOption && pendingLoad?.patternType === BOUND_WEAVE_TYPE) {
        // A bound weave design: its boxes, the warps and the colour, with
        // the mode on. The normal Rosepath pattern is kept as it is.
        const snapshot = pendingLoad.snapshot as BoundWeaveSnapshot;
        loadBoxes(snapshot);
        loadWarps(snapshot.colorWa);
        setSelectedColor(snapshot.selectedColor);
        setBoundWeave(true);
        clearPendingLoad();
      }
    }, [
      pendingLoad, patternType, boundWeaveOption, loadDesign, loadBoxes, loadWarps,
      setSelectedColor, clearPendingLoad, resetViewToBottom,
    ]),
  );

  // Saves the pattern of the mode that's showing. Bound weave designs are
  // their own type, with their own section and slots in Saved.
  const handleSave = useCallback(() => {
    const snapshot = getSnapshot();
    const save = boundWeaveOn
      ? saveDesign(BOUND_WEAVE_TYPE, {
          ...getBoxes(),
          colorWa: snapshot.colorWa,
          selectedColor: snapshot.selectedColor,
        } satisfies BoundWeaveSnapshot)
      : saveDesign(patternType, snapshot);
    save
      .then(() => Alert.alert('Saved', 'Design saved to your collection.'))
      .catch((err) => Alert.alert('Cannot Save', err?.message ?? 'Could not save the design.'));
  }, [boundWeaveOn, patternType, getSnapshot, getBoxes]);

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
            // Reset returns to the default warp mode, scroll mode and
            // collapsed layout. It clears both patterns (normal and bound
            // weave) and stays in the current mode.
            setTapMode('thread');
            setDrawMode(false);
            setResetKey((k) => k + 1);
            resetAll();
            resetBoxes();
          },
        },
      ],
    );
  }, [resetAll, resetBoxes]);

  const openColorPicker = useCallback(() => setColorPickerVisible(true), []);
  const closeColorPicker = useCallback(() => setColorPickerVisible(false), []);
  const handleSelectColor = useCallback((c: string) => {
    setSelectedColor(c);
    setColorPickerVisible(false);
  }, [setSelectedColor]);

  const handleTapModeChange = useCallback((mode: 'thread' | 'row') => {
    setTapMode(mode);
    if (mode === 'row') setSelectedWarp(-1);
  }, [setSelectedWarp]);

  return (
    <SafeScreen>
      <Header
        title={title}
        subtitle={subtitle}
        hint={hint}
      />

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        onContentSizeChange={scrollToBottom}
      >
        <WeavingLoom
          currentPattern={loomData.currentPattern}
          colorWa={loomData.colorWa}
          colorS={loomData.colorS}
          S={loomData.S}
          pattern={loomData.pattern}
          sNum={loomData.sNum}
          cellWidth={cellWidth}
          cellHeight={loomData.cellHeight}
          gridHeight={gridHeight}
          selectedWarpIndex={loomData.selectedWarpIndex}
          selectedColor={selectedColor}
          defaultWarpColor={DEFAULT_WARP_COLOR}
          tapMode={tapMode}
          drawMode={drawMode}
          onDrawModeChange={setDrawMode}
          pageScrollRef={scrollRef}
          resetKey={resetKey}
          onColorWarp={colorWarp}
          onResetWarp={resetWarp}
          onSelectWarp={setSelectedWarp}
          onToggleTreadle={toggleTreadle}
          onDrawWarps={drawWarps}
          onDrawTreadles={drawTreadles}
          boundWeave={boundWeaveLoom}
        />

        {/* Color + mode controls sit below the loom, near your focus at the
            bottom of the weave. In warp mode the "color all warps" button
            sits on the right of the same row. */}
        <View style={styles.colorRow}>
          <Pressable
            onPress={openColorPicker}
            style={styles.colorBtnRow}
          >
            <View
              style={[
                styles.colorCircle,
                { backgroundColor: selectedColor, borderColor: '#708df4' },
              ]}
            />
            <View style={styles.colorLabels}>
              <ThemedText style={styles.colorLabel}>current color</ThemedText>
              <ThemedText
                style={[
                  styles.colorHint,
                  { color: Colors[scheme].textSecondary },
                ]}
              >
                tap to customize
              </ThemedText>
            </View>
          </Pressable>
          {tapMode === 'thread' && (
            <ColorAllWarpsButton
              color={selectedColor}
              defaultColor={DEFAULT_WARP_COLOR}
              colorWa={loomData.colorWa}
              onPress={colorAllWarps}
            />
          )}
        </View>

        <View style={styles.modeToggle}>
          <Pressable
            style={[styles.modeBtn, tapMode === 'thread' && styles.modeBtnActive]}
            onPress={() => handleTapModeChange('thread')}
          >
            <ThemedText style={[styles.modeBtnText, tapMode === 'thread' && styles.modeBtnTextActive]}>
              warp
            </ThemedText>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, tapMode === 'row' && styles.modeBtnActive]}
            onPress={() => handleTapModeChange('row')}
          >
            <ThemedText style={[styles.modeBtnText, tapMode === 'row' && styles.modeBtnTextActive]}>
              weft
            </ThemedText>
          </Pressable>
        </View>

        {/* Rosepath: the bound weave mode switch, its label and the
            client's note. The label can be tapped too. */}
        {boundWeaveOption && (
          <View style={styles.boundWeaveBox}>
            <View style={styles.boundWeaveRow}>
              <Switch
                value={boundWeave}
                onValueChange={setBoundWeave}
                trackColor={{ false: BOUND_WEAVE_TRACK_OFF, true: BOUND_WEAVE_TRACK_ON }}
                thumbColor="#ffffff"
                ios_backgroundColor={BOUND_WEAVE_TRACK_OFF}
                accessibilityLabel="Bound weave mode"
              />
              <Pressable onPress={toggleBoundWeave} hitSlop={10} accessible={false}>
                <ThemedText style={styles.boundWeaveLabel}>bound weave mode</ThemedText>
              </Pressable>
            </View>
            <ThemedText
              style={[styles.boundWeaveNote, { color: Colors[scheme].textSecondary }]}
            >
              {BOUND_WEAVE_NOTE}
            </ThemedText>
          </View>
        )}

        {boundWeaveOn ? (
          <ColorSequence
            heading="color sequence (bar positions), from bottom to top"
            sequence={colorSequence}
          />
        ) : (
          <TreadlingSequence sequence={treadlingSequence} />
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
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 10,
  },
  colorBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flexShrink: 1,
  },
  colorLabels: {
    flexShrink: 1,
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
  modeToggle: {
    flexDirection: 'row',
    marginHorizontal: 16,
    backgroundColor: '#E8F4F8',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#C4E9F2',
    padding: 3,
    gap: 3,
  },
  modeBtn: {
    flex: 1,
    height: 36,
    borderRadius: 7,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#708df4',
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#708df4',
  },
  modeBtnTextActive: {
    color: '#ffffff',
  },
  boundWeaveBox: {
    marginHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  boundWeaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  boundWeaveLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  boundWeaveNote: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
});
