import { type RefObject, useEffect } from 'react'
import { ambientLoop } from '@/motion/ambient'
import { quickened, ramp } from '@/motion/hasten'

/*
 * The history graph alive: a pulse of light climbs the branch lines, from older commits to newer, and each commit lights
 * up behind its dot as the pulse goes by. The one checked out keeps a slow glow of its own. The commit of the row under
 * the pointer (or with the keyboard's focus) is lit, and everything picks up speed while a row is pointed at.
 * The graph itself never moves or changes size, since its shape is what is being read: light is only added to it.
 * The pulse is placed by its height in the whole list, not by when a row was drawn, so it runs unbroken across rows and
 * through scrolling. Gone with less motion, or while frames are being lost.
 */

const SVG = 'http://www.w3.org/2000/svg'
/** A pulse every so many px of history, climbing this fast (px a second), trailing a tail this long (px). */
const LAP = 320
const CLIMB = 100
const TAIL = 88
/**
 * The pulse is a comet, made of strokes that all start at its head, each shorter one wider than the last: together they
 * are a bright round head and a tail that thins and fades away behind it.
 */
const LAYERS = 9
const GLOW = 0.24
const STROKES = Array.from({ length: LAYERS }, (_, i) => {
  const near = i / (LAYERS - 1)
  return { length: TAIL - (TAIL - 1) * near, width: 1.6 + 4.4 * near ** 1.5 }
})
/** Room (px) past a line's ends where the comet still shows on it: its round head, and the extra length of a curve. */
const MARGIN = 8
/** How far (px) from a commit the head of the pulse still lights it. */
const NEAR = 24

/** Where a lane line starts and ends (px down the row), from the path GraphCell writes. */
function ends(d: string): [number, number] {
  const n = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []
  const from = n[1] ?? 0
  // A straight line is written as a length (v) or as the height it ends at (V); a curve ends with its end point.
  return [from, d.includes('C') ? n[7]! : d.includes('v') ? from + n[2]! : n[2]!]
}

/** The `count` elements of a kind in `group`, kept and reused from frame to frame. */
function pool(group: Element, tag: 'path' | 'circle', count: number) {
  const have = group.getElementsByTagName(tag)
  while (have.length < count) group.append(document.createElementNS(SVG, tag))
  while (have.length > count) have[have.length - 1]!.remove()
  return [...have]
}

const place = (el: Element, values: Record<string, string | number>) => {
  // Only what has changed is written, so a frame costs little more than what moved in it.
  for (const [name, value] of Object.entries(values)) if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value))
}

export function useGraphLife(list: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = list.current
    if (!root) return
    // How far toward full speed (motion/hasten.ts), and the seconds the pulse has run at whatever speed it had.
    let hurry = 0
    let clock = 0

    const rest = () => root.querySelectorAll('g.gl-life').forEach((g) => g.remove())

    const draw = (passed: number) => {
      const scroller = root.closest('.ws-scroll')
      if (!scroller) return
      const view = scroller.getBoundingClientRect()
      const origin = root.getBoundingClientRect().top

      const row = root.querySelector('.ws-commit:hover') ?? root.querySelector('.ws-commit:focus-visible')
      const held = row?.querySelector('.ws-node')
      hurry = ramp(hurry, !!row, passed * 1000)
      clock += passed * quickened(hurry)

      const risen = clock * CLIMB
      const breath = (Math.sin((clock / 3.2) * Math.PI * 2) + 1) / 2
      // Everything is measured before anything is written, so the layout is worked out once a frame.
      const visible = [...root.querySelectorAll('svg.hx-graph')].flatMap((svg) => {
        const box = svg.getBoundingClientRect()
        return box.bottom < view.top || box.top > view.bottom ? [] : [{ svg, top: box.top - origin }]
      })
      for (const { svg, top } of visible) {
        const node = svg.querySelector<SVGCircleElement>('circle.ws-node')
        let group = svg.querySelector(':scope > g.gl-life')
        if (!group) {
          group = document.createElementNS(SVG, 'g')
          group.setAttribute('class', 'gl-life')
          // Over the lines, under the node.
          svg.insertBefore(group, svg.querySelector(':scope > circle'))
        }

        const lines = [...svg.querySelectorAll(':scope > path[data-lc]:not([stroke-dasharray])')]
        const lights = pool(group, 'path', lines.length * STROKES.length)
        lines.forEach((line, i) => {
          const d = line.getAttribute('d') ?? ''
          const [from, to] = ends(d)
          const offset = (risen + top + from) % LAP
          const passing = offset < TAIL + MARGIN || LAP - offset < to - from + MARGIN
          STROKES.forEach((stroke, k) => {
            const light = lights[i * STROKES.length + k]!
            if (!passing) return place(light, { display: 'none' })
            light.removeAttribute('display')
            place(light, {
              d,
              fill: 'none',
              stroke: line.getAttribute('stroke')!,
              'stroke-width': stroke.width,
              // Round, for the head; where a row cuts the line, the cap falls outside its drawing.
              'stroke-linecap': 'round',
              // A dash starts at the head of the pulse and trails down the line behind it.
              'stroke-dasharray': `${stroke.length} ${LAP - stroke.length}`,
              'stroke-dashoffset': offset.toFixed(2),
              'stroke-opacity': GLOW,
            })
          })
        })

        const halo = pool(group, 'circle', node ? 1 : 0)[0]
        if (!node || !halo) continue
        const cy = Number(node.getAttribute('cy'))
        const r = Number(node.getAttribute('r'))
        const y = top + cy
        const past = (y + risen) % LAP
        const flare = Math.exp(-((Math.min(past, LAP - past) / NEAR) ** 2))
        const lit = node === held ? flare + (1 - flare) * hurry : flare
        const head = node.hasAttribute('data-head')
        const own = head ? 0.18 + 0.18 * breath : 0
        place(halo, {
          cx: node.getAttribute('cx')!,
          cy,
          r: (r + 2 + 3 * Math.max(lit, head ? breath : 0)).toFixed(2),
          // A hollow (merge) commit has its colour on its ring.
          fill: node.getAttribute(node.getAttribute('stroke') === 'none' ? 'fill' : 'stroke')!,
          'fill-opacity': Math.max(0.45 * lit, own).toFixed(3),
        })
      }
    }

    return ambientLoop(draw, rest, () => 30)
  }, [list])
}
