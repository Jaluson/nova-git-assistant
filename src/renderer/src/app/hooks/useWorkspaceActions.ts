import { useEffect, useMemo, useRef, useState } from 'react'
import { DECLINED } from '@shared/ask'
import { pool } from '@shared/batch'
import type { Command, Repo, Summary } from '@shared/ipc'
import { nameError } from '@shared/names'
import { type Missing, planSwitch, type Read, summaryOf, workspaceBranches } from '@shared/workspaces'
import { IconBranch, IconBranchPlus, IconSearch } from '@/icons'
import type { Form } from '@/ui/Dialog'
import { lbl } from '@/ui/label'
import { grouped, menuOn, type Option, type Popup } from '@/ui/Menu'
import type { Notice } from '@/ui/Toast'
import { errorText } from '@/git/session'
import { branchPrompt } from '@/git/prompts/branch'
import { stashPrompt } from '@/git/prompts/stash'
import { api } from '../bridge'
import { batchText } from './useBatch'
import type { GitWrite } from './useGitWrite'
import type { RepoSessions } from './useRepoSessions'

/** Most branches the menu lists; the others are reached by name. */
const LISTED = 12

/** What a switch across a workspace could not finish by itself, for its dialog. */
export type BranchOutcome = {
  name: string
  done: number
  /** Changes are stashed before switching, as was chosen for the others. */
  stash: boolean
  missing: Missing[]
  problems: { repo: Repo; reason: string }[]
}

type Deps = {
  git: GitWrite
  notify: (n: Notice) => void
  menu: (p: Popup) => void
  prompt: (f: Form) => void
}

