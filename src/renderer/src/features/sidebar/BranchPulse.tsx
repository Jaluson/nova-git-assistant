import { createContext, type ReactNode, useContext } from 'react'
import { useBeats } from '@/git/useBeats'
import { branchKey } from '@/lib/format'
import { Pulse } from '@/ui/Pulse'

const Beats = createContext<ReadonlyMap<string, number>>(new Map())

/** Reads the heartbeats of a repository's branches once, for all the branch rows inside. */
export function BranchBeats({ id, refs, children }: { id: string; refs: Parameters<typeof useBeats>[1]; children: ReactNode }) {
  return <Beats.Provider value={useBeats(id, refs)}>{children}</Beats.Provider>
}

/** The heartbeat of one branch, from how often it was committed to lately. The overview reads the same. */
export function BranchPulse({ name, remote }: { name: string; remote: boolean }) {
  return <Pulse commits={useContext(Beats).get(branchKey({ name, remote }))} />
}
