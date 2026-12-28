/*
 * Glass in five layers: the picture behind it, blurred; the same picture bent along the rim; a tint; an edge that is
 * brighter where the light falls; and the shadow it throws. The blurred pictures are made ahead of time and lined up
 * with the window, so large panels cost no live blur. Only what floats (menus, dialogs) blurs what is under it.
 */

import { lite } from '@/motion/budget'
import { offsetIn } from '@/motion/flip'
import { recentCache } from '@/motion/held'
import { reducedMotion } from '@/motion/timing'

/** Every panel's glass now on the page. */
const panes = new Set<HTMLElement>()
/** The glass of what floats now on the page: its edge takes the light as well. */
const floats = new Set<HTMLElement>()

/** Lines the pictures up with the window. Reads all of the layout first, then only writes. */
export function align() {
  queued = 0
  const W = innerWidth
  const H = innerHeight
  const boxes = [...panes].map((glass) => {
    const el = glass.parentElement!
    const { left: x, top: y } = offsetIn(el)
    return { style: glass.style, x, y, w: el.offsetWidth, h: el.offsetHeight }
  })
  for (const { style, x, y, w, h } of boxes) {
    // Out of sight: it is lined up when it shows again.
    if (!w) continue
    const values = {
      '--x': `${-x}px`,
      '--y': `${-y}px`,
      '--W': `${W}px`,
      '--H': `${H}px`,
      // The rim shows what lies just outside it, squeezed inwards, as a thick edge does.
      '--ox': `${x + w / 2}px`,
      '--oy': `${y + h / 2}px`,
      '--sx': (1 - 30 / Math.max(w, 90)).toFixed(4),
      '--sy': (1 - 30 / Math.max(h, 90)).toFixed(4),
    }
    for (const [name, value] of Object.entries(values)) if (style.getPropertyValue(name) !== value) style.setProperty(name, value)
  }
}
let queued = 0
/** Lines everything up before the next frame is drawn, once however often it is asked for. */
export function alignSoon() {
  queued ||= requestAnimationFrame(align)
}
// A panel that only moves has a neighbour that changes size, so sizes are all there is to watch.
let sizes: ResizeObserver | undefined
/** Ref of a panel's glass. */
export function pane(glass: HTMLElement | null) {
  if (!glass) return
  const el = glass.parentElement!
  sizes ??= new ResizeObserver(align)
  panes.add(glass)
  sizes.observe(el)
  alignSoon()
  return () => {
    panes.delete(glass)
    sizes!.unobserve(el)
  }
}

/* ------------------------------------------------------------------ light on the edges --- */
const far = -999
let to = { x: far, y: far }
let at = { x: far, y: far }
let frame = 0
/** How far the light reaches (half of `.g-edge > i`). */
const REACH = 130
/** `on`: the light is on this panel's edge, so its spot has to be moved along or taken away. */
let lit: { box: DOMRect; spot: HTMLElement; on: boolean }[] = []
let measured = 0
function step() {
  frame = 0
  at = { x: at.x + (to.x - at.x) * 0.16, y: at.y + (to.y - at.y) * 0.16 }
  // Only panels the light reaches are drawn again.
  for (const panel of lit) {
    const { box, spot, on } = panel
    panel.on = at.x > box.left - REACH && at.x < box.right + REACH && at.y > box.top - REACH && at.y < box.bottom + REACH
    if (panel.on) spot.style.transform = `translate(${(at.x - box.left).toFixed(1)}px, ${(at.y - box.top).toFixed(1)}px)`
    else if (on) spot.style.transform = ''
  }
  if (Math.abs(to.x - at.x) + Math.abs(to.y - at.y) > 0.5) frame = requestAnimationFrame(step)
}
function follow(e: PointerEvent) {
  // Trailing the pointer is movement for its own sake: with less motion asked for, or frames being lost, the edges stay
  // as they are.
  if (reducedMotion() || lite()) return dim()
  if (at.x === far) at = { x: e.clientX, y: e.clientY }
  to = { x: e.clientX, y: e.clientY }
  // Where the panels are, looked up now and then rather than on every move.
  if (e.timeStamp - measured > 400) {
    measured = e.timeStamp
    lit = [...panes, ...floats].flatMap((glass) => {
      const box = glass.getBoundingClientRect()
      const spot = glass.querySelector<HTMLElement>('.g-edge > i')
      return box.width && spot ? [{ box, spot, on: !!spot.style.transform }] : []
    })
  }
  frame ||= requestAnimationFrame(step)
}
function dim() {
  cancelAnimationFrame(frame)
  frame = 0
  for (const { spot } of lit) spot.style.transform = ''
  lit = []
  measured = 0
  at = { x: far, y: far }
}
/** Turns on the soft light that trails the pointer along the edges; returns how to turn it off. */
export function edgeLight() {
  addEventListener('pointermove', follow, { passive: true })
  return () => {
    removeEventListener('pointermove', follow)
    dim()
  }
}
/** What does not depend on any one panel: the ring that masks the rims, and lining up again with the window's size. */
export function prepareGlass() {
  document.documentElement.style.setProperty('--ring-mask', `url(${ring(13, 13)})`)
  addEventListener('resize', alignSoon)
  return () => removeEventListener('resize', alignSoon)
}

