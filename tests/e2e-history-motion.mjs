// Motion check of the history: every scene is played twice, with normal
// motion and with prefers-reduced-motion: reduce (Playwright emulateMedia), and sampled frame by frame with
// requestAnimationFrame. A static screenshot is no evidence for motion, so the script reads, on every frame, the computed
// transform / opacity / background / stroke-width of the elements inside a root, and the running animations
// (document.getAnimations()) whose target lies inside it.
//
//   normal mode:   there must be intermediate frames (an element passes through at least three distinct values, or a
//                  transform / opacity animation is observed part-way on at least two frames);
//   reduced mode:  there must be none (at most two distinct values: before and after), except what the plan allows:
//                  "only the highlight" for a new commit and "only fade in" for the hover card.
//
// For a human look, each mode records the window to .test-output/motion/video-<mode>/ and each scene writes its frame
// log to .test-output/motion/<mode>-<scene>.json. A scene that fails is reported and the others still run.
import { partsOf } from './part.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  createSandbox, buildScenario, launchApp, closeApp, failureShot, repoRoot,
  rowByHash, contextClick, closeMenu, submitPrompt, confirmMain, isConfirm, openHistory,
} from './fixtures/big-repo.mjs'

// PART picks a group of scenes and MODE one motion setting; each such run keeps its output in a folder of its own.
const GROUPS = {
  selection: ['select-indicator', 'detail-switch', 'filter-flip', 'display-control'],
  list: ['multi-select-pop', 'hover-card', 'branch-line-highlight', 'collapsed-expand'],
  // The rewrites start from the history with the new commit on top.
  rewrite: ['new-commit', 'panel-slide', 'drag-reorder', 'prediction-stagger', 'fixup-fold', 'drop-slide-out', 'undo-replay'],
}
const part = partsOf(...Object.keys(GROUPS))
const modes = process.env.MODE ? [process.env.MODE] : ['normal', 'reduced']
const motionDir = join(repoRoot, '.test-output', 'motion', [process.env.PART, process.env.MODE].filter(Boolean).join('-'))
rmSync(motionDir, { recursive: true, force: true })
mkdirSync(motionDir, { recursive: true })
const sb = createSandbox('nova-hist-motion-')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []

// ---- the in-page sampler --------------------------------------------------------------------------------------------------
const SAMPLER = `(() => {
  if (window.__motion) return
  const norm = (v) => (v === 'none' || v === 'matrix(1, 0, 0, 1, 0, 0)' ? 'none' : v)
  window.__motion = {
    start(roots, ms) {
      return new Promise((resolve) => {
        const t0 = performance.now()
        const seen = new Map()
        const anims = new Map()
        let frames = 0
        const rootsNow = () => {
          const out = []
          for (const sel of roots) {
            if (sel === 'LIST') {
              const s = document.querySelector('[data-testid="history-row"]')?.closest('.ws-scroll')
              if (s) out.push(s)
            } else out.push(...document.querySelectorAll(sel))
          }
          return out
        }
        const step = (now) => {
          const t = Math.round(now - t0)
          frames++
          const rs = rootsNow()
          let n = 0
          for (const r of rs) {
            for (const el of [r, ...r.querySelectorAll('*')]) {
              if (n++ > 900) break
              const cs = getComputedStyle(el)
              const tr = norm(cs.transform), op = cs.opacity, bg = cs.backgroundColor, sw = cs.strokeWidth
              let rec = seen.get(el)
              if (!rec) {
                rec = { tag: el.tagName.toLowerCase(), cls: String(el.getAttribute('class') || (el.parentElement?.closest('.skeleton') ? 'hx-skeleton-row' : '')).slice(0, 60),
                  testid: el.getAttribute('data-testid') || '', first: t, vis: null,
                  tr: new Set(), op: new Set(), bg: new Set(), sw: new Set(), trace: [], last: '' }
                seen.set(el, rec)
              }
              rec.tr.add(tr); rec.op.add(op); rec.bg.add(bg); rec.sw.add(sw)
              if (rec.vis === null && Number(op) > 0.05) rec.vis = t
              const key = tr + '|' + op + '|' + bg + '|' + sw
              if (key !== rec.last) {
                rec.last = key
                if (rec.trace.length < 40) rec.trace.push({ t, transform: tr, opacity: op, background: bg, strokeWidth: sw })
              }
            }
          }
          for (const a of document.getAnimations()) {
            const target = a.effect && a.effect.target
            if (!target || !rs.some((r) => r.contains(target))) continue
            let rec = anims.get(a)
            if (!rec) {
              let props = []
              try { props = [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)) } catch { /* ignore */ }
              if (a.transitionProperty) props.push(a.transitionProperty)
              rec = { name: a.animationName || a.transitionProperty || 'waapi', props, mid: 0, seen: 0, first: t, duration: 0, busy: !!target.closest('.skeleton, .hx-skeleton, .spinner') }
              anims.set(a, rec)
            }
            rec.seen++
            const timing = a.effect.getComputedTiming()
            rec.duration = Number(timing.duration) || 0
            if (timing.progress !== null && timing.progress > 0 && timing.progress < 1) rec.mid++
          }
          if (now - t0 < ms) return requestAnimationFrame(step)
          resolve({
            frames, ms,
            elements: [...seen.values()]
              .map((r) => ({ tag: r.tag, cls: r.cls, testid: r.testid, first: r.first, vis: r.vis, nTr: r.tr.size, nOp: r.op.size, nBg: r.bg.size, nSw: r.sw.size, trace: r.trace }))
              .filter((r) => r.nTr > 1 || r.nOp > 1 || r.nBg > 1 || r.nSw > 1),
            animations: [...anims.values()],
          })
        }
        requestAnimationFrame(step)
      })
    },
  }
})()`

