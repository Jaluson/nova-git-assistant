/**
 * Durations (ms) shared by script-driven animation; CSS reads the same values from --dur-* in tokens.css.
 * Motion says where something came from and where it went. It never holds the user up: whatever moves can be cut short.
 */
export const MOTION = {
  /** A control giving way under the pointer, and its tint while held down. */
  press: 100,
  /** Small changes of state, such as focus; hints. */
  fast: 140,
  /** Menus, lists and other popovers; tints and row tools coming up under the pointer. */
  base: 200,
  /** The time a spring (motion/spring.ts) takes to come to rest: tabs, the selected ground, rows changing places. */
  spring: 340,
  /** The time the elastic spring takes: small controls that give way and bounce back. */
  elastic: 420,
  /** Switching between the main views. */
  page: 280,
  /** Dialogs and other modal surfaces. */
  modal: 280,
  /** The sidebar opening, and folding away; tints and row tools leaving after the pointer. */
  open: 300,
  shut: 220,
  /** A control growing into its menu, and the menu drawing back into it: a large change of shape, followed by eye. */
  grow: 520,
  fold: 320,
  /** Whatever else leaves. */
  exit: 160,
} as const
/** The one easing for things that arrive or move (--ease in tokens.css): quick start, long settle, no overshoot. */
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'
/**
 * For a control growing into its menu (MOTION.grow, MOTION.fold): it sets off softly and comes to rest without a long
 * tail, in which a box, whose edges go by whole pixels, would be seen to creep.
 */
export const EASE_GROW = 'cubic-bezier(0.4, 0, 0.1, 1)'
/** For a band of light crossing a surface. */
export const EASE_SWEEP = 'cubic-bezier(0.3, 0, 0.3, 1)'
/** For things that leave (--ease-in in tokens.css). */
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
/** Whether the user asked the system for less motion. Script animation must check this before playing. */
export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** How a script scrolls: smoothly, unless motion is reduced. */
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth')
/** A duration that collapses to 0 when motion is reduced, for setTimeout-style sequencing. */
export const duration = (ms: number) => (reducedMotion() ? 0 : ms)
/** How long an element plays its exit before it is removed; 0 when motion is reduced. */
export const exitMs = () => duration(MOTION.exit)
