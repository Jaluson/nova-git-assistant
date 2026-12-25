import type { Notice } from '@/ui/Toast'

/** Puts `text` on the clipboard and says how it went; resolves to false when it did not get there. */
export async function copyText(text: string, notify: (notice: Notice) => unknown) {
  try {
    await navigator.clipboard.writeText(text)
    notify({ message: '已复制到剪贴板' })
    return true
  } catch (error) {
    notify({ message: '复制失败 {error}', vars: { error: String(error) }, tone: 'error' })
    return false
  }
}
