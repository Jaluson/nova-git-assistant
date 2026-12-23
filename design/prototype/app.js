import { icon, art } from './icons.js'
import { glass, align, track, pics, setFollow } from './glass.js'
import { play, setRate, Spring, springFrames, SPRING_MS, flip, T, EASE, calm } from './motion.js'
import { repos, diffs } from './data.js'
import { $, $$, h, openMenu, openSheet, closeSheet, sheetOpen, toast, hideTip } from './surface.js'

const app = $('#app'), scene = $('#scene > i')
let tabs = ['nova', 'site', 'api'], active = 'nova', side = true, shut = new Set(), lost = []
for (const r of Object.values(repos)) Object.assign(r, { view: 'changes', sel: (r.staged[0] ?? r.files[0])?.[1], pick: r.commits[0].id, text: '', fresh: false })
const cur = () => repos[active]
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/* ---- frame ---- */
app.innerHTML = `
<header class="title"><img class="logo" src="../../build/icon.svg" alt=""><button class="ib hov tap" id="fold" aria-label="切换侧栏" data-tip="切换侧栏|Ctrl B">${icon('sidebar')}</button>
  <div class="tabs" role="tablist" aria-label="打开的仓库"><i class="slider"></i><div id="tabs" style="display:contents"></div></div>
  <button class="ib hov tap" id="add" aria-label="打开仓库" data-tip="打开仓库">${icon('plus')}</button><span class="grow"></span>
  <button class="wc" data-win="min" aria-label="最小化">${icon('minus')}</button><button class="wc" data-win="max" aria-label="最大化">${icon('square')}</button><button class="wc x" data-win="close" aria-label="关闭">${icon('close')}</button></header>
<div class="tools" data-glass="thin"><button class="btn hov tap" id="branch">${icon('branch')}<b style="font-weight:500"></b>${icon('chevron', 12)}</button>
  <div class="views" role="tablist" aria-label="视图"><i class="pill"></i><button class="view tap" role="tab" data-view="changes"><b data-t="工作区">工作区</b><span class="count"></span></button><button class="view tap" role="tab" data-view="history"><b data-t="历史">历史</b></button></div>
  <span class="grow"></span>
  <button class="btn hov tap" data-sync="fetch">${icon('fetch')}获取</button><button class="btn hov tap" data-sync="pull">${icon('pull')}拉取<span class="count"></span></button><button class="btn hov tap" data-sync="push">${icon('push')}推送<span class="count"></span></button><button class="btn hov tap" id="stash">${icon('stash')}储藏</button>
  <button class="ib hov tap" id="find" aria-label="搜索和命令" data-tip="搜索和命令|Ctrl K">${icon('search')}</button><i class="progress"><i></i></i></div>
<div class="work"><aside class="side" data-glass="thin" aria-label="侧栏"><div class="in scroll"></div></aside><main class="stage"></main></div>
<footer class="status"><div data-glass="thin" id="up"></div><div data-glass="thin"><span class="t fps" hidden></span><button class="hov tap" id="look">${icon('glass', 14)}外观调整</button></div></footer>`
const slider = new Spring($('.slider'), { x: 0 }, stretch), pill = new Spring($('.pill'), { x: 0 }, stretch), drift = new Spring(scene, { x: 0 }, (v) => ({ transform: `translateX(${v.x}px)` }))
function stretch(v, s) { return { transform: `translateX(${v.x}px) scaleX(${(1 + Math.min(.06, Math.abs(s.x ?? 0) / 25000)).toFixed(4)})` } }

function frame(jump) {
  $('#tabs').innerHTML = tabs.map((id) => { const r = repos[id], n = r.files.length + r.staged.length
    return `<div class="tab tap" role="tab" tabindex="${id === active ? 0 : -1}" data-key="${id}" data-tab="${id}" aria-selected="${id === active}"><b class="cut" data-t="${r.name}">${r.name}</b>${n ? `<i class="dot"></i>` : ''}<button class="x hov" data-shut="${id}" tabindex="-1" aria-label="关闭 ${r.name}">${icon('close', 12)}</button></div>` }).join('')
  $('.slider').style.visibility = tabs.length ? '' : 'hidden'
  if (tabs.length) slider.set({ x: tabs.indexOf(active) * 148 }, jump)
  const r = cur(), off = !r
  $('#fold').hidden = off
  $('.tools').style.visibility = $('.status > div').style.visibility = off ? 'hidden' : ''
  if (off) return
  $('#branch b').textContent = r.branch
  const n = r.files.length + r.staged.length, c = $('.view .count'); c.textContent = n; c.hidden = !n
  for (const v of $$('.view')) v.setAttribute('aria-selected', v.dataset.view === r.view)
  pill.set({ x: r.view === 'changes' ? 0 : 88 }, jump)
  for (const [k, v] of [['pull', r.behind], ['push', r.ahead]]) { const s = $(`[data-sync=${k}] .count`); s.textContent = v; s.hidden = !v }
  $('#up').innerHTML = `<i class="g"></i><span class="t">${icon('cloud', 14)}${r.up}</span><span class="t dim num">${r.ahead ? r.ahead + ' 个待推送' : r.behind ? r.behind + ' 个待拉取' : '已同步'}</span>`
  $('#up > .g').remove(); glass($('#up'))
}
function sidebar() {
  const r = cur(), box = $('.side .in'); if (!r) { box.innerHTML = ''; return }
  const group = (id, name, list, ic) => list.length ? `<button class="head hov" style="border-radius:7px;width:100%" data-key="h-${id}" data-group="${id}" aria-expanded="${!shut.has(id)}"><span class="chev">${icon('chevron', 12)}</span>${name}<span class="grow"></span><span class="num">${list.length}</span></button>${shut.has(id) ? '' : list.map((x) => `<div class="row" data-key="${id}-${x}" data-ref="${x}" data-kind="${id}" aria-current="${x === r.branch}">${icon(ic)}<span class="cut grow">${x}</span>${x === r.branch ? icon('check', 14) : ''}</div>`).join('')}` : ''
  box.innerHTML = `<button class="field tap" id="filter">${icon('search', 14)}<span class="grow">查找分支</span><kbd>Ctrl K</kbd></button>${group('local', '本地分支', r.branches, 'branch')}${group('remote', '远程', r.remotes, 'cloud')}${group('tag', '标签', r.tags, 'tag')}`
}

