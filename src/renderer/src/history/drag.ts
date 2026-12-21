// Owner: R6. Dragging commits: onto another commit (fix up into it), onto a sidebar branch, and in the rebase panel.
// Every drag has a keyboard route: the commit menu (F), and Alt+Up/Down in the rebase panel.
import { useCallback, useState, type DragEvent, type HTMLAttributes } from 'react'
import type { Commit } from '../../../shared/ipc'
import type { Option } from '../components'
import { useTx } from '../i18n'
import { errorText } from '../session'
import {
  cherryPickPrompt,
  forecast,
  inform,
  loadModel,
  newBranchAt,
  rewriteBlock,
  toOption,
  withForecast,
} from './commitActions'
import { withExits } from './motion'
import { exitsOf, fixupInto, slotToIndex, toPlan } from './rebaseModel'
import { short, type Shared } from './types'
import '../styles/history-rewrite.css'

/** Data type of a dragged commit (its full hash), for drop targets outside the history such as sidebar branches. */
export const COMMIT_DRAG_TYPE = 'application/x-nova-commit'
/** Data type of a row dragged inside the rebase panel (its index). */
const ROW_DRAG_TYPE = 'application/x-nova-rebase-row'

/** The commit being dragged: a drag's data cannot be read before the drop, so the target checks come from here. */
let dragged: string | undefined

// ----------------------------------------------------------------- the tip

let tip: HTMLDivElement | undefined
/** A small label near the pointer that says what dropping would do (one element for the whole page). */
function showTip(text: string, x: number, y: number, deny: boolean) {
  if (!tip) {
    tip = document.createElement('div')
    tip.className = 'hx-dr-tip'
    tip.setAttribute('role', 'status')
    document.body.append(tip)
  }
  tip.textContent = text
  tip.dataset.deny = deny ? '' : 'no'
  tip.style.transform = `translate(${x + 14}px, ${y + 16}px)`
  tip.dataset.show = ''
}
function hideTip() {
  if (tip) delete tip.dataset.show
}

// ---------------------------------------------- dropping on another commit

/** Asks, with the foreseen conflicts, before folding `c` into the older commit `target` (a fixup). */
async function confirmFixup(shared: Shared, c: Commit, target: Commit) {
  try {
    const base = target.parents[0]
    if (!base) throw new Error('根提交不能整理')
    const model = fixupInto(await loadModel(shared, base), c.hash, target.hash)
    const plan = toPlan(model)
    const f = await forecast(shared, { kind: 'rewrite', plan })
    shared.prompt(
      withForecast(
        {
          title: '并入到 {target}',
          hint: '把 {hash} {subject} 作为 fixup 并入 {target}：文件改动合进它，{hash} 自己的说明不保留，之后的提交会重新应用。',
          vars: { hash: short(c.hash), subject: c.subject, target: short(target.hash) },
          fields: [],
          confirm: '并入',
          submit: () => {
            void withExits(exitsOf(model), () => shared.write({ op: 'rewrite', plan }))
          },
        },
        f,
      ),
    )
  } catch (e) {
    inform(shared, '无法整理提交', errorText(e))
  }
}

/**
 * Props for a history row: makes it draggable and a drop target. Spread onto the row element. Dropping a commit on
 * an older one folds it into that one; the target is lit and a tip says so (or why not) before the button is let go.
 */
export function useCommitDrag(shared: Shared, list: Commit[]): { rowProps: (hash: string) => HTMLAttributes<HTMLElement> } {
  const t = useTx()
  // `hash:ok` or `hash:deny` of the lit target, `hash` of the row being dragged.
  const [over, setOver] = useState('')
  const [lifted, setLifted] = useState('')

  const verdict = useCallback(
    (hash: string): { ok: boolean; why: string; from?: Commit; to?: Commit } => {
      const from = list.find((c) => c.hash === dragged)
      const to = list.find((c) => c.hash === hash)
      if (!from || !to || from.hash === to.hash) return { ok: false, why: '' }
      const own = rewriteBlock(shared, from)
      if (own) return { ok: false, why: own }
      const theirs = rewriteBlock(shared, to)
      if (theirs) return { ok: false, why: theirs }
      if (list.indexOf(to) < list.indexOf(from)) return { ok: false, why: '只能并入到更早的提交' }
      return { ok: true, why: '', from, to }
    },
    [list, shared],
  )
  const clear = () => {
    dragged = undefined
    setOver('')
    setLifted('')
    hideTip()
  }

  const rowProps = (hash: string): HTMLAttributes<HTMLElement> => {
    const lit = over.startsWith(hash + ':') ? over.slice(hash.length + 1) : undefined
    return {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        dragged = hash
        e.dataTransfer.setData(COMMIT_DRAG_TYPE, hash)
        e.dataTransfer.setData('text/plain', hash)
        e.dataTransfer.effectAllowed = 'copyMove'
        setLifted(hash)
      },
      onDragEnd: clear,
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!dragged || dragged === hash) return
        const v = verdict(hash)
        if (v.ok) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }
        setOver(hash + ':' + (v.ok ? 'ok' : 'deny'))
        showTip(
          v.ok
            ? t('松开即可并入 {hash}（fixup）', { hash: short(hash) })
            : v.why
              ? t('不能并入：{reason}', { reason: t(v.why) })
              : t('这里不能放'),
          e.clientX,
          e.clientY,
          !v.ok,
        )
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setOver((o) => (o.startsWith(hash + ':') ? '' : o))
        hideTip()
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        const v = verdict(hash)
        clear()
        if (!v.ok || !v.from || !v.to) return
        e.preventDefault()
        void confirmFixup(shared, v.from, v.to)
      },
      ...({ 'data-drop': lit, 'data-dragging': lifted === hash ? '' : undefined } as object),
    }
  }
  return { rowProps }
}

