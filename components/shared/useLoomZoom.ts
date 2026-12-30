/**
 * useLoomZoom — the loom zoom slider's engine, shared by WeavingLoom (Plain,
 * Twill, Diamond, Waffle, Rosepath, Monk's Belt) and KrokbragdScreen.
 * See LOOM_VERTICAL_ZOOM_PLAN.md section 0 and KROKBRAGD_ZOOM_PLAN.md.
 *
 * Zoom: 1x–3x, set by the slider under the loom. It grows the pattern grid and
 * the treadle grid together, in width and height, like zooming into a photo,
 * so every cell is easier to tap. The loom sits in a fixed-height window (the
 * 1x loom height), so the page layout below it never shifts; when zoomed, the
 * user scrolls inside the window.
 *   zoom      — what the loom is drawn at.
 *   shownZoom — what the slider and its label show. It follows the finger
 *               while dragging; zoom only catches up when the finger lifts.
 *
 * The screen wires the returned refs and handlers to its two scroll views:
 * a horizontal one (left/right) holding an Animated.View (opacity =
 * fadeAnim, height = windowHeight) holding a vertical one (up/down, the loom
 * window) holding the loom canvas.
 */

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
} from 'react-native';

export const MAX_ZOOM = 3;
// Horizontal padding of the loom's left/right scroll area. The screen must use
// this as the scroll view's contentContainerStyle paddingHorizontal.
export const LOOM_SCROLL_PAD = 8;
// Zoom transition (see onSlidingComplete): dim, apply the zoom, fade back in.
const ZOOM_FADE_OUT_MS = 100;
const ZOOM_FADE_IN_MS = 150;
const ZOOM_DIM_OPACITY = 0.15;
// Fade back in after this long even if the redraw never reports back.
const ZOOM_FADE_FALLBACK_MS = 400;
// A scroll sent as soon as the loom changes size can fall short: on Android
// (new architecture) the new size reaches JS before the native scroll view
// has grown, so the scroll is cut to the old size. From 1x that is 0, which
// left the zoomed loom on its top-left corner instead of the bottom rows. So
// the scroll is sent again once a frame, until the scroll view reports it has
// arrived, for at most this many frames.
const PLACE_MAX_FRAMES = 10;

/** One scroll view's placement in progress (see placeScroll). */
type Placement = {
  /** Bumped by each new placement; an older one stops when it sees a newer number. */
  generation: number;
  placing: boolean;
  /** Where it is going. */
  target: number;
};

type Options = {
  /** Height of the loom window: the whole loom (pads included) at 1x. */
  windowHeight: number;
  /** Space above the grid inside the loom canvas (the spike band). */
  topPad: number;
};

