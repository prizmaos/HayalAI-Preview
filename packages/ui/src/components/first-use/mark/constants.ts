import { easing } from '../../../motion/tokens';

/**
 * Tuning constants for the logo draw animation. The mask centerline
 * geometry itself lives in `logoPaths.ts`; the values here are stroke
 * widths, the master-progress timeline, and the reanimated configs.
 */

/** 64 by 66 HayalAI monogram, with inset for antialiasing. */
export const LOGO_VIEWBOX_INSET = 0.5;
export const LOGO_VIEWBOX_WIDTH = 64 + 2 * LOGO_VIEWBOX_INSET;
export const LOGO_VIEWBOX_HEIGHT = 66 + 2 * LOGO_VIEWBOX_INSET;

/** Width-over-height aspect ratio of the logo drawing area. */
export const LOGO_ASPECT_RATIO = LOGO_VIEWBOX_WIDTH / LOGO_VIEWBOX_HEIGHT;

/** Mask widths cover the beveled pillar ends and the diagonal bridge. */
export const SWIRL_MASK_STROKE_WIDTH = 15;
export const CHECK_MASK_STROKE_WIDTH = 16;

/** Reveal both pillars, then land the teal connection bridge. */
export const LOGO_DRAW_SEGMENTS = {
  swirlLeft: { from: 0, to: 0.3 },
  swirlRight: { from: 0.3, to: 0.8 },
  check: { from: 0.84, to: 1 },
} as const;

/** Timing for the indigo pillar phase: progress 0 → check.from, ease-in-out. */
export const logoDrawTiming = {
  duration: 1300,
  easing: easing.inOut,
} as const;

/**
 * Spring that lands the teal bridge. Its overshoot past progress=1 is safe:
 * every trim interpolation clamps, and the check group scale consumes the
 * overshoot as a small rebound instead.
 */
export const checkSpringConfig = {
  damping: 14,
  stiffness: 180,
} as const;

/** Peak extra scale the check group reaches while the spring overshoots. */
export const CHECK_OVERSHOOT_SCALE = 1.04;

/** Progress overshoot (past 1) that maps onto the peak check scale. */
export const CHECK_OVERSHOOT_RANGE = 0.06;
