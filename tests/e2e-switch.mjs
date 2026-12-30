// Switching views, repositories, files and commits without a flash: every frame of a switch is looked at, and on none of
// them may the page be empty, see-through or back at a loading state for something that was already on screen. Run once
// with normal motion and once with prefers-reduced-motion; `normal` or `reduced` as the argument runs one of them, so
// that both can run at the same time.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { partsOf } from './part.mjs'
import { until, withApp } from './app.mjs'

/**
 * `watchInk(selector, ms)`: on every frame, how much text inside `selector` is on screen at full opacity (`solid`), and
 * whether a loading placeholder shows. Text that is part-way through a fade does not count: a switch that fades one view
 * out while the other fades in has frames without any solid text, which is the flash. `least` is the opacity that counts.
 */
const WATCH = `window.watchInk = (selector, ms, least = 0.95) => {
  const frames = []
  const start = performance.now()
  const opacity = (el) => {
    let value = 1
    for (let at = el; at && value > 0.01; at = at.parentElement) value *= Number(getComputedStyle(at).opacity)
    return value
  }
  const seen = (el) => el.checkVisibility({ visibilityProperty: true })
  return new Promise((done) => {
    const look = () => {
      let solid = 0
      for (const root of document.querySelectorAll(selector)) {
        if (!seen(root)) continue
        const cache = new Map()
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const el = walker.currentNode.parentElement
          const text = walker.currentNode.data.trim()
          if (!text || el.closest('.sr-only')) continue
          if (!cache.has(el)) cache.set(el, seen(el) && opacity(el) >= least)
          if (cache.get(el)) solid += text.length
        }
      }
      const loading = [...document.querySelectorAll('.skeleton, .hx-skeleton, .loading')].some((el) => seen(el) && opacity(el) > 0.05)
      // Glass panels let the other view's text through, even with the top layer at full opacity.
      const overlap = [...document.querySelectorAll('.stage')].some((stage) =>
        [...stage.querySelectorAll(':scope > .stage-layer')].filter((el) => seen(el) && opacity(el) > 0).length > 1)
      frames.push({ t: Math.round(performance.now() - start), solid, loading, overlap,
        side: document.querySelectorAll('.repo-node[data-live] .group-wrap').length, branch: !!document.querySelector('.bar .branch') })
      performance.now() - start < ms ? requestAnimationFrame(look) : done(frames)
    }
    requestAnimationFrame(look)
  })
}`

