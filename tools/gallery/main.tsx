import { type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/index.css'
import './gallery.css'
import * as Art from '@/art'
import { Glyph, IconBranch, type IconName, IconCopy, IconFetch, IconPaneLeft, IconPlus, IconSearch, IconTrash } from '@/icons'
import { paths } from '@/icons/paths'
import { LangProvider } from '@/lib/i18n'
import { Avatar } from '@/ui/Avatar'
import { Button, IconButton } from '@/ui/Button'
import { Dialog, Prompt } from '@/ui/Dialog'
import { EmptyState } from '@/ui/EmptyState'
import { Scene } from '@/ui/Glass'
import { Glide } from '@/ui/Glide'
import { Group } from '@/ui/Group'
import { Menu, type Popup } from '@/ui/Menu'
import { Panel } from '@/ui/Panel'
import { Segmented } from '@/ui/Segmented'
import { Select } from '@/ui/Select'
import { Skeleton, SkeletonRows } from '@/ui/Skeleton'
import { Switch } from '@/ui/Switch'
import { type Toasted, Toasts } from '@/ui/Toast'
import { TooltipHost } from '@/ui/Tooltip'

const query = new URLSearchParams(location.search)
const root = document.documentElement
type Theme = 'light' | 'dark'
function look(theme: string, backdrop: string) {
  root.dataset.theme = theme
  root.toggleAttribute('data-dark', theme === 'dark')
  root.dataset.backdrop = backdrop
  root.toggleAttribute('data-solid', backdrop === 'plain')
  root.dataset.accent = query.get('accent') ?? 'mist'
}
look(query.get('theme') ?? 'light', query.get('backdrop') ?? 'mountains')

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <Panel>
    <h2>{title}</h2>
    <div className="part">{children}</div>
  </Panel>
)
const nothing = () => {}

