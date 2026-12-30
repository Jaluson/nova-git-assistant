import { copyFile, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { config, type Settings } from '../shared/ipc'
import { defaultPrefs } from '../shared/defaults'
/** Raised when a default changes and older files should follow it once. */
const REVISION = 3
/**
 * One-time changes for files written before `REVISION`. Revision 1: violet was the default accent, so a file that
 * says violet follows the new default, blue. Revision 2: the default is mist, so blue follows it, and a window that
 * let the desktop through (Mica) still does. Revision 3: long diff lines wrap by default; every file said they do not,
 * whether anyone had chosen that or not. Whatever is picked afterwards stays, as the file is marked.
 */
function migrate(value: Settings): Settings {
  if ((value.revision ?? 0) >= REVISION) return value
  const { prefs } = value
  const before = value.revision ?? 0
  const wasDefault = (before < 2 && prefs.accent === 'blue') || (before < 1 && prefs.accent === 'violet')
  return {
    ...value,
    revision: REVISION,
    prefs: { ...prefs, accent: wasDefault ? 'mist' : prefs.accent, wrap: true },
  }
}
export class Store {
  value: Settings = {
    revision: REVISION,
    git: '',
    repos: [],
    prefs: { ...defaultPrefs },
    width: 1240,
    height: 790,
  }
  warning = ''
  private pending = Promise.resolve()
  constructor(private file: string) {}
  async load() {
    try {
      const read = config.parse(JSON.parse(await readFile(this.file, 'utf8')))
      this.value = migrate(read)
      // Written at once, so the change is made only this time. If it cannot be written, the next start tries again.
      if (this.value !== read) await this.update(() => {}).catch(() => undefined)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      const backup = this.file + '.invalid-' + randomUUID()
      await copyFile(this.file, backup)
      this.warning = `配置不可读，原文件已备份到 ${backup}。`
      try {
        this.value = migrate(config.parse(JSON.parse(await readFile(this.file + '.bak', 'utf8'))))
        this.warning += ' 已恢复上次备份。'
      } catch {
        this.warning += ' 暂用默认设置。'
      }
    }
  }
  update(change: (next: Settings) => void) {
    const job = this.pending.then(async () => {
      const draft = structuredClone(this.value)
      change(draft)
      const next = config.parse(draft)
      const temp = this.file + '.' + randomUUID()
      await writeFile(temp, JSON.stringify(next), { flag: 'wx', flush: true })
      if (!this.warning)
        await copyFile(this.file, this.file + '.bak').catch((e) => {
          if (e.code !== 'ENOENT') throw e
        })
      await rename(temp, this.file)
      this.value = next
      this.warning = ''
    })
    this.pending = job.catch(() => undefined)
    return job
  }
}
