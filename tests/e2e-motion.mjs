// Motion of the working tree and the way into the history: each scene is watched frame by frame, once with normal
// motion and once with prefers-reduced-motion. A static screenshot is no evidence for motion.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

/** Records, on every frame until `ms` have passed, how far the elements matching `selector` are moved and how opaque. */
const WATCH = `window.watchMotion = (selector, ms) => {
  const frames = []
  const end = performance.now() + ms
  return new Promise((done) => {
    const look = () => {
      for (const el of document.querySelectorAll(selector)) {
        const style = getComputedStyle(el)
        const { m41: x, m42: y } = new DOMMatrixReadOnly(style.transform)
        const { top, bottom, right } = el.getBoundingClientRect()
        frames.push({ x: Math.round(x), y: Math.round(y), opacity: Number(style.opacity), top: Math.round(top), bottom: Math.round(bottom), right })
      }
      performance.now() < end ? requestAnimationFrame(look) : done(frames)
    }
    requestAnimationFrame(look)
  })
}`
const partWay = (frames, key) => new Set(frames.map((f) => f[key]).filter((v) => (key === 'opacity' ? v > 0.02 && v < 0.98 : v !== 0))).size

for (const reduced of [false, true]) {
  await withApp(
    reduced ? 'motion-reduced' : 'motion',
    ({ commit, put }) => {
      commit('first', { 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'd.txt': 'd\n' })
      put('a.txt', 'a changed '.repeat(30) + 'last column\n')
      for (const name of ['b', 'c', 'd']) put(name + '.txt', name + ' changed\n')
    },
    async ({ page, git }) => {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
      await page.evaluate(WATCH)
      const change = (file) => page.locator('.ws-change:not([data-ghost])', { hasText: file }).first()
      const watch = (selector, ms = 1500) => page.evaluate(([s, t]) => window.watchMotion(s, t), [selector, ms])
      const check = (frames, key, what) => {
        assert.ok(frames.length, what + '：没有看到元素')
        if (reduced) assert.equal(partWay(frames, key), 0, what + '：减少动态效果时不应移动')
        else assert.ok(partWay(frames, key) >= 3, `${what}：应有中间帧，实际 ${partWay(frames, key)}`)
      }
      await change('b.txt').waitFor()

      // Track both the list entrance and the highlight. A second slide on the row can leave them a full row apart.
      const group = page.locator('.side-scroll > .group-wrap > .group')
      const heading = group.locator(':scope > summary')
      const highlight = page.locator('.tree-indicator')
      const row = page.locator('.repo-row .tree.chosen')
      const opacity = () => highlight.evaluate((el) => getComputedStyle(el).opacity)
      await until(async () => (await opacity()) === '1', '当前仓库高亮')
      await heading.click()
      await until(() => highlight.evaluate((el) => !el.hasAttribute('data-visible') && !el.checkVisibility()), '折叠仓库后高亮消失')
      assert.equal(await group.evaluate((el) => el.open), false)
      await group.evaluate((el) => {
        const list = el.querySelector('[data-list]')
        const chosen = el.querySelector('.repo-row .tree.chosen')
        const indicator = document.querySelector('.tree-indicator')
        window.entryFrames = []
        const sample = () => {
          const y = new DOMMatrixReadOnly(getComputedStyle(list).transform).m42
          const gap = Math.abs(chosen.getBoundingClientRect().top - indicator.getBoundingClientRect().top)
          window.entryFrames.push({ y, gap })
          if (el.getAnimations({ subtree: true }).length) requestAnimationFrame(sample)
        }
        el.addEventListener('toggle', () => requestAnimationFrame(sample), { once: true })
      })
      await heading.press('Enter')
      await row.waitFor()
      await until(async () => (await opacity()) === '1', '展开仓库后恢复高亮')
      await group.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
      const entry = await page.evaluate(() => window.entryFrames)
      check(entry, 'y', '仓库列表入场')
      assert.ok(entry.every(({ gap }) => gap < 1), '入场时高亮与仓库行错位：' + Math.max(...entry.map(({ gap }) => gap)))
      // The indicator uses integer layout offsets, while client rectangles include fractional pixels.
      const bounds = (item) => item.evaluate((el) => {
        const { x, y } = el.getBoundingClientRect()
        return [Math.round(x), Math.round(y), el.offsetWidth, el.offsetHeight]
      })
      assert.deepEqual(await bounds(highlight), await bounds(row), '展开仓库后高亮应回到选中行')

      // Leaving the flex layout must not send the sidebar up into the toolbar or down over the status bar.
      const toggle = page.getByRole('button', { name: /切换侧栏/ })
      const nav = page.locator('.nav')
      const panel = await nav.boundingBox()
      await toggle.hover()
      await page.locator('.ui-tip', { hasText: '切换侧栏' }).waitFor()
      const pinned = ['.ws-sheet .ws-diff > .ws-bar > button:last-child', '.ws-form-go .ws-split', '.ws-hunk-head code']
      for (const closing of [true, false]) {
        const sliding = watch('.nav', 600)
        const controls = pinned.map((selector) => watch(selector, 600))
        if (closing) await toggle.click()
        else await toggle.press('Enter')
        await nav.waitFor({ state: closing ? 'hidden' : 'visible' })
        const path = await sliding
        check(path, 'x', closing ? '收起侧栏' : '展开侧栏')
        assert.ok(path.every((f) => f.top === Math.round(panel.y) && f.bottom === Math.round(panel.y + panel.height)), '侧栏上下边界应保持不变')
        for (const samples of await Promise.all(controls)) {
          const edges = samples.map((f) => f.right)
          assert.ok(edges.length && Math.max(...edges) - Math.min(...edges) < 1, '侧栏开合时差异工具、区块行号和提交按钮应靠右固定')
        }
      }

      // At the rightmost scroll position the last column must stay put as more of the line is revealed.
      const diff = page.locator('.ws-sheet .ws-code')
      await diff.evaluate((el) => { el.scrollLeft = el.scrollWidth })
      const scroll = await diff.evaluate((el) => el.scrollLeft)
      assert.ok(scroll > panel.width)
      const columns = watch('.ws-sheet .ws-add code', 600)
      await page.keyboard.press('Control+b')
      await nav.waitFor({ state: 'hidden' })
      const ends = (await columns).map((f) => f.right)
      assert.ok(ends.length && Math.max(...ends) - Math.min(...ends) < 1, '展开差异区时长行末尾不应跳动')
      assert.ok(await diff.evaluate((el) => !el.hasAttribute('data-fold-width') && el.scrollLeft > 0 && Math.abs(el.scrollLeft + el.clientWidth - el.scrollWidth) < 1))
      await page.keyboard.press('Control+b')
      await nav.waitFor()
      await until(() => nav.evaluate((el) => !el.getAnimations().length), '展开侧栏动画结束')

      // ---- staging: the row travels to the other group, and the rows it leaves close up ------------------------------
      let frames = watch('.ws-change[data-flip="b.txt"]')
      await change('b.txt').locator('.ws-main').focus()
      await page.keyboard.press('Space')
      await until(() => git('diff', '--cached', '--name-only') === 'b.txt', 'b.txt 已暂存')
      frames = await frames
      check(frames, 'y', '暂存的文件行')
      if (!reduced) {
        // It starts where it was and only ever comes closer: no overshoot.
        const away = frames.filter((f) => f.y).map((f) => Math.abs(f.y))
        assert.ok(away.every((v, i) => !i || v <= away[i - 1]), '位移应单调减小：' + away.join(' '))
      }

      // ---- several in a row: a new move replaces the running one -----------------------------------------------------
      for (const name of ['a.txt', 'c.txt']) {
        await change(name).locator('.ws-main').focus()
        await page.keyboard.press('Space')
        await until(() => git('diff', '--cached', '--name-only').includes(name), name + ' 已暂存')
      }
      await until(() => page.evaluate(() => !document.querySelector('.ws-scroll').getAnimations({ subtree: true }).length), '动画结束')

      // ---- committing: the staged rows fade where they were, and leave nothing behind --------------------------------
      frames = watch('[data-ghost]')
      await page.getByRole('textbox', { name: /摘要/ }).first().fill('second')
      await page.keyboard.press('Control+Enter')
      await until(() => git('log', '-1', '--format=%s') === 'second', '已提交')
      frames = await frames
      if (reduced) assert.equal(frames.length, 0)
      else check(frames, 'opacity', '提交后离开的文件行')
      assert.equal(await page.locator('[data-ghost]').count(), 0)

      // ---- the history, opened for the first time, shows the new commit coming in --------------------------------------
      frames = watch('.ws-commit.hx-enter')
      await page.keyboard.press('Control+2')
      frames = await frames
      assert.ok(frames.length, '新提交应短暂高亮')
      if (reduced) assert.equal(partWay(frames, 'y'), 0)
      else check(frames, 'y', '新提交的行')
      await until(async () => !(await page.locator('.ws-commit.hx-enter').count()), '高亮结束')
      // Opening it again announces nothing.
      await page.keyboard.press('Control+1')
      await page.waitForTimeout(250)
      frames = watch('.ws-commit.hx-enter', 700)
      await page.keyboard.press('Control+2')
      assert.equal((await frames).length, 0, '再次打开历史不应重复高亮')

      // ---- switching views: the one coming in slides from the side it stands on, and nothing is left shifted ----------
      for (const [key, side, name] of [['1', -1, '回到工作区'], ['2', 1, '打开历史']]) {
        const sliding = page.evaluate(() => new Promise((done) => {
          const offsets = []
          const end = performance.now() + 600
          const look = () => {
            const layer = document.querySelector('.ws-root > .stage > .stage-layer[data-open]:not([data-pending])')
            offsets.push(parseFloat(getComputedStyle(layer).translate) || 0)
            if (performance.now() < end) requestAnimationFrame(look)
            else done(offsets)
          }
          requestAnimationFrame(look)
        }))
        await page.keyboard.press('Control+' + key)
        const offsets = await sliding
        const moved = offsets.filter((x) => Math.abs(x) > 0.5)
        if (reduced) assert.equal(moved.length, 0, name + '：减少动态效果时不应位移')
        else assert.ok(moved.length > 2 && moved.every((x) => Math.sign(x) === side), name + '：应从所在一侧滑入 ' + offsets.join(' '))
        assert.equal(offsets.at(-1), 0, name + '：结束后应回到原位')
      }
    },
  )
}
