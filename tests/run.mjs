// Runs the tests a change asks for, at most four at a time (two for the cases that time frames).
//   node tests/run.mjs                 what differs from HEAD, untracked files included
//   node tests/run.mjs <files...>      what these files ask for
//   node tests/run.mjs --all           everything
// --unit or --e2e keeps one kind, --list only says what would run.
import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { E2E, select } from './scope.mjs'

const WORKERS = 4
const TIMED_WORKERS = 2
/** A case that takes longer is one to split; past twice that it is stuck and is ended. */
const BUDGET = 60
const LOGS = '.test-output/logs'

process.chdir(resolve(import.meta.dirname, '..'))
const args = process.argv.slice(2)
const flags = new Set(args.filter((a) => a.startsWith('--')))
const unknown = [...flags].filter((f) => !['--all', '--unit', '--e2e', '--list'].includes(f))
if (unknown.length) throw new Error('不认识的参数：' + unknown.join(' '))
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split('\0').filter(Boolean)
const named = args.filter((a) => !a.startsWith('--')).map((f) => relative('.', resolve(f)).replaceAll('\\', '/'))
const changed = named.length
  ? named
  : [...git('diff', '--name-only', '--no-renames', '-z', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard', '-z')]

const picked = flags.has('--all') ? { unit: 'all', e2e: 'all' } : select(changed)
if (flags.has('--e2e')) picked.unit = []
if (flags.has('--unit')) picked.e2e = []
const cases = picked.e2e === 'all' ? E2E : E2E.filter((c) => picked.e2e.includes(c.name))
// A folder stands for its tests; a deleted file has nothing to follow.
const expand = (p) =>
  !existsSync(p) ? [] : statSync(p).isDirectory() ? readdirSync(p).map((f) => `${p}/${f}`) : [p]
const unit = picked.unit === 'all' ? 'all' : picked.unit.flatMap(expand)

console.log(`单元测试：${unit === 'all' ? '全部' : unit.length ? `与这些相关的：\n  ${unit.join('\n  ')}` : '无'}`)
console.log(`端到端：${cases.length ? cases.map((c) => c.name).join(' ') : '无'}`)
if (flags.has('--list')) process.exit(0)

/** Runs node with `argv`; resolves with the exit code. Output goes to `out`, or to this console. */
function node(argv, { env = {}, out, limit } = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, argv, { env: { ...process.env, ...env }, stdio: out ? ['ignore', 'pipe', 'pipe'] : 'inherit' })
    const log = out && createWriteStream(out)
    child.stdout?.pipe(log, { end: false })
    child.stderr?.pipe(log, { end: false })
    // The app and the Git processes under the script have to go with it.
    const timer = limit && setTimeout(() => {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGKILL')
    }, limit * 1000)
    child.on('close', (code) => {
      clearTimeout(timer)
      log?.end()
      done(code ?? 1)
    })
  })
}

const failed = []
if (unit === 'all' || unit.length) {
  const vitest = 'node_modules/vitest/vitest.mjs'
  const code = await node(unit === 'all' ? [vitest, 'run'] : [vitest, 'related', '--run', '--passWithNoTests', ...unit])
  if (code) failed.push('单元测试')
}

async function runCase(c) {
  const start = Date.now()
  const out = join(LOGS, c.name + '.log')
  const code = await node([c.script, ...c.args], { env: c.env, out, limit: BUDGET * 2 })
  const seconds = Math.round((Date.now() - start) / 1000)
  const late = seconds > BUDGET
  console.log(`${code || late ? 'FAIL' : 'ok  '} ${c.name}  ${seconds}s${late ? `  超过 ${BUDGET} 秒` : ''}`)
  if (code) console.log(readFileSync(out, 'utf8').trimEnd().split('\n').slice(-15).map((l) => '     ' + l).join('\n'))
  if (code || late) failed.push(c.name)
}
/** Takes cases from the list until none is left, `workers` at a time. */
async function pool(list, workers) {
  const queue = [...list]
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let c; (c = queue.shift()); ) await runCase(c)
  }))
}

if (cases.length) {
  const start = Date.now()
  mkdirSync(LOGS, { recursive: true })
  // The scripts drive the built app, so it has to be the code as it is now.
  if (await node(['node_modules/electron-vite/bin/electron-vite.js', 'build'])) process.exit(1)
  await pool(cases.filter((c) => !c.timed), WORKERS)
  await pool(cases.filter((c) => c.timed), TIMED_WORKERS)
  console.log(`端到端用时 ${Math.round((Date.now() - start) / 1000)}s，日志在 ${LOGS}/`)
}

if (failed.length) {
  console.error(`\n失败：${failed.join('、')}`)
  process.exitCode = 1
}
