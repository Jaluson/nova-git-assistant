// Menus, dialogs, hints and notices: one way to appear, and one way to leave from wherever that had got to.
import { icon } from './icons.js'
import { float, dropLens, track } from './glass.js'
import { play, slow, Spring, T, EASE, calm } from './motion.js'
export const $ = (s, r = document) => r.querySelector(s)
export const $$ = (s, r = document) => [...r.querySelectorAll(s)]
export const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild }
const layer = $('#layer'), live = new WeakMap()

/* The glass itself only moves; its parts fade one by one. An opacity on the whole would switch off the live blur. */
function show(el, from, ms) {
  const opt = { duration: ms, easing: EASE }
  const fade = [{ opacity: 0 }, { opacity: 1 }]
  const list = [play(el, [{ transform: calm() ? 'none' : from }, { transform: 'none' }], opt)]
  for (const kid of el.children) list.push(play(kid, fade, kid.classList.contains('f') ? opt : { ...opt, delay: 30, duration: ms - 30 }))
  for (const p of ['::before', '::after']) list.push(play(el, fade, { ...opt, duration: ms * .7, pseudoElement: p }))
  live.set(el, list)
  const sheen = $('.f-sheen > i', el)
  if (sheen && !calm()) play(sheen, [{ transform: 'translateX(-140%) rotate(14deg)' }, { transform: 'translateX(320%) rotate(14deg)' }], { duration: 620, delay: 60, easing: 'cubic-bezier(.3,0,.3,1)' })
}
export function leave(el, ms = T.modal) {
  if (!el || el.dataset.gone) return
  el.dataset.gone = 1; el.inert = true; el.style.pointerEvents = 'none'
  const list = live.get(el) ?? []
  for (const a of list) { a.updatePlaybackRate(-(ms / T.exit) / slow(1)); if (a.playState === 'finished') a.play() }
  const done = () => { el.remove(); if (el.dataset.lens) dropLens(el.dataset.lens) }
  list.length ? Promise.allSettled(list.map((a) => a.finished)).then(done) : done()
}

/* ---- menu ---- */
let menu = null
export const closeMenu = (back = true) => {
  if (!menu) return
  const m = menu; menu = null
  m.owner?.removeAttribute('data-open'); leave(m.el, T.base + 40)
  if (back) m.focus?.focus?.({ preventScroll: true })
}
/** `at` is an element to hang from, or a point. */
export function openMenu(at, items) {
  const again = menu && at instanceof Element && menu.owner === at
  const focus = menu?.focus ?? document.activeElement
  closeMenu(false); hideTip()
  if (again) return
  const el = h(`<div class="float menu" role="menu" tabindex="-1"><i class="mark"></i>${items.map((x, i) => x ? `<button class="mi ${x.danger ? 'danger' : ''}" role="menuitem" tabindex="-1" data-i="${i}">${icon(x.icon)}<span>${x.label}</span>${x.key ? `<kbd>${x.key}</kbd>` : ''}</button>` : '<hr>').join('')}</div>`)
  layer.append(el)
  const r = at instanceof Element ? at.getBoundingClientRect() : null, w = el.offsetWidth, hh = el.offsetHeight
  const px = r ? r.left : at.x, py = r ? r.bottom + 6 : at.y
  const x = Math.min(px, innerWidth - w - 8), up = py + hh > innerHeight - 8, y = up ? Math.max(8, (r ? r.top - 6 : py) - hh) : py
  el.style.left = x + 'px'; el.style.top = y + 'px'
  el.style.setProperty('--at', `${r ? Math.min(r.left + r.width / 2 - x, w) : px - x}px ${up ? '100%' : '0'}`)
  float(el)
  menu = { el, owner: r ? at : null, focus }
  menu.owner?.setAttribute('data-open', '')
  show(el, `translateY(${up ? 6 : -6}px) scale(.96)`, T.base + 40)
  const mark = $(':scope > .mark', el), rows = $$('.mi', el); let on = -1, sp = null
  const pick = (i) => {
    if (i === on) return
    if (i < 0) { mark.style.opacity = 0; on = -1; return }
    const top = rows[i].offsetTop
    if (!sp) sp = new Spring(mark, { y: top }, (v) => ({ transform: `translateY(${v.y}px)` }))
    sp.set({ y: top }, on < 0); mark.style.opacity = 1; on = i; rows[i].focus({ preventScroll: true })
  }
  const run = (i) => { const it = items[+rows[i].dataset.i]; closeMenu(); it.run?.() }
  rows.forEach((b, i) => { b.onpointermove = () => pick(i); b.onclick = () => run(i) })
  el.onpointerleave = () => pick(-1)
  el.onkeydown = (e) => {
    const n = rows.length
    if (e.key === 'ArrowDown') pick((on + 1) % n); else if (e.key === 'ArrowUp') pick((on - 1 + n) % n)
    else if (e.key === 'Home') pick(0); else if (e.key === 'End') pick(n - 1)
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu(); else return
    e.preventDefault(); e.stopPropagation()
  }
  el.focus({ preventScroll: true }); track()
}
addEventListener('pointerdown', (e) => { if (menu && !menu.el.contains(e.target) && !menu.owner?.contains(e.target)) closeMenu(false) }, true)
addEventListener('blur', () => closeMenu(false))

