import { calmed } from './ambient'
import { asleep, drowsy, DROWSY_GAP, WAKE } from './asleep'
import { watchFrames } from './budget'
import { SPILL } from './celebrate'

/*
 * The water in the sync button, drawn on a canvas under its words. What waits to go stands in it: bubbles leave it for
 * Push, drops fall into it for Pull. Pointed at, it gathers speed, and loses it again once left, both with momentum.
 * While a push is under way the button fills; when the push has gone through it brims over (the splash) and drains.
 * With less motion, on a machine that cannot keep up, or with idle motion off in settings there is no water at all.
 */

export type Tide = { op: 'fetch' | 'pull' | 'push'; count: number; running: boolean }

const TAU = Math.PI * 2
/** Length (px) of one wave, and the seconds each of the two layers takes to run it. */
const WAVE = 48
const FRONT_S = 2.6
const BACK_S = 4.2
/** How fast the water runs when pointed at, and while filling; at rest it is 1. */
const FAST = 3.4
const BUSY = 2.2
/** Stiffness (1/s) of the spring its speed follows: taking up, and the slower easing off. */
const UP = 3.6
const DOWN = 2.1
/** How high it stands while filling: ever nearer to this, by this time constant (s). The rest is the brim. */
const FULL = 0.92
const FILL_S = 3.2
/** The end of a push (ms): up over the brim, held there, drained. */
const BRIM = 260
const HOLD = 240
const DRAIN = 1000

const inOut = (at: number) => at * at * (3 - 2 * at)
const frac = (v: number) => v - Math.floor(v)

