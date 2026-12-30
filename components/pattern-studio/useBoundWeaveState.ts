/**
 * useBoundWeaveState — the Rosepath bound weave pattern: 4 boxes per row,
 * each on or off with its own colour. See ROSEPATH_BOUND_WEAVE_APP_PLAN.md.
 *
 * Only the boxes live here. The warp colours and the current colour are
 * shared with normal Rosepath (useWeavingState), so there is one current
 * colour and one set of warps for both modes.
 */

import { useCallback, useMemo, useReducer, useRef } from 'react';
import { MAX_WEFT } from '@/components/shared/weaving-data';
import type { BoundWeaveSnapshot } from '@/types/saved-design';
import {
  BW_BOX_COUNT,
  BW_DEFAULT_BOX_COLOR,
  boundWeaveSequence,
} from './bound-weave';

type State = {
  boxOn: boolean[][];     // [MAX_WEFT][BW_BOX_COUNT]
  boxColor: string[][];   // [MAX_WEFT][BW_BOX_COUNT]
};

type Action =
  | { type: 'TOGGLE_BOX'; row: number; col: number; color: string }
  | { type: 'LOAD'; snapshot: BoundWeaveSnapshot }
  | { type: 'RESET' };

function createInitialState(): State {
  return {
    boxOn: Array.from({ length: MAX_WEFT }, () => Array(BW_BOX_COUNT).fill(false)),
    boxColor: Array.from({ length: MAX_WEFT }, () =>
      Array(BW_BOX_COUNT).fill(BW_DEFAULT_BOX_COLOR),
    ),
  };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    // A tap on a box: on in the current colour, or off again (its colour goes
    // back to the default weft, as on the website).
    case 'TOGGLE_BOX': {
      const { row, col } = action;
      const boxOn = state.boxOn.map((r, i) => (i === row ? [...r] : r));
      const boxColor = state.boxColor.map((r, i) => (i === row ? [...r] : r));
      const turnOn = !state.boxOn[row][col];
      boxOn[row][col] = turnOn;
      boxColor[row][col] = turnOn ? action.color : BW_DEFAULT_BOX_COLOR;
      return { boxOn, boxColor };
    }

    case 'LOAD':
      return { boxOn: action.snapshot.S, boxColor: action.snapshot.colorCells };

    case 'RESET':
      return createInitialState();

    default:
      return state;
  }
}

/** `rows` is the bound weave row count (boundWeaveRows, from the 1x size). */
export function useBoundWeaveState(rows: number) {
  const [state, dispatch] = useReducer(reducer, undefined, createInitialState);

  const stateRef = useRef(state);
  stateRef.current = state;

  const colorSequence = useMemo(
    () => boundWeaveSequence(state.boxOn, state.boxColor, rows),
    [state.boxOn, state.boxColor, rows],
  );

  const toggleBox = useCallback(
    (row: number, col: number, color: string) =>
      dispatch({ type: 'TOGGLE_BOX', row, col, color }),
    [],
  );
  const resetBoxes = useCallback(() => dispatch({ type: 'RESET' }), []);
  const loadBoxes = useCallback(
    (snapshot: BoundWeaveSnapshot) => dispatch({ type: 'LOAD', snapshot }),
    [],
  );

  /** The boxes for a saved design (the screen adds the warps and colour). */
  const getBoxes = useCallback(() => {
    const s = stateRef.current;
    return { S: s.boxOn, colorCells: s.boxColor };
  }, []);

  return {
    boxOn: state.boxOn,
    boxColor: state.boxColor,
    colorSequence,
    toggleBox,
    resetBoxes,
    loadBoxes,
    getBoxes,
  };
}
