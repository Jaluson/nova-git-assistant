import { useState } from 'react'
import { Check, Ellipsis, FolderGit2, GitBranch, Globe, Plus, Search, Star } from 'lucide-react'
import { Group, menuAt, type Options, type Form, type Popup } from './components'
import type { Action, Command, Repo, State, Status } from '../../shared/ipc'
export const urlHint = '使用 HTTPS、SSH 或本地路径，不要在地址中填写密码或 Token。'
type Props = {
  state: State
  status?: Status
  manage: (a: Action) => void
  write: (c: Command) => void
  popup: (p: Popup) => void
  prompt: (f: Form) => void
  add: Options
}
export default function Sidebar({ state, status, manage, write, popup, prompt, add }: Props) {
  const [query, search] = useState('')
  const [picked, pick] = useState('')
  const current = state.repos[0]?.id
  const repoItems = (r: Repo): Options => [
    ['切换到此仓库', () => manage({ op: 'visit', id: r.id })],
    [r.star ? '取消收藏' : '收藏', () => manage({ op: 'star', id: r.id })],
    ['打开所在目录', () => manage({ op: 'open', id: r.id })],
    ['重新定位…', () => manage({ op: 'locate', id: r.id })],
    ['仅移除列表记录', () => manage({ op: 'forget', id: r.id })],
  ]
  const repos = state.repos
    .filter((r) => r.path.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b.star) - Number(a.star))
  const create = () =>
    prompt({
      title: '新建并切换分支',
      fields: ['分支名称'],
      submit: ([name]) => write({ op: 'create', name }),
    })
  function branches(remote: boolean) {
    return status?.branches
      .filter((b) => b.remote === remote)
      .map(({ name, upstream }) => {
        const active = !remote && !status.detached && status.branch === name
        const key = (remote ? 'r' : 'l') + name
        const change = () => write({ op: remote ? 'track' : 'switch', name })
        const items: Options = []
        if (!active)
          items.push(
            [remote ? '创建跟踪分支' : '切换分支', change],
            [
              '合并到当前分支',
              () =>
                prompt({
                  title: '合并分支',
                  fields: [],
                  hint: `将 ${name} 合并到 ${status.branch}，冲突需要手动解决。`,
                  submit: () => write({ op: 'merge', name }),
                }),
            ],
          )
        if (!remote) {
          items.push([
            '重命名…',
            () =>
              prompt({
                title: '重命名分支',
                fields: ['新名称'],
                initial: [name],
                submit: ([next]) => write({ op: 'rename', name, next }),
              }),
          ])
          if (!active) items.push(['删除分支…', () => write({ op: 'delete', name })])
        }
        return (
          <div
            key={key}
            className={'tree ' + (picked === key ? 'chosen' : '')}
            onContextMenu={(e) => popup(menuAt(e, items))}
          >
            <button
              className={active ? 'active' : ''}
              title={name + (upstream ? ' → ' + upstream : '')}
              onClick={() => pick(key)}
              onDoubleClick={() => !active && change()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !active) {
                  e.preventDefault()
                  change()
                }
              }}
            >
              {active ? <Check /> : <GitBranch />}
              <span>{name}</span>
            </button>
            <button title="分支操作" onClick={(e) => popup(menuAt(e, items))}>
              <Ellipsis />
            </button>
          </div>
        )
      })
  }
  return (
    <aside className="sidebar">
      <div className="search">
        <Search />
        <input
          aria-label="搜索仓库"
          placeholder="搜索仓库"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <Group
        name="仓库 · 最近访问"
        extra={
          <button
            title="添加仓库"
            onClick={(e) => {
              e.preventDefault()
              popup(menuAt(e, add))
            }}
          >
            <Plus />
          </button>
        }
      >
        {repos.map((r) => (
          <div
            key={r.id}
            className={'tree ' + (current === r.id ? 'chosen' : '')}
            onContextMenu={(e) => popup(menuAt(e, repoItems(r)))}
          >
            <button
              title={r.path}
              onClick={() => {
                if (current !== r.id) manage({ op: 'visit', id: r.id })
              }}
              onDoubleClick={() => manage({ op: 'open', id: r.id })}
            >
              {r.star ? <Star fill="currentColor" /> : <FolderGit2 />}
              <span>{r.name}</span>
            </button>
            <button title="仓库操作" onClick={(e) => popup(menuAt(e, repoItems(r)))}>
              <Ellipsis />
            </button>
          </div>
        ))}
        {!repos.length && <div className="hint">{query ? '未匹配到仓库' : '暂无仓库'}</div>}
      </Group>
      {status && (
        <>
          <Group
            name="本地分支"
            extra={
              <button
                title="新建分支"
                onClick={(e) => {
                  e.preventDefault()
                  create()
                }}
              >
                <Plus />
              </button>
            }
          >
            {branches(false)}
            {!status.branches.some((b) => !b.remote) && <div className="hint">首次提交后显示分支</div>}
          </Group>
          <Group
            name="远程仓库"
            extra={
              <button
                title="添加远程仓库"
                onClick={(e) => {
                  e.preventDefault()
                  prompt({
                    title: '添加远程仓库',
                    hint: urlHint,
                    fields: ['名称', '地址'],
                    initial: ['origin'],
                    submit: ([name, url]) => write({ op: 'addRemote', name, url }),
                  })
                }}
              >
                <Plus />
              </button>
            }
          >
            {status.remotes.map(({ name, url }) => {
              const items: Options = [
                [
                  '修改地址…',
                  () =>
                    prompt({
                      title: `编辑 ${name}`,
                      hint: urlHint,
                      fields: ['地址'],
                      initial: [url],
                      submit: ([url]) => write({ op: 'editRemote', name, url }),
                    }),
                ],
                ['移除远程…', () => write({ op: 'removeRemote', name })],
              ]
              return (
                <div key={name} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button title={url} onClick={(e) => popup(menuAt(e, items))}>
                    <Globe />
                    <span>{name}</span>
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
            {!status.remotes.length && <div className="hint">尚未配置远程</div>}
            {branches(true)}
          </Group>
        </>
      )}
    </aside>
  )
}
