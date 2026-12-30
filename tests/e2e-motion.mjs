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
        // What changes width is cut on its right while it is played: the edge that shows.
        const cut = Number(/^inset\\(\\S+ (-?[\\d.]+)px/.exec(style.clipPath)?.[1] ?? 0)
        frames.push({ x: Math.round(x), y: Math.round(y), opacity: Number(style.opacity), top: Math.round(top), bottom: Math.round(bottom), right: right - cut })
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
    async ({ app, page, git }) => {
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
      // A hover tint among them may be called off, which ends it as well.
      await group.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))))
      const entry = await page.evaluate(() => window.entryFrames)
      check(entry, 'y', '仓库列表入场')
      assert.ok(entry.every(({ gap }) => gap < 1), '入场时高亮与仓库行错位：' + Math.max(...entry.map(({ gap }) => gap)))
      // The indicator uses integer layout offsets, while client rectangles include fractional pixels.
      const bounds = (item) => item.evaluate((el) => {
        const { x, y } = el.getBoundingClientRect()
        return [Math.round(x), Math.round(y), el.offsetWidth, el.offsetHeight]
      })
      assert.deepEqual(await bounds(highlight), await bounds(row), '展开仓库后高亮应回到选中行')

      // The long line has to run past the side for what follows: wrapping, on by default, goes off.
      await page.locator('.ws-sheet').getByRole('button', { name: '差异更多操作' }).click()
      await page.getByRole('menuitem', { name: '关闭自动换行', exact: true }).click()
      await page.locator('.ws-sheet .ws-code:not([data-wrap])').waitFor()
      await page.getByRole('menu').waitFor({ state: 'detached' })

      // Leaving the flex layout must not send the sidebar up into the toolbar or down over the status bar.
      const toggle = page.getByRole('button', { name: /切换侧栏/ })
      const nav = page.locator('.nav')
      const panel = await nav.boundingBox()
      await toggle.hover()
      await page.locator('.ui-tip', { hasText: '切换侧栏' }).waitFor()
      const pinned = ['.ws-sheet .ws-diff > .ws-bar > .tray > button:last-child', '.ws-form-go .ws-split > .primary:first-child', '.ws-hunk-head code']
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

      // ---- choosing a file: one ground glides to its row, and stays on it whatever happens to the list ----------------
      const ground = page.locator('.ws-scroll .shared-indicator')
      const chosen = page.locator('.ws-change[data-current="true"]')
      const calm = () => page.evaluate(() => Promise.all(document.querySelector('.ws-scroll').getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))))
      const level = async (what) => {
        let gap
        await until(async () => {
          await calm()
          const [a, b] = [await ground.boundingBox(), await chosen.boundingBox()]
          gap = a && b && Math.max(...['x', 'y', 'width', 'height'].map((k) => Math.abs(a[k] - b[k])))
          return gap !== null && gap < 1
        }, `${what}：选中底色应与行对齐`)
      }
      await change('a.txt').locator('.ws-main').click()
      await level('选中 a.txt')
      const [from, to] = [await change('a.txt').boundingBox(), await change('d.txt').boundingBox()]
      const gliding = watch('.ws-scroll .shared-indicator', 700)
      await change('d.txt').locator('.ws-main').click()
      const between = new Set((await gliding).map((f) => f.top).filter((y) => y > from.y + 1 && y < to.y - 1)).size
      if (reduced) assert.equal(between, 0, '减少动态效果时底色应直接就位')
      else assert.ok(between >= 3, `底色应滑向新行，实际中间帧 ${between}`)
      await level('选中 d.txt')

      // What can be done with a file takes the place of its counts, for the pointer and for the keyboard.
      const shown = (selector) => change('c.txt').locator(selector).evaluate((el) => getComputedStyle(el).opacity)
      const taps = () => change('c.txt').locator('.ws-acts').evaluate((el) => getComputedStyle(el).pointerEvents)
      const swapped = async (acts, stat, what) => until(async () => (await shown('.ws-acts')) === acts && (await shown('.stat')) === stat, what)
      await page.mouse.move(0, 0)
      await swapped('0', '1', '平时只显示行数')
      assert.equal(await taps(), 'none', '看不见的按钮不应接收点击')
      await change('c.txt').hover()
      await swapped('1', '0', '悬停时按钮替换行数')
      assert.equal(await taps(), 'auto')
      await page.mouse.move(0, 0)
      await swapped('0', '1', '移开后恢复行数')
      await change('c.txt').locator('.ws-main').focus()
      // Away and back with the arrows: the row is then where the keyboard is.
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowUp')
      await swapped('1', '0', '键盘走到行上时按钮可见')

      // Folding the group takes the ground with it, and unfolding brings it back to its row.
      const fold = page.locator('.ws-groupbar .ws-main').first()
      await fold.click()
      await until(() => ground.evaluate((el) => !el.hasAttribute('data-visible')), '折叠分组后底色消失')
      await fold.click()
      await level('重新展开分组')

      // A narrower window: every ground is as wide as its row in the very frame that shows the new width.
      await page.evaluate(() => void (window.resized = new Promise((done) => {
        const seen = []
        const wide = innerWidth
        let end = performance.now() + 5000
        const gap = (a, b) => {
          const [m, r] = [a, b].map((s) => document.querySelector(s).getBoundingClientRect())
          return Math.max(Math.abs(m.left - r.left), Math.abs(m.right - r.right))
        }
        const side = document.querySelector('.side-scroll')
        // After the frame is laid out, not before: what is seen here is what was painted.
        const look = () => setTimeout(() => {
          if (innerWidth !== wide && end > performance.now() + 500) end = performance.now() + 500
          seen.push({
            width: innerWidth,
            file: gap('.ws-scroll .shared-indicator', '.ws-change[data-current="true"]'),
            repo: gap('.tree-indicator', '.repo-row .tree.chosen'),
            over: side.scrollWidth - side.clientWidth,
          })
          if (performance.now() < end) requestAnimationFrame(look)
          else done(seen)
        })
        requestAnimationFrame(look)
      })))
      const wide = await page.evaluate(() => innerWidth)
      const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
      const resize = ([w, h]) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h])
      await resize([860, 640])
      const seen = await page.evaluate(() => window.resized)
      assert.ok(seen.at(-1).width < wide - 300, '窗口应已变窄')
      for (const key of ['file', 'repo', 'over']) assert.ok(seen.every((f) => f[key] < 1.5), `变窄时 ${key} 错位：${Math.max(...seen.map((f) => f[key]))}`)
      await resize(size)
      await until(() => page.evaluate((w) => Math.abs(innerWidth - w) < 3, wide), '窗口恢复原宽')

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

      // The open file goes to the other group and back: the ground is on its row either way.
      await change('b.txt').locator('.ws-main').click()
      await level('暂存后选中 b.txt')
      for (const [title, what] of [['未暂存', '取消暂存选中的 b.txt'], ['已暂存', '再次暂存选中的 b.txt']]) {
        await change('b.txt').locator('.ws-main').focus()
        await page.keyboard.press('Space')
        await page.locator('.ws-group', { hasText: title }).locator('.ws-change:not([data-ghost])', { hasText: 'b.txt' }).waitFor()
        await level(what)
      }
      await until(() => git('diff', '--cached', '--name-only') === 'b.txt', 'b.txt 再次暂存')

      // ---- several in a row: a new move replaces the running one -----------------------------------------------------
      for (const name of ['a.txt', 'c.txt']) {
        await change(name).locator('.ws-main').focus()
        await page.keyboard.press('Space')
        await until(() => git('diff', '--cached', '--name-only').includes(name), name + ' 已暂存')
      }
      await until(() => page.evaluate(() => !document.querySelector('.ws-scroll').getAnimations({ subtree: true }).length), '动画结束')

      // ---- committing: the staged rows fade where they were, and leave nothing behind --------------------------------
      frames = watch('[data-ghost]')
      await page.getByRole('textbox', { name: '提交信息', exact: true }).fill('second')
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

      // ---- switching views: after the old one has left, the new one slides from the side it stands on -----------------
      for (const [key, side, name] of [['1', -1, '回到工作区'], ['2', 1, '打开历史']]) {
        const sliding = page.evaluate(() => new Promise((done) => {
          const offsets = []
          const end = performance.now() + 1200
          const look = () => {
            const layer = document.querySelector('.ws-root > .stage > .stage-layer[data-open]:not([data-pending])')
            offsets.push(layer ? parseFloat(getComputedStyle(layer).translate) || 0 : 0)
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
