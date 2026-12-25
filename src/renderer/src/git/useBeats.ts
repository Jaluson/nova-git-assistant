import { useMemo } from 'react'
import { branchKey } from '@/lib/format'
import { useRead } from './useRead'

/** How often each branch of a repository was committed to lately, by `branchKey`; empty until read. */
export function useBeats(id: string, refs: Parameters<typeof useRead>[1]): ReadonlyMap<string, number> {
  const { data } = useRead(id, refs, { op: 'beats' })
  return useMemo(() => new Map(data?.map((b) => [branchKey(b), b.recent])), [data])
}