/* ---- working tree ---- */
const fileRow = (f, staged) => `<div class="row" role="option" data-key="${f[1]}" data-file="${f[1]}" data-staged="${staged ? 1 : ''}" aria-current="${f[1] === cur().sel}"><span class="st ${f[2]}">${f[2]}</span><span class="cut grow">${f[1]}<span class="dim" style="margin-left:7px;font-size:12px">${f[0]}</span></span><button class="box hov tap" tabindex="-1" data-move="${f[1]}" aria-label="${staged ? '取消暂存' : '暂存'} ${f[1]}" data-tip="${staged ? '取消暂存' : '暂存'}">${icon(staged ? 'minus' : 'plus', 14)}</button></div>`
const files = (r) => [['已暂存', r.staged, 1], ['更改', r.files, 0]].filter((g) => g[1].length).map(([name, list, st]) => `<div class="group" data-key="g${st}">${name}<span class="dim num" style="font-weight:500">${list.length}</span><button class="act hov tap" data-all="${st}">${st ? '全部取消' : '全部暂存'}</button></div>${list.map((f) => fileRow(f, st)).join('')}`).join('')
const paint = (s) => esc(s).replace(/(\/\/.*)$/, '<i class="c">$1</i>').replace(/('[^']*'|&#34;[^&]*&#34;)/g, '<i class="s">$1</i>').replace(/\b(export|async|function|const|await|if|return|import|from)\b/g, '<i class="k">$1</i>').replace(/\b([a-zA-Z]+)(?=\()/g, '<i class="fn">$1</i>')
function diff(name) {
  const list = diffs[name] ?? [{ t: 'hunk', s: '1' }, { t: '', s: '这个示例文件没有准备内容' }]; let a = 0, b = 0
  return `<div class="code mono">${list.map((l, i) => {
    if (l.t === 'hunk') { a = b = parseInt(l.s) || 1; return `<div class="hunk">${l.s.replace(/^\d+\s*/, '') || '开头'}<span class="grow"></span></div>` }
    const edge = (list[i - 1]?.t !== l.t ? ' first' : '') + (list[i + 1]?.t !== l.t ? ' last' : '')
    return `<div class="ln ${l.t}${l.t ? edge : ''}"><span>${l.t === 'add' ? '' : a++}</span><span>${l.t === 'del' ? '' : b++}</span><span>${l.t === 'add' ? '+' : l.t === 'del' ? '−' : ''}</span><span>${paint(l.s)}</span></div>` }).join('')}</div>`
}
const diffHead = (r) => { const f = [...r.staged, ...r.files].find((x) => x[1] === r.sel); return f ? `${icon('file')}<h2>${f[1]}</h2><span class="dim">${f[0]}</span><span class="grow"></span><span class="num" style="color:var(--green)">+${f[3]}</span><span class="num" style="color:var(--red)">−${f[4]}</span><button class="ib sm hov tap" id="filemore" aria-label="文件操作">${icon('more')}</button>` : '' }
function commitButton(r) {
  const n = r.staged.length || r.files.length
  return `${icon('commit')}${r.staged.length ? `提交 ${n} 个文件` : `全部暂存并提交 ${n} 个文件`}`
}
function changes(r) {
  if (!r.files.length && !r.staged.length) return h(`<div class="page" data-view="changes" style="grid-template:minmax(0,1fr)/minmax(0,1fr)"><section class="panel" data-glass="thick"><div class="body"><div class="empty">${art.clean}<h2>工作区是干净的</h2><p>${r.ahead ? `有 ${r.ahead} 个提交还没有推送` : `与 ${r.up} 保持一致`}</p><div class="foot"><button class="btn soft hov tap" data-go="history">${icon('history')}查看历史</button>${r.ahead ? `<button class="btn primary tap" data-sync="push">${icon('push')}推送 ${r.ahead} 个提交</button>` : ''}</div></div></div></section></div>`)
  const p = h(`<div class="page changes" data-view="changes"><section class="panel" data-glass="thick" aria-label="更改的文件"><div class="body scroll" role="listbox" tabindex="0"><div class="list"><i class="mark thickmark"></i><div class="rows">${files(r)}</div></div></div></section>
    <section class="panel" data-glass="thick" aria-label="差异"><div class="bar" id="dh">${diffHead(r)}</div><div class="body scroll" id="diff">${diff(r.sel)}</div></section>
    <section class="panel commit" data-glass="thick" aria-label="提交"><input id="msg" placeholder="提交说明" aria-label="提交说明" value="${esc(r.text)}"><textarea placeholder="补充说明（可选）" aria-label="补充说明"></textarea><div class="foot"><span class="dim">提交到 ${r.branch}</span><span class="grow"></span><button class="btn primary tap" id="commit" data-tip="${r.staged.length ? '只提交已暂存的文件' : r.files.map((f) => f[1]).join('、')}">${commitButton(r)}</button></div></section></div>`)
  return p
}
let mark = null
function placeMark(jump) {
  const m = $('.stage > .page:not([inert]) .mark'); if (!m) return
  const row = m.parentElement.querySelector('[aria-current=true]'); m.style.visibility = row ? '' : 'hidden'; if (!row) return
  if (mark?.el !== m) { mark = new Spring(m, { y: row.offsetTop }, (v) => ({ transform: `translateY(${v.y}px)` })); return }
  mark.set({ y: row.offsetTop }, jump)
}
function selectFile(name) {
  const r = cur(); if (r.sel === name) return
  r.sel = name; for (const x of $$('.page:not([inert]) [data-file]')) x.setAttribute('aria-current', x.dataset.file === name)
  placeMark(); $('#dh').innerHTML = diffHead(r); const d = $('#diff'); d.innerHTML = diff(name); d.scrollTop = 0
  play(d.firstElementChild, [{ opacity: 0 }, { opacity: 1 }], { duration: T.fast, easing: 'ease-out', fill: 'none' })
}
function move(names, staged) {
  const r = cur(), from = staged ? 'staged' : 'files', to = staged ? 'files' : 'staged'
  r[to] = [...r[to], ...r[from].filter((f) => names.includes(f[1]))]; r[from] = r[from].filter((f) => !names.includes(f[1]))
  const rows = $('.page:not([inert]) .rows'); hideTip()
  flip(rows, () => (rows.innerHTML = files(r))); placeMark()
  const b = $('#commit'); b.innerHTML = commitButton(r); b.dataset.tip = r.staged.length ? '只提交已暂存的文件' : r.files.map((f) => f[1]).join('、')
}
function commit() {
  const r = cur(); if (r.view !== 'changes' || !(r.staged.length + r.files.length)) return
  const input = $('#msg'), text = input.value.trim()
  if (!text) { input.focus(); if (!calm()) play(input, [0, -5, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 260, easing: 'ease-out', fill: 'none' }); return }
  const was = { files: r.files, staged: r.staged, commits: r.commits, topo: r.topo, ahead: r.ahead, unpushed: r.unpushed, sel: r.sel, pick: r.pick }
  const id = 'n' + Date.now(), took = r.staged.length ? r.staged : r.files; r.files = r.staged.length ? r.files : []; r.staged = []; r.text = ''; r.sel = r.files[0]?.[1]
  const [head, ...rest] = r.commits; const refs = head.refs?.filter((x) => x !== r.branch)
  r.commits = [{ id, h: Math.random().toString(16).slice(2, 9), m: text, w: '林溪', t: '刚刚', refs: [r.branch] }, { ...head, refs }, ...rest]
  r.topo = [[0, [1]], ...r.topo.map(([l, p]) => [l, p.map((x) => x + 1)])]; r.ahead++; r.unpushed++; r.pick = id; r.fresh = true
  const page = $('.stage > .page:not([inert])')
  frame(); swap(0, page)
  toast(`已提交 ${took.length} 个文件`, '撤销', () => { Object.assign(r, was, { text, fresh: false }); if (cur() === r) { frame(); swap(0) } })
}

/* ---- history ---- */
const X = (l) => 10 + l * 13, lane = (l) => `var(--lane-${l + 1})`
function graph(r) {
  let lines = '', dots = ''; const Y = (i) => i * 24 + 12
  r.topo.forEach(([l, ps], i) => { for (const p of ps) { const q = r.topo[p][0], a = X(l), b = X(q), y = Y(i), z = Y(p), hi = Math.max(l, q)
    lines += `<path pathLength="1" ${i ? '' : 'class="dr first"'} stroke="${lane(hi)}" d="M${a} ${y}${l === q ? `V${z}` : q > l ? `C${a} ${y + 15} ${b} ${y + 9} ${b} ${y + 24}V${z}` : `V${z - 24}C${a} ${z - 9} ${b} ${z - 15} ${b} ${z}`}"/>` }
  dots += `<circle ${i ? '' : 'class="head"'} cx="${X(l)}" cy="${Y(i)}" r="${i ? 3.3 : 4}" stroke="${lane(l)}" fill="${i ? '#f7faf9' : lane(l)}"/>` })
  return `<svg class="graph" width="44" height="${r.topo.length * 24}">${lines}${dots}</svg>`
}
const refs = (c) => (c.refs ?? []).map((x) => `<span class="ref ${x[0] === '~' ? 'remote' : x[0] === '#' ? 'tag' : ''}">${x.replace(/^[~#]/, '')}</span>`).join('')
const hrow = (c) => `<div class="hrow" role="option" data-key="${c.id}" data-commit="${c.id}" aria-current="${c.id === cur().pick}"><span></span><span class="msg">${refs(c)}<span class="cut">${esc(c.m)}</span></span><span class="who"><span class="av">${c.w[0]}</span>${c.w}</span><span class="dim num">${c.t}</span><span class="mono dim" style="font-size:12px;text-align:right">${c.h}</span></div>`
const rowsOf = (r) => r.commits.map(hrow).join('')
function detail(r) {
  const c = r.commits.find((x) => x.id === r.pick), i = r.commits.indexOf(c)
  return `<h1>${esc(c.m)}</h1><p>${i < r.unpushed ? '还没有推送，可以拖动调整顺序。' : '已经推送到 ' + r.up + '。'}</p><div class="meta"><span>作者</span><span style="display:flex"><span class="av">${c.w[0]}</span>${c.w}</span><span>时间</span><span>${c.t}</span><span>提交</span><span style="display:flex;align-items:center;gap:4px"><span class="mono">${c.h}</span><button class="ib sm hov tap" id="copy" aria-label="复制哈希" data-tip="复制哈希">${icon('copy', 14)}</button></span></div>`
}
const touched = (r) => { const i = r.commits.findIndex((x) => x.id === r.pick); return ['session.ts', 'README.md', 'TabStrip.tsx'][i % 3] }
function history(r) {
  return h(`<div class="page history" data-view="history"><section class="panel" data-glass="thick" aria-label="提交"><div class="bar"><h2>${r.branch}</h2><span class="dim num">${r.commits.length} 个提交</span><span class="grow"></span><span class="dim">${r.unpushed ? `前 ${r.unpushed} 个还没有推送` : '全部已推送'}</span></div><div class="body hist" role="listbox" tabindex="0"><div class="list"><i class="mark thickmark"></i><div class="rows">${rowsOf(r)}</div>${graph(r)}<i class="dropline"></i></div></div></section>
    <section class="panel" data-glass="thick" aria-label="提交详情"><div class="bar"><h2>详情</h2></div><div class="detail">${detail(r)}</div></section>
    <section class="panel" data-glass="thick" aria-label="提交的差异"><div class="bar">${icon('file')}<h2 id="hf">${touched(r)}</h2></div><div class="body scroll" id="hd">${diff(touched(r))}</div></section></div>`)
}
function selectCommit(id) {
  const r = cur(); if (r.pick === id) return
  r.pick = id; for (const x of $$('.page:not([inert]) [data-commit]')) x.setAttribute('aria-current', x.dataset.commit === id)
  placeMark(); $('.detail').innerHTML = detail(r); $('#hf').textContent = touched(r); $('#hd').innerHTML = diff(touched(r))
  for (const el of [$('.detail'), $('#hd').firstElementChild]) play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: T.fast, easing: 'ease-out', fill: 'none' })
  $(`[data-commit="${id}"]`).scrollIntoView({ block: 'nearest' })
}
/** The new commit drops into the graph and the line is drawn to its parent. */
function land(page) {
  const rows = $$('.hrow', page), g = $('.graph', page), delay = 150
  if (calm()) return
  const down = springFrames(1, (k) => ({ transform: `translateY(${-24 * k}px)` })), opt = { duration: SPRING_MS, easing: 'linear', delay, fill: 'backwards' }
  rows.slice(1).forEach((x) => play(x, down, opt))
  for (const x of $$('path:not(.first), circle:not(.head)', g)) play(x, down, opt)
  play(rows[0], [{ opacity: 0 }, { opacity: 1 }], { duration: T.base, delay: delay + 160, easing: EASE, fill: 'backwards' })
  play($('.mark', page), [{ opacity: 0 }, { opacity: 1 }], { duration: T.base, delay: delay + 160, easing: EASE, fill: 'backwards' })
  play($('.head', g), springFrames(1, (k) => ({ transform: `translateY(${-18 * k}px)`, opacity: 1 - k })), { ...opt, delay: delay + 120 })
  play($('.first', g), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, delay: delay + 260, easing: EASE, fill: 'backwards' })
}

