/**
 * Rosepath bound weave mode: the maths, no React.
 * See ROSEPATH_BOUND_WEAVE_APP_PLAN.md. Ported from the website picker
 * (rosepath.html, where the mode is called "compressed").
 *
 * In bound weave mode each row has 4 boxes (bar positions 1–4), each on or off
 * with its own colour. All 4 passes of a row are woven inside that one row.
 * Every inner thread has exactly 2 of the 4 passes on top, so each thread's
 * square in a row is shared by those 2 passes (see threadLayout and
 * squareShapes).
 *
 * If the client changes the point direction or size after her loom tests,
 * change rosepath.html and this file together.
 */

// Relative imports, so this file can be checked with plain node (no app alias).
import { sameColor } from '../shared/draw-stroke';
import { MAX_WEFT } from '../shared/weaving-data';
import { DEFAULT_WEFT_COLOR, PATTERN_ROWS } from './pattern-data';

/** Boxes per row (bar positions 1–4). */
export const BW_BOX_COUNT = 4;
/** Each box column sits this share of a row above the one before (Krokbragd uses 0.2). */
export const BW_PASS_SHIFT = 0.25;
/** How far a sideways point reaches, as a share of the square (client choice, 2026-12-29). */
export const BW_POINT_WIDTH = 0.5;
/** Colour a box goes back to when it's turned off (the default weft, as on the web). */
export const BW_DEFAULT_BOX_COLOR = DEFAULT_WEFT_COLOR;

// The 4 rosepath bar positions, one value per inner thread (threads 1–38):
// 0 = weft on top, 1 = warp on top. Repeats every 8 threads.
const ROSEPATH_ROWS = PATTERN_ROWS[4];

/**
 * Rows that fit in bound weave mode: the top box of column 4 sits 3 shifts
 * higher than column 1's, so 3/4 of a row is kept free at the top. Pass the
 * 1x sizes, so the row count never changes with the zoom.
 */
export function boundWeaveRows(gridHeight: number, rowHeight: number): number {
  const rows = Math.floor(
    (gridHeight - (BW_BOX_COUNT - 1) * BW_PASS_SHIFT * rowHeight) / rowHeight,
  );
  return Math.max(0, Math.min(MAX_WEFT, rows));
}

// ── How each thread's square is shared (ported from rosepath.html) ──

// For each inner thread, the bar positions whose pass lies on top of it,
// lowest first. In rosepath every thread has exactly 2 of the 4.
const passesOnTop: number[][] = ROSEPATH_ROWS[0].map((_, t) =>
  [0, 1, 2, 3].filter((m) => ROSEPATH_ROWS[m][t] === 0),
);

// How many threads wide pass m's float is at thread t (the run of threads it
// lies on top of). Measured on a middle copy of the 8-thread repeat, so the
// edge threads get the same answer as the middle ones.
function floatWidth(m: number, t: number): number {
  const row = ROSEPATH_ROWS[m];
  let a = (t % 8) + 8;
  let b = a;
  while (row[a - 1] === 0) a--;
  while (row[b + 1] === 0) b++;
  return b - a + 1;
}

// Does pass m's float carry on from the thread to the left of thread t?
// Measured on the middle copy of the repeat, like floatWidth.
function floatFromLeft(m: number, t: number): boolean {
  return ROSEPATH_ROWS[m][(t % 8) + 7] === 0;
}

/**
 * How one thread's square is shared by its 2 passes (box indexes 0–3).
 *  - cover: a 3-thread float meets a 1-thread float (threads 1 and 5 of each
 *    8). The long float covers the whole square.
 *  - side:  one pass's float ends here (it comes from the left) and the
 *    other's starts here (it goes on to the right). Each takes half the
 *    square, side by side. front is the pass woven later (higher box
 *    number): the client's layer order is 4 in front, then 3, 2, 1
 *    (2026-12-29). It only decides which colour points into the other, never
 *    how wide a colour is.
 */
export type ThreadLayout =
  | { kind: 'cover'; cover: number; inside: number }
  | { kind: 'side'; left: number; right: number; front: number };

/** One entry per inner thread: THREAD_LAYOUT[l - 1] is thread l (1–38). */
export const THREAD_LAYOUT: ThreadLayout[] = passesOnTop.map((p, t) => {
  const w0 = floatWidth(p[0], t);
  const w1 = floatWidth(p[1], t);
  if (w0 === 3 && w1 === 1) return { kind: 'cover', cover: p[0], inside: p[1] };
  if (w0 === 1 && w1 === 3) return { kind: 'cover', cover: p[1], inside: p[0] };
  const firstFromLeft = floatFromLeft(p[0], t);
  return {
    kind: 'side',
    left: firstFromLeft ? p[0] : p[1],
    right: firstFromLeft ? p[1] : p[0],
    // Points facing the other way (if the client asks): p[0] instead of p[1].
    front: p[1],
  };
});