const part = partsOf('views', 'overlays', 'repos')
for (const reduced of process.argv[2] ? [process.argv[2] === 'reduced'] : [false, true]) {
  const failed = []
  /** One scene; a failure is kept, so a run lists every kind of flash there is. */
  const scene = async (name, run) => {
    try {
      await run()
      console.log(`  ok  ${name}`)
    } catch (e) {
      failed.push(name)
      console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
    }
  }
  console.log(reduced ? '减少动态效果' : '正常动效')
  await withApp(
    reduced ? 'switch-reduced' : 'switch',
    ({ base, commit, put, git }) => {
      const lines = (name, n) => Array.from({ length: n }, (_, i) => `${name} line ${i}`).join('\n') + '\n'
      for (let i = 0; i < 60; i++) commit(`work commit ${i}`, { ['f' + (i % 4) + '.txt']: lines('v' + i, 12) })
      git('branch', 'side')
      for (const i of [0, 1, 2, 3]) put(`f${i}.txt`, lines('edited' + i, 12))
      // Repositories to switch to.
      for (const name of ['other', 'third']) {
        const dir = join(base, name)
        mkdirSync(dir)
        const run = (...args) => git('-C', dir, ...args)
        run('init', '-q')
        writeFileSync(join(dir, 'o.txt'), lines(name, 12))
        run('add', '-A')
        run('commit', '-qm', name + ' first')
        writeFileSync(join(dir, 'o.txt'), lines(name + ' edited', 12))
      }
    },
    async ({ app, page, base }) => {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
      await page.evaluate(WATCH)
      const MAIN = '.desk > :not(.nav, .divider)'
      const change = (file) => page.locator('.ws-change:not([data-ghost]) .ws-main', { hasText: file }).first()
      const row = (i) => page.getByTestId('history-row').filter({ hasText: new RegExp(`work commit ${i}(?!\\d)`) }).first()
      const settle = () => page.waitForTimeout(500)
      /** The row of the open repository in the sidebar: they are all in one workspace, so they share a tab. */
      const chosen = (name) => page.locator('.sidebar .tree.chosen [data-name-of]', { hasText: new RegExp(`^${name}$`) })
      /**
       * Watches `selector` while `act` runs. No frame may have less than half the solid text of the poorer end state.
       * `reads`: Git is asked for something not seen yet. On a slow machine that may take longer than the old content
       * stands in for it; a loading placeholder is then right, but a frame with neither is still a failure.
       * `through`: the old view fades out before the new one fades in, so the text may be gone for a moment, not longer.
       */
      const smooth = async (selector, act, { reads = false, ms = 900, through = false, least = through ? 0.2 : undefined } = {}) => {
        await settle()
        const running = page.evaluate(([s, t, l]) => window.watchInk(s, t, l), [selector, ms, least])
        await page.waitForTimeout(60)
        await act()
        const frames = await running
        assert.ok(!frames.some((f) => f.overlap), '新旧视图不应在同一帧叠加显示')
        const floor = Math.min(frames[0].solid, frames.at(-1).solid) / 2
        assert.ok(floor > 0, '前后都应有内容')
        const empty = frames.filter((f) => f.solid < floor && !(reads && f.loading))
        if (through) {
          let since
          let longest = 0
          for (const f of frames) {
            since = empty.includes(f) ? (since ?? f.t) : undefined
            if (since !== undefined) longest = Math.max(longest, f.t - since)
          }
          assert.ok(longest <= 200, `内容消失了 ${longest} ms`)
        } else assert.equal(empty.length, 0, `${empty.length} 帧没有实色内容（${empty[0]?.t}–${empty.at(-1)?.t} ms，下限 ${floor}，最低 ${Math.min(...frames.map((f) => f.solid))}）`)
        if (!reads) assert.ok(!frames.some((f) => f.loading), '不应出现加载占位')
        return frames
      }
      /** Makes every matching read take `ms` longer, in the main process; returns how to stop that. */
      const slow = async (op, ms) => {
        await app.evaluate(({ ipcMain }, [op, ms]) => {
          const original = (globalThis.__git ??= ipcMain._invokeHandlers.get('git'))
          ipcMain.removeHandler('git')
          ipcMain.handle('git', async (e, id, c) => {
            if (c?.op !== op) return original(e, id, c)
            const reads = (globalThis.__reads ??= { begun: 0, open: 0 })
            reads.begun++
            reads.open++
            try {
              await new Promise((r) => setTimeout(r, typeof ms === 'number' ? ms : (ms[c.path] ?? 0)))
              return await original(e, id, c)
            } finally {
              reads.open--
            }
          })
        }, [op, ms])
        return () =>
          app.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('git')
            ipcMain.handle('git', globalThis.__git)
          })
      }

      await change('f0.txt').click()
      await page.locator('.ws-diff .ws-code').first().waitFor()

      if (part('views')) {
        // ---- the three views -------------------------------------------------------------------------------------------
        await scene('第一次打开历史', () => smooth(MAIN, () => page.locator('.bar').getByText('历史', { exact: true }).click(), { reads: true, through: true }))
        await scene('历史回到工作区', () => smooth(MAIN, () => page.keyboard.press('Control+1'), { through: true }))
        await scene('第一次打开概况', () => smooth(MAIN, () => page.keyboard.press('Control+3'), { reads: true, through: true }))
        await scene('概况到历史', () => smooth(MAIN, () => page.keyboard.press('Control+2'), { through: true }))
        await scene('再次打开概况', () => smooth(MAIN, () => page.keyboard.press('Control+3'), { through: true }))
        await scene('连续快速切换', async () => {
          await smooth(MAIN, async () => {
            for (const k of [1, 2, 3, 1, 2]) await page.keyboard.press('Control+' + k)
          }, { through: true })
          await page.getByTestId('history-row').first().waitFor()
          assert.equal(await page.locator('[data-leaving]').count(), 0)
        })
        await scene('回到历史时选中和滚动位置不变', async () => {
          await row(35).click()
          await page.getByTestId('history-row').first().evaluate((el) => (el.closest('.ws-scroll').scrollTop = 300))
          await page.keyboard.press('Control+1')
          await page.getByTestId('history-row').first().waitFor({ state: 'hidden' })
          await settle()
          await page.keyboard.press('Control+2')
          await page.getByTestId('history-row').first().waitFor()
          assert.match(await page.locator('[data-testid="history-row"][aria-pressed="true"]').innerText(), /work commit 35/)
          assert.equal(await page.getByTestId('history-row').first().evaluate((el) => el.closest('.ws-scroll').scrollTop), 300)
        })
        await scene('工作区的选中文件和草稿保留', async () => {
          await page.keyboard.press('Control+1')
          const summary = page.getByRole('textbox', { name: '提交信息', exact: true })
          await summary.fill('half written')
          await change('f1.txt').click()
          await page.keyboard.press('Control+2')
          await settle()
          await page.keyboard.press('Control+1')
          assert.equal(await summary.inputValue(), 'half written')
          await page.locator('.ws-diff:visible').getByText('edited1 line 3').first().waitFor()
          await summary.fill('')
        })

        await scene('离开视图后菜单不会在回来时重新出现', async () => {
          const open = page.locator('.popup:visible, .hx-pop-panel:visible')
          await page.getByRole('button', { name: '更多提交选项' }).click()
          await open.waitFor()
          const none = async (key) => {
            await page.keyboard.press(key)
            await settle()
            assert.equal(await open.count(), 0, key)
          }
          await none('Control+2')
          await page.getByTestId('history-display').click()
          await open.waitFor()
          await none('Control+1')
          await none('Control+2')
        })
        await scene('在历史中可以重新打开新手引导', async () => {
          await page.keyboard.press('Control+/')
          await page.getByRole('button', { name: '重新显示新手引导' }).click()
          await page.getByRole('region', { name: '新手引导' }).waitFor({ timeout: 3000 })
          await page.getByRole('button', { name: '关闭新手引导' }).click()
        })
      }

      if (part('overlays')) {
        // ---- over the workspace ----------------------------------------------------------------------------------------
        const overview = page.locator('section.overview')
        await scene('打开仓库总览', () => smooth(MAIN, () => page.keyboard.press('Control+Shift+O'), { through: true }))
        await scene('关闭仓库总览', () => smooth(MAIN, () => page.keyboard.press('Control+Shift+O'), { through: true }))
        await overview.waitFor({ state: 'detached' })
        await scene('打开和关闭分支比较', async () => {
          const open = async () => {
            await page.keyboard.press('Control+K')
            await page.keyboard.type('比较分支')
            await page.keyboard.press('Enter')
          }
          await smooth(MAIN, open, { reads: true, ms: 1400, through: true })
          await smooth(MAIN, () => page.getByRole('button', { name: '关闭比较' }).click(), { through: true })
        })

        // ---- files and commits -----------------------------------------------------------------------------------------
        await page.keyboard.press('Control+1')
        await change('f2.txt').click()
        // The next file fades in from half there (useSettle), and is never fainter than that.
        await scene('切换文件', () => smooth('.ws-diff-body', () => change('f3.txt').click(), { reads: true, least: 0.49 }))
        await scene('读得慢时仍有加载占位，且显示最后选中的文件', async () => {
          await settle()
          const restore = await slow('diff', { 'f0.txt': 900, 'f1.txt': 500 })
          const running = page.evaluate(([s, t]) => window.watchInk(s, t), ['.ws-diff-body', 1300])
          await change('f0.txt').click()
          await change('f1.txt').click()
          const frames = await running
          await restore()
          assert.ok(frames.some((f) => f.loading), '超过保留时间应出现加载占位')
          await page.locator('.ws-diff:visible').getByText('edited1 line 3').first().waitFor()
          assert.equal(await page.locator('.ws-diff:visible').getByText('edited0 line 3').count(), 0)
        })
        await scene('旧差异保留期间不能操作', async () => {
          await settle()
          const restore = await slow('diff', { 'f2.txt': 200 })
          await change('f2.txt').click()
          const held = await page.locator('.ws-diff:visible').evaluate((el) => ({
            title: el.querySelector('.ws-name').textContent,
            disabled: el.querySelector('.ws-bar').inert,
            inert: !!el.querySelector('.ws-diff-body .ws-hunk')?.closest('[inert]'),
          }))
          await restore()
          assert.deepEqual(held, { title: 'f1.txt', disabled: true, inert: true }, '保留旧差异时标题应匹配正文，工具栏与正文都不能操作')
          await page.locator('.ws-diff:visible').getByText('edited2 line 3').first().waitFor()
          await page.locator('.ws-diff:visible .ws-bar:not([inert]) .ws-name', { hasText: 'f2.txt' }).waitFor()
        })
        await page.keyboard.press('Control+2')
        await row(58).click()
        await scene('切换提交', () => smooth('.ws-detail', () => row(57).click(), { reads: true, least: 0.49 }))
        await scene('搜索历史', async () => {
          await smooth('.hx-list-scroll', () => page.getByTestId('history-search').fill('commit 5'), { reads: true, ms: 1300 })
          await smooth('.hx-list-scroll', () => page.getByTestId('history-search').fill(''), { ms: 1300 })
          assert.equal(await page.locator('.ws-commit.hx-enter').count(), 0, '清空搜索不应把旧提交当成新提交')
        })
      }

      if (part('repos')) {
        // ---- another repository ----------------------------------------------------------------------------------------
        await page.keyboard.press('Control+1')
        const openFolder = async (name) => {
          await app.evaluate(({ dialog }, path) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
          }, join(base, name))
          await page.keyboard.press('Control+O')
        }
        const toRepo = (name) => async () => {
          await page.keyboard.press('Control+K')
          await page.keyboard.type('切换仓库 ' + name)
          await page.keyboard.press('Enter')
          await chosen(name).waitFor()
        }
        await scene('打开和切换仓库', async () => {
          const opened = await smooth(MAIN, () => openFolder('other'), { ms: 1500, through: true })
          const back = await smooth(MAIN, toRepo('work'), { ms: 1500, through: true })
          const again = await smooth(MAIN, toRepo('other'), { ms: 1500, through: true })
          for (const frames of [opened, back, again]) {
            assert.ok(frames.every((f) => f.side > 0), '侧栏的分支区不应消失')
            assert.ok(frames.every((f) => f.branch), '顶栏的分支按钮不应消失')
          }
        })
        await scene('连续打开两个仓库时，停在最后一个', async () => {
          await openFolder('third')
          await chosen('third').waitFor()
          await settle()
          const restore = await slow('status', 250)
          const name = (repo) => page.locator('.repo-row .tree > button:first-child', { hasText: new RegExp(`^${repo}$`) })
          const open = () => page.locator('.sidebar .tree.chosen [data-name-of]').innerText()
          const reads = () => app.evaluate(() => ({ begun: 0, open: 0, ...globalThis.__reads }))
          const { begun } = await reads()
          await name('work').click()
          await name('other').click()
          // Every status asked for has arrived, the first repository's too: nothing is left that could switch back.
          await until(async () => {
            const now = await reads()
            return (await open()) === 'other' && now.begun > begun && now.open === 0
          }, '两次切换都已完成')
          await settle()
          await restore()
          assert.equal(await open(), 'other')
        })
        await scene('读过的仓库读得再慢也立即显示', async () => {
          const restore = await slow('status', 1200)
          await smooth(MAIN, toRepo('work'), { through: true })
          await restore()
          await change('f0.txt').waitFor()
        })
        await scene('状态读得慢的仓库仍能打开', async () => {
          // A window that was loaded again has read nothing of the repositories that are not on screen.
          await toRepo('other')()
          await page.reload()
          await chosen('other').waitFor()
          await page.evaluate(WATCH)
          await settle()
          const restore = await slow('status', 1200)
          const running = page.evaluate(([s, t]) => window.watchInk(s, t), [MAIN, 2200])
          await toRepo('work')()
          const frames = await running
          await restore()
          assert.ok(frames.some((f) => f.loading), '等待时应说明正在读取')
          await until(() => change('f0.txt').isVisible(), '工作区已显示')
        })
      }
      assert.deepEqual(failed, [], '有闪动的场景')
    },
  )
}
