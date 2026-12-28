// The Codex program of this computer. It keeps its own sign-in; Nova never reads or passes on its tokens.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { type Effort, effort as level } from '../../shared/ai'
import { redact } from '../git'

export type Program = { file: string; args: string[] }

/**
 * Where Codex is, looked up in PATH only. On Windows npm installs a .cmd wrapper, which cannot be started without a
 * shell, so the script behind it is run with node instead.
 */
export function locateCodex(env: NodeJS.ProcessEnv = process.env, platform = process.platform): Program | undefined {
  const folders = (env.PATH ?? env.Path ?? '').split(delimiter).filter((f) => isAbsolute(f))
  for (const folder of folders) {
    if (platform !== 'win32') {
      const file = join(folder, 'codex')
      if (existsSync(file)) return { file, args: [] }
      continue
    }
    const exe = join(folder, 'codex.exe')
    if (existsSync(exe)) return { file: exe, args: [] }
    const script = join(folder, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    if (!existsSync(join(folder, 'codex.cmd')) || !existsSync(script)) continue
    const node = [folder, ...folders].map((f) => join(f, 'node.exe')).find((f) => existsSync(f))
    if (node) return { file: node, args: [script] }
  }
  return undefined
}

/** Ends the program and what it started. */
function killTree(pid: number) {
  if (process.platform === 'win32') {
    const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    spawn(taskkill, ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
}

/** `output` is the tail of both streams, for messages; `stdout` is whole up to `room` characters, for data. */
function run(program: Program, args: string[], cwd: string, input: string, signal: AbortSignal, room = 0) {
  return new Promise<{ code: number | null; output: string; stdout: string }>((resolve, reject) => {
    signal.throwIfAborted()
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(program.file, [...program.args, ...args], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
    let output = ''
    let stdout = ''
    const keep = (chunk: string) => {
      output = (output + chunk).slice(-8192)
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      keep(chunk)
      if (stdout.length < room) stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', keep)
    child.stdin.on('error', () => {})
    const stop = () => child.pid && child.exitCode === null && killTree(child.pid)
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', (e) => reject(Error(redact(e.message))))
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(Error('操作已取消'))
      else resolve({ code, output: redact(output), stdout })
    })
    child.stdin.end(input)
  })
}

/** Whether Codex has a sign-in of its own that works here. */
export async function codexSignedIn(program: Program, signal: AbortSignal) {
  const { code, output } = await run(program, ['login', 'status'], tmpdir(), '', signal)
  return code === 0 && /logged in/i.test(output)
}

const catalog = z.object({
  models: z.array(
    z.object({
      slug: z.string().min(1).max(200),
      visibility: z.string().optional(),
      supported_reasoning_levels: z.array(z.object({ effort: z.string() })).optional(),
    }),
  ),
})

/** The models Codex offers, and the reasoning levels each takes. */
export function readCatalog(text: string) {
  const listed = catalog.parse(JSON.parse(text)).models.filter((m) => m.visibility === 'list')
  const efforts: Record<string, Effort[]> = {}
  for (const m of listed) {
    const levels = (m.supported_reasoning_levels ?? []).flatMap((l) => level.safeParse(l.effort).data ?? [])
    if (levels.length) efforts[m.slug] = levels
  }
  return { models: listed.map((m) => m.slug), efforts }
}

export async function codexModels(program: Program, signal: AbortSignal) {
  const { code, stdout } = await run(program, ['debug', 'models'], tmpdir(), '', signal, 8_000_000)
  if (code !== 0) throw Error('Codex 没有给出模型列表')
  return readCatalog(stdout)
}

/**
 * One answer from `codex exec`. The changes in the prompt are untrusted text, so the model gets no command tools,
 * no plugins and no user configuration, and runs read-only in an empty folder.
 */
export async function codexComplete(program: Program, model: string, effort: Effort | undefined, prompt: string, signal: AbortSignal) {
  const folder = await mkdtemp(join(tmpdir(), 'nova-ai-'))
  try {
    const answer = join(folder, 'answer.txt')
    const args = [
      'exec',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
      ...['--sandbox', 'read-only'],
      ...['shell_tool', 'unified_exec', 'apps', 'plugins'].flatMap((feature) => ['--disable', feature]),
      ...['--color', 'never'],
      ...['-C', folder],
      ...['-o', answer],
      ...(model ? ['-m', model] : []),
      ...(effort && effort !== 'off' ? ['-c', `model_reasoning_effort=${effort}`] : []),
      '-',
    ]
    const { code, output } = await run(program, args, folder, prompt, signal)
    const text = await readFile(answer, 'utf8').catch(() => '')
    if (code !== 0 || !text.trim()) throw Error(`Codex 运行失败：${output.trim().slice(-600)}`)
    return text
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}
