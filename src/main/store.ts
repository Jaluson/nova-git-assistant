import { copyFile, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { config, type Settings } from '../shared/ipc'
export class Store {
  value: Settings = {
    git: '',
    repos: [],
    prefs: {
      theme: 'system',
      font: 13,
      left: 230,
      middle: 350,
      accent: 'violet',
      accentColor: '#6d5dfc',
      density: 'comfortable',
      wrap: false,
      split: false,
      autoFetch: 0,
      fetchScope: 'current',
      pullMode: 'ff',
      prune: false,
      notify: true,
      mica: false,
    },
    width: 1240,
    height: 790,
  }
  warning = ''
  private pending = Promise.resolve()
  constructor(private file: string) {}
  async load() {
    try {
      this.value = config.parse(JSON.parse(await readFile(this.file, 'utf8')))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      const backup = this.file + '.invalid-' + randomUUID()
      await copyFile(this.file, backup)
      this.warning = `配置不可读，原文件已备份到 ${backup}。`
      try {
        this.value = config.parse(JSON.parse(await readFile(this.file + '.bak', 'utf8')))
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
