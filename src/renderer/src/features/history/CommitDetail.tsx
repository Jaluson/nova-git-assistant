// The selected commit: message, facts, tags, files and the diff of the picked file.
import { scrollEdges } from '@/motion/edges'
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Glyph, IconArrowDown, IconArrowUp, IconBranch, IconChevronDown, IconCommit, IconFolder, IconMore, IconSparkle, IconTag } from '@/icons'
import type { Commit, DetailFile } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime, parseRefs, splitPath } from '@/lib/format'
import { single } from '@/lib/press'
import { Avatar } from '@/ui/Avatar'
import { CopyButton } from '@/ui/CopyButton'
import type { Option } from '@/ui/Menu'
import { Ago } from '@/ui/Ago'
import { tip } from '@/ui/Tooltip'
import { EmptyState } from '@/ui/EmptyState'
import { Panel } from '@/ui/Panel'
import { inlineCode, isPersonTrailer, parseMessage } from '@/git/commitMessage'
import type { Context, Copy as CopyAction } from '@/git/context'
import { FileRow, FileRows } from '@/git/FileRows'
import { Stat, StatBar } from '@/git/Stat'
import { AiPanel } from '@/git/AiPanel'
import { useRead } from '@/git/useRead'
import { tagActions } from '@/git/tagActions'
import { remoteStates, remoteStateText } from '@/git/useTagRemotes'
import { Ui } from '@/git/services'
import { RefChips } from '@/git/RefChips'
import { IgnoredTag } from '@/git/IgnoredTag'
import { useIgnored } from '@/git/ignoredMerge'
import { WorkspaceDiff } from '@/features/diff'
import { type Shared, short } from './types'
import { commitActions } from './commitActions'
import { Signature } from './Signature'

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
          <IconChevronDown aria-hidden="true" />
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
              <span key={i} {...tip(`${t.key}: ${t.value}`)}>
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
  for (const f of sorted) {
    const [dir] = splitPath(f.path)
    if (tree && dir !== folder) {
      folder = dir
      rows.push(
        <div key={'d' + dir} className="ws-folder" {...tip(dir || t('仓库根目录'))}>
          <IconFolder aria-hidden="true" />
          <span className="ws-clip">{dir ? dir.slice(0, -1) : <T>（根目录）</T>}</span>
        </div>,
      )
    }
    rows.push(
      <FileRow
        key={f.path}
        file={f}
        current={f.path === path}
        pick={pick}
        nested={tree}
        onContextMenu={(e) => context(e, [copy(f.path, '复制路径'), ...(menu?.(f) ?? [])])}
      />,
    )
  }
  return <FileRows>{rows}</FileRows>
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
          <IconTag aria-hidden="true" />
          <T>标签</T>
        </span>
        {!!status.remotes.length && !!data?.length && (
          <button className="secondary" disabled={checking} onClick={() => void check()}>
            {checking && <span className="spinner" aria-hidden="true" />}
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
                {...tip(t('标签 {name}：复制、推送或删除', { name: tag.name }))}
                aria-haspopup="menu"
                onClick={(e) =>
                  context(e, tagActions(status, { name: tag.name, hash: commit.hash }, (text) => copy(text, '复制标签名').run(), write, tagRemotes.recheck))
                }
              >
                <b className="selectable">{tag.name}</b>
              </button>
              {tag.annotated && (
                <span className="badge" {...tip(t('附注标签：带说明和署名'))}>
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
                  <span key={r.remote} className="ws-tag-remote" data-state={r.state} {...tip(r.error)}>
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
  jump: (name: string, kind: RefKind) => () => void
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
                  {...tip(t('在历史中定位 {name}', { name }))}
                  onClick={go}
                >
                  {g.kind === 'tag' ? <IconTag aria-hidden="true" /> : <IconBranch aria-hidden="true" />}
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

/** The file of a commit whose changes are on screen. */
export type ViewedFile = { hash: string; path: string; deleted: boolean }

export function CommitDetail({
  commit,
  passing,
  late,
  loaded,
  choose,
  shared,
  byAuthor,
  children,
  locate,
  viewing,
}: {
  commit: Commit
  /** Another commit is picked and about to take this one's place: nothing here can be acted on any more. */
  passing?: boolean
  /** The wait for it ran out: its loading placeholder shows at once. */
  late?: boolean
  loaded: Set<string>
  choose: (hash: string) => void
  shared: Shared
  byAuthor: (author: string) => void
  /** Commits whose parent this is, from the loaded list; absent or empty disables the child arrow. */
  children?: string[]
  /** Finds a branch or tag in the history (the view knows where each one points). */
  locate: (name: string, kind: RefKind) => void
  /** Told which file is shown, and that none is once this leaves. */
  viewing: (file: ViewedFile | undefined) => void
}) {
  const t = useTx()
  const { id, status, copy, context } = shared
  const ignored = useIgnored(id)
  const { data, message } = useRead(id, status, { op: 'detail', hash: commit.hash })
  // Under the list there is room for the files and the diff side by side; beside it they follow each other.
  const split = useContext(Ui)!.prefs.historyLayout === 'bottom'
  const [picked, select] = useState('')
  const [filesOpen, setFilesOpen] = useState(true)
  const [tree, setTree] = useState(false)
  const [containing, setContaining] = useState(false)
  /** The commit an explanation was asked about. */
  const [explaining, explain] = useState<string>()
  const [answering, setAnswering] = useState(false)
  useEffect(() => setContaining(false), [commit.hash])
  const flow = useRef<HTMLDivElement>(null)
  useEffect(() => scrollEdges(flow.current), [])
  const [subject, ...rest] = (data?.message ?? commit.subject).split('\n')
  const body = rest.join('\n').trim()
  const files = data?.files ?? []
  // The first file is shown right away; picking another scrolls its diff into view.
  const path = files.some((f) => f.path === picked) ? picked : (files[0]?.path ?? '')
  const file = files.find((f) => f.path === path)
  useEffect(() => {
    viewing(file && !passing ? { hash: commit.hash, path: file.path, deleted: file.status === 'D' } : undefined)
    return () => viewing(undefined)
  }, [commit.hash, file?.path, passing])
  const pick = (next: string) => {
    select(next)
    if (!split) requestAnimationFrame(() => flow.current?.querySelector('.ws-diff')?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    const onNav = (e: Event) => {
      const { kind, step } = (e as CustomEvent<{ kind: string; step: number }>).detail
      if (kind !== 'file' || files.length < 2 || passing) return
      const i = files.findIndex((f) => f.path === path)
      pick(files[(i + step + files.length) % files.length].path)
    }
    addEventListener('nova:nav', onNav)
    return () => removeEventListener('nova:nav', onNav)
  })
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
      <div className={(split ? 'hx-under' : 'ws-flow') + ' hx-detail-fade'} ref={flow} inert={passing || undefined} data-late={late || undefined} data-divider={!split || undefined}>
        <Sheet on={split}>
        <div className="ws-info" aria-label={t('提交详情')}>
          <div className="ws-subject-row">
            <h2 className="selectable">{subject || <T>（无标题）</T>}</h2>
            <div className="ws-subject-tools tray">
              <button
                data-testid="commit-nav-parent"
                {...tip(parent ? t('上一个（父）提交 {hash}', { hash: short(parent) }) : t('没有父提交'))}
                aria-label={t('转到父提交')}
                disabled={!parent}
                onClick={() => parent && choose(parent)}
              >
                <IconArrowUp />
              </button>
              <button
                data-testid="commit-nav-child"
                {...tip(child
                    ? children!.length > 1
                      ? t('下一个（子）提交 {hash}（共 {count} 个）', { hash: short(child), count: children!.length })
                      : t('下一个（子）提交 {hash}', { hash: short(child) })
                    : t('没有已加载的子提交'))}
                aria-label={t('转到子提交')}
                disabled={!child}
                onClick={() => child && choose(child)}
              >
                <IconArrowDown />
              </button>
              <button
                {...tip(t('AI 解释这次提交'))}
                aria-label={t('AI 解释这次提交')}
                aria-pressed={explaining === commit.hash}
                data-ai-busy={answering || undefined}
                onClick={single(() => explain(explaining === commit.hash ? undefined : commit.hash))}
              >
                <IconSparkle />
              </button>
              <button {...tip(t('更多提交操作'))} aria-label={t('提交操作')} onClick={(e) => context(e, commitActions(shared, commit), t('提交操作'))}>
                <IconMore />
              </button>
            </div>
          </div>
          <div className="ws-facts">
            <IgnoredTag marked={ignored.has(commit.hash)} />
            {/* Who and when, signed under the subject; what else there is to say of the commit follows on one line. */}
            <div className="ws-sign">
              <Avatar name={commit.author} />
              <button
                className="ws-author"
                {...tip(t('只看 {author} 的提交', { author: commit.author }))}
                onClick={() => byAuthor(commit.author)}
              >
                <strong>{commit.author}</strong>
              </button>
              <span className="ws-when selectable">{fullTime(commit.date)}</span>
            </div>
            {(committerDiffers || recommitted) && (
              <span className="ws-committer selectable">
                <T>提交者</T>
                {committerDiffers && <strong>{commit.committer}</strong>}
                <span>{fullTime(commit.committerDate)}</span>
              </span>
            )}
            <CopyButton
              className="ws-hash"
              {...tip(t('复制 {hash}', { hash: commit.hash }))}
              iconLast
              copy={() => copy(commit.hash, '复制提交哈希').run()}
            >
              <code>{short(commit.hash)}</code>
            </CopyButton>
            {/* A single parent is one arrow away; the several of a merge are listed. */}
            {commit.parents.length > 1 && (
              <span>
                <T>父提交</T>
                {commit.parents.map((hash) => (
                  <button
                    key={hash}
                    className="ws-hash"
                    {...tip(loaded.has(hash) ? t('查看 {hash}', { hash }) : t('查看 {hash}（读取单个提交）', { hash }))}
                    onClick={() => choose(hash)}
                  >
                    <code>{short(hash)}</code>
                  </button>
                ))}
              </span>
            )}
            {/* The read walks history, so it only runs when asked. */}
            <button
              className="hx-detail-containshead"
              data-testid="contains-toggle"
              aria-expanded={containing}
              {...tip(t('点击查看包含此提交的分支和标签'))}
              onClick={() => setContaining(!containing)}
            >
              <T>包含于</T>
              <IconChevronDown aria-hidden="true" data-open={containing || undefined} />
            </button>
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
            {data?.signature && data.signature.state !== 'none' && (
              <Signature signature={data.signature} className="hx-detail-signature selectable" />
            )}
          </div>
          {explaining === commit.hash && (
            <AiPanel
              key={commit.hash}
              title="AI 解释这次提交"
              request={(job) => ({ op: 'explain', repo: id, job, target: { kind: 'commit', hash: commit.hash } })}
              close={() => explain(undefined)}
              working={setAnswering}
            />
          )}
          {containing && (
            <section className="hx-detail-contains" data-testid="contains" aria-label={t('包含于')}>
              <ContainsList commit={commit} shared={shared} jump={(name, kind) => () => locate(name, kind)} />
            </section>
          )}
          {body && <MessageBody body={body} />}
          {status.tags.some((x) => x.hash === commit.hash) && <CommitTags commit={commit} shared={shared} />}
          {message ||
            (data && !!files.length && (
              <>
                <div className="ws-files-head">
                  <button
                    className="ws-files-toggle"
                    aria-expanded={filesOpen}
                    onClick={() => setFilesOpen(!filesOpen)}
                  >
                    <IconChevronDown aria-hidden="true" />
                    <T>更改的文件</T>
                    <span className="badge">{files.length}</span>
                  </button>
                  <Stat {...total} />
                  <StatBar {...total} />
                  <span className="spacer" />
                  <button
                    className="ws-view-toggle"
                    aria-pressed={tree}
                    {...tip(tree ? t('切换为平铺列表') : t('按文件夹分组'))}
                    aria-label={tree ? t('切换为平铺列表') : t('按文件夹分组')}
                    onClick={() => setTree(!tree)}
                  >
                    <Glyph name={tree ? 'rows' : 'listTree'} />
                  </button>
                </div>
                {filesOpen && (
                  <FileList files={files} path={path} pick={pick} context={context} copy={copy} tree={tree} menu={fileMenu} />
                )}
              </>
            ))}
        </div>
        </Sheet>
        <Sheet on={split}>
        {file ? (
          <WorkspaceDiff
            id={id}
            status={status}
            path={file.path}
            oldPath={file.oldPath}
            hash={commit.hash}
            side="commit"
            menu={context}
            flow={!split}
          />
        ) : (
          data &&
          !files.length && (
            <EmptyState icon={<IconCommit aria-hidden="true" />} text={<T>此提交没有文件变化</T>} />
          )
        )}
        </Sheet>
      </div>
      {!split && <div className="ws-overview-slot" />}
    </>
  )
}

/** A sheet of its own when there is room for two side by side; else its content joins the one around it. */
function Sheet({ on, children }: { on?: boolean; children: ReactNode }) {
  if (!on) return children
  return (
    <Panel>{children}</Panel>
  )
}
