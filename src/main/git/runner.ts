import { spawn } from 'node:child_process'
import { delimiter, isAbsolute, join } from 'node:path'
import { existsSync } from 'node:fs'
import { explain } from './errors'

// Resolve before changing cwd: a repository may contain a file named git.exe.
let found: { path: string; resolved: string } | undefined
function executable(binary: string) {
  if (isAbsolute(binary)) return binary
  if (binary !== 'git') throw Error('Git 路径必须是绝对路径')
  const path = process.env.PATH ?? ''
  // The lookup scans every PATH folder, so it is cached until PATH or the file itself changes.
  if (found && found.path === path && existsSync(found.resolved)) return found.resolved
  for (const folder of path.split(delimiter)) {
    if (!isAbsolute(folder)) continue
    const resolved = join(folder, process.platform === 'win32' ? 'git.exe' : 'git')
    if (existsSync(resolved)) {
      found = { path, resolved }
      return resolved
    }
  }
  throw Error('系统 PATH 中找不到 Git')
}

export function redact(text: string): string {
  return text
    .replace(/([a-z][\w+.-]*:\/\/)[^\s/]+@/gi, '$1***@')
    .replace(/(authorization:\s*(?:basic|bearer)\s+)\S+/gi, '$1***')
    .replace(/((?:[\w-]*token|password|passwd|secret|api[_-]?key|signature)=)[^&\s]+/gi, '$1***')
    .replace(/\b(?:gh[pousr]_|github_pat_|glpat-)[\w-]+/g, '***')
}

/** `binary` resolves to the raw stdout as base64 instead of UTF-8 text. */
export type Options = {
  input?: string
  progress?: boolean
  allowOne?: boolean
  /** Accepts the exit codes 1 to 127, with which `git merge-file` reports the number of conflicts. */
  conflicts?: boolean
  binary?: boolean
  /** Extra environment for this call; only the keys in ALLOWED_ENV are accepted. */
  env?: Partial<Record<(typeof ALLOWED_ENV)[number], string>>
}
/** Environment a caller may set for one Git call: a temporary index, plain pathspecs for the one
 * command that refuses literal ones (check-ignore), and the editors a scripted rebase uses. */
export const ALLOWED_ENV = [
  'GIT_INDEX_FILE',
  'GIT_LITERAL_PATHSPECS',
  'GIT_SEQUENCE_EDITOR',
  'GIT_EDITOR',
  'GIT_REFLOG_ACTION',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_AUTHOR_DATE',
  'NOVA_TODO_FILE',
  'ELECTRON_RUN_AS_NODE',
] as const

function environment(extra: Options['env'] = {}) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|SSH|SSH_COMMAND|ASKPASS|EXTERNAL_DIFF|GLOB_PATHSPECS|ICASE_PATHSPECS)$/i.test(
        key,
      )
    )
      delete env[key]
  }
  return {
    ...env,
    // Reads must not rewrite the index: that would wake the file watcher and loop.
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_ALLOW_PROTOCOL: 'https:http:ssh:git:file',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
    LC_ALL: 'C',
    ...Object.fromEntries(
      Object.entries(extra).filter(([key, value]) => (ALLOWED_ENV as readonly string[]).includes(key) && typeof value === 'string'),
    ),
  }
}

export function run(
  binary: string,
  signal: AbortSignal,
  progress: (line: string) => void,
  cwd: string | undefined,
  args: string[],
  options: Options = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const child = spawn(
      executable(binary),
      ['--no-pager', '-c', 'color.ui=false', '-c', 'core.quotePath=false', ...args],
      {
        cwd,
        env: environment(options.env),
        windowsHide: true,
        shell: false,
        detached: process.platform !== 'win32',
      },
    )
    let stdout = '',
      size = 0,
      stderr = '',
      pending = ''
    let failure: Error | undefined
    function stop(error: Error) {
      if (failure) return
      failure = error
      if (!child.pid || child.exitCode !== null) return
      if (process.platform === 'win32') {
        const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
        spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
          .on('error', () => child.kill())
          .on('exit', (code) => {
            if (code) child.kill()
          })
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill()
        }
      }
    }
    const abort = () => stop(new Error('操作已取消'))
    signal.addEventListener('abort', abort, { once: true })
    child.on('error', (error) => {
      failure ??= new Error(redact(error.message))
    })
    const chunks: Buffer[] = []
    if (!options.binary) child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string | Buffer) => {
      if (failure) return
      if (typeof chunk === 'string') stdout += chunk
      else chunks.push(chunk)
      size += chunk.length
      if (size > 32 * 1024 * 1024) stop(new Error('Git 输出过大，请缩小范围'))
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (failure) return
      stderr = (stderr + chunk).slice(-65536)
      if (!options.progress) return
      const lines = (pending + chunk).split(/[\r\n]/)
      pending = lines.pop() || ''
      if (pending.length > 65536) return stop(new Error('Git 进度行过长'))
      for (const line of lines) if (line) progress(redact(line))
    })
    child.stdin.on('error', (error) => {
      failure ??= error
    })
    child.stdin.end(options.input)
    child.once('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (pending && !failure) progress(redact(pending))
      if (failure) reject(failure)
      else if (code === 0 || (options.allowOne && code === 1) || (options.conflicts && code && code < 128))
        resolve(options.binary ? Buffer.concat(chunks).toString('base64') : stdout)
      else
        reject(
          new Error(
            explain(
              redact([stderr.trim(), stdout.trim()].filter(Boolean).join('\n') || `Git 退出码 ${code}`),
            ),
          ),
        )
    })
  })
}