/* ------------------------------------------------------------------ pictures drawn by script --- */
/** Mask of the rim: a ring that follows the rounded corner and fades inwards. Stretched as a 9-slice. */
function ring(radius: number, width: number) {
  const n = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = n
  const draw = canvas.getContext('2d')
  if (!draw) return ''
  const img = draw.createImageData(n, n)
  const R = radius * 2
  const W = width * 2
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const px = Math.abs(i + 0.5 - n / 2) - (n / 2 - R)
      const py = Math.abs(j + 0.5 - n / 2) - (n / 2 - R)
      const inside = -(Math.min(Math.max(px, py), 0) + Math.hypot(Math.max(px, 0), Math.max(py, 0)) - R)
      const k = Math.max(0, 1 - Math.max(0, inside) / W)
      img.data[(j * n + i) * 4 + 3] = 255 * k * k * (3 - 2 * k)
    }
  draw.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

/*
 * Floating glass bends what is under its rim: a displacement map for its size. Drawn at half size, since it is smooth,
 * and kept, since the same menus and dialogs come back.
 */
const maps = recentCache<string>(24)
/** Sizes are rounded up to this and the map stretched to fit, so hints of nearly the same width share one. */
const STEP = 8
/** The furthest the rim moves what is under it (px); any further and the lines there are seen twice. */
const MAX_BEND = 4
function bend(w: number, h: number, r: number, depth: number) {
  const key = [w, h, r, depth].join()
  const had = maps.get(key)
  if (had) {
    // Written again, so what is in use outlasts a run of hints.
    maps.set(key, had)
    return had
  }
  const W = Math.ceil(w / 2)
  const H = Math.ceil(h / 2)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const draw = canvas.getContext('2d')
  if (!draw) return ''
  const img = draw.createImageData(W, H)
  const px = new Uint32Array(img.data.buffer)
  px.fill(0xff808080)
  const put = (i: number, j: number) => {
    const cx = i * 2 + 1 - w / 2
    const cy = j * 2 + 1 - h / 2
    const x = Math.abs(cx) - (w / 2 - r)
    const y = Math.abs(cy) - (h / 2 - r)
    const out = Math.hypot(Math.max(x, 0), Math.max(y, 0))
    const d = r - out - Math.min(Math.max(x, y), 0)
    if (d >= depth) return
    const corner = x > 0 && y > 0
    const nx = corner ? x / (out || 1) : x > y ? 1 : 0
    const ny = corner ? y / (out || 1) : x > y ? 0 : 1
    const m = (1 - Math.max(d, 0) / depth) ** 2
    const byte = (n: number) => (128 + 127 * n * m) & 255
    px[j * W + i] = (0xff800000 | (byte(ny * Math.sign(cy)) << 8) | byte(nx * Math.sign(cx))) >>> 0
  }
  const edge = Math.ceil((r + depth) / 2)
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      // Between the left and the right rim nothing is bent.
      if (j > edge && j < H - edge && i === edge) i = Math.max(i, W - edge)
      put(i, j)
    }
  draw.putImageData(img, 0, 0)
  const url = canvas.toDataURL()
  maps.set(key, url)
  return url
}
const SVG = 'http://www.w3.org/2000/svg'
let serial = 0
/** The filters in use, in one hidden drawing at the end of the page. */
function shelf() {
  const had = document.getElementById('lenses')
  if (had) return had
  const svg = document.createElementNS(SVG, 'svg')
  svg.id = 'lenses'
  svg.setAttribute('aria-hidden', 'true')
  // Without a size of its own it would get that of an icon, below the end of the page, and the window could scroll.
  svg.style.cssText = 'position: fixed; top: 0; width: 0; height: 0'
  document.body.append(svg)
  return svg
}
const attrs = (el: Element, values: Record<string, string | number>) => {
  for (const [k, v] of Object.entries(values)) el.setAttribute(k, String(v))
  return el
}
/** Ref of a floating surface's glass: bends what lies under the rim of the surface, for as long as it is there. */
export function lens(glass: HTMLElement | null) {
  const el = glass?.parentElement
  if (!el) return
  floats.add(glass)
  let filter: Element | undefined
  let was = ''
  const fit = () => {
    // On its way between a control and its own size: a new filter for every frame would cost the frames it is seen in.
    if ('morphing' in el.dataset) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    // A tall, wide surface is mostly middle: its rim is not worth a filter over all of it.
    if (!w || !h || w * h > 700_000 || was === `${w},${h}`) return
    was = `${w},${h}`
    const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
    const depth = Math.min(13, h / 3)
    const next = attrs(document.createElementNS(SVG, 'filter'), {
      id: 'lens' + ++serial,
      x: 0,
      y: 0,
      width: w,
      height: h,
      filterUnits: 'userSpaceOnUse',
      'color-interpolation-filters': 'sRGB',
    })
    next.append(
      attrs(document.createElementNS(SVG, 'feImage'), { href: bend(Math.ceil(w / STEP) * STEP, Math.ceil(h / STEP) * STEP, r, depth), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'm' }),
      attrs(document.createElementNS(SVG, 'feDisplacementMap'), { in: 'SourceGraphic', in2: 'm', scale: MAX_BEND * 2, xChannelSelector: 'R', yChannelSelector: 'G' }),
    )
    shelf().append(next)
    el.style.setProperty('--lens', `url(#${next.id})`)
    filter?.remove()
    filter = next
  }
  fit()
  const observer = new ResizeObserver(fit)
  observer.observe(el)
  return () => {
    floats.delete(glass)
    observer.disconnect()
    filter?.remove()
  }
}
