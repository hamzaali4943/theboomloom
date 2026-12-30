/**
 * ColorSequence — the sequence box under the loom for patterns where a row can
 * use several boxes, each with its own colour: Krokbragd and Rosepath bound
 * weave mode. Each used row shows as a group like ( 1 2 3 ), each number in
 * its box's colour, bottom row first. Hidden until a box has been used.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type Props = {
  heading: string;
  /** One group per used row: its boxes that are on, as number and colour. */
  sequence: { treadle: number; color: string }[][];
};

export const ColorSequence = React.memo(function ColorSequence({ heading, sequence }: Props) {
  const scheme = useColorScheme() ?? 'light';

  if (sequence.length === 0) return null;

  return (
    <View style={[styles.seqContainer, { backgroundColor: Colors[scheme].surface }]}>
      <ThemedText style={styles.seqHeading}>{heading}</ThemedText>
      <View style={styles.seqBox}>
        <View style={styles.seqRow}>
          {sequence.map((group, i) => (
            <View key={i} style={styles.seqGroup}>
              <ThemedText style={styles.seqBracket}>(</ThemedText>
              {group.map((item, j) => (
                <ThemedText key={j} style={[styles.seqNumber, { color: item.color }]}>
                  {item.treadle}
                </ThemedText>
              ))}
              <ThemedText style={styles.seqBracket}>)</ThemedText>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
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
});
