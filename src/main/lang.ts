import { defaultLangPrefs, tx, type LangPrefs, type Vars } from '../shared/i18n'

let prefs: LangPrefs = defaultLangPrefs

/** Called when the languages in Settings change, so native dialogs and notifications follow them. */
export function setMainLang(next: LangPrefs) {
  prefs = { primaryLang: next.primaryLang, secondaryLang: next.secondaryLang }
}

/**
 * Text for the parts of the app the renderer does not draw: native dialogs, notifications, tooltips.
 * Messages the renderer shows (errors, confirmations) stay Chinese here and are translated there.
 */
export function mt(template: string, vars?: Vars): string {
  return tx(template, prefs, vars)
}
