// Sample content only. Names, repositories and commits are made up.
const D = (s) => s.trim().split('\n').map((l) => {
  if (l[0] === '@') return { t: 'hunk', s: l.slice(1).trim() }
  return { t: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '', s: l.slice(2) }
})
export const diffs = {
  'session.ts': D(`
@ 42  restoreSession
  export async function restoreSession(id: string) {
    const saved = await store.read(id)
-   if (!saved) return null
+   if (!saved) {
+     log.info('没有可恢复的会话', id)
+     return emptySession(id)
+   }
  
    // 旧版本没有保存滚动位置
-   return { ...saved, scroll: 0 }
+   return { ...saved, scroll: saved.scroll ?? 0 }
  }
@ 78  saveDraft
  export function saveDraft(repo: Repo, text: string) {
-   localStorage.setItem('draft', text)
+   localStorage.setItem('draft:' + repo.id, text)
    emit('draft', repo.id)
  }
@ 103  closeSession
  export function closeSession(id: string) {
    const open = sessions.get(id)
+   if (open?.dirty) saveDraft(open.repo, open.text)
    sessions.delete(id)
  }`),
  'TabStrip.tsx': D(`
@ 1  new file
+ import { useSharedIndicator } from '@/motion'
+ import { Tabs } from '@/ui'
+ 
+ export function TabStrip({ repos, active, onOpen }: Props) {
+   const mark = useSharedIndicator(active)
+   return (
+     <Tabs label="打开的仓库" indicator={mark}>
+       {repos.map((repo) => (
+         <Tab key={repo.id} repo={repo} onOpen={onOpen} />
+       ))}
+     </Tabs>
+   )
+ }`),
  'README.md': D(`
@ 12  使用
  ## 使用
  
- 从侧栏选择一个仓库。
+ 从侧栏选择一个仓库，它会在新的标签页中打开。
+ 同一个仓库只会有一个标签页。
  
  ## 快捷键`),
}
const c = (m, w, t, refs) => ({ h: '', m, w, t, refs })
const hash = (i, s) => ((i + 7) * 2654435761 + s * 40503 >>> 0).toString(16).padStart(8, '0').slice(0, 7)
const history = (seed, list, topo) => ({ commits: list.map((x, i) => ({ ...x, h: hash(i, seed), id: seed + '-' + i })), topo })
const older = ['减少启动时的磁盘读取', '修正重命名文件的统计', '为空仓库补上说明', '合并列表的重复请求', '整理错误提示的用词', '分支名支持中文搜索', '调整侧栏的默认宽度', '缓存提交头像', '修复窄窗口下的换行', '更新许可证年份', '初始提交']
const topoA = [[0, [1]], [0, [2]], [0, [3]], [0, [4, 5]], [0, [7]], [1, [6]], [1, [8]], [0, [8]], [0, [9]], [0, [10, 11]], [0, [12]], [1, [12]]]
for (let i = 12; i < 12 + older.length; i++) topoA.push([0, i === 11 + older.length ? [] : [i + 1]])
const ppl = ['林溪', '周野', '陈默', '许言']
const tail = older.map((m, i) => c(m, ppl[i % 4], `12 月 ${12 - i} 日`))
export const repos = {
  nova: {
    name: 'nova-git', branch: 'main', ahead: 3, behind: 0, up: 'origin/main', unpushed: 3,
    files: [['src/lib', 'session.ts', 'M', 6, 3], ['src/app', 'TabStrip.tsx', 'A', 13, 0], ['', 'README.md', 'M', 2, 1]], staged: [],
    branches: ['main', 'feature/split-view', 'feature/tabs', 'fix/scroll-jump'], remotes: ['origin/main', 'origin/release'], tags: ['v2.3.0', 'v2.2.1'],
    ...history(3, [
      c('修复切换仓库时草稿丢失的问题', '林溪', '10 分钟前', ['main']), c('历史列表支持用键盘多选', '林溪', '1 小时前'), c('整理设置页的文案', '周野', '3 小时前'),
      c('合并 feature/split-view', '林溪', '昨天', ['~origin/main']), c('更新应用框架版本', '陈默', '昨天'), c('并排差异同步滚动', '周野', '昨天', ['feature/split-view']),
      c('并排差异的初版布局', '周野', '2 天前'), c('修复长路径的截断位置', '许言', '2 天前'), c('发布 2.3.0', '陈默', '3 天前', ['#v2.3.0']),
      c('合并 fix/scroll-jump', '林溪', '4 天前'), c('列表在刷新后保持位置', '许言', '4 天前'), c('修复滚动时的跳动', '许言', '4 天前', ['fix/scroll-jump']), ...tail], topoA),
  },
  site: {
    name: 'website', branch: 'main', ahead: 2, behind: 1, up: 'origin/main', unpushed: 2,
    files: [['pages', 'download.md', 'M', 4, 2], ['styles', 'hero.css', 'D', 0, 38]], staged: [['pages', 'index.md', 'M', 9, 5]],
    branches: ['main', 'redesign'], remotes: ['origin/main'], tags: [],
    ...history(11, [c('首页换成新的截图', '许言', '25 分钟前', ['main']), c('下载页写明系统要求', '许言', '2 小时前'), c('修正导航的焦点顺序', '周野', '昨天', ['~origin/main']), ...tail],
      [[0, [1]], [0, [2]], [0, [3]], ...tail.map((_, i) => [0, i === tail.length - 1 ? [] : [i + 4]])]),
  },
  api: {
    name: 'api-gateway', branch: 'develop', ahead: 0, behind: 0, up: 'origin/develop', unpushed: 0, files: [], staged: [],
    branches: ['develop', 'main'], remotes: ['origin/develop', 'origin/main'], tags: ['v1.8.0'],
    ...history(29, [c('限流规则支持按路径配置', '陈默', '昨天', ['develop', '~origin/develop']), c('补充超时重试的测试', '陈默', '2 天前'), ...tail],
      [[0, [1]], [0, [2]], ...tail.map((_, i) => [0, i === tail.length - 1 ? [] : [i + 3]])]),
  },
}
