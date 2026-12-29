import { useState } from 'react'
import { DECLINED } from '@shared/ask'
import type { Missing } from '@shared/workspaces'
import { T } from '@/lib/i18n'
import { Dialog } from '@/ui/Dialog'
import type { BranchOutcome, WorkspaceActions } from './hooks/useWorkspaceActions'

type Row = { state: 'creating' | 'done' | 'skipped' | 'failed'; error?: string }

/**
 * After a switch across a workspace: the repositories without the branch, each to be given it or left alone, or all of
 * them at once; and those that could not be switched, with why.
 */
export function BranchOutcomeDialog({ outcome, create, close }: { outcome: BranchOutcome; create: WorkspaceActions['create']; close: () => void }) {
  const { name, done, stash, missing, problems } = outcome
  const [rows, setRows] = useState<Record<string, Row>>({})
  const set = (id: string, row: Row) => setRows((all) => ({ ...all, [id]: row }))
  async function one(miss: Missing) {
    set(miss.repo.id, { state: 'creating' })
    const error = await create(miss, name, stash)
    set(miss.repo.id, error === undefined ? { state: 'done' } : { state: 'failed', error: error === DECLINED ? '操作已取消' : error })
  }
  const open = missing.filter((m) => !rows[m.repo.id] || rows[m.repo.id].state === 'failed')
  return (
    <Dialog title="切换到 {name}" vars={{ name }} close={close}>
      <div className="pad wsp-outcome">
        <p>
          <T vars={{ count: done, name }}>{'{count} 个仓库已切换到 {name}'}</T>
        </p>
        {!!missing.length && (
          <>
            <p>
              <T vars={{ count: missing.length, name }}>{'下列 {count} 个仓库没有分支 {name}，没有切换。要创建吗？'}</T>
            </p>
            <ul className="wsp-list">
              {missing.map((m) => {
                const row = rows[m.repo.id]
                return (
                  <li key={m.repo.id}>
                    <span className="wsp-what">
                      <strong>{m.repo.name}</strong>
                      <small>
                        {m.from ? (
                          <T vars={{ from: m.from }}>{'从 {from} 检出并跟踪'}</T>
                        ) : m.base ? (
                          <T vars={{ base: m.base }}>{'从当前分支 {base} 创建'}</T>
                        ) : (
                          <T>从当前提交创建</T>
                        )}
                      </small>
                      {row?.error && (
                        <small className="field-error">
                          <T>{row.error}</T>
                        </small>
                      )}
                    </span>
                    {!row || row.state === 'failed' ? (
                      <span className="wsp-acts">
                        <button type="button" className="secondary" onClick={() => void one(m)}>
                          {row ? <T>重试</T> : <T>创建</T>}
                        </button>
                        <button type="button" onClick={() => set(m.repo.id, { state: 'skipped' })}>
                          <T>跳过</T>
                        </button>
                      </span>
                    ) : (
                      <span className="wsp-state">
                        {row.state === 'creating' ? <T>创建中</T> : row.state === 'done' ? <T>已创建并切换</T> : <T>已跳过</T>}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {!!problems.length && (
          <>
            <p>
              <T vars={{ count: problems.length }}>{'下列 {count} 个仓库没有切换：'}</T>
            </p>
            <ul className="wsp-list">
              {problems.map((p) => (
                <li key={p.repo.id}>
                  <span className="wsp-what">
                    <strong>{p.repo.name}</strong>
                    <small>
                      <T>{p.reason}</T>
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <footer>
          <button type="button" className={open.length ? 'secondary' : 'primary'} onClick={close}>
            <T>完成</T>
          </button>
          {!!open.length && (
            <button type="button" className="primary" onClick={() => open.forEach((m) => void one(m))}>
              <T vars={{ count: open.length }}>{'全部创建（{count}）'}</T>
            </button>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