/** Plays `trigger` while sampling `roots`; returns the frame log. */
async function sample(page, roots, ms, trigger) {
  await page.evaluate(SAMPLER)
  const running = page.evaluate(([r, t]) => window.__motion.start(r, t), [roots, ms])
  await sleep(150) // a few quiet frames first
  await trigger()
  return running
}

const MOVE = /transform|translate|scale|rotate/

/** What a frame log shows: which elements and animations moved, faded or changed colour mid-way. */
/** Busy indicators keep running in both modes (ui/Skeleton): they say work goes on, they are not decoration. */
const BUSY_CLASS = /(^|\s)(spinner|hx-skeleton(-row)?)(\s|$)/
const BUSY_ANIMATION = /^(spin|breathe)$/

function summarize(full) {
  const log = {
    ...full,
    elements: full.elements.filter((e) => !BUSY_CLASS.test(e.cls)),
    // The fade a loading placeholder arrives with is part of it; it shows only when a read takes long.
    animations: full.animations.filter((a) => !BUSY_ANIMATION.test(a.name) && !a.busy),
  }
  const moved = log.elements.filter((e) => e.nTr >= 3)
  const faded = log.elements.filter((e) => e.nOp >= 3)
  const tinted = log.elements.filter((e) => e.nBg >= 3)
  const stroked = log.elements.filter((e) => e.nSw >= 3)
  const animMove = log.animations.filter((a) => a.props.some((p) => MOVE.test(p)) && a.mid >= 2)
  const animFade = log.animations.filter((a) => a.props.includes('opacity') && a.mid >= 2)
  return {
    frames: log.frames,
    movedElements: moved.length,
    fadedElements: faded.length,
    tintedElements: tinted.length,
    strokedElements: stroked.length,
    movingAnimations: animMove.length,
    fadingAnimations: animFade.length,
    intermediate: moved.length + faded.length + stroked.length + animMove.length + animFade.length,
  }
}

/**
 * Judges a log against the scene's rule.
 * `allow` lists what the reduced mode may still show: 'fade' (opacity only), 'tint' (background highlight).
 */
