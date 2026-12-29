// Helpers for the context menu in the e2e checks: its entries may sit in a submenu.
const panels = (page) => page.locator('.popup[role="menu"]')
const text = async (button) => (await button.innerText()).trim()

/**
 * Calls `visit(button, parent)` for each entry of the open menu, opening every submenu (`parent` is its label, '' at
 * the top). Returns true, leaving the menus as they are, as soon as a visit does.
 */
export async function walkMenu(page, visit) {
  const root = panels(page).first()
  await root.waitFor()
  for (const button of await root.getByRole('menuitem').all()) {
    // Short waits: a menu that closed under the walk should fail at once, so the caller can open it again.
    if ((await button.getAttribute('aria-haspopup', { timeout: 3000 })) !== 'menu') {
      if (await visit(button, '')) return true
      continue
    }
    const parent = await text(button)
    await button.click()
    // `all()` does not wait: a submenu not there yet would be passed over in silence.
    await panels(page).nth(1).waitFor({ timeout: 3000 })
    for (const inner of await panels(page).nth(1).getByRole('menuitem').all()) if (await visit(inner, parent)) return true
    await page.keyboard.press('Escape')
    await panels(page).nth(1).waitFor({ state: 'detached' })
  }
  return false
}

/** The open menu's entries, submenus included: each as "label" or "submenu › label". */
export async function menuEntries(page) {
  const out = []
  await walkMenu(page, async (button, parent) => {
    out.push((parent ? parent + ' › ' : '') + (await text(button)))
  })
  return out
}

/** Clicks the first entry that `matches` (a label, or a pattern), opening submenus until it is found. */
export async function pickEntry(page, matches, timeout) {
  const fits = typeof matches === 'string' ? (label) => label === matches : (label) => matches.test(label)
  const found = await walkMenu(page, async (button) => {
    if (!fits(await text(button))) return false
    await button.click({ timeout })
    return true
  })
  if (!found) throw new Error(`菜单里没有匹配 ${matches} 的项：${(await menuEntries(page)).join(' | ')}`)
}

/** Unfolds the section `name` (remotes, tags and worktrees start folded in the sidebar, unmerged commits in the history). */
export async function unfold(scope, name) {
  const heading = scope.locator('.group > summary', { hasText: name }).first()
  await heading.waitFor()
  if (!(await heading.evaluate((el) => el.parentElement.open))) await heading.click()
}

/** Puts the commit details beside the list ('right') or under it ('bottom'), from the history's display menu. */
export async function placeDetails(page, place) {
  await page.getByTestId('history-display').click()
  await page.getByTestId('history-layout-' + place).click()
}
