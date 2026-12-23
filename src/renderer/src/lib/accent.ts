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
/** Applies or clears the picked accent on the document root. */
export function applyAccent(root: HTMLElement, accent: string, color: string) {
  const vars = accentVars(color)
  for (const key of Object.keys(vars)) {
    if (accent === 'custom') root.style.setProperty(key, vars[key as keyof typeof vars])
    else root.style.removeProperty(key)
  }
}
