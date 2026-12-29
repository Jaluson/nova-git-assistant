import { type RefObject, useEffect, useRef } from 'react'
import { ambientLoop, pointerCalm } from '@/motion/ambient'

/*
 * The heatmap alive: every cell is a little block that rises and sinks as a swell runs across the grid. The day under the
 * pointer (or with the keyboard's focus) stands tallest and still, and those near it grow calmer the nearer they are.
 * A colour says how many commits a day has, so the face of a block never changes it: what moves is its height, the light
 * on its top edge and the glow round a busy day. Days with commits ride higher than empty ones. When the chart first
 * appears, one crest runs across it from the oldest week and leaves the swell behind.
 * The blocks are drawn on a canvas under their buttons, which stay where they are: a button rising with the wave would
 * slip out from under the pointer and back, and its card with it. With less motion, or while frames are being lost, the
 * buttons show their own colours and nothing is drawn. Out of sight, no frame is asked for at all.
 */

/** How high (px) the pointed day stands; the swell of a busy day reaches nearly as high. */
const PEAK = 10
/** How far (px) the calm around the pointed day reaches. */
const REACH = 46
/** Room of the canvas around the grid (px): what a raised block, its shadow and its glow reach into. The panel has
    room on the right, where the latest and often busiest weeks are; on the left the weekdays are close. */
const LEFT = 6
const RIGHT = 12
const BELOW = 10
const TOP = PEAK + 10
/** Corner of a block (px), as of its button. */
const ROUND = 3
/** The first crest (s): how long one block takes, and how much later each week and each day down it starts. */
const RISE = 0.7
const WEEK_LAG = 0.014
const DAY_LAG = 0.018
/** How far (px) a glow spreads for each step of level above the first, and the room its picture keeps around it. */
const GLOW = 5
const PAD = 18

type Look = { face: HTMLCanvasElement; side: string; halo?: HTMLCanvasElement }

/** A canvas of `width` by `height` px at the screen's density. */
function leaf(width: number, height: number) {
  const el = document.createElement('canvas')
  el.width = Math.ceil(width * devicePixelRatio)
  el.height = Math.ceil(height * devicePixelRatio)
  const pen = el.getContext('2d')!
  pen.scale(devicePixelRatio, devicePixelRatio)
  return { el, pen }
}

/**
 * The pictures of one level, painted once and stamped on every day of it: the face with its sheen and lit top edge, and
 * for the levels above the first a glow (none where `halo` is clear, as on the light board).
 */
function lookOf(level: number, tint: string, rim: string, halo: string, width: number, height: number): Look {
  const face = leaf(width, height)
  const pen = face.pen
  pen.beginPath()
  pen.roundRect(0, 0, width, height, ROUND)
  pen.clip()
  pen.fillStyle = tint
  pen.fillRect(0, 0, width, height)
  if (level) {
    const sheen = pen.createLinearGradient(0, 0, 0, height)
    sheen.addColorStop(0, 'rgb(255 255 255 / 0.12)')
    sheen.addColorStop(0.55, 'rgb(255 255 255 / 0)')
    sheen.addColorStop(1, 'rgb(0 0 0 / 0.12)')
    pen.fillStyle = sheen
    pen.fillRect(0, 0, width, height)
  }
  pen.fillStyle = rim
  pen.fillRect(0, 0, width, 1)
  const look: Look = { face: face.el, side: tint }
  if (level < 2) return look
  const glow = leaf(width + 2 * PAD, height + 2 * PAD)
  glow.pen.shadowColor = halo
  glow.pen.shadowBlur = GLOW * (level - 1) * devicePixelRatio
  glow.pen.beginPath()
  glow.pen.roundRect(PAD, PAD, width, height, ROUND)
  // Twice over: one shadow alone is faint.
  glow.pen.fill()
  glow.pen.fill()
  // Only what spread stays: the block itself is drawn by its face.
  glow.pen.shadowColor = 'transparent'
  glow.pen.globalCompositeOperation = 'destination-out'
  glow.pen.fill()
  return { ...look, halo: glow.el }
}

