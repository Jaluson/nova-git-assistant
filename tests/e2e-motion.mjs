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
        frames.push({ x: Math.round(x), y: Math.round(y), opacity: Number(style.opacity), top: Math.round(el.getBoundingClientRect().top) })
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
      for (const name of ['a', 'b', 'c', 'd']) put(name + '.txt', name + ' changed\n')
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
    },
  )
}
