import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Seeds a new user profile. The suites were written against the Chinese labels, so their profiles turn the
 * secondary language off; the bilingual display is checked by e2e-lang.mjs.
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
      prefs: { theme: 'system', font: 13, left: 230, middle: 350, secondaryLang: 'off', ...prefs },
    }),
  )
}
