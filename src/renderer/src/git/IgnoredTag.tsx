import { useTxPrimary } from '@/lib/i18n'
import { useMorph } from '@/motion/morph'

/**
 * The tag of a commit marked to stay out of merges. Render it whether or not the commit is marked: it opens and closes
 * its own room when the mark changes. It shows the main language only, to stay short in a row.
 */
export function IgnoredTag({ marked }: { marked: boolean }) {
  const t = useTxPrimary()
  const morph = useMorph()
  return marked ? (
    <span ref={morph} className="ignored-tag">
      {t('忽略合并')}
    </span>
  ) : null
}
