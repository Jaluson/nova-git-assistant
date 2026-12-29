import { headline, UNTRUSTED } from '@shared/repos'
import { pour } from '@/motion/pour'
import type { Toasted } from '@/ui/Toast'
import type { useFailures } from './hooks/useFailures'

/**
 * Where a repository's failures are kept: its row in the sidebar, else the list above the tree, else the button that
 * brings the sidebar back. Undefined when none of them is on screen.
 */
function restingPlace(repo: string) {
  const shown = (el: Element | null | undefined) => {
    const box = el && !el.closest('[inert], :disabled') ? el.getBoundingClientRect() : undefined
    return box?.width ? box : undefined
  }
  // Into the row's count, or where it is about to be drawn; a repository with no row goes beside the search box.
  const dot = (row: string) => shown(document.querySelector(`.sidebar [data-trouble="${CSS.escape(row)}"]`))
  const row = repo ? shown(document.querySelector(`.sidebar [data-name-of="${CSS.escape(repo)}"]`)?.closest('.tree')) : undefined
  const own = row && dot(repo)
  const box = own ?? (row ? undefined : (dot('') ?? shown(document.querySelector('.sidebar .search'))))
  if (box) return { x: box.right - Math.min(box.width / 2, 10), y: box.top + box.height / 2 }
  if (row) return { x: row.right - 15, y: row.top + row.height / 2 }
  const toggle = shown(document.querySelector('[data-side-toggle]'))
  return toggle && { x: toggle.left + toggle.width / 2, y: toggle.top + toggle.height / 2 }
}

/** The failures still being said, as notices; one whose time is up goes to the sidebar as a drop. */
export function failureToasts(
  { failures, move }: ReturnType<typeof useFailures>,
  { untrusted, trust, showLog }: { untrusted: string; trust: (repo: string) => void; showLog: () => void },
): Toasted[] {
  return failures
    .filter((f) => f.phase === 'said')
    .map((f) => ({
      key: f.key,
      message: headline(f.message),
      tone: 'error',
      action:
        f.repo && f.repo === untrusted && UNTRUSTED.test(f.message)
          ? ['信任此目录', () => trust(f.repo)]
          : ['查看日志', showLog],
      expire: (card) => {
        const to = restingPlace(f.repo)
        // With nowhere to keep it (a page without the sidebar), it stays where it is until it is closed.
        if (!to) return
        const from = card.getBoundingClientRect()
        move(f.key, 'flying')
        pour(from, to, () => move(f.key, 'landed'))
      },
    }))
}
