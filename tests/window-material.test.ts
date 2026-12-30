// What Windows is asked for when a material is chosen in Settings (main/window.ts).
import { describe, expect, it, vi } from 'vitest'

const { win, store } = vi.hoisted(() => ({
  win: { isDestroyed: () => false, setBackgroundMaterial: vi.fn(), setBackgroundColor: vi.fn() },
  store: { value: { prefs: { theme: 'dark', material: 'solid' } } },
}))
vi.mock('electron', () => ({
  app: {},
  BrowserWindow: class {},
  ipcMain: {},
  Menu: {},
  nativeTheme: { themeSource: 'dark', shouldUseDarkColors: true },
  screen: {},
}))
vi.mock('../src/main/context', () => ({ win, store, appIcon: '', logger: {}, page: '', setWindow: () => undefined, tasks: {} }))
vi.mock('../src/main/platform', () => ({}))
vi.mock('../src/main/platform/portable', () => ({}))
vi.mock('../src/main/show', () => ({}))
vi.mock('../src/main/tray', () => ({}))
vi.mock('../src/main/watchers', () => ({}))

const { applyTheme, materialsSupported } = await import('../src/main/window')

const choose = (material: 'solid' | 'mica' | 'acrylic') => {
  store.value.prefs.material = material
  applyTheme()
  return win.setBackgroundMaterial.mock.lastCall?.[0]
}

describe.runIf(process.platform === 'win32' && materialsSupportedHere())('window material', () => {
  it('asks Windows for the stronger kind of Mica', () => {
    expect(choose('mica')).toBe('tabbed')
    expect(choose('acrylic')).toBe('acrylic')
    expect(choose('solid')).toBe('none')
  })
})

/** Node has no process.getSystemVersion (Electron's): stand in with the release of the system. */
function materialsSupportedHere() {
  const release = process.getBuiltinModule('node:os').release()
  process.getSystemVersion = () => release
  return materialsSupported()
}