/** What the toolbar does, in every repository of the workspace on screen. */
export function useWorkspaceActions(sessions: RepoSessions, repos: Repo[], { git, notify, menu, prompt }: Deps) {
  const { state, id, status, sums, locks } = sessions
  const { exec, write } = git
  const [outcome, setOutcome] = useState<BranchOutcome>()
  const switching = useRef(false)
  const ids = repos.map((r) => r.id).join('\0')
  const onScreen = useRef(ids)
  onScreen.current = ids
  const reload = () => sums.reload(repos.map((r) => r.id))
  const latest = useRef(reload)
  latest.current = reload
  // Their state adds up in the toolbar, so it is read for all of them, and again when the window is come back to.
  useEffect(() => {
    if (!state?.version || !ids) return
    void latest.current()
    const again = () => void latest.current()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [ids, state?.version])
  // The open repository is read in full, which may be newer than its summary.
  const summaries = useMemo<Record<string, Summary>>(
    () => (id && status ? { ...sums.summaries, [id]: summaryOf(status) } : sums.summaries),
    [sums.summaries, id, status],
  )
  /** Only the repository on screen is in the workspace: what is done is done to it alone. */
  const alone = repos.length === 1 && repos[0].id === id

  const read = (list: Repo[]) =>
    pool(list, 4, async (repo): Promise<Read> => {
      if (state?.missing.includes(repo.id)) return { repo, skip: '目录已移动或删除' }
      if (locks.current[repo.id]) return { repo, skip: '正在执行其他操作' }
      try {
        const [refs, summary] = await Promise.all([api.run(repo.id, { op: 'refs' }), api.run(repo.id, { op: 'summary' })])
        return { repo, refs, summary }
      } catch (e) {
        return { repo, skip: errorText(e) }
      }
    })

  /** Makes the branch in a repository that lacks it and switches to it; resolves to what went wrong. */
  async function create(miss: Missing, name: string, stash: boolean) {
    const c: Command = miss.from
      ? { op: 'track', name: miss.from, as: name, ...(stash && miss.dirty && { stash: true }) }
      : { op: 'create', name }
    return (await exec(c, miss.repo.id, true)).error
  }

  /** Switches every repository that has the branch. `make`: the others get it at once, without being asked about. */
  async function switchAll(name: string, make = false) {
    if (switching.current) return notify({ message: '上一次分支切换还没结束' })
    switching.current = true
    const plan = planSwitch(name, await read(repos))
    // Held while reading and while switching; a question in between holds nothing.
    switching.current = false
    const run = async (stash: boolean) => {
      switching.current = true
      const problems = [...plan.skipped]
      let done = 0
      const count = (repo: Repo, error?: string) => {
        if (error === undefined) done++
        else problems.push({ repo, reason: error === DECLINED ? '操作已取消' : error })
      }
      await Promise.all(
        plan.go.map(async ({ repo, dirty }) =>
          count(repo, (await exec({ op: 'switch', name, ...(stash && dirty && { stash: true }) }, repo.id, true)).error),
        ),
      )
      if (make) await Promise.all(plan.missing.map(async (m) => count(m.repo, await create(m, name, stash))))
      switching.current = false
      const missing = make ? [] : plan.missing
      if (missing.length || problems.length) setOutcome({ name, done, stash, missing, problems })
      else notify({ message: '{count} 个仓库已切换到 {name}', vars: { count: done, name } })
    }
    if (!plan.go.length && !plan.missing.length && !plan.skipped.length)
      return notify({ message: '所有仓库已经在 {name} 上', vars: { name } })
    // Changes are asked about once for all the repositories that have them and would switch.
    const dirty = [...plan.go, ...(make ? plan.missing.filter((m) => m.from) : [])].filter((x) => x.dirty).length
    if (!dirty) return run(false)
    prompt({
      title: '切换到 {name}',
      vars: { name, count: dirty },
      hint: '有 {count} 个仓库的改动还没提交。带着改动切换时，不冲突的改动会跟到新分支上；如果会覆盖文件，Git 会拒绝切换。储藏后切换会把所有改动（包括未跟踪文件）存进各自的储藏列表，之后可以随时恢复。',
      fields: [],
      alternative: { label: '储藏后切换', submit: () => void run(true) },
      confirm: '带着改动切换',
      submit: () => void run(false),
    })
  }

  function newBranch() {
    if (alone) return status && branchPrompt(prompt, write, status.branches.filter((b) => !b.remote).map((b) => b.name))
    prompt({
      title: '在工作空间中新建分支',
      vars: { count: repos.length },
      fields: [
        {
          label: '分支名称',
          naming: true,
          hint: '{count} 个仓库各自从当前提交创建并切换过去；已有同名分支的仓库直接切换。',
          validate: nameError,
        },
      ],
      confirm: '创建',
      submit: ([name]) => void switchAll(name, true),
    })
  }

  const otherBranch = () =>
    prompt({
      title: '切换到其他分支',
      fields: [{ label: '分支名称', hint: '没有这个分支的仓库不会切换，之后可以选择是否创建。', validate: nameError }],
      confirm: '切换',
      submit: ([name]) => void switchAll(name),
    })

  /** The branches of the whole workspace, out of the button pressed. */
  async function branchMenu(control: Element) {
    const { read: of, list } = workspaceBranches(await read(repos))
    // Another workspace came on screen while this one was read: its menu is no longer wanted.
    if (onScreen.current !== ids) return
    const items = list.slice(0, LISTED).map(
      (b): Option => [
        b.have < of ? lbl('{branch}（{have}/{total}）', { branch: b.name, have: b.have, total: of }) : b.name,
        () => void switchAll(b.name),
        undefined,
        { icon: IconBranch },
      ],
    )
    const more: Option[] = [['新建分支…', () => void newBranch(), undefined, { icon: IconBranchPlus }]]
    if (list.length > LISTED || repos.length > 1) more.push(['切换到其他分支…', otherBranch, undefined, { icon: IconSearch }])
    menu({ ...menuOn(control, grouped(items, more)), className: 'branch-menu' })
  }

  /** Stashes in every repository of the workspace that has something to stash. */
  function stash(untracked: boolean) {
    if (alone) return status?.changes.length ? stashPrompt(prompt, write, untracked) : undefined
    const targets = repos.filter((r) => (untracked ? summaries[r.id]?.changes : summaries[r.id]?.tracked))
    if (!targets.length) return notify({ message: '工作区没有改动' })
    prompt({
      title: untracked ? '储藏全部更改（含未跟踪文件）' : '储藏已跟踪的更改',
      vars: { count: targets.length, names: targets.map((r) => r.name).join('、') },
      hint: '将在 {count} 个仓库储藏：{names}',
      fields: [{ label: '说明', optional: true }],
      confirm: '储藏',
      submit: async ([message]) => {
        const errors = await Promise.all(
          targets.map(async (r) => (await exec({ op: 'stashPush', untracked, message }, r.id, true)).error),
        )
        const ok = errors.filter((e) => e === undefined).length
        const bad = errors.filter((e) => e !== undefined && e !== DECLINED).length
        if (ok || bad)
          notify({
            message: batchText(false, bad, 0),
            vars: { op: '储藏', ok, bad },
            tone: bad ? 'error' : undefined,
          })
      },
    })
  }

  return { summaries, alone, reload, branchMenu, newBranch, stash, create, outcome, closeOutcome: () => setOutcome(undefined) }
}
export type WorkspaceActions = ReturnType<typeof useWorkspaceActions>