/* ---- moving between places ---- */
function swap(dir) {
  const stage = $('.stage'), r = cur()
  for (const old of stage.children) {
    const o = +getComputedStyle(old).opacity
    if (old.inert) continue
    old.inert = true; const a = play(old, [{ opacity: o }, { opacity: 0 }], { duration: 120, easing: 'linear' }); a.finished.then(() => old.remove(), () => {})
  }
  const page = r ? (r.view === 'history' ? history(r) : changes(r)) : welcome()
  stage.append(page); $$('[data-glass]', page).forEach(glass); align(); track(); placeMark(true)
  play(page, [{ opacity: 0 }, { opacity: 1 }], { duration: T.page * .8, easing: 'ease-out', fill: 'none' })
  if (dir && !calm()) {
    const to = (k) => [{ transform: `translateX(${k}px)` }, { transform: 'none' }], o = { duration: T.page, easing: EASE, fill: 'none' }
    play(page, to(dir * 14), o); pics(page).forEach((p) => play(p, to(-dir * 14), o))
  }
  $$('.art', page).forEach(draw)
  if (r?.fresh && r.view === 'history') { r.fresh = false; land(page) }
}
function draw(a) {
  if (calm()) return
  $$('.s1, .s2, .s3', a).forEach((s, i) => play(s, springFrames(1, (k) => ({ transform: `translateY(${k * (10 + i * 6)}px)`, opacity: 1 - k })), { duration: SPRING_MS + 120, delay: 60 + i * 70, easing: 'linear', fill: 'backwards' }))
  $$('.dr', a).forEach((d, i) => play(d, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 420, delay: 260 + i * 120, easing: EASE, fill: 'backwards' }))
}
function go(view) { const r = cur(); if (!r || r.view === view) return; r.view = view; frame(); swap(view === 'history' ? 1 : -1) }
function open(id) {
  if (id === active) return
  const a = tabs.indexOf(active), had = tabs.includes(id); if (!had) tabs.push(id)
  const dir = tabs.indexOf(id) > a ? 1 : -1; active = id; lost = lost.filter((x) => x !== id)
  frame(!had && a < 0); app.dataset.none = ''; panes(); sidebar(); swap(dir); drift.set({ x: Math.max(-6, Math.min(6, (1 - tabs.indexOf(id)) * 5)) })
  $(`[data-tab="${id}"]`)?.focus({ preventScroll: true, focusVisible: false })
}
function shutTab(id) {
  const i = tabs.indexOf(id); if (i < 0) return
  const box = $('#tabs'), was = active
  if (id === active) active = tabs[i + 1] ?? tabs[i - 1] ?? null
  tabs = tabs.filter((x) => x !== id); lost.push(id)
  flip(box, () => frame()); if (was !== active) { panes(); sidebar(); swap(0) }
}
const panes = () => { const on = side && !!cur(); $('.work').dataset.side = on ? 'on' : 'off' }
function welcome() {
  return h(`<div class="page"><div class="welcome"><section class="panel" data-glass="thick">${art.welcome}<h1>打开一个仓库开始</h1><p>也可以把文件夹拖到窗口里</p><div class="acts"><button class="soft hov tap" data-open="nova">${icon('folder', 20)}<b>打开文件夹</b><span>选择本机已有的仓库</span></button><button class="soft hov tap" data-open="site">${icon('cloud', 20)}<b>克隆</b><span>从远程地址下载</span></button><button class="soft hov tap" data-open="api">${icon('plus', 20)}<b>新建</b><span>在空文件夹里开始</span></button></div></section></div></div>`)
}
/* The bar slides as one sheet over a picture that stays where it is. The page beside it rides on the same curve. */
const AWAY = -226
let folding = []
function fold() {
  if (!cur()) return
  const el = $('.side'), stage = $('.stage')
  const from = folding[0]?.playState === 'running' ? new DOMMatrixReadOnly(getComputedStyle(el).transform).m41 : side ? 0 : AWAY
  for (const a of folding) a.cancel()
  for (const g of $$('.g', stage)) g.style.right = ''
  folding = []; side = !side; panes()
  el.style.cssText = side ? '' : `visibility:visible;position:absolute;width:216px;height:${stage.offsetHeight}px`
  align(); track(); placeMark(true)
  if (calm()) { el.style.cssText = ''; return }
  const to = side ? 0 : AWAY, shift = side ? from : from - AWAY, ms = side ? T.open : T.shut
  const o = { duration: ms, easing: EASE, fill: 'none' }
  const slide = (x, y) => [{ transform: `translateX(${x}px)` }, { transform: `translateX(${y}px)` }]
  const list = [play(el, slide(from, to), o), ...pics(el).map((p) => play(p, slide(-from, -to), o)), play(stage, slide(shift, 0), o), ...pics(stage).map((p) => play(p, slide(-shift, 0), o))]
  // The far edge of the right-hand glass stays at the window's edge while its content travels.
  const edges = []
  for (const g of $$('.page:not([inert]) > .panel > .g', stage)) {
    const p = g.parentElement
    if (p.offsetLeft + p.offsetWidth < stage.offsetWidth - 4) continue
    const clip = (x) => ({ clipPath: `inset(0 ${x}px 0 0 round 13px)` })
    g.style.right = Math.min(shift, 0) + 'px'; edges.push(g)
    list.push(play(g, [clip(Math.max(shift, 0)), clip(Math.max(-shift, 0))], o))
  }
  play($('#fold .mv'), [{ transform: 'none' }, { transform: `translateX(${side ? 2 : -2}px)` }, { transform: 'none' }], o)
  folding = list
  list[0].onfinish = () => {
    if (folding !== list) return
    folding = []; el.style.cssText = ''
    for (const g of edges) g.style.right = ''
    align(); track()
  }
}

