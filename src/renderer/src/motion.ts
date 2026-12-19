/**
 * Damped-spring easing for CSS. Samples the analytic solution of a mass–spring–damper released
 * from 0 towards 1 and returns it as a `linear()` easing plus the time it takes to settle,
 * so plain CSS transitions get a real overshoot-and-settle.
 */
export function spring({ stiffness = 600, damping = 30, mass = 1 } = {}) {
  const w0 = Math.sqrt(stiffness / mass)
  const zeta = damping / (2 * Math.sqrt(stiffness * mass))
  const position = (t: number) => {
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta)
      return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t))
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
  }
  // Settled once the envelope stays within 0.1% of the target.
  const seconds = Math.min(2, Math.log(1000) / (Math.min(zeta, 1) * w0))
  const steps = 48
  const points = Array.from({ length: steps + 1 }, (_, i) =>
    i === steps ? 1 : Math.round(position((seconds * i) / steps) * 10000) / 10000,
  )
  return { easing: `linear(${points.join(', ')})`, duration: Math.round(seconds * 1000), points }
}

/**
 * The app's one spring: near critically damped (ζ ≈ 0.95), so indicators glide into place with no
 * visible bounce. Used for shared indicators (segmented thumb, sidebar selection) and toast entrances.
 */
export const SPRING = spring({ stiffness: 400, damping: 38, mass: 1 })
/** The spring as CSS custom properties; spread into a list's style so its indicators use the .shared-indicator transition. */
export const SPRING_VARS: Record<string, string> = {
  '--spring': SPRING.easing,
  '--spring-ms': SPRING.duration + 'ms',
}

/**
 * Durations (ms) shared by script-driven animation; CSS reads the same values from --dur-* in tokens.css.
 * Names follow the design spec: hover 120, press 80, dropdown 160, tab 200, modal 240, page 240, sidebar 280.
 */
export const MOTION = {
  fast: 120,
  /** Dropdowns, popovers and menus. */
  base: 160,
  /** Tab switches inside a view. */
  tab: 200,
  /** Dialogs and other modal surfaces. */
  modal: 240,
  /** Switching between the main views (changes and history). */
  page: 240,
  /** Sidebar width changes (Ctrl+B). */
  sidebar: 280,
  /** Long, decorative-free transitions such as shake or appear. */
  slow: 320,
  reveal: 420,
  /** Control press (down) and release (up); see --dur-press and --dur-release. */
  press: 80,
  release: 180,
  /** Focus ring draw-in; see --dur-focus. */
  focus: 160,
  /** Exit of menus, toasts and dialogs; see --dur-exit. */
  exit: 120,
} as const
/** Whether the user asked the system for less motion. Script animation must check this before playing. */
export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** A duration that collapses to 0 when motion is reduced, for setTimeout-style sequencing. */
export const duration = (ms: number) => (reducedMotion() ? 0 : ms)
/** How long an element plays its exit before it is removed; 0 when motion is reduced. */
export const exitMs = () => duration(MOTION.exit)

/**
 * Records where a control was pressed, so the CSS press ripple (tokens.css) spreads from the pointer.
 * Keyboard presses keep the last pointer position, which is harmless: the ripple only reads as a shape.
 */
export function trackPressOrigin() {
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el = (e.target as Element | null)?.closest?.('button')
      if (!(el instanceof HTMLElement)) return
      const r = el.getBoundingClientRect()
      el.style.setProperty('--press-x', `${e.clientX - r.left}px`)
      el.style.setProperty('--press-y', `${e.clientY - r.top}px`)
    },
    { capture: true, passive: true },
  )
}
