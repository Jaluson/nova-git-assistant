// Owner: R4. The selected commit: message, facts, tags, files and the diff of the picked file.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  Folder,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  List,
  Tag,
} from 'lucide-react'
import type { Commit, DetailFile } from '../../../shared/ipc'
import { useRead, WorkspaceDiff, PathLabel, Stat, StatBar, FileIcon } from '../WorkspaceDiff'
import { Avatar, RefChips, type Option } from '../components'
import { Ago } from '../Ago'
import { tagActions } from '../tagActions'
import { remoteStates, remoteStateText } from '../useTagRemotes'
import { fullTime, parseRefs, splitPath } from '../format'
import { inlineCode, isPersonTrailer, parseMessage } from '../commitMessage'
import { T, useTx } from '../i18n'
import { commitActions, tagPrompt } from './commitActions'
import { Signature } from './Signature'
import { short, type Context, type Copy as CopyAction, type Shared } from './types'
import '../styles/history-detail.css'

/** Light Markdown for commit bodies: paragraphs, lists and `code`. */
function Inline({ text }: { text: string }) {
  return inlineCode(text).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
}

function MessageBody({ body }: { body: string }) {
  const { blocks, trailers } = useMemo(() => parseMessage(body), [body])
  const [open, setOpen] = useState(false)
  const lines = blocks.reduce((n, b) => n + (b.kind === 'p' ? b.text.split('\n').length : b.items.length), 0)
  const long = lines > 6
  const people = trailers.filter(isPersonTrailer)
  const others = trailers.filter((t) => !isPersonTrailer(t))
  return (
    <>
      {!!blocks.length && (
        <div className="ws-body-text selectable" data-clamp={(long && !open) || undefined}>
          {blocks.map((b, i) =>
            b.kind === 'p' ? (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            ) : b.ordered ? (
              <ol key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={i}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </ul>
            ),
          )}
        </div>
      )}
      {long && (
        <button className="ws-more-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown aria-hidden="true" />
          {open ? <T>收起</T> : <T vars={{ count: lines }}>{'展开全部（{count} 行）'}</T>}
        </button>
      )}
      {!!others.length && (
        <dl className="ws-trailers selectable">
          {others.map((t, i) => (
            <div key={i}>
              <dt>{t.key}</dt>
              <dd>{t.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!people.length && (
        <div className="ws-people">
          <span className="ws-stack" aria-hidden="true">
            {people.slice(0, 4).map((t, i) => (
              <Avatar key={i} name={t.name!} small />
            ))}
          </span>
          <span className="selectable">
            {people.map((t, i) => (
              <span key={i} title={`${t.key}: ${t.value}`}>
                {i > 0 && '、'}
                {t.name}
                <small>
                  {' '}
                  {/co-authored/i.test(t.key) ? <T>协作</T> : t.key.replace(/-by$/i, '')}
                </small>
              </span>
            ))}
          </span>
        </div>
      )}
    </>
  )
}

/** Files of a commit, flat or grouped under their folders. */
function FileList({
  files,
  path,
  pick,
  context,
  copy,
  tree,
  menu,
}: {
  files: DetailFile[]
  path: string
  pick: (path: string) => void
  context: Context
  copy: CopyAction
  tree: boolean
  /** Extra entries for a file's menu (history, blame, compare), given only where panels can be opened. */
  menu?: (file: DetailFile) => Option[]
}) {
  const t = useTx()
  const rows: ReactNode[] = []
  let folder: string | undefined
  const sorted = tree ? [...files].sort((a, b) => a.path.localeCompare(b.path)) : files
  for (const [index, f] of sorted.entries()) {
    const [dir, name] = splitPath(f.path)
    if (tree && dir !== folder) {
      folder = dir
      rows.push(
        <div key={'d' + dir} className="ws-folder" title={dir || t('仓库根目录')}>
          <Folder aria-hidden="true" />
          <span className="ws-clip">{dir ? dir.slice(0, -1) : <T>（根目录）</T>}</span>
        </div>,
      )
    }
    rows.push(
      <button
        className="ws-file ws-enter"
        style={{ '--i': index } as CSSProperties}
        data-nested={tree || undefined}
        key={f.path}
        data-current={f.path === path}
        aria-pressed={f.path === path}
        onClick={() => pick(f.path)}
        onContextMenu={(e) => context(e, [copy(f.path, '复制路径'), ...(menu?.(f) ?? [])])}
      >
        <b className="st" data-code={f.status}>
          {f.status}
        </b>
        {tree ? (
          <>
            <FileIcon path={f.path} />
            <span className="ws-path" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
              <span className="ws-name">{name}</span>
            </span>
          </>
        ) : (
          <PathLabel path={f.path} oldPath={f.oldPath} />
        )}
        <Stat added={f.added} removed={f.removed} />
      </button>,
    )
  }
  return (
    <div data-list className="ws-files">
      {rows}
    </div>
  )
}

/**
 * The tags on a commit: who made each and its message, and the last check of whether each remote has it
 * (the check itself talks to the remotes, so it only runs when asked, here or from the sidebar).
 */
function CommitTags({ commit, shared }: { commit: Commit; shared: Shared }) {
  const t = useTx()
  const { id, status, copy, context, write, tagRemotes } = shared
  const { data, message } = useRead(id, status, { op: 'tagInfo', hash: commit.hash })
  const { answers, checking, check } = tagRemotes
  if (data && !data.length) return null
  return (
    <section className="ws-tags" aria-label={t('标签')}>
      <div className="ws-tags-head">
        <span>
          <Tag aria-hidden="true" />
          <T>标签</T>
        </span>
        {!!status.remotes.length && !!data?.length && (
          <button className="secondary" disabled={checking} onClick={() => void check()}>
            {checking ? <T>检查中…</T> : answers ? <T>重新检查远程</T> : <T>检查远程</T>}
          </button>
        )}
      </div>
      {message ??
        data?.map((tag) => (
          <div className="ws-tag" key={tag.name}>
            <div className="ws-tag-line">
              <button
                className="ws-tag-name"
                title={t('标签 {name}：复制、推送或删除', { name: tag.name })}
                aria-haspopup="menu"
                onClick={(e) =>
                  context(e, tagActions(status, { name: tag.name, hash: commit.hash }, (text) => copy(text, '复制标签名').run(), write, tagRemotes.recheck))
                }
              >
                <b className="selectable">{tag.name}</b>
              </button>
              {tag.annotated && (
                <span className="badge" title={t('附注标签：带说明和署名')}>
                  <T>附注</T>
                </span>
              )}
              {tag.annotated && (
                <small className="ws-tag-by">
                  {tag.tagger} · <Ago date={tag.date} />
                </small>
              )}
            </div>
            {tag.message && <p className="ws-tag-message selectable">{tag.message}</p>}
            {answers && (
              <div className="ws-tag-remotes">
                {remoteStates(status.remotes, answers, tag).map((r) => (
                  <span key={r.remote} className="ws-tag-remote" data-state={r.state} title={r.error}>
                    <T vars={{ remote: r.remote }}>{remoteStateText[r.state]}</T>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
    </section>
  )
}

type RefKind = 'branch' | 'remote' | 'tag'

function ContainsList({
  commit,
  shared,
  jump,
}: {
  commit: Commit
  shared: Shared
  jump: (name: string, kind: RefKind) => (() => void) | undefined
}) {
  const t = useTx()
  const { data, message } = useRead(shared.id, shared.status, { op: 'contains', hash: commit.hash })
  if (!data) return <div className="hx-detail-contains-body">{message}</div>
  const groups: { kind: RefKind; label: string; names: string[] }[] = [
    { kind: 'branch', label: t('本地分支'), names: data.branches },
    { kind: 'remote', label: t('远程分支'), names: data.remotes },
    { kind: 'tag', label: t('标签'), names: data.tags },
  ]
  if (groups.every((g) => !g.names.length))
    return (
      <p className="hx-detail-muted">
        <T>没有分支或标签包含此提交</T>
      </p>
    )
  return (
    <div className="hx-detail-contains-body">
      {groups
        .filter((g) => g.names.length)
        .map((g) => (
          <div className="hx-detail-chiprow" key={g.kind}>
            <span className="hx-detail-chiplabel">{g.label}</span>
            {g.names.map((name) => {
              const go = jump(name, g.kind)
              return (
                <button
                  key={name}
                  className="hx-detail-chip"
                  data-kind={g.kind}
                  disabled={!go}
                  title={go ? t('在历史中定位 {name}', { name }) : name}
                  onClick={go}
                >
                  {g.kind === 'tag' ? <Tag aria-hidden="true" /> : <GitBranch aria-hidden="true" />}
                  <span className="hx-detail-clip">{name}</span>
                </button>
              )
            })}
          </div>
        ))}
      {data.more && (
        <p className="hx-detail-muted">
          <T>还有更多，只列出了一部分</T>
        </p>
      )}
    </div>
  )
}

/** Which branches and tags contain the commit. The read walks history, so it only runs when asked. */
function Contains({
  commit,
  shared,
  locate,
}: {
  commit: Commit
  shared: Shared
  locate?: (name: string, kind: RefKind) => void
}) {
  const t = useTx()
  const [asked, setAsked] = useState(false)
  const { status, goto } = shared
  useEffect(() => setAsked(false), [commit.hash])
  // Without a locate callback, the current branch and tags are found through the commits they are known to point at.
  const jump = (name: string, kind: RefKind) => {
    if (locate) return () => locate(name, kind)
    if (!goto) return undefined
    if (kind === 'tag') {
      const tag = status.tags.find((x) => x.name === name)
      return tag && (() => goto(tag.hash))
    }
    if (kind === 'branch' && name === status.branch && status.head) return () => goto(status.head!)
    return undefined
  }
  return (
    <section className="hx-detail-contains" data-testid="contains" aria-label={t('包含于')}>
      <button className="hx-detail-containshead" aria-expanded={asked} onClick={() => setAsked(!asked)}>
        <ChevronDown aria-hidden="true" data-open={asked || undefined} />
        <T>包含于</T>
        {!asked && (
          <small>
            <T>点击查看包含此提交的分支和标签</T>
          </small>
        )}
      </button>
      {asked && <ContainsList commit={commit} shared={shared} jump={jump} />}
    </section>
  )
}

export function CommitDetail({
  commit,
  loaded,
  choose,
  shared,
  byAuthor,
  children,
  locate,
}: {
  commit: Commit
  loaded: Set<string>
  choose: (hash: string) => void
  shared: Shared
  byAuthor: (author: string) => void
  /** Commits whose parent this is, from the loaded list; absent or empty disables the child arrow. */
  children?: string[]
  /** Finds a branch or tag in the history (the view knows where each one points); optional. */
  locate?: (name: string, kind: RefKind) => void
}) {
  const t = useTx()
  const { id, status, copy, context } = shared
  const { data, message } = useRead(id, status, { op: 'detail', hash: commit.hash })
  const [picked, select] = useState('')
  const [copied, setCopied] = useState(false)
  const [filesOpen, setFilesOpen] = useState(true)
  const [tree, setTree] = useState(false)
  const flow = useRef<HTMLDivElement>(null)
  const [subject, ...rest] = (data?.message ?? commit.subject).split('\n')
  const body = rest.join('\n').trim()
  const files = data?.files ?? []
  // The first file is shown right away; picking another scrolls its diff into view.
  const path = files.some((f) => f.path === picked) ? picked : (files[0]?.path ?? '')
  const file = files.find((f) => f.path === path)
  const pick = (next: string) => {
    select(next)
    requestAnimationFrame(() => flow.current?.querySelector('.ws-diff')?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind !== 'file' || files.length < 2) return
      const i = files.findIndex((f) => f.path === path)
      pick(files[(i + step + files.length) % files.length].path)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  })
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const fileMenu = shared.open
    ? (f: DetailFile): Option[] => {
        const open = shared.open!
        const items: Option[] = [['查看文件历史', () => open({ kind: 'fileHistory', path: f.path, hash: commit.hash })]]
        // A deleted file has no lines at the commit to attribute.
        if (f.status !== 'D') items.push(['逐行追溯（Blame）', () => open({ kind: 'blame', path: f.path, hash: commit.hash })])
        items.push(['与工作区比较此提交', () => open({ kind: 'compare', from: commit.hash, to: 'work' })])
        return items
      }
    : undefined
  const parent = commit.parents[0]
  const child = children?.[0]
  const total = files.reduce(
    (sum, f) => ({ added: sum.added + Math.max(0, f.added), removed: sum.removed + Math.max(0, f.removed) }),
    { added: 0, removed: 0 },
  )
  const committerDiffers = commit.committer !== commit.author
  // Rebases and amends give a later commit time; a few seconds' difference is just commit latency.
  const recommitted = Math.abs(Date.parse(commit.committerDate) - Date.parse(commit.date)) > 60_000
  return (
    <>
      <div className="ws-flow hx-detail-fade" ref={flow} key={commit.hash}>
        <div className="ws-info" aria-label={t('提交详情')}>
          <div className="ws-subject-row">
            <h2 className="selectable">{subject || <T>（无标题）</T>}</h2>
            <div className="ws-subject-tools">
              <button
                data-testid="commit-nav-parent"
                title={parent ? t('上一个（父）提交 {hash}', { hash: short(parent) }) : t('没有父提交')}
                aria-label={t('转到父提交')}
                disabled={!parent}
                onClick={() => parent && choose(parent)}
              >
                <ArrowUp />
              </button>
              <button
                data-testid="commit-nav-child"
                title={
                  child
                    ? children!.length > 1
                      ? t('下一个（子）提交 {hash}（共 {count} 个）', { hash: short(child), count: children!.length })
                      : t('下一个（子）提交 {hash}', { hash: short(child) })
                    : t('没有已加载的子提交')
                }
                aria-label={t('转到子提交')}
                disabled={!child}
                onClick={() => child && choose(child)}
              >
                <ArrowDown />
              </button>
              {shared.open && (
                <button
                  title={t('与当前工作区比较')}
                  aria-label={t('与工作区比较')}
                  onClick={() => shared.open!({ kind: 'compare', from: commit.hash, to: 'work' })}
                >
                  <GitCompare />
                </button>
              )}
              <button
                title={copied ? t('已复制') : t('复制提交哈希 {hash}', { hash: commit.hash })}
                aria-label={t('复制提交哈希')}
                onClick={() => {
                  copy(commit.hash, '复制提交哈希').run()
                  setCopied(true)
                }}
              >
                {copied ? <Check className="ok" /> : <Copy />}
              </button>
              <button title={t('在此创建标签…')} aria-label={t('在此创建标签')} onClick={() => tagPrompt(shared, commit)}>
                <Tag />
              </button>
              <button title={t('更多提交操作')} aria-label={t('提交操作')} onClick={(e) => context(e, commitActions(shared, commit))}>
                <Ellipsis />
              </button>
            </div>
          </div>
          {!!commit.refs && (
            <div className="ws-refs">
              <RefChips
                refs={parseRefs(commit.refs, status.remotes.map((r) => r.name))}
                onTag={(name, e) => {
                  const tag = status.tags.find((x) => x.name === name)
                  if (tag) context(e, tagActions(status, tag, (text) => copy(text, '复制标签名').run(), shared.write, shared.tagRemotes.recheck))
                }}
              />
            </div>
          )}
          {body && <MessageBody body={body} />}
          <dl className="ws-facts">
            <div>
              <dt>
                <T>作者</T>
              </dt>
              <dd className="selectable">
                <button
                  className="ws-author"
                  title={t('只看 {author} 的提交', { author: commit.author })}
                  onClick={() => byAuthor(commit.author)}
                >
                  <Avatar name={commit.author} small />
                  <strong>{commit.author}</strong>
                </button>
                <small title={fullTime(commit.date)}>
                  <Ago date={commit.date} />
                </small>
              </dd>
            </div>
            {(committerDiffers || recommitted) && (
              <div>
                <dt>
                  <T>提交者</T>
                </dt>
                <dd className="selectable">
                  {committerDiffers && <Avatar name={commit.committer} small />}
                  {committerDiffers && <strong>{commit.committer}</strong>}
                  <small title={fullTime(commit.committerDate)}>
                    <Ago date={commit.committerDate} />
                  </small>
                </dd>
              </div>
            )}
            <div>
              <dt>
                <T>时间</T>
              </dt>
              <dd className="selectable">{fullTime(commit.date)}</dd>
            </div>
            <div>
              <dt>
                <T>哈希</T>
              </dt>
              <dd>
                <button
                  className="ws-hash"
                  title={t('复制 {hash}', { hash: commit.hash })}
                  onClick={() => {
                    copy(commit.hash, '复制提交哈希').run()
                    setCopied(true)
                  }}
                >
                  <code>{short(commit.hash)}</code>
                  {copied ? <Check className="ok" /> : <Copy />}
                </button>
              </dd>
            </div>
            {data?.signature && data.signature.state !== 'none' && (
              <div>
                <dt>
                  <T>签名</T>
                </dt>
                <dd>
                  <Signature signature={data.signature} className="hx-detail-signature selectable" />
                </dd>
              </div>
            )}
            {!!commit.parents.length && (
              <div>
                <dt>
                  <T>父提交</T>
                </dt>
                <dd>
                  {commit.parents.map((hash) => (
                    <button
                      key={hash}
                      className="ws-hash"
                      title={loaded.has(hash) ? t('查看 {hash}', { hash }) : t('查看 {hash}（读取单个提交）', { hash })}
                      onClick={() => choose(hash)}
                    >
                      <code>{short(hash)}</code>
                    </button>
                  ))}
                </dd>
              </div>
            )}
          </dl>
          {status.tags.some((x) => x.hash === commit.hash) && <CommitTags commit={commit} shared={shared} />}
          <Contains commit={commit} shared={shared} locate={locate} />
          {message ||
            (data && !!files.length && (
              <>
                <div className="ws-files-head">
                  <button
                    className="ws-files-toggle"
                    aria-expanded={filesOpen}
                    onClick={() => setFilesOpen(!filesOpen)}
                  >
                    <ChevronDown aria-hidden="true" />
                    <T>更改的文件</T>
                    <span className="badge">{files.length}</span>
                  </button>
                  <Stat {...total} />
                  <StatBar {...total} />
                  <span className="ws-view-toggle" role="group" aria-label={t('文件列表显示方式')}>
                    <button aria-pressed={!tree} title={t('平铺列表')} aria-label={t('平铺列表')} onClick={() => setTree(false)}>
                      <List />
                    </button>
                    <button aria-pressed={tree} title={t('按目录分组')} aria-label={t('按目录分组')} onClick={() => setTree(true)}>
                      <FolderTree />
                    </button>
                  </span>
                </div>
                {filesOpen && (
                  <FileList files={files} path={path} pick={pick} context={context} copy={copy} tree={tree} menu={fileMenu} />
                )}
              </>
            ))}
        </div>
        {file ? (
          <WorkspaceDiff
            id={id}
            status={status}
            path={file.path}
            oldPath={file.oldPath}
            hash={commit.hash}
            side="commit"
            menu={context}
            flow
          />
        ) : (
          data &&
          !files.length && (
            <div className="ws-empty">
              <GitCommitHorizontal aria-hidden="true" />
              <span>
                <T>此提交没有文件变化</T>
              </span>
            </div>
          )
        )}
      </div>
      <div className="ws-overview-slot" />
    </>
  )
}
