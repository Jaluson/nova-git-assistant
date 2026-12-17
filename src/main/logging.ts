import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

const LIMIT = 1024 * 1024

/** Appends errors to a local file only; nothing is uploaded. The file rotates once at 1 MiB. */
export function createLogger(directory: string) {
  const file = join(directory, 'error.log')
  let queue = Promise.resolve()
  return {
    directory,
    write(source: string, message: string) {
      queue = queue
        .then(async () => {
          await mkdir(directory, { recursive: true })
          const size = await stat(file).then((s) => s.size, () => 0)
          if (size > LIMIT) await rename(file, file + '.old')
          await appendFile(file, `${new Date().toISOString()} [${source}] ${message}\n`)
        })
        .catch(() => undefined)
      return queue
    },
  }
}