/* ---- syncing ---- */
let busy = null
function sync(kind) {
  const r = cur(); if (!r || busy) return
  const label = { fetch: '获取', pull: '拉取', push: '推送' }[kind], bar = $('.progress'), fill = $('i', bar), ic = $(`.tools [data-sync=${kind}] .mv`)
  busy = kind
  play(bar, [{ opacity: 0 }, { opacity: 1 }], { duration: T.fast })
  const arrow = calm() ? null : play(ic, [0, kind === 'push' ? -2.4 : 2.4, 0].map((y) => ({ transform: `translateY(${y}px)` })), { duration: 760, iterations: Infinity, easing: 'ease-in-out', fill: 'none' })
  const a = play(fill, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 1600, easing: 'linear' })
  a.finished.then(() => {
    play(bar, [{ opacity: 1 }, { opacity: 0 }], { duration: T.base }); busy = null
    if (arrow) arrow.effect.updateTiming({ iterations: Math.ceil((arrow.currentTime ?? 0) / 760) })
    const n = kind === 'push' ? r.ahead : r.behind
    if (kind === 'push') { r.ahead = 0; r.unpushed = 0; for (const c of r.commits) if (c.refs) c.refs = c.refs.filter((x) => x !== '~' + r.up); r.commits[0].refs = [...(r.commits[0].refs ?? []), '~' + r.up] } else if (kind === 'pull') r.behind = 0
    if (cur() === r) { frame(); if (kind === 'push') swap(0) }
    toast(kind === 'fetch' ? `已获取 ${r.up.split('/')[0]}，没有新提交` : n ? `已${label} ${n} 个提交` : `没有需要${label}的提交`)
  })
}