/* ---- dialogs and other windows inside the window ---- */
let sheet = null
export const sheetOpen = () => !!sheet
export function closeSheet() {
  if (!sheet) return
  const s = sheet; sheet = null
  leave(s.el); if (s.veil) { s.fade.updatePlaybackRate(-(T.modal / T.exit) / slow(1)); if (s.fade.playState === 'finished') s.fade.play(); s.fade.finished.then(() => s.veil.remove(), () => {}) }
  $('#app').inert = false; s.focus?.focus?.({ preventScroll: true })
}
export function openSheet(html, { from, veil = true } = {}) {
  const focus = sheet?.focus ?? document.activeElement
  closeMenu(false); closeSheet(); hideTip()
  const el = h(html); let v = null, fade = null
  if (veil) { v = h('<div class="veil"></div>'); layer.append(v); fade = play(v, [{ opacity: 0 }, { opacity: 1 }], { duration: T.modal, easing: EASE }); v.onpointerdown = () => closeSheet(); $('#app').inert = true }
  layer.append(el)
  // It grows out of the control that asked for it.
  let dx = 0, dy = -8
  if (from) { const a = from.getBoundingClientRect(), b = el.getBoundingClientRect(); el.style.transformOrigin = `${a.left + a.width / 2 - b.left}px ${a.top + a.height / 2 - b.top}px`; dy = 0 }
  float(el); sheet = { el, veil: v, fade, focus }
  show(el, `translate(${dx}px, ${dy}px) scale(.97)`, T.modal)
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeSheet() }
    if (e.key !== 'Tab') return
    const f = $$('button:not([disabled]), input, textarea', el), i = f.indexOf(document.activeElement)
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus()
  });
  ($('[autofocus]', el) ?? $('button, input', el))?.focus({ preventScroll: true }); track()
  return el
}

/* ---- hints ---- */
let tip = null, timer = 0, warm = 0
export function hideTip() { clearTimeout(timer); if (tip) { warm = performance.now(); leave(tip, T.fast); tip = null } }
function hint(t) {
  const [text, key] = t.dataset.tip.split('|'), el = h(`<div class="float tip" role="tooltip"><span>${text}</span>${key ? `<kbd>${key}</kbd>` : ''}</div>`)
  layer.append(el); const r = t.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight, up = r.bottom + hh + 12 > innerHeight
  el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px'; el.style.top = (up ? r.top - hh - 7 : r.bottom + 7) + 'px'
  float(el); tip = el; show(el, `translateY(${up ? 3 : -3}px)`, T.fast)
}
const want = (e, now) => {
  const t = e.target.closest?.('[data-tip]')
  if (t && t === want.on) return
  want.on = t; const quick = tip || performance.now() - warm < 250
  hideTip(); if (t && !t.hasAttribute('data-open')) { if (quick || now) hint(t); else timer = setTimeout(() => want.on === t && hint(t), 400) }
}
addEventListener('pointerover', (e) => want(e)); addEventListener('pointerdown', () => hideTip(), true)
addEventListener('focusin', (e) => e.target.matches?.(':focus-visible') && want(e, true)); addEventListener('focusout', () => { want.on = null; hideTip() })

/* ---- notices ---- */
export function toast(text, act, run) {
  const box = $('#toasts'); for (const old of box.children) leave(old, T.base)
  const el = h(`<div class="float toast">${icon('check')}<span>${text}</span>${act ? `<button class="act hov tap">${act}</button>` : ''}<button class="ib sm hov tap" aria-label="关闭提示">${icon('close', 14)}</button></div>`)
  box.prepend(el); float(el); show(el, 'translateY(10px) scale(.98)', T.base + 40)
  const d = $('.dr', el); if (!calm()) play(d, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, delay: 120, easing: EASE })
  const [a, b] = act ? $$('button', el) : [null, $('button', el)]
  if (a) a.onclick = () => { leave(el, T.base); run() }
  b.onclick = () => leave(el, T.base)
  let left = setTimeout(() => leave(el, T.base), 6000)
  el.onpointerenter = () => clearTimeout(left); el.onpointerleave = () => (left = setTimeout(() => leave(el, T.base), 2500))
}
