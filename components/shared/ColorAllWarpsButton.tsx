/**
 * ColorAllWarpsButton — one tap paints every warp thread in the current
 * colour; tapped again (when they are all that colour) it clears them back to
 * grey. Shown beside the current-colour circle, in warp mode only.
 *
 * Styled to match the app's other controls (radius-10 boxes, brand blue,
 * same 48 px height as the colour circle). The small icon is four warp
 * threads in the colour the warps WILL get (current colour, or grey when the
 * tap will clear), and the label says which tap it is.
 */

import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { allWarpsInColor } from './draw-stroke';

const BRAND = '#708df4';
const BAR_COUNT = 4;

type Props = {
  /** The current colour. */
  color: string;
  /** The warps' grey; a clearing tap goes back to it. */
  defaultColor: string;
  /** The warp colours now, to tell whether the next tap colours or clears. */
  colorWa: string[];
  onPress: () => void;
};

export function ColorAllWarpsButton({ color, defaultColor, colorWa, onPress }: Props) {
  const willClear = allWarpsInColor(colorWa, color);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        willClear
          ? 'Clear all warp threads back to grey'
          : 'Color all warp threads with the current color'
      }
      style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
    >
      <View style={styles.icon}>
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <View
            key={i}
            style={[styles.bar, { backgroundColor: willClear ? defaultColor : color }]}
          />
        ))}
      </View>
      <ThemedText style={styles.text} numberOfLines={1}>
        {willClear ? 'clear all warps' : 'color all warps'}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 48,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: BRAND,
    backgroundColor: BRAND + '14',
    flexShrink: 0,
  },
  btnPressed: {
    backgroundColor: BRAND + '33',
  },
  // White tile with a thin frame so light colours (white, cream) still show.
  icon: {
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    width: 24,
    height: 24,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: BRAND + '66',
    backgroundColor: '#ffffff',
  },
  bar: {
    width: 2.5,
    borderRadius: 1.25,
  },
  // lineHeight overrides ThemedText's default 24 so the label sits centred.
  text: {
    color: BRAND,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700',
  },
});
