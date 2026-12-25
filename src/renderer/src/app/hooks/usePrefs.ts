import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Prefs } from '@shared/ipc'
import { applyAccent } from '@/lib/accent'
import { useMedia } from '@/lib/useMedia'
import type { SaveState } from '@/features/settings'
import { api } from '../bridge'
import type { RepoSessions } from './useRepoSessions'

/** Applies the preferences to the window and writes changes to the config file. */
export function usePrefs({ state, prefs, set, problem }: Pick<RepoSessions, 'state' | 'prefs' | 'set' | 'problem'>) {
  const seeThrough = !!state?.desktopSupported
  const dark = useMedia('(prefers-color-scheme: dark)')
  const opaque = useMedia('(prefers-reduced-transparency: reduce)')
  // Before the next paint, so `swapLook` has the new look in place when it returns.
  useLayoutEffect(() => {
    if (prefs) {
      const root = document.documentElement
      root.dataset.theme = prefs.theme
      root.dataset.accent = prefs.accent
      root.dataset.density = prefs.density
      root.lang = prefs.primaryLang === 'en' ? 'en' : 'zh-CN'
      root.toggleAttribute('data-dark', prefs.theme === 'dark' || (prefs.theme === 'system' && dark))
      // The desktop shows through only where Windows draws it; elsewhere the default picture stands in.
      root.dataset.backdrop = prefs.backdrop === 'desktop' && !seeThrough ? 'mountains' : prefs.backdrop
      root.toggleAttribute('data-solid', prefs.backdrop === 'plain' || opaque)
      // Read by styles/ambient.css and motion/ambient.ts.
      root.toggleAttribute('data-calm', !prefs.ambient)
      root.style.fontSize = prefs.font + 'px'
      applyAccent(root, prefs.accent, prefs.accentColor)
    }
  }, [prefs, seeThrough, dark, opaque])
  // Preference changes show at once and are written together shortly after, so holding an arrow key
  // or dragging a divider does not rewrite the config file on every step. A failed write reloads the saved values.
  const queued = useRef<Partial<Prefs>>({})
  const flushTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Shown in the settings dialog so the user can see that a change has reached the config file.
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const flush = useCallback(async () => {
    clearTimeout(flushTimer.current)
    const batch = queued.current
    if (!Object.keys(batch).length) return
    queued.current = {}
    try {
      const result = await api.manage({ op: 'prefs', prefs: batch })
      // Fields changed again while this write was running stay as the user left them.
      set({ ...result, prefs: { ...result.prefs, ...queued.current } })
      setSaveState(Object.keys(queued.current).length ? 'saving' : 'saved')
    } catch (e) {
      problem(e)
      setSaveState('failed')
      queued.current = {}
      api.manage({ op: 'load' }).then(set, () => {})
    }
  }, [problem])
  function save(prefs: Partial<Prefs>) {
    queued.current = { ...queued.current, ...prefs }
    setSaveState('saving')
    set((s) => (s ? { ...s, prefs: { ...s.prefs, ...prefs } } : s))
    clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(() => void flush(), 250)
  }
  useEffect(() => {
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    // Closing the window waits for pending preferences to be written first.
    const off = api.onBeforeClose((done) => void flush().finally(done))
    return () => {
      window.removeEventListener('pagehide', onHide)
      off()
    }
  }, [flush])
  /** Runs a change to the look in one step: with transitions off, colours do not drift across the window at different speeds. */
  function swapLook(apply: () => void) {
    const root = document.documentElement
    root.classList.add('view-switching')
    flushSync(apply)
    // Resolve styles while transitions are still off, so none start when the class is removed.
    void root.offsetHeight
    root.classList.remove('view-switching')
  }
  const switchTheme = (theme: Prefs['theme']) => swapLook(() => save({ theme }))
  const switchAccent = (accent: Prefs['accent']) => swapLook(() => save({ accent }))
  return { save, saveState, switchTheme, switchAccent }
}