export function useLoomZoom({ windowHeight, topPad }: Options) {
  const [zoom, setZoom] = useState(1);
  const [shownZoom, setShownZoom] = useState(1);

  // Zoom transition. Skia redraws the grids from scratch whenever their size
  // changes, which flickers. So the loom dims, the new zoom is applied while
  // it's dim, and it fades back in once it has been redrawn and scrolled.
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const waitingForFadeIn = useRef(false);
  const fadeInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Scroll bookkeeping, used to keep the middle of the view in place when the
  // zoom changes. Left/right is the outer scroll, up/down the loom window.
  // scrollXRef / scrollYRef: where the scroll view last reported it is.
  // pendingScroll*: a zoom's target, waiting for the loom to change size.
  const hScrollRef = useRef<ScrollView>(null);
  const scrollXRef = useRef(0);
  const viewportWidthRef = useRef(0);
  const pendingScrollX = useRef<number | null>(null);
  const hPlace = useRef<Placement>({ generation: 0, placing: false, target: 0 });
  const vScrollRef = useRef<ScrollView>(null);
  const scrollYRef = useRef(0);
  const pendingScrollY = useRef<number | null>(null);
  const vPlace = useRef<Placement>({ generation: 0, placing: false, target: 0 });

  // Where each scroll is, or is on its way to.
  const currentX = useCallback(
    () => (hPlace.current.placing ? hPlace.current.target : scrollXRef.current),
    [],
  );
  const currentY = useCallback(
    () => (vPlace.current.placing ? vPlace.current.target : scrollYRef.current),
    [],
  );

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

  // Back to 1x, with the view returned to the top-left. Cancels any zoom
  // transition still running (its fade-out callback sees finished: false).
  const resetZoom = useCallback(() => {
    waitingForFadeIn.current = false;
    clearFadeInTimer();
    fadeAnim.stopAnimation();
    fadeAnim.setValue(1);
    pendingScrollX.current = 0;
    pendingScrollY.current = 0;
    setZoom(1);
    setShownZoom(1);
  }, [fadeAnim, clearFadeInTimer]);

  // Finger lifted off the slider: dim the loom, then apply the new zoom.
  // The scroll targets keep the point in the middle of the window in the
  // middle once the grids have spread out; the scrolls themselves (and the
  // fade back in) happen in the content-size handlers below, after the grids
  // have laid out.
  const onSlidingComplete = useCallback(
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
      const centre = currentX() + viewport / 2 - LOOM_SCROLL_PAD;
      const target = centre * (next / zoom) + LOOM_SCROLL_PAD - viewport / 2;
      // Up/down: zooming in from 1x lands on the bottom rows, where weaving
      // starts (clamped to the very bottom later). From any other zoom, keep
      // the middle of the window in the middle, as for left/right.
      const centreY = currentY() + windowHeight / 2 - topPad;
      const targetY = zoom === 1
        ? Number.MAX_SAFE_INTEGER
        : centreY * (next / zoom) + topPad - windowHeight / 2;

      waitingForFadeIn.current = true;
      Animated.timing(fadeAnim, {
        toValue: ZOOM_DIM_OPACITY,
        duration: ZOOM_FADE_OUT_MS,
        useNativeDriver: true,
      }).start(({ finished }) => {
        // Interrupted by a newer zoom or by Reset — that one takes over.
        if (!finished) return;
        pendingScrollX.current = target;
        pendingScrollY.current = targetY;
        setZoom(next);
        // Safety net: never leave the loom dimmed if no redraw reports back.
        clearFadeInTimer();
        fadeInTimer.current = setTimeout(fadeIn, ZOOM_FADE_FALLBACK_MS);
      });
    },
    [zoom, windowHeight, topPad, fadeAnim, fadeIn, clearFadeInTimer, currentX, currentY],
  );

  // A zoom change is placed once both scrolls (left/right and up/down) have
  // used their targets — each reports its new size separately — and have got
  // there. Then give Skia a frame to paint and fade back in (fadeIn does
  // nothing unless a zoom transition is waiting).
  const fadeInWhenPlaced = useCallback(() => {
    if (
      pendingScrollX.current === null &&
      pendingScrollY.current === null &&
      !hPlace.current.placing &&
      !vPlace.current.placing
    ) {
      requestAnimationFrame(fadeIn);
    }
  }, [fadeIn]);

  // Scrolls one scroll view to `target`, and sends the scroll again once a
  // frame until the scroll view reports it's there (see PLACE_MAX_FRAMES).
  // A newer placement on the same scroll view takes over from an older one.
  const placeScroll = useCallback(
    (
      place: RefObject<Placement>,
      reported: RefObject<number>,
      scrollTo: (pos: number) => void,
      target: number,
    ) => {
      const generation = place.current.generation + 1;
      place.current = { generation, placing: true, target };
      let frames = 0;
      const tick = () => {
        if (place.current.generation !== generation) return;
        if (Math.abs(reported.current - target) < 1 || frames >= PLACE_MAX_FRAMES) {
          place.current = { ...place.current, placing: false };
          fadeInWhenPlaced();
          return;
        }
        frames++;
        scrollTo(target);
        requestAnimationFrame(tick);
      };
      scrollTo(target);
      requestAnimationFrame(tick);
    },
    [fadeInWhenPlaced],
  );

  // Runs every time the loom changes width. Scrolls to the zoom's target if one
  // is waiting, and always keeps the view inside the loom. Android doesn't
  // pull the view back when the content shrinks, so without this clamp the
  // view can be left scrolled past the end (an empty gap on the right, e.g.
  // after 3x → 1x).
  const onHContentSizeChange = useCallback((contentWidth: number) => {
    const maxX = Math.max(0, contentWidth - viewportWidthRef.current);
    const wanted = pendingScrollX.current ?? currentX();
    pendingScrollX.current = null;
    const x = Math.min(Math.max(0, wanted), maxX);
    placeScroll(hPlace, scrollXRef, (pos) => hScrollRef.current?.scrollTo({ x: pos, animated: false }), x);
  }, [currentX, placeScroll]);

  // The same for up/down, when the loom changes height inside its window.
  // The clamp also keeps an empty gap from showing at the bottom after
  // zooming out.
  const onVContentSizeChange = useCallback(
    (_contentWidth: number, contentHeight: number) => {
      const maxY = Math.max(0, contentHeight - windowHeight);
      const wanted = pendingScrollY.current ?? currentY();
      pendingScrollY.current = null;
      const y = Math.min(Math.max(0, wanted), maxY);
      placeScroll(vPlace, scrollYRef, (pos) => vScrollRef.current?.scrollTo({ y: pos, animated: false }), y);
    },
    [windowHeight, currentY, placeScroll],
  );

  const onHScrollLayout = useCallback((e: LayoutChangeEvent) => {
    viewportWidthRef.current = e.nativeEvent.layout.width;
  }, []);

  const onHScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollXRef.current = e.nativeEvent.contentOffset.x;
  }, []);

  const onVScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = e.nativeEvent.contentOffset.y;
  }, []);

  return {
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
  };
}
