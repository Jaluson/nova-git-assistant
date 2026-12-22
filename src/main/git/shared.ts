import type { Commit, DetailFile } from '../../shared/ipc'

// Helpers shared by the Git modules: output splitting, the commit log format and argument checks.
export const lines = (s: string) => s.split('\n').filter(Boolean)
export const records = (s: string) => s.split('\0').slice(0, -1)

export const COMMIT_FORMAT = '--format=%H%x00%P%x00%an%x00%aI%x00%cn%x00%cI%x00%s%x00%D'

export function parseCommits(fields: string[]): Commit[] {
  const commits: Commit[] = []
  for (let i = 0; i + 8 <= fields.length; i += 8) {
    const [hash, parents, author, date, committer, committerDate, subject, refs] = fields.slice(i, i + 8)
    commits.push({
      hash,
      parents: parents.split(' ').filter(Boolean),
      author,
      date,
      committer,
      committerDate,
      subject,
      refs,
    })
  }
  return commits
}

export function checkName(name: string) {
  if (/^[-+@]|[\s:~^?*[\\]|\.\.|@\{|^\.|\/$|\p{Cc}/u.test(name)) throw new Error('无效的分支或远程名称')
}

/** Arguments and input for a command that takes its paths on stdin, where a long list cannot exceed the command line. */
export const FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul']
export const pathInput = (paths: Iterable<string>) => ({ input: [...paths].map((p) => p + '\0').join('') })

export function checkPath(path: string) {
  if (
    /^[a-z]:/i.test(path) ||
    (process.platform === 'win32' && /[\\:]/.test(path)) ||
    path.split('/').some((part) => !part || part === '.' || part === '..' || /^\.git$/i.test(part))
  )
    throw new Error('无效的文件路径')
}

/** Line counts of `--numstat -z` output, keyed by (new) path. Binary files get -1. */
export function parseNumstat(numstat: string): Map<string, { added: number; removed: number }> {
  const stats = new Map<string, { added: number; removed: number }>()
  const n = records(numstat)
  for (let i = 0; i < n.length; i++) {
    const [added, removed, path] = n[i].split('\t')
    // Renames and copies leave the path empty and put old and new paths in the next two records.
    const target = path || n[(i += 2)]
    stats.set(target, {
      added: added === '-' ? -1 : Number(added),
      removed: removed === '-' ? -1 : Number(removed),
    })
  }
  return stats
}

/** Joins `--name-status -z` and `--numstat -z` output of the same diff by (new) path. */
export function parseDetailFiles(nameStatus: string, numstat: string): DetailFile[] {
  const stats = parseNumstat(numstat)
  const files: DetailFile[] = []
  const s = records(nameStatus)
  for (let i = 0; i < s.length; i++) {
    const status = s[i][0]
    const pair = status === 'R' || status === 'C'
    const oldPath = pair ? s[++i] : undefined
    const path = s[++i]
    files.push({
      path,
      ...(oldPath !== undefined && { oldPath }),
      status,
      ...(stats.get(path) ?? { added: 0, removed: 0 }),
    })
  }
  return files
}
