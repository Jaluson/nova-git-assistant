// Owner: R2. The graph layout the list draws: lanes per row, stable colors, folded runs.
import { useEffect, useMemo, useState } from 'react'
import type { Commit } from '../../../shared/ipc'
import { layoutGraph, placeholderLayout, type GraphInput, type GraphLayout } from '../commitGraph'
import type { DisplayPrefs } from './displayPrefs'
import type { GraphRequest, GraphResponse } from './graphWorker'

export type { GraphLayout, GraphRow, LayoutItem } from '../commitGraph'

/** Above this many commits the layout is computed in a Web Worker. */
export const WORKER_MIN = 4000
/** A worker that has not answered by then is given up on (a blocked module worker may fail silently). */
const WORKER_TIMEOUT = 10_000

type Pending = { request: GraphRequest; resolve: (layout: GraphLayout) => void; timer: ReturnType<typeof setTimeout> }
let worker: Worker | null | undefined // null: unavailable, compute on the main thread
let seq = 0
const pending = new Map<number, Pending>()

function giveUp() {
  worker?.terminate()
  worker = null
  // Everything still waiting is answered on the main thread, so no caller is left hanging.
  for (const [id, p] of [...pending]) {
    pending.delete(id)
    clearTimeout(p.timer)
    p.resolve(layoutGraph(p.request.commits, p.request.collapse, new Set(p.request.unfold)))
  }
}

function startWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    if (typeof Worker === 'undefined') throw new Error('no worker')
    const next = new Worker(new URL('./graphWorker.ts', import.meta.url), { type: 'module' })
    next.onmessage = ({ data }: MessageEvent<GraphResponse>) => {
      const p = pending.get(data.id)
      if (!p) return
      pending.delete(data.id)
      clearTimeout(p.timer)
      p.resolve(data.layout)
    }
    // A load failure (CSP, file://) and a crash both end up here.
    next.onerror = giveUp
    next.onmessageerror = giveUp
    worker = next
  } catch {
    worker = null
  }
  return worker
}

/** The layout of `list`, computed in the worker when there is one, else on the main thread after a tick. */
export function computeLayout(list: Commit[], collapse: boolean, unfold?: ReadonlySet<number>): Promise<GraphLayout> {
  const w = startWorker()
  if (!w) return new Promise((resolve) => setTimeout(() => resolve(layoutGraph(list, collapse, unfold)), 0))
  const id = ++seq
  const request: GraphRequest = {
    id,
    commits: list.map(({ hash, parents, refs }): GraphInput => ({ hash, parents, refs })),
    collapse,
    unfold: unfold ? [...unfold] : [],
  }
  return new Promise((resolve) => {
    pending.set(id, { request, resolve, timer: setTimeout(giveUp, WORKER_TIMEOUT) })
    try {
      w.postMessage(request)
    } catch {
      giveUp()
    }
  })
}

type Done = { list: Commit[]; collapse: boolean; unfold?: ReadonlySet<number>; layout: GraphLayout }

/**
 * The layout of `list` for the display preferences. Small lists are laid out in the render; large ones in a
 * worker, meanwhile showing the previous result (rows of unchanged commits) so the graph never goes blank.
 * `unfold` holds the first indexes of folds that are open. An older answer never replaces a newer request.
 */
export function useGraphLayout(list: Commit[], display: Pick<DisplayPrefs, 'collapse'>, unfold?: ReadonlySet<number>): GraphLayout {
  const { collapse } = display
  const big = list.length > WORKER_MIN
  const [done, setDone] = useState<Done>()
  useEffect(() => {
    if (!big) return
    // The cleanup marks this request stale, so answers arriving out of order are dropped.
    let current = true
    void computeLayout(list, collapse, unfold).then((layout) => current && setDone({ list, collapse, unfold, layout }))
    return () => {
      current = false
    }
  }, [big, list, collapse, unfold])
  return useMemo(() => {
    if (!big) return layoutGraph(list, collapse, unfold)
    if (done && done.list === list && done.collapse === collapse && done.unfold === unfold) return done.layout
    return placeholderLayout(list, done)
  }, [big, list, collapse, unfold, done])
}
