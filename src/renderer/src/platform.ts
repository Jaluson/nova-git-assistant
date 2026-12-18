type ClientHints = { getHighEntropyValues(hints: string[]): Promise<{ platformVersion?: string }> }

/**
 * Whether the window runs on Windows 11, where Mica is drawn. Chromium hides the build number and
 * reports a platform version instead: 13 and above is Windows 11. If the hint is unavailable, the
 * answer is no, so the window falls back to its opaque colours.
 */
export async function isWindows11(): Promise<boolean> {
  const hints = (navigator as Navigator & { userAgentData?: ClientHints }).userAgentData
  if (!hints) return false
  try {
    const { platformVersion } = await hints.getHighEntropyValues(['platformVersion'])
    return Number(platformVersion?.split('.')[0]) >= 13
  } catch {
    return false
  }
}
