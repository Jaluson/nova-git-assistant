import { useState } from 'react'
import type { Action, Repo } from '@shared/ipc'
import { members, workspaceOf } from '@shared/workspaces'
import { T, useTx } from '@/lib/i18n'
import { Dialog } from '@/ui/Dialog'
import { workspaceError } from '@/git/prompts/group'

/** Makes a workspace: a name and the repositories that move into it. A workspace holds at least one. */
export function NewWorkspaceDialog({ repos, manage, close }: { repos: Repo[]; manage: (a: Action) => void; close: () => void }) {
  const t = useTx()
  const [name, setName] = useState('')
  const [picked, pick] = useState<Set<string>>(new Set())
  const value = name.trim()
  const error = workspaceError(value)
  const ready = !!value && !error && picked.size > 0
  return (
    <Dialog title="新建工作空间" close={close}>
      <form
        className="pad wsp-outcome"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready) return
          manage({ op: 'group', ids: [...picked] as [string, ...string[]], group: value })
          close()
        }}
      >
        <label>
          <span>
            <T>工作空间名称</T>
          </span>
          <input autoComplete="off" maxLength={60} value={name} aria-invalid={!!error || undefined} onChange={(e) => setName(e.target.value)} />
          {error && (
            <small className="field-error" role="alert">
              <T>{error}</T>
            </small>
          )}
        </label>
        <p>
          <T>选择要移入的仓库。名称和已有工作空间相同时，会移到那个工作空间。</T>
        </p>
        <ul className="wsp-list" aria-label={t('仓库')}>
          {members(repos, repos).map((r) => (
            <li key={r.id}>
              <label className="wsp-pick">
                <input
                  type="checkbox"
                  checked={picked.has(r.id)}
                  onChange={() =>
                    pick((prev) => {
                      const next = new Set(prev)
                      if (!next.delete(r.id)) next.add(r.id)
                      return next
                    })
                  }
                />
                <span className="wsp-what">
                  <strong>{r.name}</strong>
                  <small>{workspaceOf(r, repos) || t('默认')}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <footer>
          <button type="button" className="secondary" onClick={close}>
            <T>取消</T>
          </button>
          <button className="primary" disabled={!ready}>
            <T>创建</T>
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