/* ---- dragging a commit ---- */
function drag(e, row) {
  const r = cur(), i = r.commits.findIndex((c) => c.id === row.dataset.commit), sx = e.clientX, sy = e.clientY; let lift = null, to = i, target = null, rise = null
  const line = $('.dropline'), box = $('.page:not([inert]) .list')
  const mv = (ev) => {
    if (!lift) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      const b = row.getBoundingClientRect(); hideTip()
      lift = h(`<div class="lift float" style="left:${b.left + 40}px;top:${b.top - 3}px;height:30px;display:flex;align-items:center;gap:8px;padding:0 12px;border-radius:10px;max-width:420px">${icon('commit')}<span class="cut" style="font-weight:500">${esc(r.commits[i].m)}</span></div>`)
      $('#layer').append(lift); lift.insertAdjacentHTML('afterbegin', '<i class="f"><i class="f-tint"></i></i>'); lift.home = b; lift.x = Math.min(sx - b.left - 40, 120)
      rise = play(lift, [{ scale: .98 }, { scale: 1.025 }], { duration: T.base, easing: EASE }); row.style.opacity = .35
    }
    const x = ev.clientX - sx + (sx - lift.home.left - 40 - lift.x), y = ev.clientY - sy; lift.style.transform = `translate(${x}px, ${y}px)`; lift.at = [x, y]
    target?.removeAttribute('data-drop'); target = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => n.matches?.('.row[data-kind=local]:not([aria-current=true])')) ?? null; target?.setAttribute('data-drop', '')
    const top = box.getBoundingClientRect().top, slot = Math.round((ev.clientY - top) / 24), ok = !target && i < r.unpushed && slot >= 0 && slot <= r.unpushed
    to = ok ? slot : i; line.style.opacity = ok && slot !== i && slot !== i + 1 ? 1 : 0; line.style.transform = `translateY(${slot * 24 - 1}px)`
  }
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('keydown', esc_, true)
    if (!lift) return
    line.style.opacity = 0; target?.removeAttribute('data-drop')
    const name = target?.dataset.ref, l = lift; let end = i
    if (!name && to !== i && to !== i + 1) {
      const rows = $('.page:not([inert]) .rows'), refs0 = r.commits[0].refs; end = to > i ? to - 1 : to
      flip(rows, () => { const list = r.commits.map((c) => ({ ...c })); list[0].refs = undefined; const [c] = list.splice(i, 1); list.splice(end, 0, c); list[0].refs = refs0; r.commits = list; rows.innerHTML = rowsOf(r) })
      row = $(`[data-commit="${row.dataset.commit}"]`); row.getAnimations().forEach((a) => a.cancel()); row.style.opacity = .35; placeMark(); toast('已调整提交顺序')
    }
    const b = row.getBoundingClientRect(), dx = b.left - l.home.left, dy = b.top - l.home.top
    rise?.cancel(); const done = () => { l.remove(); row.style.opacity = ''; if (name) pickDialog(row, name) }
    if (calm()) return done()
    play(l, springFrames(1, (k) => ({ transform: `translate(${dx + (l.at[0] - dx) * k}px, ${dy + (l.at[1] - dy) * k}px)`, scale: 1 + .025 * k, opacity: Math.min(1, .35 + k * 3) })), { duration: 300, easing: 'linear' }).finished.then(done, done)
  }
  const esc_ = (ev) => { if (ev.key === 'Escape' && lift) { ev.stopPropagation(); to = i; target?.removeAttribute('data-drop'); target = null; up() } }
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('keydown', esc_, true)
}
const pickDialog = (row, name) => { const c = cur().commits.find((x) => x.id === row.dataset.commit); ask(`拣选到 ${name}`, `会在 ${name} 上新建一个内容相同的提交，原来的提交不变。<br><b style="font-weight:500;color:var(--ink)">${esc(c.m)}</b>`, '拣选', () => toast(`已拣选到 ${name}`), row) }

