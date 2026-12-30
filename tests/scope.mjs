// Which tests a change asks for. tests/run.mjs reads this; tests/scope.test.ts keeps it in step with the code.
// A new source file or end-to-end script has to be given a place here.

/** One end-to-end case: a script, or one part of a long one. `timed` ones watch motion frame by frame and fail on a busy machine, so fewer run together. */
const e2e = (name, script, extra = {}) => ({ name, script: `tests/${script}.mjs`, env: {}, args: [], timed: false, ...extra })
const parts = (prefix, script, names) => names.map((p) => e2e(`${prefix}-${p}`, script, { env: { PART: p } }))

export const E2E = [
  ...parts('app', 'e2e', ['shell', 'commit', 'repos']),
  e2e('merge', 'e2e-merge'),
  e2e('history', 'e2e-history'),
  e2e('rewrite-merges', 'e2e-rewrite-merges'),
  e2e('menus', 'e2e-menus'),
  ...parts('browse', 'e2e-history-browse', ['list', 'panels', 'keyboard', 'windowed']),
  ...['ops', 'reshape', 'panel', 'conflict', 'drag-push', 'undo', 'redo'].map((p) => e2e(`rewrite-${p}`, 'e2e-history-rewrite', { env: { PHASES: p } })),
  e2e('recover', 'e2e-recover'),
  e2e('insights', 'e2e-insights'),
  e2e('motion', 'e2e-motion', { timed: true }),
  ...['selection', 'list', 'rewrite'].flatMap((p) =>
    ['normal', 'reduced'].map((m) => e2e(`history-motion-${p}-${m}`, 'e2e-history-motion', { env: { PART: p, MODE: m }, timed: true }))),
  ...['views', 'overlays', 'repos'].flatMap((p) =>
    ['normal', 'reduced'].map((m) => e2e(`switch-${p}-${m}`, 'e2e-switch', { env: { PART: p }, args: [m], timed: true }))),
  e2e('tabs', 'e2e-tabs'),
  e2e('contrast', 'e2e-contrast'),
  e2e('close', 'e2e-close'),
  e2e('side', 'e2e-side'),
  e2e('commit-hint', 'e2e-commit-hint'),
  e2e('destructive', 'e2e-destructive'),
  e2e('scan-add', 'e2e-scan-add'),
  e2e('space-close', 'e2e-space-close'),
  e2e('history-filekeys', 'e2e-history-filekeys'),
  e2e('merge-dirty', 'e2e-merge-dirty'),
  e2e('rolling', 'e2e-rolling'),
]

/** Scripts nothing runs by itself: they were never part of the end-to-end run. */
export const MANUAL = ['tests/e2e-crawl.mjs', 'tests/e2e-lang.mjs', 'tests/e2e-multi.mjs', 'tests/e2e-select.mjs']

const ALL = 'all'
const rewrite = ['rewrite-', 'history-motion-rewrite-']
const history = ['history', 'browse-', 'tabs']
const motion = ['motion', 'history-motion-', 'switch-']
/** What every screen goes through; for the code all features share. */
const smoke = ['app-', 'history']

/**
 * The first rule that matches a path decides. `unit` adds test files or folders (other sources are followed through
 * their imports, see run.mjs); `e2e` names cases, a trailing `-` standing for every case that starts so.
 * `direct: false` keeps a source out of the import search, where one barrel would pull in every Git test.
 */
