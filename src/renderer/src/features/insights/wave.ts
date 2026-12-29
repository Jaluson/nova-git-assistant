import { type RefObject, useEffect } from 'react'
import { ambientLoop, pointerCalm } from '@/motion/ambient'

/*
 * The heatmap alive: every cell is a little block that rises and sinks as a swell runs across the grid. The day under the
 * pointer (or with the keyboard's focus) stands tallest and still, and those near it grow calmer the nearer they are.
 * Only height moves: a colour says how many commits a day has, so it is never changed.
 * The blocks are drawn on a canvas under their buttons, which stay where they are: a button rising with the wave would
 * slip out from under the pointer and back, and its card with it. With less motion, or while frames are being lost, the
 * buttons show their own colours and nothing is drawn. Out of sight, no frame is asked for at all.
 */

/** How high (px) the pointed day stands; the swell reaches about two thirds of it. */
const PEAK = 7
/** How far (px) the calm around the pointed day reaches. */
const REACH = 46
/** Room of the canvas around the grid (px): what a raised block and its shadow reach into. */
const TOP = PEAK + 3
const SIDE = 2

export function useLivingWave(
  canvas: RefObject<HTMLCanvasElement | null>,
  grid: RefObject<HTMLDivElement | null>,
  /** What the cells show: when it changes they are found anew. */
  days: unknown,
) {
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
    const calm = pointerCalm(REACH)

    const measure = () => {
      const size = `${field.offsetWidth}x${field.offsetHeight}x${field.childElementCount}@${devicePixelRatio}`
      if (size === laid) return
      laid = size
      cells = [...field.querySelectorAll<HTMLElement>('[data-at]')].map((el) => {
        const [week, day] = el.dataset.at!.split('-').map(Number)
        return { el, week: week!, day: day!, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }
      })
      const width = field.offsetWidth + 2 * SIDE
      const height = field.offsetHeight + TOP + SIDE
      sheet.width = width * devicePixelRatio
      sheet.height = height * devicePixelRatio
      Object.assign(sheet.style, { left: -SIDE + 'px', top: -TOP + 'px', width: width + 'px', height: height + 'px' })
    }

    const block = (x: number, y: number, width: number, height: number, paint: string) => {
      pen.beginPath()
      pen.roundRect(x, y, width, height, 3)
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
      const tints = swatches.map((s) => (s ? getComputedStyle(s).backgroundColor : 'transparent'))
      pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      pen.clearRect(0, 0, sheet.width, sheet.height)
      // Down each week in turn, so that a raised block stands before the one above it.
      for (const c of cells) {
        // Two swells of different length, speed and slant, so that it never quite repeats.
        const swell =
          0.6 * Math.sin(c.week * 0.36 + c.day * 0.5 - t * 2.2) + 0.4 * Math.sin(c.week * 0.15 - c.day * 0.65 - t * 1.35 + 1.7)
        const far = Math.hypot(c.x + c.w / 2 - calm.x, c.y + c.h / 2 - calm.y)
        const hush = c === pointed ? calm.force : calm.hush(far)
        const high = (1 + swell) * (PEAK / 3) * (1 - hush) + PEAK * hush
        // A nearer block looks larger, by as much each way.
        const grown = Math.min(c.w, c.h) * ((high / PEAK) * 0.16 - 0.08)
        const width = c.w + grown
        const height = c.h + grown
        const left = SIDE + c.x - grown / 2
        const foot = TOP + c.y - grown / 2
        const top = foot - high
        const tint = tints[Number(c.el.dataset.level)]!
        // Its shadow, its side in the same colour shaded, and its face in the colour alone: the colours are translucent,
        // so what lies under the face is cut away first.
        block(left + 1, foot + high * 0.2, width, height, `rgb(0 0 0 / ${(high * 0.012).toFixed(3)})`)
        block(left, top, width, height + high, tint)
        block(left, top, width, height + high, 'rgb(0 0 0 / 0.16)')
        pen.globalCompositeOperation = 'destination-out'
        block(left, top, width, height, '#000')
        pen.globalCompositeOperation = 'source-over'
        block(left, top, width, height, tint)
        // The ring of the pointed day, and of the one with the keyboard's focus, goes up with its face.
        if (c === pointed || c.el === focused) {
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
