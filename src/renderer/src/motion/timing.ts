/**
 * Durations (ms) shared by script-driven animation; CSS reads the same values from --dur-* in tokens.css.
 * Everything stays between 120 and 200 ms: motion says where something went, it never holds the user up.
 */
export const MOTION = {
  fast: 120,
  /** Dropdowns, popovers and menus. */
  base: 160,
  /** Tab switches inside a view. */
  tab: 200,
  /** Dialogs and other modal surfaces. */
  modal: 160,
  /** Switching between the main views. */
  page: 160,
  /** Sidebar width changes (Ctrl+B). */
  sidebar: 200,
  /** The longest move: a row that travels to another list. */
  slow: 200,
  /** Focus ring; see --dur-focus. */
  focus: 120,
  /** Exit of menus, toasts and dialogs; see --dur-exit. */
  exit: 120,
} as const
/** The one easing for things that arrive or move (--ease in tokens.css): quick start, no overshoot. */
export const EASE = 'cubic-bezier(0.2, 0, 0, 1)'
/** For things that leave (--ease-in in tokens.css). */
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
/** Whether the user asked the system for less motion. Script animation must check this before playing. */
export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** A duration that collapses to 0 when motion is reduced, for setTimeout-style sequencing. */
export const duration = (ms: number) => (reducedMotion() ? 0 : ms)
/** How long an element plays its exit before it is removed; 0 when motion is reduced. */
export const exitMs = () => duration(MOTION.exit)
