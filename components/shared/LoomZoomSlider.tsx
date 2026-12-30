/**
 * LoomZoomSlider — the "zoom ──●── 1.5x" row under the loom. Used by
 * WeavingLoom and KrokbragdScreen with useLoomZoom. The label follows the
 * finger; the loom changes when the finger lifts. `children` sit on the right
 * of the row (WeavingLoom puts the draw switch there).
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import Slider from '@react-native-community/slider';

import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { MAX_ZOOM } from './useLoomZoom';

type Props = {
  value: number;
  onValueChange: (value: number) => void;
  onSlidingComplete: (value: number) => void;
  children?: React.ReactNode;
};

export function LoomZoomSlider({ value, onValueChange, onSlidingComplete, children }: Props) {
  const scheme = useColorScheme() ?? 'light';
  const textColor = { color: Colors[scheme].textSecondary };

  return (
    <View style={styles.zoomRow}>
      <ThemedText style={[styles.zoomText, textColor]}>zoom</ThemedText>
      <Slider
        style={styles.zoomSlider}
        minimumValue={1}
        maximumValue={MAX_ZOOM}
        step={0.5}
        value={value}
        onValueChange={onValueChange}
        onSlidingComplete={onSlidingComplete}
        minimumTrackTintColor="#708df4"
        maximumTrackTintColor="#C4E9F2"
        thumbTintColor="#708df4"
      />
      <ThemedText style={[styles.zoomText, styles.zoomValue, textColor]}>
        {value}x
      </ThemedText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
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
});