export const RULES = [
  // What the tests themselves stand on.
  [/^(package(-lock)?\.json|tsconfig\.json|vitest\.config\.mts|aliases\.mts|electron\.vite\.config\.ts)$/, ALL],
  [/^tests\/(run|scope|part|app|menu|profile)\.mjs$|^tests\/fixtures\//, ALL],

  [/^src\/main\/git\/rewrite\.ts$/, { unit: ['tests/rewrite', 'tests/predict.test.ts'], e2e: rewrite, direct: false }],
  [/^src\/main\/git\/undo\.ts$/, { unit: ['tests/undo'], e2e: ['rewrite-undo', 'history-motion-rewrite-'], direct: false }],
  [/^src\/main\/git\/pushTo\.ts$/, { unit: ['tests/undo/push-to.test.ts'], e2e: ['rewrite-drag-push'], direct: false }],
  [/^src\/main\/git\/predict\.ts$/, { unit: ['tests/predict.test.ts', 'tests/rewrite'], e2e: ['rewrite-panel', 'rewrite-conflict', 'merge'], direct: false }],
  [/^src\/main\/git\/trash\.ts$/, { unit: ['tests/trash'], e2e: ['recover'], direct: false }],
  [/^src\/main\/git\/conflict\.ts$/, { unit: ['tests/conflict.test.ts'], e2e: ['merge', 'app-repos'], direct: false }],
  [/^src\/main\/git\/query\.ts$/, { unit: ['tests/query.test.ts'], e2e: ['browse-'], direct: false }],
  [/^src\/main\/git\/insights\.ts$/, { unit: ['tests/insights.test.ts'], e2e: ['insights'], direct: false }],
  [/^src\/main\/git\/ignore\.ts$/, { unit: ['tests/ignore.test.ts'], e2e: ['merge'], direct: false }],
  [/^src\/main\/git\//, { e2e: [...smoke, 'destructive'] }],

  [/^src\/shared\/workspaces\.ts$/, { e2e: ['space-close', 'tabs', 'app-repos'] }],
  [/^src\/main\/scan\.ts$/, { e2e: ['scan-add'] }],

  [/^src\/main\/(ai|mcp)\/|^src\/main\/ipc\/ai\.ts$/, {}],
  [/^src\/shared\/(en\/|i18n)/, {}],
  [/^src\/main\/(window|tray|app|notify)\.ts$|^src\/renderer\/src\/app\/(window\.ts|TitleBar|WindowTools)/, { e2e: ['close', 'app-shell'] }],

  [/^src\/renderer\/src\/features\/conflict\//, { e2e: ['merge', 'rewrite-conflict', 'app-repos'] }],
  [/^src\/renderer\/src\/(features\/merge\/|git\/ignoredMerge)/, { e2e: ['merge', 'merge-dirty'] }],
  [/^src\/renderer\/src\/features\/history\/(RebasePanel|rebaseModel|SplitDialog|drag|commitActions|RangeDiff|Prediction|UndoLog|rewrite\.css)/, { e2e: rewrite }],
  [/^src\/renderer\/src\/features\/history\/(Blame|blame|FileHistory|LineHistory|CommitCompare|CrossHistory)/, { e2e: ['browse-panels'] }],
  [/^src\/renderer\/src\/features\/history\/(Recovery|UnmergedSection|IgnoredPanel)/, { e2e: ['recover', 'merge'] }],
  [/^src\/renderer\/src\/features\/history\/motion\.css$/, { e2e: motion }],
  [/^src\/renderer\/src\/features\/history\/(CommitDetail|HistoryView)/, { e2e: [...history, 'history-filekeys'] }],
  [/^src\/renderer\/src\/features\/history\//, { e2e: history }],
  [/^src\/renderer\/src\/features\/diff\//, { e2e: ['app-shell', 'app-commit', 'motion'] }],
  [/^src\/renderer\/src\/features\/(workspace|stash)\//, { e2e: ['app-commit', 'commit-hint', 'motion'] }],
  [/^src\/renderer\/src\/features\/settings\//, { e2e: ['app-shell', 'contrast'] }],
  [/^src\/renderer\/src\/features\/insights\//, { e2e: ['insights'] }],
  [/^src\/renderer\/src\/features\/(overview|compare)\//, { e2e: ['switch-overlays-'] }],
  [/^src\/renderer\/src\/features\/sidebar\/(Incidents|troubles|incidents)/, { e2e: ['recover', 'app-repos'] }],
  [/^src\/renderer\/src\/features\/(sidebar|repo-switcher|palette|welcome|onboarding|tasks)\//, { e2e: ['app-', 'tabs', 'side', 'menus', 'scan-add'] }],
  [/^src\/renderer\/src\/app\/TabStrip/, { e2e: ['tabs', 'space-close'] }],
  [/^src\/renderer\/src\/app\/(SidePane|foldSide)/, { e2e: ['side'] }],
  [/^src\/renderer\/src\/motion\//, { e2e: [...motion, 'tabs'] }],
  [/^src\/renderer\/src\/ui\/Grow\//, { e2e: ['menus', 'insights', 'motion'] }],
  [/^src\/renderer\/src\/styles\/|\.css$|^src\/(renderer\/src\/lib\/accent|shared\/accents)\.ts$/, { e2e: ['contrast', 'app-shell'] }],
  [/^src\/renderer\/src\/ui\/Tooltip\//, { e2e: ['commit-hint', 'motion'] }],
  [/^src\/renderer\/src\/ui\/Menu\//, { e2e: ['menus', 'app-commit'] }],
  [/^src\/renderer\/src\/ui\/Rolling\//, { e2e: ['rolling'] }],

  // Shared by everything: the shell of the app, the common components and the bridge to the main process.
  [/^src\//, { e2e: smoke }],
]

/** Tests that read source files as text: imports do not lead to them. */
export const READERS = [
  [/^src\/renderer\//, ['tests/architecture.test.ts', 'tests/design-rules.test.ts', 'tests/i18n-coverage.test.ts']],
  [/^src\/(main|shared)\//, ['tests/i18n-coverage.test.ts']],
  [/^src\/renderer\/src\/styles\/tokens\.css$/, ['tests/contrast.test.ts', 'tests/motion.test.ts']],
]

export const casesFor = (name) => E2E.filter((c) => (name.endsWith('-') ? c.name.startsWith(name) : c.name === name))

/**
 * What the changed files (paths from the repository root, with `/`) ask for: `unit` paths to hand to `vitest related`
 * and end-to-end case names. Either one is `'all'` when the reach of a change cannot be told.
 */
export function select(files) {
  const unit = new Set()
  const cases = new Set()
  const add = (names) => names.forEach((n) => casesFor(n).forEach((c) => cases.add(c.name)))
  for (const file of files) {
    if (/^tests\/.+\.test\.ts$/.test(file)) {
      unit.add(file)
      continue
    }
    const helper = /^tests\/helpers\/(.+)\.ts$/.exec(file)
    if (helper) {
      unit.add(`tests/${helper[1]}`)
      continue
    }
    if (file === 'tests/repo.ts') {
      unit.add(file)
      continue
    }
    const scripted = E2E.filter((c) => c.script === file)
    if (scripted.length) {
      scripted.forEach((c) => cases.add(c.name))
      continue
    }
    const rule = RULES.find(([pattern]) => pattern.test(file))
    for (const [pattern, tests] of READERS) if (pattern.test(file)) tests.forEach((t) => unit.add(t))
    if (!rule) continue
    if (rule[1] === ALL) return { unit: ALL, e2e: ALL }
    const { unit: tests = [], e2e: names = [], direct = true } = rule[1]
    tests.forEach((t) => unit.add(t))
    if (direct && /\.(ts|tsx)$/.test(file)) unit.add(file)
    add(names)
  }
  return { unit: [...unit], e2e: E2E.map((c) => c.name).filter((n) => cases.has(n)) }
}
