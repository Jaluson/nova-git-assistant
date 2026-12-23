/* Glass in five layers: the picture behind it, blurred; the same picture bent along the rim; a tint; a light edge
   that is brighter where the light falls; and the contact shadow. The blurred pictures are made ahead of time and
   lined up with the window, so large panels cost no live blur. */
const LAYERS = '<i class="g-pic"></i><i class="g-rim"><i></i></i><i class="g-tint"></i><i class="g-edge"><i></i></i>'
const all = new Set()

/** Mask of the rim: a ring that follows the rounded corner and fades inwards. Stretched as a 9-slice. */
function ring(radius, width) {
  const n = 128, c = document.createElement('canvas'); c.width = c.height = n
  const x = c.getContext('2d'), img = x.createImageData(n, n), R = radius * 2, W = width * 2
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const px = Math.abs(i + .5 - n / 2) - (n / 2 - R), py = Math.abs(j + .5 - n / 2) - (n / 2 - R)
    const inside = -(Math.min(Math.max(px, py), 0) + Math.hypot(Math.max(px, 0), Math.max(py, 0)) - R)
    const k = Math.max(0, 1 - Math.max(0, inside) / W)
    img.data[(j * n + i) * 4 + 3] = 255 * k * k * (3 - 2 * k)
  }
  x.putImageData(img, 0, 0)
  return c.toDataURL()
}
document.documentElement.style.setProperty('--ring', `url(${ring(13, 13)})`)

export function glass(el) {
  if (el.querySelector(':scope > .g')) return el
  el.insertAdjacentHTML('afterbegin', `<i class="g" aria-hidden="true">${LAYERS}</i>`)
  all.add(el)
  return el
}
/** Lines the pictures up with the window. Only reads layout, then only writes. */
export function align() {
  const list = [...all].filter((el) => el.isConnected || (all.delete(el), false))
  const W = innerWidth, H = innerHeight
  const boxes = list.map((el) => {
    let x = 0, y = 0
    for (let at = el; at; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop }
    return [el, x, y, el.offsetWidth, el.offsetHeight]
  })
  for (const [el, x, y, w, h] of boxes) {
    if (!w) continue
    const s = el.firstElementChild.style
    s.setProperty('--x', -x + 'px'); s.setProperty('--y', -y + 'px')
    s.setProperty('--W', W + 'px'); s.setProperty('--H', H + 'px')
    // The rim shows what lies just outside it, squeezed inwards, as a thick edge does.
    s.setProperty('--ox', x + w / 2 + 'px'); s.setProperty('--oy', y + h / 2 + 'px')
    s.setProperty('--sx', (1 - 30 / Math.max(w, 90)).toFixed(4)); s.setProperty('--sy', (1 - 30 / Math.max(h, 90)).toFixed(4))
  }
}
/** The pictures inside `el`, which must stay put while the glass itself moves. */
export const pics = (el) => [...el.querySelectorAll('.g-pic, .g-rim > i')]

/** A soft light on the edges that trails the pointer. */
let tx = -999, ty = -999, lx = -999, ly = -999, frame = 0
export let follow = true
export const setFollow = (on) => { follow = on; document.body.toggleAttribute('data-still', !on) }
function step() {
  frame = 0
  lx += (tx - lx) * .16; ly += (ty - ly) * .16
  for (const el of lit) {
    const g = el.g; g.spot.style.transform = `translate(${(lx - g.x).toFixed(1)}px, ${(ly - g.y).toFixed(1)}px)`
  }
  if (Math.abs(tx - lx) + Math.abs(ty - ly) > .5) frame = requestAnimationFrame(step)
}
let lit = []
export function track() {
  lit = [...all].filter((el) => el.isConnected && el.offsetWidth).map((el) => {
    const r = el.getBoundingClientRect()
    return { g: { x: r.left, y: r.top, spot: el.querySelector(':scope > .g > .g-edge > i') } }
  })
}
addEventListener('pointermove', (e) => {
  if (!follow) return
  if (lx < -900) { lx = e.clientX; ly = e.clientY }
  tx = e.clientX; ty = e.clientY
  frame ||= requestAnimationFrame(step)
}, { passive: true })

/* Floating glass bends what is under its rim: a displacement map for its size. Drawn at half size, since it is
   smooth, and kept, since the same menus and windows come back. */
const maps = new Map()
function bend(w, h, r, depth) {
  const key = [w, h, r, depth].join(), had = maps.get(key)
  if (had) return had
  const W = Math.ceil(w / 2), H = Math.ceil(h / 2), c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d'), img = x.createImageData(W, H), d32 = new Uint32Array(img.data.buffer)
  d32.fill(0xff808080)
  const put = (i, j) => {
    const cx = i * 2 + 1 - w / 2, cy = j * 2 + 1 - h / 2, px = Math.abs(cx) - (w / 2 - r), py = Math.abs(cy) - (h / 2 - r)
    const out = Math.hypot(Math.max(px, 0), Math.max(py, 0)), d = r - out - Math.min(Math.max(px, py), 0)
    if (d >= depth) return
    let nx = 0, ny = 0
    if (px > 0 && py > 0) { nx = px / (out || 1); ny = py / (out || 1) } else if (px > py) nx = 1; else ny = 1
    const m = (1 - Math.max(d, 0) / depth) ** 2
    d32[j * W + i] = 0xff800000 | ((128 + 127 * ny * Math.sign(cy) * m) & 255) << 8 | ((128 + 127 * nx * Math.sign(cx) * m) & 255)
  }
  const edge = Math.ceil((r + depth) / 2)
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { if (j > edge && j < H - edge && i === edge) i = Math.max(i, W - edge); put(i, j) }
  x.putImageData(img, 0, 0)
  const url = c.toDataURL(); maps.set(key, url)
  return url
}
let serial = 0
export function lens(w, h, r = 14, depth = 13, power = 26) {
  const id = 'lens' + ++serial
  document.getElementById('lenses').insertAdjacentHTML('beforeend',
    `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${bend(w, h, r, depth)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${power}" xChannelSelector="R" yChannelSelector="G"/></filter>`)
  return id
}
export const dropLens = (id) => document.getElementById(id)?.remove()
/** Dresses a floating surface. The caller has laid it out already. */
export function float(el) {
  el.insertAdjacentHTML('afterbegin', '<i class="f" aria-hidden="true"><i class="f-tint"></i><i class="g-edge"><i></i></i><i class="f-sheen"><i></i></i></i>')
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius), depth = Math.min(13, el.offsetHeight / 3)
  const id = lens(el.offsetWidth, el.offsetHeight, r, depth, depth * 2)
  el.dataset.lens = id
  el.style.setProperty('--lens', `url(#${id})`)
  return el
}