function Gallery() {
  const [theme, setTheme] = useState<Theme>(query.get('theme') === 'dark' ? 'dark' : 'light')
  const [backdrop, setBackdrop] = useState(query.get('backdrop') ?? 'mountains')
  const [view, setView] = useState('changes')
  const [file, setFile] = useState('README.md')
  const [on, setOn] = useState(true)
  const [popup, setPopup] = useState<Popup | undefined>(query.has('menu') ? { x: 60, y: 90, items: items() } : undefined)
  const [open, setOpen] = useState(query.get('dialog') ?? '')
  const [toasts, setToasts] = useState<Toasted[]>(query.has('toast') ? [{ key: 1, message: '已提交', action: ['撤销', nothing] }, { key: 2, message: '推送被拒绝：远程有新的提交，请先拉取', tone: 'error' }] : [])
  look(theme, backdrop)
  return (
    <LangProvider value={{ primaryLang: 'zh', secondaryLang: 'off' }}>
      <Scene light>
        <main className="gallery">
          <div className="gallery-bar">
            <Segmented label="主题" value={theme} options={[['light', '浅色'], ['dark', '深色']]} onChange={setTheme} />
            <Segmented label="背景" value={backdrop} options={[['mountains', '山雾'], ['lake', '湖面'], ['leaves', '窗光'], ['plain', '纯色']]} onChange={setBackdrop} />
          </div>
          <Part title="按钮">
            <Button variant="primary">提交到 main</Button>
            <Button variant="primary" busy>提交中</Button>
            <Button variant="primary" disabled>提交</Button>
            <Button icon={IconPlus}>新建分支</Button>
            <Button disabledReason="请先填写说明">不可用</Button>
            <Button variant="ghost" icon={IconFetch}>Fetch</Button>
            <Button variant="danger" icon={IconTrash}>删除</Button>
            <Button size="small">小按钮</Button>
            <IconButton icon={IconPaneLeft} label="显示或隐藏侧栏" shortcut="Ctrl+B" />
            <IconButton icon={IconSearch} label="搜索" pressed />
            <IconButton icon={IconCopy} label="复制" size="small" />
          </Part>
          <Part title="选择">
            <Segmented label="视图" value={view} options={[['changes', '工作区'], ['history', '历史'], ['insights', '概况']]} onChange={setView} />
            <Segmented label="停用" value="a" options={[['a', '不可用'], ['b', '选项']]} onChange={nothing} disabled />
            <Switch label="开关" checked={on} onChange={setOn} />
            <Switch label="关" checked={false} onChange={nothing} />
            <Switch label="停用" checked disabled onChange={nothing} />
            <Select label="拉取方式" value="ff" options={[{ value: 'ff', label: '仅快进', tag: '默认' }, { value: 'merge', label: '合并' }]} onChange={nothing} />
            <label className="tick"><input type="checkbox" defaultChecked />已选</label>
            <label className="tick"><input type="checkbox" />未选</label>
            <label className="tick"><input type="checkbox" ref={(el) => { if (el) el.indeterminate = true }} />部分</label>
            <label className="tick"><input type="checkbox" disabled />停用</label>
          </Part>
          <Part title="输入">
            <input placeholder="提交说明" />
            <input defaultValue="feat: 标签页" />
            <input defaultValue="a b" aria-invalid="true" />
            <textarea placeholder="详细说明（可选）" />
            <kbd>Ctrl</kbd><kbd>Enter</kbd>
            <span className="badge">12</span>
            <Avatar name="Aina Wang" /><Avatar name="陈" small /><Avatar name="Li Ming" small /><Avatar name="nova-git-assistant" tile />
            <span className="spinner" />
          </Part>
          <Part title="浮层">
            <Button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPopup({ x: r.left, y: r.bottom + 4, items: items() }) }}>菜单</Button>
            <Button onClick={() => setOpen('confirm')}>弹窗</Button>
            <Button onClick={() => setOpen('prompt')}>输入弹窗</Button>
            <Button onClick={() => setToasts((l) => [...l, { key: Date.now(), message: '已推送到 origin', action: ['查看', nothing] }])}>提示条</Button>
          </Part>
          <Part title="列表与加载">
            <div className="wide"><Group name="分支" count={3}><button><IconBranch />main</button><button><IconBranch />feature/tabs</button></Group></div>
            <Glide className="wide rows" chosen="[aria-pressed='true']">
              {['README.md', 'src/main/index.ts', 'package.json'].map((f) => <button key={f} aria-pressed={f === file} onClick={() => setFile(f)}>{f}</button>)}
            </Glide>
            <div className="wide"><Skeleton /></div>
            <div className="wide"><SkeletonRows rows={4} /></div>
          </Part>
          <Part title="空与错误">
            <EmptyState icon={<Art.NoResultsArt />} title="没有匹配的提交" text="换一个关键词，或清除筛选。" action={<Button>清除筛选</Button>} />
            <EmptyState icon={<Art.ReadFailedArt />} error title="读取失败" text="fatal: 不是 Git 仓库" retry={nothing} />
          </Part>
          <Part title="插画">
            {Object.entries(Art).map(([name, Drawing]) => (<figure key={name}><Drawing /><figcaption>{name}</figcaption></figure>))}
          </Part>
          <Part title="文件图标动效（指针移上去或键盘聚焦）">
            {(Object.keys(paths) as IconName[]).filter((name) => /^(file|folder|repo)/.test(name)).map((name) => (<button className="cell" key={name}><Glyph name={name} size={48} /><small>{name}</small></button>))}
          </Part>
          <Part title="图标">
            {(Object.keys(paths) as IconName[]).map((name) => (<span className="cell" key={name}><Glyph name={name} /><small>{name}</small></span>))}
          </Part>
        </main>
      </Scene>
      {popup && <Menu popup={popup} close={() => setPopup(undefined)} />}
      {open === 'confirm' && (
        <Dialog title="删除分支" close={() => setOpen('')}>
          <div className="pad"><p>feature/tabs 有 2 个提交还没有合并到 main。删除后可在“丢失的提交”中找回。</p><footer><Button onClick={() => setOpen('')}>取消</Button><Button variant="primary">删除</Button></footer></div>
        </Dialog>
      )}
      {open === 'prompt' && <Prompt close={() => setOpen('')} form={{ title: '新建分支', fields: [{ label: '分支名称', hint: '从 main 开始' }, { label: '说明', optional: true, multiline: true }], confirm: '新建', submit: nothing }} />}
      <Toasts items={toasts} close={(key) => setToasts((l) => l.filter((t) => t.key !== key))} />
      <TooltipHost />
    </LangProvider>
  )
}
function items(): Popup['items'] {
  return [['复制哈希', nothing], ['新建分支…', nothing], ['更多', [['还原此提交', nothing], ['拣选', nothing]]], '-', ['重置到这里', nothing, 'muted'], ['删除分支', nothing, 'danger']]
}
createRoot(document.getElementById('root')!).render(<Gallery />)
