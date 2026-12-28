import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Seeds a profile in Chinese. Leave transitions on but turn off the perpetual background animations
 * so screenshots can wait for the UI to settle. e2e-lang.mjs starts with the application's defaults.
 * `settings` replaces or adds to what a suite starts with; its `prefs` are merged one by one.
 */
export function seedProfile(profile, { prefs, ...settings } = {}) {
  writeFileSync(
    join(profile, 'nova.json'),
    JSON.stringify({
      git: '',
      repos: [],
      width: 1240,
      height: 790,
      ...settings,
      prefs: { theme: 'system', font: 13, left: 230, middle: 350, secondaryLang: 'off', ambient: false, ...prefs },
    }),
  )
}
