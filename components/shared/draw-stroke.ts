/**
 * draw-stroke — the maths behind draw mode (see DRAW_MODE_PLAN.md).
 *
 * Pure functions, no React. The "where is the finger" part is marked
 * 'worklet' so the draw gestures can run it on the UI thread (instant ink,
 * see useDrawGestures); taps use the same functions on the JS thread. The
 * state hooks use the "apply a slide" part so a whole slide is one reducer
 * action and one redraw.
 */

export type TreadleCell = { row: number; col: number };

/** Sidebar layout, in the same (zoomed) pixels the grid is drawn with. */
export type TreadleGeometry = {
  cellWidth: number;
  rowHeight: number;
  topPad: number;
  gridHeight: number;
  rowCount: number;
  treadleCount: number;
};

// ── Where is the finger ────────────────────────────────

function clampIndex(i: number, count: number): number {
  'worklet';
  return Math.min(Math.max(i, 0), count - 1);
}

/**
 * Warp column under x. Clamped, so a slide that drifts past the edge of the
 * loom keeps the edge warp instead of stopping.
 */
export function warpColumnAt(x: number, cellWidth: number, warpCount: number): number {
  'worklet';
  return clampIndex(Math.floor(x / cellWidth), warpCount);
}

/**
 * Sidebar box under (x, y). Rows count from the bottom (row 0 = bottom row).
 * Returns null in the spike bands above and below the rows; the column is
 * clamped so a slight drift past the sidebar's edge keeps the edge column.
 */
export function treadleCellAt(x: number, y: number, g: TreadleGeometry): TreadleCell | null {
  'worklet';
  const row = Math.floor((g.topPad + g.gridHeight - y) / g.rowHeight);
  if (row < 0 || row >= g.rowCount) return null;
  return { row, col: clampIndex(Math.floor(x / g.cellWidth), g.treadleCount) };
}

/**
 * Every warp from `a` to `b`, both included, left to right. A warp slide
 * colours exactly this range (start warp → warp under the finger), so sliding
 * back un-colours the warps the finger leaves behind.
 */
export function columnsFromTo(a: number, b: number): number[] {
  'worklet';
  const out: number[] = [];
  for (let c = Math.min(a, b); c <= Math.max(a, b); c++) out.push(c);
  return out;
}

/**
 * Warps after `from` up to and including `to`. A fast slide can jump several
 * warps between two touch updates; this fills the ones it skipped.
 */
export function columnsBetween(from: number, to: number): number[] {
  'worklet';
  const out: number[] = [];
  const step = to > from ? 1 : -1;
  for (let c = from + step; step > 0 ? c <= to : c >= to; c += step) out.push(c);
  return out;
}

/**
 * Sidebar boxes after `from` up to and including `to`: one per row, with the
 * column taken along the straight line between the two points. Used by erase
 * slides, so a fast slide still rubs out every row it jumped over.
 */
export function treadleCellsBetween(from: TreadleCell, to: TreadleCell): TreadleCell[] {
  'worklet';
  if (from.row === to.row) return [to];
  const out: TreadleCell[] = [];
  const span = to.row - from.row;
  const step = span > 0 ? 1 : -1;
  for (let r = from.row + step; step > 0 ? r <= to.row : r >= to.row; r += step) {
    const col = Math.round(from.col + ((to.col - from.col) * (r - from.row)) / span);
    out.push({ row: r, col });
  }
  return out;
}

// ── Paint slides on the sidebar: the middle-of-the-row rule ──
//
// A row can only have one box on. If the LAST box touched in a row won, a
// diagonal would go wrong: the finger clips the next box over just before it
// drops to the next row, so the row jumps a step ahead (1, 3, 4 instead of
// 1, 2, 3, 4). Instead, each row takes the box the finger is on when it
// crosses the MIDDLE of that row (how drawing programs draw lines on a grid).

/**
 * Row middles crossed going from (x0, y0) to (x1, y1), in the order they were
 * crossed, each with the column under the finger at that moment. A point
 * exactly on a middle counts once, for the move that reaches it.
 */
export function rowMiddleCrossings(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  g: TreadleGeometry,
): TreadleCell[] {
  'worklet';
  const out: TreadleCell[] = [];
  // Position in rows, measured from the bottom; row r's middle is at u = r.
  const bottom = g.topPad + g.gridHeight;
  const u0 = (bottom - y0) / g.rowHeight - 0.5;
  const u1 = (bottom - y1) / g.rowHeight - 0.5;
  if (u0 === u1) return out;
  const up = u1 > u0;
  // Moving up: rows with u0 < r <= u1. Moving down: rows with u1 <= r < u0.
  const first = up ? Math.max(Math.floor(u0) + 1, 0) : Math.min(Math.ceil(u0) - 1, g.rowCount - 1);
  const last = up ? Math.min(Math.floor(u1), g.rowCount - 1) : Math.max(Math.ceil(u1), 0);
  const step = up ? 1 : -1;
  for (let r = first; up ? r <= last : r >= last; r += step) {
    const x = x0 + ((x1 - x0) * (r - u0)) / (u1 - u0);
    out.push({ row: r, col: clampIndex(Math.floor(x / g.cellWidth), g.treadleCount) });
  }
  return out;
}

