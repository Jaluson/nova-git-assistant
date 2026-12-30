/** Relative luminance of #rrggbb (WCAG 2.x). */
export function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** Colors derived from one picked accent: the text color on it is whichever of dark/light reads better. */
export function accentVars(hex: string) {
  const fg = contrast(hex, '#ffffff') >= contrast(hex, '#14121f') ? '#ffffff' : '#14121f'
  return {
    '--accent': hex,
    '--accent-strong': `color-mix(in srgb, ${hex} 82%, ${fg === '#ffffff' ? '#000000' : '#ffffff'})`,
    '--accent-fg': fg,
  } as const
}
/**
 * The picked colour, taken towards black on a light ground or white on a dark one only as far as it needs to
 * reach 4.5:1: the accent also colours text and marks, and any colour can be picked.
 */
export function readable(hex: string, ground: string) {
  const end = luminance(ground) > 0.5 ? 0 : 255
  for (let share = 0; ; share += 0.04) {
    const mixed =
      '#' +
      [1, 3, 5]
        .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + end * share))
        .map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0'))
        .join('')
    if (share >= 1 || contrast(mixed, ground) >= 4.5) return mixed
  }
}
/** The darkest light surface and the lightest dark one (tokens.css): what reads on these reads on the rest. */
export const accentGrounds = { light: '#eceef2', dark: '#2a2c31' } as const

/** Applies or clears the picked accent on the document root. */
export function applyAccent(root: HTMLElement, accent: string, color: string) {
  const light = accentVars(readable(color, accentGrounds.light))
  const dark = accentVars(readable(color, accentGrounds.dark))
  for (const key of Object.keys(light) as (keyof typeof light)[]) {
    if (accent === 'custom') root.style.setProperty(key, `light-dark(${light[key]}, ${dark[key]})`)
    else root.style.removeProperty(key)
  }
}