/* ---- windows ---- */
function ask(title, text, act, run, from, field) {
  const el = openSheet(`<div class="float dlg" role="dialog" aria-modal="true" aria-label="${title}"><h2>${title}</h2><p>${text}</p>${field ? `<div class="commit" style="padding:0"><input autofocus aria-label="${field}" placeholder="${field}"></div>` : ''}<div class="foot"><button class="btn soft hov tap" data-no>取消</button><button class="btn primary tap" data-yes ${field ? '' : 'autofocus'}>${act}</button></div></div>`, { from })
  $('[data-no]', el).onclick = closeSheet; $('[data-yes]', el).onclick = () => { closeSheet(); run() }
  $('input', el)?.addEventListener('keydown', (e) => e.key === 'Enter' && $('[data-yes]', el).click())
}
function stash(from) { const r = cur(), n = r.files.length + r.staged.length; if (!n) return toast('没有需要储藏的更改'); ask('储藏更改', `${n} 个文件会收起来，工作区恢复到上次提交时的样子。`, '储藏', () => { const was = { files: r.files, staged: r.staged }; r.files = []; r.staged = []; frame(); swap(0); toast(`已储藏 ${n} 个文件`, '恢复', () => { Object.assign(r, was); frame(); swap(0) }) }, from, '说明（可选）') }
function palette() {
  const all = [['branch', '切换分支…', '当前仓库', () => branches()], ['fetch', '获取', '当前仓库', () => sync('fetch')], ['push', '推送', '当前仓库', () => sync('push')], ['stash', '储藏更改', '当前仓库', () => stash()],
    ...Object.entries(repos).map(([id, r]) => ['repo', r.name, '仓库', () => open(id)]), ['history', '查看历史', '前往', () => go('history'), 'Ctrl 2'], ['file', '查看工作区', '前往', () => go('changes'), 'Ctrl 1'], ['sidebar', '切换侧栏', '前往', fold, 'Ctrl B'], ['glass', '外观调整', '前往', look]]
  const el = openSheet(`<div class="float pal" role="dialog" aria-label="搜索和命令"><input autofocus placeholder="搜索分支、仓库和命令" aria-label="搜索"><div class="list"><i class="mark thickmark" style="height:30px;border-radius:9px"></i><div class="rows"></div></div><div class="keys"><span><kbd>↑↓</kbd>选择</span><span><kbd>Enter</kbd>执行</span><span><kbd>Esc</kbd>关闭</span></div></div>`, {})
  const input = $('input', el), rows = $('.rows', el), m = $('.mark', el); let list = [], on = 0, sp = null
  const put = (i, jump) => { on = i; const b = $$('.mi', rows)[i]; m.style.opacity = b ? 1 : 0; if (!b) return; sp ??= new Spring(m, { y: b.offsetTop }, (v) => ({ transform: `translateY(${v.y}px)` })); sp.set({ y: b.offsetTop }, jump) }
  const fill = () => { const q = input.value.trim().toLowerCase(); list = all.filter((x) => x[1].toLowerCase().includes(q)); let g = ''; rows.innerHTML = list.map((x, i) => `${x[2] !== g ? `<div class="group">${(g = x[2])}</div>` : ''}<button class="mi" tabindex="-1" data-i="${i}">${icon(x[0])}<span>${x[1]}</span>${x[4] ? `<kbd>${x[4]}</kbd>` : ''}</button>`).join('') || '<p class="dim" style="padding:14px 10px;margin:0">没有匹配的结果</p>'; put(0, true) }
  const run = (i) => { const x = list[i]; if (x) { closeSheet(); x[3]() } }
  el.style.height = 'auto'; input.oninput = fill; fill()
  // The list is filled after the glass was cut, so cut it again at its real size.
  import('./glass.js').then(({ lens, dropLens }) => { dropLens(el.dataset.lens); el.dataset.lens = lens(el.offsetWidth, el.offsetHeight); el.style.setProperty('--lens', `url(#${el.dataset.lens})`) }); el.style.minHeight = el.offsetHeight + 'px'
  input.onkeydown = (e) => { const n = list.length; if (e.key === 'ArrowDown') put((on + 1) % n); else if (e.key === 'ArrowUp') put((on - 1 + n) % n); else if (e.key === 'Enter') run(on); else return; e.preventDefault() }
  rows.onpointermove = (e) => { const b = e.target.closest('.mi'); if (b && +b.dataset.i !== on) put(+b.dataset.i) }; rows.onclick = (e) => { const b = e.target.closest('.mi'); if (b) run(+b.dataset.i) }
}
const set = JSON.parse(localStorage.look ?? '{"pic":"mountains","clear":50,"slow":false,"fps":false,"follow":true}')
function apply() {
  const root = document.documentElement.style, p = set.pic === 'desktop' ? 'mountains' : set.pic
  for (const [k, f] of [['--sharp', ''], ['--soft', '-soft'], ['--thinpic', '-thin']]) root.setProperty(k, `url(${new URL(`../../src/renderer/src/assets/bg/${p}${f}.webp`, location.href)})`)
  root.setProperty('--clear', set.clear / 100); document.body.toggleAttribute('data-desk', set.pic === 'desktop'); window.shell?.win(set.pic === 'desktop' ? 'desktop' : 'picture')
  setRate(set.slow ? .2 : 1); setFollow(set.follow); meter(set.fps); localStorage.look = JSON.stringify(set)
}
function look() {
  const sw = (k, t) => `<button class="row" role="switch" aria-checked="${set[k]}" data-set="${k}" style="padding:0 6px"><span class="grow">${t}</span><span class="on" style="color:var(--accent-2);font-weight:600">${set[k] ? '开' : '关'}</span></button>`
  const el = openSheet(`<div class="float tweak" role="dialog" aria-label="外观调整"><h3>背景</h3><div class="pics">${[['mountains', '山雾'], ['lake', '湖面'], ['leaves', '窗光'], ['desktop', '桌面']].map(([k, t]) => `<button class="tap ${k === 'desktop' ? 'desk' : ''}" data-pic="${k}" aria-label="${t}" aria-pressed="${set.pic === k}" style="${k === 'desktop' ? '' : `background-image:url(../../src/renderer/src/assets/bg/${k}-thin.webp)`}">${k === 'desktop' ? t : ''}</button>`).join('')}</div><h3>通透程度<span class="num" id="cv">${set.clear}</span></h3><input type="range" min="0" max="100" value="${set.clear}" aria-label="通透程度"><h3>动画</h3>${sw('slow', '慢放 5 倍，便于细看')}${sw('follow', '边缘高光跟随鼠标')}${sw('fps', '显示帧率')}</div>`, { veil: false, from: $('#look') })
  $('input', el).oninput = (e) => { set.clear = +e.target.value; $('#cv').textContent = set.clear; apply() }
  el.onclick = (e) => { const p = e.target.closest('[data-pic]'), s = e.target.closest('[data-set]'); if (p) { set.pic = p.dataset.pic; $$('[data-pic]', el).forEach((x) => x.setAttribute('aria-pressed', x === p)); apply() } if (s) { const k = s.dataset.set; set[k] = !set[k]; s.setAttribute('aria-checked', set[k]); $('.on', s).textContent = set[k] ? '开' : '关'; apply() } }
}
let raf = 0
function meter(on) {
  const el = $('.fps'); cancelAnimationFrame(raf); el.hidden = !on; if (!on) return
  let last = performance.now(), n = 0, worst = 0, t0 = last
  const tick = (t) => { const d = t - last; last = t; n++; worst = Math.max(worst, d); if (t - t0 > 500) { el.textContent = `${Math.round(n * 1000 / (t - t0))} 帧/秒 · 最长 ${worst.toFixed(1)} 毫秒`; n = 0; worst = 0; t0 = t } raf = requestAnimationFrame(tick) }
  raf = requestAnimationFrame(tick)
}
const branches = () => openMenu($('#branch'), [...cur().branches.map((b) => ({ icon: b === cur().branch ? 'check' : 'branch', label: b, run: () => checkout(b) })), null, { icon: 'plus', label: '新建分支…', run: () => ask('新建分支', `从 ${cur().branch} 开始。`, '新建', () => toast('已新建分支'), $('#branch'), '分支名称') }])
function checkout(b) { const r = cur(); if (b === r.branch) return; r.branch = b; frame(); sidebar(); swap(0); toast(`已切换到 ${b}`) }