// ---------------------------------------------------- dropping on a branch

/**
 * What to do with a commit dropped on a branch: pick it onto that branch (only when it is the current one), or start
 * a new branch from it. With the drop `event` it is a menu at the pointer; without, a dialog.
 */
export function dropOnBranch(shared: Shared, hash: string, branch: string, event?: DragEvent<HTMLElement>) {
  const here = !shared.status.detached && branch === shared.status.branch
  const pick = () =>
    void window.nova
      .run(shared.id, { op: 'commitInfo', rev: hash })
      .then((c) => cherryPickPrompt(shared, c))
      .catch((e) => inform(shared, '无法拣选', errorText(e)))
  const fresh = () => newBranchAt(shared, hash)
  if (event) {
    const items: Option[] = [
      toOption(shared, {
        name: '拣选到该分支',
        reason: here ? '' : '请先切换到该分支',
        run: pick,
      }),
      ['从此新建分支…', fresh],
    ]
    shared.context(event, items)
    return
  }
  if (!here) return fresh()
  shared.prompt({
    title: '把 {hash} 放到 {branch}',
    vars: { hash: short(hash), branch },
    hint: '可以把它拣选到当前分支，也可以从它新建一个分支。',
    fields: [],
    confirm: '拣选到当前分支',
    submit: pick,
    alternative: { label: '从此新建分支…', submit: fresh },
  })
}

/** Props that make a sidebar branch row accept dragged commits. Spread them onto the row. */
export function branchDropProps(shared: Shared, branch: string): HTMLAttributes<HTMLElement> {
  const accepts = (e: DragEvent<HTMLElement>) => e.dataTransfer.types.includes(COMMIT_DRAG_TYPE)
  const unlight = (e: DragEvent<HTMLElement>) => delete e.currentTarget.dataset.drop
  return {
    onDragOver: (e) => {
      if (!accepts(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      e.currentTarget.dataset.drop = 'ok'
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) unlight(e)
    },
    onDrop: (e) => {
      if (!accepts(e)) return
      e.preventDefault()
      unlight(e)
      hideTip()
      dropOnBranch(shared, e.dataTransfer.getData(COMMIT_DRAG_TYPE), branch, e)
    },
  }
}

// ------------------------------------------------- reordering in the panel

export type RowReorder = {
  /** Original indices in the order to draw: the dragged row sits where it would land (not under reduced motion). */
  order: number[]
  /** The row being dragged (original index). */
  from?: number
  /** Reduced motion: the insertion slot to draw a line at (before the drawn row with this index). */
  slot?: number
  /** Props for the handle of the row with original index `i`. */
  handle: (i: number) => HTMLAttributes<HTMLElement>
  /** Props for the drawn row `d` (its position in `order`). */
  row: (d: number) => HTMLAttributes<HTMLElement>
}

/**
 * Drag-to-reorder for the rebase panel. By default the other rows make way while a row is dragged (the list is drawn
 * in its would-be order and moves with FLIP); with reduced motion nothing moves until the drop and an insertion line
 * shows the place. `move(from, to)` is called once, on the drop.
 */
export function useRowReorder(count: number, reduced: boolean, move: (from: number, to: number) => void): RowReorder {
  const [drag, setDrag] = useState<{ from: number; to: number; slot: number }>()
  const identity = Array.from({ length: count }, (_, i) => i)
  const order = drag && !reduced ? moveIndices(identity, drag.from, drag.to) : identity
  const end = () => setDrag(undefined)
  return {
    order,
    from: drag?.from,
    slot: drag && reduced ? drag.slot : undefined,
    handle: (i) => ({
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.setData(ROW_DRAG_TYPE, String(i))
        e.dataTransfer.effectAllowed = 'move'
        const row = e.currentTarget.closest('li')
        if (row) e.dataTransfer.setDragImage(row, 12, 16)
        setDrag({ from: i, to: i, slot: i })
      },
      onDragEnd: end,
    }),
    row: (d) => ({
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag || !e.dataTransfer.types.includes(ROW_DRAG_TYPE)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const r = e.currentTarget.getBoundingClientRect()
        const slot = d + (e.clientY > r.top + r.height / 2 ? 1 : 0)
        const to = reduced ? slotToIndex(drag.from, slot) : d
        setDrag((cur) => (cur && (cur.to !== to || cur.slot !== slot) ? { ...cur, to, slot } : cur))
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!drag) return
        e.preventDefault()
        const { from, to } = drag
        end()
        if (from !== to) move(from, to)
      },
    }),
  }
}

/** `indices` with the one at `from` moved to `to` (the same move `moveStep` makes on a plan). */
function moveIndices(indices: number[], from: number, to: number): number[] {
  const out = [...indices]
  const [moved] = out.splice(from, 1)
  out.splice(to, 0, moved!)
  return out
}