function judge(mode, scene, log) {
  const s = summarize(log)
  assert.ok(s.frames >= 5, `采样帧太少（${s.frames}），页面可能卡住`)
  if (mode === 'normal') {
    const extra = scene.kind === 'highlight' ? s.tintedElements : 0
    assert.ok(s.intermediate + extra > 0, `正常模式应有中间帧，实际没有：${JSON.stringify(s)}`)
    return s
  }
  assert.equal(s.movedElements + s.movingAnimations, 0, `减少动态效果下不应有位移的中间帧：${JSON.stringify(s)}`)
  assert.equal(s.strokedElements, 0, `减少动态效果下线宽不应过渡：${JSON.stringify(s)}`)
  if (!(scene.allow ?? []).includes('fade'))
    assert.equal(s.fadedElements + s.fadingAnimations, 0, `减少动态效果下不应有透明度的中间帧：${JSON.stringify(s)}`)
  if (!(scene.allow ?? []).includes('tint'))
    assert.equal(s.tintedElements, 0, `减少动态效果下不应有渐变的背景：${JSON.stringify(s)}`)
  return s
}

// ---- UI helpers ------------------------------------------------------------------------------------------------------------
const rowOf = (page, subject) =>
  page.getByTestId('history-row').filter({ has: page.getByText(subject, { exact: true }) }).first()
const confirmButton = (page) => page.getByRole('dialog', { name: '请确认' }).getByRole('button', { name: '确认', exact: true })
async function setAction(page, panel, subject, action) {
  const select = panel.getByTestId('rebase-row').filter({ hasText: subject }).first().getByTestId('rebase-action')
  const tag = await select.evaluate((el) => el.tagName.toLowerCase())
  if (tag === 'select') {
    const options = await select.locator('option').evaluateAll((l) => l.map((o) => [o.value, o.textContent.trim()]))
    const at = options.find(([value, label]) => value === action || label.toLowerCase().startsWith(action))
    if (!at) throw new Error(`动作 ${action} 不在选项里：${JSON.stringify(options)}`)
    await select.selectOption(at[0])
  } else {
    await select.click()
    await page.locator(`[role=option][data-value="${action}"]`).click()
  }
}
/** Opens the display menu and returns the control in it that `pattern` names. */
async function displayControl(page, pattern) {
  await page.getByTestId('history-display').click()
  // A checkbox is named by its label (it has no text of its own); the other kinds carry the text.
  const control = page.getByRole('checkbox', { name: pattern }).or(page.getByRole('switch', { name: pattern }))
    .or(page.getByRole('menuitemcheckbox').or(page.getByRole('menuitem')).or(page.getByRole('button')).filter({ hasText: pattern }))
  // The popover opens on the next frame.
  await control.first().waitFor({ timeout: 3000 }).catch(() => {})
  if (!(await control.count())) throw new Error(`显示控制里没有 ${pattern}`)
  return control.first()
}
async function toggleDisplay(page, pattern) {
  await (await displayControl(page, pattern)).click()
  await page.keyboard.press('Escape')
}
async function resetUi(page) {
  if (!page || page.isClosed()) return
  try {
    const ask = page.getByRole('dialog', { name: '请确认' })
    if (await ask.count()) await confirmMain(page, { accept: false, wait: 1000, optional: true })
    await closeMenu(page)
    for (let i = 0; i < 3 && (await page.getByRole('dialog').count()); i++) await page.keyboard.press('Escape')
    const box = page.getByTestId('history-search')
    if (await box.count()) await box.fill('')
    await page.mouse.move(2, 2)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    if (!(await page.getByTestId('history-row').first().isVisible().catch(() => false))) await openHistory(page)
  } catch {
    // The next scene reports what is wrong.
  }
}

