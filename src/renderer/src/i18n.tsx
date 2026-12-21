import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { defaultLangPrefs, localize, tx, type LangPrefs, type Vars } from '../../shared/i18n'

const LangContext = createContext<LangPrefs>(defaultLangPrefs)

/** Makes the language preferences of the window available to every component below it. */
export const LangProvider = ({ value, children }: { value: LangPrefs; children: ReactNode }) => (
  <LangContext.Provider value={value}>{children}</LangContext.Provider>
)

export function useLangPrefs(): LangPrefs {
  return useContext(LangContext)
}

/** A plain-string translator for attributes, tooltips, labels in `<option>`s and other text that cannot hold markup. */
export function useTx() {
  const prefs = useLangPrefs()
  return useCallback((template: string, vars?: Vars) => tx(template, prefs, vars), [prefs])
}

/** Like `useTx`, but only the main language: for a narrow field whose placeholder would be cut off by the second one. */
export function useTxPrimary() {
  const prefs = useLangPrefs()
  return useCallback((template: string, vars?: Vars) => localize(template, prefs, vars).primary, [prefs])
}

/**
 * Text in JSX. The main language reads as ordinary text; the secondary one follows it in a muted span.
 * `children` is the Chinese source text, with `{name}` placeholders filled from `vars`.
 */
export function T({ children, vars }: { children: string; vars?: Vars }) {
  const prefs = useLangPrefs()
  const { primary, secondary } = localize(children, prefs, vars)
  if (!secondary) return primary
  return (
    <>
      {primary}
      <span className="bi-sub" lang={prefs.secondaryLang === 'zh' ? 'zh-CN' : 'en'}>
        {' '}
        {secondary}
      </span>
    </>
  )
}