// ── The shapes in one square ──

/** A filled shape: a plain rectangle, or a polygon (flat [x, y, x, y, …]). */
export type BoundWeaveShape =
  | { kind: 'rect'; color: string; x: number; y: number; w: number; h: number }
  | { kind: 'poly'; color: string; points: number[] };

/**
 * The shapes for one thread's square in one row, in drawing order.
 * x0/x1/yT/yB are the square's edges, already rounded to whole screen pixels
 * by the caller (else faint lines show between squares). `on` and `colors`
 * are that row's 4 boxes. A pass whose box is off leaves its part bare.
 *
 * Side by side: each pass gets exactly half the square, so all 4 boxes show
 * the same width whatever their order. With both on, the whole square is
 * filled in the back colour and the front part drawn on top, so no gap shows
 * along the point; with the same colour twice, just the square (a path's soft
 * edge would leave pixels one shade off).
 *
 * Cover: the long float's box fills the square. If it's off, the short float
 * shows in the middle, pointed on both sides, half the square in all.
 */
export function squareShapes(
  layout: ThreadLayout,
  on: readonly boolean[],
  colors: readonly string[],
  x0: number,
  x1: number,
  yT: number,
  yB: number,
): BoundWeaveShape[] {
  const w = x1 - x0;
  const h = yB - yT;
  const yM = (yT + yB) / 2;

  if (layout.kind === 'cover') {
    if (on[layout.cover]) {
      return [{ kind: 'rect', color: colors[layout.cover], x: x0, y: yT, w, h }];
    }
    if (on[layout.inside]) {
      const q = (BW_POINT_WIDTH / 2) * w; // each of its 2 points
      const c = w / 2 - q; // its flat top and bottom
      const xc = (x0 + x1) / 2;
      return [{
        kind: 'poly',
        color: colors[layout.inside],
        points: [
          xc - c / 2 - q, yM,
          xc - c / 2, yT,
          xc + c / 2, yT,
          xc + c / 2 + q, yM,
          xc + c / 2, yB,
          xc - c / 2, yB,
        ],
      }];
    }
    return [];
  }

  // The point runs from xa (top and bottom edges) to its tip xm (middle).
  const frontIsLeft = layout.front === layout.left;
  const xa = x0 + (frontIsLeft ? 0.5 - BW_POINT_WIDTH / 2 : 0.5 + BW_POINT_WIDTH / 2) * w;
  const xm = x0 + (frontIsLeft ? 0.5 + BW_POINT_WIDTH / 2 : 0.5 - BW_POINT_WIDTH / 2) * w;
  const leftPart = [x0, yT, xa, yT, xm, yM, xa, yB, x0, yB];
  const rightPart = [xa, yT, x1, yT, x1, yB, xa, yB, xm, yM];
  const inL = on[layout.left];
  const inR = on[layout.right];
  const leftColor = colors[layout.left];
  const rightColor = colors[layout.right];

  if (inL && inR) {
    const backColor = frontIsLeft ? rightColor : leftColor;
    const shapes: BoundWeaveShape[] = [
      { kind: 'rect', color: backColor, x: x0, y: yT, w, h },
    ];
    if (!sameColor(leftColor, rightColor)) {
      shapes.push(
        frontIsLeft
          ? { kind: 'poly', color: leftColor, points: leftPart }
          : { kind: 'poly', color: rightColor, points: rightPart },
      );
    }
    return shapes;
  }
  if (inL) return [{ kind: 'poly', color: leftColor, points: leftPart }];
  if (inR) return [{ kind: 'poly', color: rightColor, points: rightPart }];
  return [];
}

// ── Colour sequence ──

/** One used row: its boxes that are on, as bar position (1–4) and colour. */
export type ColorSequenceGroup = { treadle: number; color: string }[];

/**
 * The sequence under the loom: each used row as a group like ( 1 2 3 4 ),
 * bottom row first. Empty rows are skipped, as in Krokbragd.
 */
export function boundWeaveSequence(
  boxOn: boolean[][],
  boxColor: string[][],
  rows: number,
): ColorSequenceGroup[] {
  const seq: ColorSequenceGroup[] = [];
  for (let k = 0; k < rows; k++) {
    const group: ColorSequenceGroup = [];
    for (let m = 0; m < BW_BOX_COUNT; m++) {
      if (boxOn[k][m]) group.push({ treadle: m + 1, color: boxColor[k][m] });
    }
    if (group.length > 0) seq.push(group);
  }
  return seq;
}