/* ---- events ---- */
const fileMenu = (name) => { const r = cur(), st = r.staged.some((f) => f[1] === name); return [{ icon: st ? 'minus' : 'plus', label: st ? '取消暂存' : '暂存', key: 'Space', run: () => move([name], st) }, { icon: 'history', label: '文件历史', run: () => go('history') }, { icon: 'copy', label: '复制路径', run: () => toast('已复制路径') }, null, { icon: 'trash', label: '丢弃更改…', danger: true, run: () => ask('丢弃更改', `${name} 会恢复到上次提交时的样子。丢弃的内容可以在“丢弃的更改”中找回。`, '丢弃', () => { r.files = r.files.filter((f) => f[1] !== name); r.staged = r.staged.filter((f) => f[1] !== name); r.sel = (r.staged[0] ?? r.files[0])?.[1]; frame(); swap(0); toast('已丢弃更改') }) }] }
const commitMenu = (id) => [{ icon: 'copy', label: '复制哈希', key: 'Ctrl C', run: () => toast('已复制哈希') }, { icon: 'compare', label: '与工作区比较', run: () => toast('原型没有包含比较页') }, null, { icon: 'branch', label: '从这里新建分支…', run: () => ask('新建分支', '从所选提交开始。', '新建', () => toast('已新建分支'), null, '分支名称') }, { icon: 'pick', label: '拣选到当前分支', run: () => toast('这个提交已经在当前分支上') }, { icon: 'undo', label: '还原此提交…', run: () => pickRevert(id) }]
const pickRevert = (id) => ask('还原提交', `会新建一个提交，把“${esc(cur().commits.find((c) => c.id === id).m)}”的改动反过来，历史不会被改写。`, '还原', () => toast('已还原提交'))
document.addEventListener('click', (e) => {
  const at = (s) => e.target.closest(s); let t
  if ((t = at('[data-win]'))) window.shell?.win(t.dataset.win)
  else if ((t = at('[data-shut]'))) shutTab(t.dataset.shut)
  else if ((t = at('[data-tab]'))) open(t.dataset.tab)
  else if ((t = at('[data-open]')) && t.dataset.open) open(t.dataset.open)
  else if ((t = at('.view'))) go(t.dataset.view)
  else if ((t = at('[data-go]'))) go(t.dataset.go)
  else if ((t = at('[data-sync]'))) sync(t.dataset.sync)
  else if ((t = at('[data-move]'))) move([t.dataset.move], !!t.closest('[data-staged]').dataset.staged)
  else if ((t = at('[data-all]'))) { const st = +t.dataset.all; move(cur()[st ? 'staged' : 'files'].map((f) => f[1]), st) }
  else if ((t = at('[data-file]'))) selectFile(t.dataset.file)
  else if ((t = at('[data-group]'))) { const g = t.dataset.group; shut.has(g) ? shut.delete(g) : shut.add(g); flip($('.side .in'), sidebar); $(`[data-group=${g}]`)?.focus({ preventScroll: true }) }
  else if ((t = at('#copy'))) { t.innerHTML = icon('check', 14); if (!calm()) play($('.dr', t), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 240, easing: EASE }); setTimeout(() => t.isConnected && (t.innerHTML = icon('copy', 14)), 1400) }
  else if (at('#fold')) fold()
  else if (at('#branch')) branches()
  else if ((t = at('#add'))) openMenu(t, Object.entries(repos).map(([id, r]) => ({ icon: tabs.includes(id) ? 'check' : 'repo', label: r.name, run: () => open(id) })))
  else if (at('#find') || at('#filter')) palette()
  else if (at('#look')) look()
  else if ((t = at('#stash'))) stash(t)
  else if (at('#commit')) commit()
  else if ((t = at('#filemore'))) openMenu(t, fileMenu(cur().sel))
})
document.addEventListener('pointerdown', (e) => {
  const c = e.target.closest('[data-commit]'); if (c && e.button === 0) { selectCommit(c.dataset.commit); drag(e, c) }
  if (!e.target.closest('.tweak, #look') && $('.tweak:not([data-gone])')) closeSheet()
})
document.addEventListener('auxclick', (e) => { const t = e.target.closest('[data-tab]'); if (t && e.button === 1) shutTab(t.dataset.tab) })
document.addEventListener('dblclick', (e) => { const f = e.target.closest('[data-file]'); if (f && !e.target.closest('button')) move([f.dataset.file], !!f.dataset.staged) })
document.addEventListener('contextmenu', (e) => {
  const p = { x: e.clientX, y: e.clientY }, at = (s) => e.target.closest(s); let t; e.preventDefault()
  if ((t = at('[data-file]'))) { selectFile(t.dataset.file); openMenu(p, fileMenu(t.dataset.file)) }
  else if ((t = at('[data-commit]'))) { selectCommit(t.dataset.commit); openMenu(p, commitMenu(t.dataset.commit)) }
  else if ((t = at('[data-tab]'))) { const id = t.dataset.tab; openMenu(p, [{ icon: 'close', label: '关闭标签', key: 'Ctrl W', run: () => shutTab(id) }, { icon: 'folder', label: '在资源管理器中显示', run: () => toast('原型不会打开文件夹') }, { icon: 'terminal', label: '在终端中打开', run: () => toast('原型不会打开终端') }]) }
  else if ((t = at('[data-kind=local]'))) { const b = t.dataset.ref; openMenu(p, [{ icon: 'check', label: '切换到这个分支', run: () => checkout(b) }, { icon: 'merge', label: `合并到 ${cur().branch}…`, run: () => ask('合并分支', `把 ${b} 合并到 ${cur().branch}。`, '合并', () => toast('已合并')) }, { icon: 'copy', label: '复制名称', run: () => toast('已复制名称') }]) }
})
document.addEventListener('input', (e) => { if (e.target.id === 'msg') cur().text = e.target.value })
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase(), r = cur()
  if (e.ctrlKey) {
    if (sheetOpen() && k !== 'k') return
    if (k === 'k') sheetOpen() ? closeSheet() : palette()
    else if (k === 'b') fold(); else if (k === '1') go('changes'); else if (k === '2') go('history')
    else if (k === 'w') active ? shutTab(active) : 0; else if (k === 't' && e.shiftKey) lost.length && open(lost.pop())
    else if (k === 'tab') tabs.length > 1 && open(tabs[(tabs.indexOf(active) + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length])
    else if (k === 'enter') commit(); else return
    e.preventDefault(); return
  }
  if (e.target.matches?.('.body[role=listbox]') && r) {
    const hist = r.view === 'history', ids = hist ? r.commits.map((c) => c.id) : [...r.staged, ...r.files].map((f) => f[1]), i = ids.indexOf(hist ? r.pick : r.sel), pick = hist ? selectCommit : selectFile
    if (k === 'arrowdown') pick(ids[Math.min(i + 1, ids.length - 1)]); else if (k === 'arrowup') pick(ids[Math.max(i - 1, 0)])
    else if (k === ' ' && !hist) move([r.sel], r.staged.some((f) => f[1] === r.sel)); else return
    e.preventDefault()
  } else if (e.target.matches?.('[data-tab]')) { if (k === 'enter' || k === ' ') open(e.target.dataset.tab); else if (k === 'arrowright' || k === 'arrowleft') open(tabs[(tabs.indexOf(active) + (k === 'arrowright' ? 1 : -1) + tabs.length) % tabs.length]); else return; e.preventDefault() }
})
let still = 0
addEventListener('resize', () => { cancelAnimationFrame(still); still = requestAnimationFrame(() => { align(); track() }) })

apply()
await document.fonts.load('400 13px Inter'); await document.fonts.load('400 13px "Source Han Sans SC"', '仓')
app.hidden = false
$$('[data-glass]', app).forEach(glass); frame(true); sidebar(); swap(0); align(); track()
document.body.dataset.ready = 1