/** Where a paint slide on the sidebar has got to. */
export type PaintTrack = {
  /** The finger at the last update. */
  x: number;
  y: number;
  /** The row the slide started in. Its box is the one first touched. */
  startRow: number;
  /** False until the finger first leaves the start row. */
  leftStart: boolean;
  /** The row the finger is in now (-1 = above or below the rows). */
  visitRow: number;
  /** That row's middle has been crossed since the finger came into it. */
  visitPainted: boolean;
};

/** A paint slide starting at (x, y), on a box in `startRow`. */
export function newPaintTrack(x: number, y: number, startRow: number): PaintTrack {
  'worklet';
  return { x, y, startRow, leftStart: false, visitRow: startRow, visitPainted: true };
}

/**
 * The finger moved to (x, y): the boxes to fill (one per row middle crossed;
 * the start row is skipped until the finger has left it, so the first box
 * touched is kept), and the updated track.
 */
export function paintSlideStep(
  t: PaintTrack,
  x: number,
  y: number,
  g: TreadleGeometry,
): { cells: TreadleCell[]; track: PaintTrack } {
  'worklet';
  const crossings = rowMiddleCrossings(t.x, t.y, x, y, g);
  const at = treadleCellAt(x, y, g);
  const row = at ? at.row : -1;
  const cells: TreadleCell[] = [];
  let paintedHere = false;
  for (let i = 0; i < crossings.length; i++) {
    const c = crossings[i];
    if (!t.leftStart && c.row === t.startRow) continue;
    cells.push(c);
    if (c.row === row) paintedHere = true;
  }
  const sameVisit = row === t.visitRow;
  return {
    cells,
    track: {
      x,
      y,
      startRow: t.startRow,
      leftStart: t.leftStart || row !== t.startRow,
      visitRow: row,
      visitPainted: sameVisit ? t.visitPainted || paintedHere : paintedHere,
    },
  };
}

/**
 * The finger lifted. If it stopped in a row before reaching that row's
 * middle, the row still gets the box under the finger. Otherwise null.
 */
export function paintSlideEnd(t: PaintTrack, g: TreadleGeometry): TreadleCell | null {
  'worklet';
  if (t.visitPainted || t.visitRow < 0) return null;
  const at = treadleCellAt(t.x, t.y, g);
  return at && at.row === t.visitRow ? at : null;
}

export function sameColor(a: string | undefined, b: string): boolean {
  'worklet';
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

// ── Apply a slide to the state ─────────────────────────

/**
 * Sets the listed warps to `color`. Returns a new array, or null if nothing
 * changed (so the reducer can skip a redraw).
 */
export function drawWarpColumns(
  colorWa: string[],
  columns: number[],
  color: string,
): string[] | null {
  let next: string[] | null = null;
  for (const col of columns) {
    if (col < 0 || col >= colorWa.length || colorWa[col] === color) continue;
    if (!next) next = [...colorWa];
    next[col] = color;
  }
  return next;
}

/**
 * The "color all warps" button is a toggle: when every warp is already
 * `color`, the next tap clears them back to grey instead.
 */
export function allWarpsInColor(colorWa: string[], color: string): boolean {
  return colorWa.length > 0 && colorWa.every((c) => sameColor(c, color));
}

type TreadleState = {
  S: boolean[][];
  usedS: boolean[];
  colorS: string[];
  pattern: number[][];
  selectedColor: string;
};

/**
 * Paint or erase sidebar boxes. Each box does exactly what a tap on it does:
 *  - paint: the row gets only this box, in the current colour, and its
 *    pattern row is re-applied (a box already on in this colour is skipped);
 *  - erase: if this box is on, the row is cleared (empty boxes are skipped).
 * `encodingFor(col)` is the pattern row for a treadle (pattern-specific).
 * Returns the same state object if nothing changed.
 */
export function drawTreadleCells<T extends TreadleState>(
  state: T,
  cells: TreadleCell[],
  erase: boolean,
  encodingFor: (col: number) => number[],
  warpCount: number,
  treadleCount: number,
): T {
  let S = state.S;
  let usedS = state.usedS;
  let colorS = state.colorS;
  let pattern = state.pattern;
  let copied = false;
  const copy = () => {
    if (copied) return;
    copied = true;
    S = [...S];
    usedS = [...usedS];
    colorS = [...colorS];
    pattern = [...pattern];
  };

  for (const { row, col } of cells) {
    if (row < 0 || row >= S.length || col < 0 || col >= treadleCount) continue;
    const on = S[row][col];
    if (erase) {
      if (!on) continue;
      copy();
      S[row] = Array(treadleCount).fill(false);
      usedS[row] = false;
      pattern[row] = Array(warpCount).fill(1);
    } else {
      if (on && colorS[row] === state.selectedColor) continue;
      copy();
      S[row] = Array.from({ length: treadleCount }, (_, k) => k === col);
      usedS[row] = true;
      colorS[row] = state.selectedColor;
      const encoding = encodingFor(col);
      const r = [...pattern[row]];
      for (let l = 1; l < warpCount - 1; l++) r[l] = encoding[l - 1];
      pattern[row] = r;
    }
  }

  return copied ? { ...state, S, usedS, colorS, pattern } : state;
}