export function useLivingWave(
  canvas: RefObject<HTMLCanvasElement | null>,
  grid: RefObject<HTMLDivElement | null>,
  /** What the cells show: when it changes they are found anew. */
  days: unknown,
) {
  // When the first crest set out: kept while the days are read anew, so that it runs once.
  const born = useRef<number>(undefined)
  useEffect(() => {
    const sheet = canvas.current
    const field = grid.current
    const pen = sheet?.getContext('2d')
    if (!sheet || !field || !pen) return
    // The legend under the grid wears the colour of each level, in the theme of the moment. A level with no commits in
    // range is not in the legend, and no day has it either.
    const panel = field.closest('.in-activity')!
    const swatches = [0, 1, 2, 3, 4].map((level) => panel.querySelector<HTMLElement>(`.in-scale [data-level="${level}"]`))
    let cells: { el: HTMLElement; week: number; day: number; x: number; y: number; w: number; h: number }[] = []
    let laid = ''
    let looks: Look[] = []
    let painted = ''
    const calm = pointerCalm(REACH)

    const measure = () => {
      const size = `${field.offsetWidth}x${field.offsetHeight}x${field.childElementCount}@${devicePixelRatio}`
      if (size === laid) return
      laid = size
      cells = [...field.querySelectorAll<HTMLElement>('[data-at]')].map((el) => {
        const [week, day] = el.dataset.at!.split('-').map(Number)
        return { el, week: week!, day: day!, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }
      })
      const width = field.offsetWidth + LEFT + RIGHT
      const height = field.offsetHeight + TOP + BELOW
      sheet.width = width * devicePixelRatio
      sheet.height = height * devicePixelRatio
      Object.assign(sheet.style, { left: -LEFT + 'px', top: -TOP + 'px', width: width + 'px', height: height + 'px' })
    }

    const block = (x: number, y: number, width: number, height: number, paint: string) => {
      pen.beginPath()
      pen.roundRect(x, y, width, height, ROUND)
      pen.fillStyle = paint
      pen.fill()
    }

    const draw = (passed: number, now: number) => {
      measure()
      if (!cells.length || !field.offsetWidth) return
      field.dataset.live = ''

      const focused = field.querySelector(':scope > :focus-visible')
      const held = field.querySelector(':scope > :hover') ?? focused
      const pointed = held && cells.find((c) => c.el === held)
      calm.follow(pointed ? { x: pointed.x + pointed.w / 2, y: pointed.y + pointed.h / 2 } : undefined, passed)

      const t = now / 1000
      born.current ??= t
      const age = t - born.current
      const tints = swatches.map((s) => (s ? getComputedStyle(s).backgroundColor : 'transparent'))
      const { color: rim, borderTopColor: faint, textDecorationColor: halo, outlineColor: shade } = getComputedStyle(sheet)
      const { w, h } = cells[0]!
      const wanted = [...tints, rim, faint, halo, w, h, devicePixelRatio].join()
      if (wanted !== painted) {
        painted = wanted
        looks = tints.map((tint, level) => lookOf(level, tint, level ? rim : faint, halo, w, h))
      }
      pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      pen.clearRect(0, 0, sheet.width, sheet.height)
      // Down each week in turn, so that a raised block stands before the one above it.
      for (const c of cells) {
        const level = Number(c.el.dataset.level)
        // Two swells of different length, speed and slant, so that it never quite repeats.
        const swell =
          0.6 * Math.sin(c.week * 0.36 + c.day * 0.5 - t * 2.2) + 0.4 * Math.sin(c.week * 0.15 - c.day * 0.65 - t * 1.35 + 1.7)
        const far = Math.hypot(c.x + c.w / 2 - calm.x, c.y + c.h / 2 - calm.y)
        const hush = c === pointed ? calm.force : calm.hush(far)
        // The first crest: flat before it, lifted as it passes, then left to the swell.
        const along = Math.max(0, Math.min(1, (age - c.week * WEEK_LAG - c.day * DAY_LAG) / RISE))
        const risen = 1 - (1 - along) ** 3
        const crest = Math.sin(Math.PI * along)
        const lift = level ? 0.8 + level * 0.05 : 0.5
        const swum = (1 + swell) * (PEAK * 0.45) * lift * risen + PEAK * 0.65 * crest
        const high = swum * (1 - hush) + PEAK * hush
        // A nearer block looks larger, by as much each way.
        const grown = Math.min(c.w, c.h) * ((high / PEAK) * 0.16 - 0.08 * risen)
        const width = c.w + grown
        const height = c.h + grown
        const left = LEFT + c.x - grown / 2
        const foot = TOP + c.y - grown / 2
        const top = foot - high
        const look = looks[level]!
        // Its shadow, its side in the same colour shaded, and its face: the colours may be translucent, so what lies under
        // the face is cut away first.
        block(left + 1, foot + high * 0.2, width, height, `rgb(0 0 0 / ${(high * 0.012).toFixed(3)})`)
        block(left, top, width, height + high, look.side)
        block(left, top, width, height + high, shade)
        pen.globalCompositeOperation = 'destination-out'
        block(left, top, width, height, '#000')
        pen.globalCompositeOperation = 'source-over'
        if (look.halo) {
          // It breathes with the swell, and flares as the crest goes by or the day is pointed at.
          pen.globalAlpha = Math.max(0, Math.min(1, 0.7 + 0.45 * swell + 0.45 * Math.max(crest, c === pointed ? calm.force : 0)))
          const reach = PAD * (width / c.w)
          pen.drawImage(look.halo, left - reach, top - reach, width + 2 * reach, height + 2 * reach)
          pen.globalAlpha = 1
        }
        pen.drawImage(look.face, left, top, width, height)
        // The top edge catches the light on the crests.
        const glint = Math.max(crest, c === pointed ? calm.force : Math.max(0, swell) ** 3) * (level ? 1 : 0.25)
        if (glint > 0.02) {
          pen.globalAlpha = glint
          pen.fillStyle = rim
          pen.fillRect(left + ROUND - 1, top, width - 2 * ROUND + 2, 1)
          pen.globalAlpha = 1
        }
        // The ring of the pointed day, and of the one with the keyboard's focus, goes up with its face.
        if (c === pointed || c.el === focused) {
          pen.beginPath()
          pen.roundRect(left, top, width, height, ROUND)
          pen.strokeStyle = getComputedStyle(field).color
          pen.lineWidth = 1
          pen.stroke()
        }
      }
    }

    const rest = () => {
      delete field.dataset.live
      pen.clearRect(0, 0, sheet.width, sheet.height)
    }
    // The swell is slow: about 30 frames a second carry it, about 60 while a day is pointed at.
    const gap = () => (calm.force > 0.01 ? 15 : 30)
    // The loop runs only while the heatmap can be seen: scrolled out of view or hidden, it is stopped, and started again
    // when it comes back. The calm it had keeps its place meanwhile.
    let stop: (() => void) | undefined
    const sight = new IntersectionObserver(([entry]) => {
      if (entry!.isIntersecting) stop ??= ambientLoop(draw, rest, gap)
      else {
        stop?.()
        stop = undefined
      }
    })
    sight.observe(field)
    return () => {
      sight.disconnect()
      stop?.()
    }
  }, [canvas, grid, days])
}