// ---- the scenes -------------------------------------------------------------------------------
// prepare(): brings the UI to the point just before the motion; trigger(): the one action that starts it.
const scenes = (ctx) => {
  const { page, repo, git, h } = ctx
  let firstParent
  const panel = () => page.getByTestId('rebase-panel')
  /** Reads the repository again and waits for the `topic` label to have gone or come. */
  const reread = async (state) => {
    await page.keyboard.press('F5')
    await rowOf(page, 'topic work 2').getByText('topic', { exact: true }).waitFor({ state })
  }
  return [
    {
      name: 'select-indicator', kind: 'spring', roots: ['LIST'], ms: 1000, // 选中提交：选中条弹簧滑动 / 直接跳到
      prepare: async () => rowOf(page, 'local c').click(),
      trigger: async () => rowOf(page, 'local a').click(),
    },
    {
      name: 'detail-switch', kind: 'crossfade', roots: ['.ws-detail'], ms: 900, // 详情切换：淡出 + 上移淡入 / 不过渡
      prepare: async () => rowOf(page, 'local c').click(),
      trigger: async () => rowOf(page, 'local b').click(),
    },
    {
      name: 'filter-flip', kind: 'flip', roots: ['LIST'], ms: 1200, // 筛选：行 FLIP 移动 / 直接切换
      // Rows stay on the page through a search, so one that ends up under the pointer would also show its hover shade.
      prepare: async () => page.mouse.move(2, 2),
      trigger: async () => page.getByTestId('history-search').fill('local'),
      after: async () => page.getByTestId('history-search').fill(''),
    },
    {
      name: 'display-control', kind: 'flip', roots: ['LIST'], ms: 1200, // 显示控制变化：行 FLIP + 分支线路径过渡 / 直接切换
      // While `topic` points at the merged commits they stay listed, and the control would change no row.
      prepare: async () => {
        git('branch', '-q', '-d', 'topic')
        await reread('detached')
        // Only rows in view move. With the details under the list, the merged commits start below it.
        await rowOf(page, 'topic work 1').evaluate((el) => el.scrollIntoView({ block: 'center' }))
        // The menu is opened beforehand: getting into it takes about as long as the sampling lasts.
        firstParent = await displayControl(page, /第一父|first.?parent/i)
      },
      trigger: async () => {
        await firstParent.click()
        await page.keyboard.press('Escape')
      },
      after: async () => {
        await rowOf(page, 'topic work 1').waitFor({ state: 'detached' })
        await toggleDisplay(page, /第一父|first.?parent/i)
        git('branch', '-q', 'topic', h.topic2)
        await reread('visible')
        await rowOf(page, 'topic work 1').evaluate((el) => void (el.closest('.ws-scroll').scrollTop = 0))
      },
    },
    {
      name: 'multi-select-pop', kind: 'pop', roots: ['LIST', '[data-testid="batch-bar"]'], ms: 1000, // 多选：勾选弹入 + 批量操作条从底部弹出
      prepare: async () => rowOf(page, 'local a').focus(),
      trigger: async () => {
        await page.keyboard.press('x')
        await page.keyboard.press('j')
        await page.keyboard.press('x')
      },
      after: async () => page.keyboard.press('Escape'),
    },
    {
      name: 'hover-card', kind: 'card', allow: ['fade'], roots: ['[data-testid="hover-card"]'], ms: 1600, // 悬停卡片：缩放 + 淡入 / 只淡入
      prepare: async () => page.mouse.move(2, 2),
      trigger: async () => rowOf(page, 'local c').hover(),
      after: async () => page.mouse.move(2, 2),
    },
    {
      name: 'branch-line-highlight', kind: 'line', roots: ['LIST'], ms: 900, // 分支线高亮：线宽、不透明度过渡 / 直接切换
      prepare: async () => page.mouse.move(2, 2),
      trigger: async () => rowOf(page, 'topic work 1').hover(),
      after: async () => page.mouse.move(2, 2),
    },
    {
      name: 'collapsed-expand', kind: 'expand', roots: ['LIST'], ms: 1200, // 折叠段展开：高度过渡，展开行依次出现 / 直接展开
      prepare: async () => {
        await toggleDisplay(page, /折叠线性段/)
        await page.getByTestId('history-collapsed').first().waitFor()
      },
      trigger: async () => page.getByTestId('history-collapsed').first().click(),
      after: async () => toggleDisplay(page, /折叠线性段/),
    },
    {
      name: 'new-commit', kind: 'highlight', allow: ['fade', 'tint'], roots: ['LIST'], ms: 2000, // 新提交出现：顶部滑入 + 高亮 / 只保留高亮
      prepare: async () => rowOf(page, 'local c').click(),
      trigger: async () => {
        writeFileSync(join(repo, 'fresh.txt'), 'fresh\n')
        git('add', '-A')
        git('commit', '-q', '-m', 'motion new commit')
        await page.keyboard.press('F5')
      },
    },
    {
      name: 'panel-slide', kind: 'slide', roots: ['[data-testid="rebase-panel"]'], ms: 900, // 面板滑出：右侧滑入 240ms / 直接出现
      prepare: async () => rowByHash(page, h.u2).click(),
      trigger: async () => page.keyboard.press('i'),
    },
    {
      // The handle under the pointer shows its hover and press shades (controls keep them, styles/motion.css): 'tint'.
      name: 'drag-reorder', kind: 'drag', allow: ['tint'], roots: ['[data-testid="rebase-panel"]'], ms: 2200, // 拖拽排序：浮起 + 让位 + 回弹 / 只显示插入线
      trigger: async () => {
        const rows = panel().getByTestId('rebase-row')
        const from = await rows.filter({ hasText: 'local a edit' }).first().boundingBox()
        const to = await rows.filter({ hasText: 'local shared' }).first().boundingBox()
        await page.mouse.move(from.x + 14, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(from.x + 14, from.y + from.height / 2 - 6, { steps: 4 })
        await page.mouse.move(to.x + 14, to.y + to.height / 4, { steps: 24 })
        await sleep(300)
        await page.mouse.up()
      },
      after: async () => page.keyboard.press('Escape'),
    },
    {
      // Scenes that wait on the main process (a forecast, a rewrite) sample 4 s: the change lands some time after the click.
      name: 'prediction-stagger', kind: 'stagger', roots: ['[data-testid="prediction"]'], ms: 4000, // 冲突预测：文件间隔 30ms 依次出现 / 一次出现
      prepare: async () => {
        await page.keyboard.press('Escape')
        await rowByHash(page, h.u1).click()
        await page.keyboard.press('i')
        await panel().waitFor()
      },
      trigger: async () => setAction(page, panel(), 'local a', 'drop'),
      after: async () => page.keyboard.press('Escape'),
    },
    {
      name: 'fixup-fold', kind: 'fold', roots: ['LIST'], ms: 4000, // squash / fixup 完成：被合并行收拢进目标行 / 直接替换
      prepare: async () => {
        await page.keyboard.press('Escape')
        await contextClick(page, rowOf(page, 'local c'), /Fixup|并入/i)
        const chooser = page.getByRole('dialog').last()
        if (!(await isConfirm(page))) {
          const target = chooser.getByText('local b', { exact: true }).first()
          if (await target.count()) await target.click()
          await submitPrompt(page)
        }
        await confirmButton(page).waitFor()
      },
      trigger: async () => confirmButton(page).click(),
    },
    {
      name: 'drop-slide-out', kind: 'slide-out', roots: ['LIST'], ms: 4000, // drop：向左滑出，下方补位 / 直接移除
      prepare: async () => {
        await contextClick(page, rowOf(page, 'local a edit'), /删除提交|Drop/i)
        if (!(await isConfirm(page))) await submitPrompt(page)
        await confirmButton(page).waitFor()
      },
      trigger: async () => confirmButton(page).click(),
    },
    {
      name: 'undo-replay', kind: 'undo', roots: ['LIST'], ms: 4000, // 撤销：按相反方向回放 / 直接替换
      prepare: async () => {
        await rowOf(page, 'local shared').focus()
        await page.keyboard.press('Control+z')
        await confirmButton(page).waitFor()
      },
      trigger: async () => confirmButton(page).click(),
    },
  ]
}

/** Extra checks that go with a scene. */
function extra(mode, scene, log) {
  if (scene.kind !== 'stagger') return
  // Elements that fade in one by one: the moments they become visible should be about 30 ms apart.
  const items = log.elements.filter((e) => e.nOp >= 3 && e.vis !== null).sort((a, b) => a.vis - b.vis)
  const spread = items.length > 1 ? items[items.length - 1].vis - items[0].vis : 0
  if (mode === 'normal') {
    assert.ok(items.length >= 2, `冲突文件应各自淡入（找到 ${items.length} 个淡入元素）`)
    assert.ok(spread >= 20, `冲突文件应依次出现，相隔约 30ms；首尾相差 ${spread}ms`)
  } else {
    assert.ok(spread < 50, `减少动态效果下应一次出现；首尾相差 ${spread}ms`)
  }
}

/** The scenes of the chosen part. One that is in no group fails the run, so a new scene cannot go unplayed. */
const chosen = (all) => {
  const lost = all.filter((s) => !Object.values(GROUPS).flat().includes(s.name))
  if (lost.length) throw new Error('场景没有分组：' + lost.map((s) => s.name).join(', '))
  return all.filter((s) => Object.entries(GROUPS).some(([group, names]) => part(group) && names.includes(s.name)))
}

// ---- run a mode -------------------------------------------------------------------------------------------------------------
async function runMode(mode) {
  const reduced = mode === 'reduced'
  const video = join(motionDir, 'video-' + mode)
  const sc = buildScenario(sb, 'mo-' + mode, { fillers: 14 })
  let app, page
  try {
    ;({ app, page } = await launchApp(sb, sc.repo, { reducedMotion: reduced, video }))
    const matches = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    assert.equal(matches, reduced, '媒体查询与模式一致')
    await sleep(500)
    for (const scene of chosen(scenes({ page, ...sc }))) {
      const label = `${mode} / ${scene.name}`
      try {
        await scene.prepare?.()
        await sleep(400) // let the preparation's own motion end
        const log = await sample(page, scene.roots, scene.ms, scene.trigger)
        writeFileSync(join(motionDir, `${mode}-${scene.name}.json`), JSON.stringify({ scene: scene.name, kind: scene.kind, mode, summary: summarize(log), log }, null, 1))
        let s
        try {
          s = judge(mode, scene, log)
          extra(mode, scene, log)
        } finally {
          // Also after a failed verdict: what a scene leaves switched on would fail the ones after it.
          await sleep(300)
          await scene.after?.()
        }
        results.push({ mode, scene: scene.name, ok: true, ...s })
        console.log(`ok   ${label}  frames=${s.frames} moved=${s.movedElements + s.movingAnimations} faded=${s.fadedElements + s.fadingAnimations} tinted=${s.tintedElements}`)
      } catch (e) {
        results.push({ mode, scene: scene.name, ok: false, error: e.message })
        console.error(`FAIL ${label}\n     ${e.message.split('\n').join('\n     ')}`)
        await page.screenshot({ path: join(motionDir, `fail-${mode}-${scene.name}.png`) }).catch(() => {})
        await resetUi(page)
      }
    }
  } catch (e) {
    results.push({ mode, scene: '(setup)', ok: false, error: e.stack ?? String(e) })
    console.error(e)
    await failureShot(page, 'history-motion-' + mode)
  } finally {
    await closeApp(app)
  }
  try {
    const files = readdirSync(video)
    console.log(`录屏（${mode}）：${files.map((f) => join(video, f)).join(', ')}`)
  } catch {
    console.warn(`没有生成录屏目录 ${video}（Electron 未支持 recordVideo 时属正常）`)
  }
}

for (const mode of modes) await runMode(mode)

writeFileSync(join(motionDir, 'summary.json'), JSON.stringify(results, null, 2))
sb.cleanup()
const bad = results.filter((r) => !r.ok)
if (bad.length) {
  console.error(`\n${bad.length} 个场景未通过：\n` + bad.map((r) => ` - ${r.mode} / ${r.scene}`).join('\n'))
  process.exitCode = 1
} else console.log(`History motion OK (${results.length} 个场景/模式，逐帧采样；录屏与帧记录在 .test-output/motion/)`)