/** Draws the water of `sheet` after what `read` says; `wake` is for when that changes. */
export function startTide(sheet: HTMLCanvasElement, read: () => Tide) {
  const button = sheet.closest('button')!
  const pen = sheet.getContext('2d')
  let frame = 0
  let later: ReturnType<typeof setTimeout> | undefined
  let last = 0
  let level = 0
  let speed = 1
  let pace = 0
  let phase = 0
  /** Seconds the push under way has been filling, and the level it began at. */
  let filled = 0
  let base = 0
  /** How hard the surface is thrown about, after the splash. */
  let slosh = 0
  let spill: { at: number; from: number; splashed: boolean } | undefined

  const wake = () => {
    if (frame || later || !pen) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  const dry = () => {
    pen?.clearRect(0, 0, sheet.width, sheet.height)
    sheet.removeAttribute('data-wet')
  }

  const draw = (now: number, op: Tide['op'], filling: boolean, idle: number) => {
    const w = sheet.offsetWidth
    const h = sheet.offsetHeight
    if (!pen || !w || !h) return
    if (sheet.width !== Math.round(w * devicePixelRatio) || sheet.height !== Math.round(h * devicePixelRatio)) {
      sheet.width = Math.round(w * devicePixelRatio)
      sheet.height = Math.round(h * devicePixelRatio)
    }
    pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
    pen.clearRect(0, 0, w, h)
    sheet.toggleAttribute('data-wet', level > 0.02)
    if (level <= 0.005) return

    const colour = getComputedStyle(sheet).color
    const working = filling || !!spill
    // Rougher the faster it runs; flat once it is over the brim.
    const amp = (1.5 + (speed - 1) * 0.55) * Math.max(0, Math.min(1, (1.04 - level) / 0.12))
    const surface = h * (1 - level)
    const height = (x: number, turns: number) =>
      surface - amp * Math.sin(TAU * (x / WAVE - turns)) + slosh * 5 * Math.sin(now * 0.016) * ((x / w) * 2 - 1)
    const water = (turns: number, alpha: number, line: number) => {
      pen.beginPath()
      pen.moveTo(0, height(0, turns))
      for (let x = 3; x < w + 3; x += 3) pen.lineTo(x, height(x, turns))
      if (line) {
        pen.globalAlpha = line
        pen.strokeStyle = colour
        pen.lineWidth = 1
        pen.stroke()
      }
      pen.lineTo(w, h)
      pen.lineTo(0, h)
      pen.closePath()
      pen.globalAlpha = alpha
      pen.fillStyle = colour
      pen.fill()
    }
    water(-phase / BACK_S + 0.35, working ? 0.22 : 0.17, 0)
    water(phase / FRONT_S, working ? 0.32 : 0.24, 0.7)

    const dot = (x: number, y: number, r: number, alpha: number) => {
      pen.globalAlpha = alpha
      pen.beginPath()
      pen.arc(x, y, r, 0, TAU)
      pen.fill()
    }
    if (filling) {
      // Stirred up: bubbles rise through the water to its surface.
      for (let i = 0; i < 7; i++) {
        const p = frac(phase / 1.3 + i * 0.293)
        dot(w * frac(0.09 + i * 0.381), h - p * (h - surface), 1 + (i % 3) * 0.5, 0.8 * Math.sin(Math.PI * p))
      }
    } else if (!spill && idle) {
      for (const [x, offset] of [
        [0.2, 0],
        [0.52, 0.35],
        [0.78, 0.68],
      ] as const) {
        const p = frac(phase / 1.7 + offset)
        pen.globalAlpha = Math.max(0, Math.min(1, p / 0.25, (1 - p) / 0.2))
        if (op === 'push') dot(w * x, surface * (1 - p) ** 2, 1.8, pen.globalAlpha)
        else {
          pen.beginPath()
          pen.roundRect(w * x, surface * p * p - 6, 3, 6, 1.5)
          pen.fill()
        }
      }
    }
    pen.globalAlpha = 1
  }

  const tick = (now: number) => {
    frame = 0
    if (calmed()) {
      dry()
      spill = undefined
      later = setTimeout(() => {
        later = undefined
        wake()
      }, 1000)
      return
    }
    const { op, count, running } = read()
    const filling = running && op === 'push' && !spill
    // Out of sight it holds still, except while it says that work is under way.
    if (asleep() && !filling && !spill) return addEventListener(WAKE, wake, { once: true })
    const pointed = button.matches(':hover, :focus-visible')
    const goal = pointed ? FAST : filling ? BUSY : 1
    const lively = pointed || filling || !!spill || Math.abs(speed - 1) > 0.02
    // About 30 frames a second carry it at rest, all of them while something happens.
    if (!lively && now - last < 30) return void (frame = requestAnimationFrame(tick))
    // Long enough for the low rate, or the water would slow down with it.
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
    last = now

    // A critically damped spring: the speed starts to change gently, gathers, and arrives without overshoot.
    const stiff = goal > speed ? UP : DOWN
    pace += (stiff * stiff * (goal - speed) - 2 * stiff * pace) * dt
    speed += pace * dt
    phase += dt * speed
    slosh *= Math.exp(-dt * 2.4)

    const idle = count && !running && op !== 'fetch' ? Math.min(28 + 4 * count, 60) / 100 : 0
    if (spill) {
      const t = now - spill.at
      if (t < BRIM) level = spill.from + (1.04 - spill.from) * (t / BRIM) ** 2
      else {
        if (!spill.splashed) {
          spill.splashed = true
          slosh = 1
          splash(button)
        }
        const drained = (t - BRIM - HOLD) / DRAIN
        level = drained <= 0 ? 1.04 : 1.04 - 1.14 * inOut(Math.min(1, drained))
        if (drained >= 1) {
          spill = undefined
          level = 0
        }
      }
    } else if (filling) {
      if (!filled) base = level
      filled += dt
      const full = base + (Math.max(base, FULL) - base) * (1 - Math.exp(-filled / FILL_S))
      level += (full - level) * (1 - Math.exp(-dt * 6))
    } else {
      level += (idle - level) * (1 - Math.exp(-dt * 4.5))
      if (Math.abs(level - idle) < 0.004) level = idle
    }
    if (!filling) filled = 0

    draw(now, op, filling, idle)
    if (!(level > 0 || idle || filling || spill)) return
    if (lively || !drowsy()) frame = requestAnimationFrame(tick)
    else
      later = setTimeout(() => {
        later = undefined
        frame = requestAnimationFrame(tick)
      }, DROWSY_GAP)
  }

  const brim = (e: Event) => {
    if (calmed() || !pen) return
    // Taken: the splash is this success's mark.
    e.preventDefault()
    spill = { at: performance.now(), from: Math.max(0, level), splashed: false }
    wake()
  }
  sheet.addEventListener(SPILL, brim)
  watchFrames()
  wake()
  return {
    wake,
    stop() {
      cancelAnimationFrame(frame)
      clearTimeout(later)
      removeEventListener(WAKE, wake)
      sheet.removeEventListener(SPILL, brim)
    },
  }
}

const GRAVITY = 760
const DROPS = 26
const SPLASH_MS = 820

/** The water thrown over the brim: drops flung up and out from the top edge of `button`, and two running down its sides. */
function splash(button: Element) {
  const r = button.getBoundingClientRect()
  const sheet = document.createElement('div')
  sheet.className = 'fx-layer'
  sheet.setAttribute('aria-hidden', 'true')
  document.body.append(sheet)
  const drop = (x: number, y: number, width: number, height: number) => {
    const el = document.createElement('i')
    el.className = 'fx-drop'
    Object.assign(el.style, { left: x - width / 2 + 'px', top: y - height / 2 + 'px', width: width + 'px', height: height + 'px' })
    sheet.append(el)
    return el
  }
  const seconds = SPLASH_MS / 1000
  for (let i = 0; i < DROPS; i++) {
    // Without chance, so every splash reads the same: spread along the edge, thrown outwards the nearer the ends.
    const along = i / (DROPS - 1)
    const size = 3 + ((i * 7) % 4)
    const vx = (along - 0.5) * 190 + (((i * 37) % 41) - 20) * 2
    const vy = -(70 + ((i * 53) % 150))
    const frames = Array.from({ length: 13 }, (_, n) => {
      const t = (n / 12) * seconds
      const speed = vy + GRAVITY * t
      return {
        translate: `${(vx * t).toFixed(1)}px ${(vy * t + (GRAVITY * t * t) / 2).toFixed(1)}px`,
        // Drawn out along its way, the longer the faster it goes.
        rotate: `${Math.atan2(speed, vx).toFixed(2)}rad`,
        scale: `${(1 + Math.min(0.9, Math.hypot(vx, speed) / 420)).toFixed(2)} ${(1 - n / 30).toFixed(2)}`,
        opacity: n < 7 ? 1 : (12 - n) / 5,
      }
    })
    drop(r.left + 3 + along * (r.width - 6), r.top + 2, size, size).animate(frames, {
      duration: SPLASH_MS,
      delay: (i * 29) % 90,
      easing: 'linear',
      fill: 'both',
    })
  }
  // What did not fly off runs down the sides.
  for (const x of [r.left + 1, r.right - 1]) {
    const run = drop(x, r.top + 6, 3, 9)
    run.animate(
      [
        { translate: '0px 0px', scale: '1 0.6', opacity: 1 },
        { translate: `0px ${r.height * 0.6}px`, scale: '1 2', opacity: 1, offset: 0.55 },
        { translate: `0px ${r.height + 14}px`, scale: '0.8 1', opacity: 0 },
      ],
      { duration: SPLASH_MS, delay: 60, easing: 'ease-in', fill: 'both' },
    )
  }
  setTimeout(() => sheet.remove(), SPLASH_MS + 130)
  watchFrames()
}
