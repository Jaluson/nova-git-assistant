# 代码结构

说明代码怎么分层，以及新增内容放在哪里。分层规则由 `tests/architecture.test.ts` 检查，本文只解释原因和做法。

## 渲染层

```
src/renderer/src/
  app/        入口、窗口框架、全局状态；把各功能装配在一起
  features/   一个业务功能一个文件夹，只通过 index.ts 对外
  git/        多个功能共用的 Git 数据读取、显示和对话框（git/prompts/）
  ui/         通用组件，一个组件一个文件夹，不认识 Git 和主进程
  motion/     时长、进出场、弹簧、列表补位、滑动底色、视图切换
  icons/      自绘图标，一个图标一个组件
  art/        空状态等处的插画
  lib/        纯工具：格式化、存储、快捷键、多语言、差异解析
  styles/     变量与样式入口
```

**依赖只能向下**：`app → features → git → ui → icons / motion / art → lib`。

| 规则 | 原因 |
|---|---|
| 功能之间不互相引用，唯一例外是 `features/diff` | 每个功能可以单独理解和修改；差异视图是各处共用的显示 |
| `ui/X`、`features/X` 只能从它的 `index.ts` 引用 | 内部文件可以自由调整 |
| `ui`、`motion`、`lib` 不访问 `window.nova` | 通用部分不依赖主进程，便于复用和测试 |
| 不允许循环引用（只引用类型的除外） | 避免加载顺序问题 |

两个功能需要配合时：
- 共用数据或小组件，移到 `git/`。
- 一个功能要显示或触发另一个功能，由 `app/` 传参。例如侧栏的储藏视图和分支行的拖放处理，都由 `app/App.tsx` 传入。

引用写法：跨文件夹用 `@/…`，协议和主副进程共用代码用 `@shared/…`，同一文件夹内用 `./…`。别名同时写在 `tsconfig.json` 和 `aliases.mts`。

### 入口与全局状态

- `app/main.tsx` 启动界面；`app/window.ts` 是整个窗口的监听（拖放、缩放、未捕获错误、列表方向键）。
- `app/App.tsx` 装配窗口。状态按职责放在 `app/hooks/`：
  - `useRepoSessions`：仓库列表、打开的仓库及其状态、列表操作。
  - `useGitWrite`：写命令，同一仓库一次一个，完成后提供撤销或恢复。
  - `useBatch`、`useMergeRun`、`useAutoFetch`：批量、逐个合并、定时获取。
  - `usePrefs`、`useNotices`、`useAsk`、`useDrop`、`useZoom`：偏好、提示、主进程询问、拖入文件夹、字号。
- `app/Workspace.tsx` 把工作区、历史、概况、冲突和差异装在同一个视图里。

### 样式

`styles/index.css` 是唯一入口，层的顺序固定为 `splash, base, ui, git, features, app`。后面的层总是优先，不需要靠更长的选择器取胜。

- `styles/tokens.css` 只放变量，`styles/base.css` 放按钮、输入框等元素的默认样子。其余样式写在组件或功能旁边，放进对应的层，只使用变量。
- 同一层里后写的规则优先。一个功能的样式拆成几个文件时，引入顺序会影响结果。
- 在层之间，`!important` 的优先级是反过来的（越早的层越优先），新代码不要使用。
- 不写在任何层里的样式会压过所有层，因此 `index.html` 里启动画面的样式放在 `splash` 层。

### 玻璃

`ui/Glass` 是所有板块和浮层的材质。

- 板块写 `data-glass="thin"`（侧栏、工具栏）或 `"thick"`（列表、差异、表单），第一个子元素放 `<Glass />`。它显示的是预先虚化好的背景图，按窗口位置对齐，不做实时模糊。
- 菜单、弹窗、气泡用类名 `float` 和 `<FloatGlass />`，只有这些小面积使用实时模糊；它们的底色上有一层固定颗粒（纯色背景时去掉）。
- 唯一的整窗实时模糊是弹窗遮罩（`ui/Dialog/Dialog.css` 的 `::backdrop`），只在弹窗打开时存在，所有 `<Dialog>` 自动带上。设置弹窗除外，外观改动要能在后面直接看到。
- 不要给浮层本身做透明度动画，否则模糊会失效。进出场用 `motion/presence.ts`，它分别淡入各个部分。
- 设为纯色背景、系统关闭透明效果或开启高对比度时，自动变为不透明。
- 背景图在 `assets/bg/`，每幅有清晰、薄、厚三个版本，另有深色版（文件名带 `dusk`），由 `design/prototype/tools/` 渲染。清晰版分 2560 宽（文件名带 `2k`）和 4K 两份，窗口的实际像素超过前者才用 4K，因为一张 4K 图要多占约 90 MB 内存。
- 中文字体分两份：`NovaHanSC.woff2` 只含常用字，启动时读取；完整的思源黑体要 0.4 秒才能解开，只在出现生僻字时读取。打包版为了瘦身不带完整版（`electron-builder.yml`），生僻字改用 Windows 自带字体。常用字版由 `npm run fonts` 生成，界面文案用到新字后重新运行一次。

### 动效

凡是引起页面变化的动作，都要有进和出的成套动画，优先用形变（从哪里来、变成什么形状、到哪里去），不直接切换。

时长和曲线只在 `motion/timing.ts`，`tokens.css` 中的 `--dur-*` 与它一致，由测试检查。组件不自己写时长和计时器：

| 需要 | 使用 |
|---|---|
| 浮层进出场，可中途反向；默认从刚按下的控件长出、收回 | `usePresence`、`useLinger`；自己调 `appear` 时传 `triggerRect()` |
| 跟着指针出现、消失的小卡片（`.float[data-fade]`） | `useFadeAway`：卡片在淡出期间保留原内容，并标上 `data-leaving` |
| 条件显示的区块开合所占空间 | `useMorph`：`{error && <div ref={morph}>}` |
| 折叠内容 | 用 `<details>`，`base.css` 已处理开合 |
| 窗格换位置或大小 | `useMorphLayout`、`morphFrom` |
| 窗格收起、展开 | `useFoldPanes`：收起的窗格保持零尺寸并隐藏，不用 `display: none` |
| 列表增删、重排 | `useFlip`（直接子元素）、`useFlipAcross`（跨列表） |
| 删除、清理成功后让移走的行碎散 | 在 `useGitWrite` 的 `removes` 里登记命令；其他来源调 `expectRemoval()` |
| 滚动列表的边缘渐隐、吸顶栏下分隔线 | `motion/edges.ts` 的 `scrollEdges`，配 `data-edges` 或 `data-divider`。行有吸顶时两个都加（顶部分隔线、底部渐隐）；列表内的浮层要挂到滚动容器之外，否则会被遮罩裁掉 |
| 卡片和主按钮的指针高光 | 加 `data-spot` |
| 插画分层随指针错位 | 外层加 `data-parallax` |
| 拖动时跟着指针的文件卡片 | `dragCard(dataTransfer, 名称, 数量)` |
| 复制按钮成功后变勾号 | `ui/CopyButton` |
| 放大查看图片等大幅内容 | `Dialog` 的 `viewer`：占大部分窗口，背景退远 |
| 控件切换图标 | 保留元素，换 `Glyph` 的 `name` |
| 文件、文件夹图标的动作 | 每个图标一套，在 `icons/files.css`：部件按 `--act`（0 是原图，1 是做完动作）变化，指针或键盘焦点所在的控件上自动播放、移开后倒放。图标要直接放在按钮或 `summary` 里（中间多一层包裹时给包裹加 `data-icon-slot`）；放在别的容器上时给容器加 `data-anim-host`。新图标在 `paths.ts` 里拆出部件，并写自己的动作 |
| 选中底色滑动 | 列表包一层 `ui/Glide`；容器已有别的职责时直接用 `useSharedIndicator` |
| 标签、分段控件换项 | 不滑动：旧处沉下、新处浮现（`useSharedIndicator` 的 `swaps`） |
| 悬停底色、悬停才出现的行内工具 | 过渡时长用 `--dur-hover`、`--dur-tool`（`styles/base.css`）：出现快、消失慢；工具的显示状态设 `--tucked: 0`。显示条件只认指针和键盘焦点（`:hover`、`:focus-visible`、`:has(:focus-visible)`），不用 `:focus-within`，否则点过一次就不收起 |
| 同一位置换内容 | `useSettle` 淡入，快速连切时不播放 |
| 历史列表按键值补位 | `useFlipList` |
| 占同一位置的页面切换 | `Stage`；两页有左右、上下关系时用 `side` 给出来向 |
| 手动拖动：松手速度、越界阻尼、磁吸、回弹 | `motion/gesture.ts`；松手后回位用 `settleFrom`，接住正在回位的元素用 `catchSettling` |
| 按下时的落点高光、主要按钮的磁吸 | 已由 `motion/feedback.ts` 全窗口接管；磁吸只需加 `data-magnet` |
| 低频重要任务成功 | 给控件加 `data-mark`，调 `celebrate(mark)`；失败和取消时 `stopEffects()` |
| 选中的名称跨页面移到新位置 | 两处名称都加 `data-name-of={id}`，调 `flyTo(id, 起点容器)` |
| 掉帧时关掉费帧的效果 | 移动开始时 `watchFrames()`，脚本里查 `lite()`，样式用 `:root[data-lite]` |
| 拖动窗口改变大小时省掉费时的绘制 | 样式用 `:root[data-resizing]`（`motion/resizing.ts` 全窗口接管，停下后移除）；隐藏要立即生效，恢复用淡入 |
| 转满一圈再停的图标 | `useFullTurn` |

用了滑动底色的行自己不再画选中背景，并且要有定位（`position: relative`），否则会被底色盖住。

高频操作（选行、翻列表、按按钮）只给即时的轻反馈；按压涟漪限制在控件轮廓内；粒子和扫过控件的流光只用于提交、推送、合并、变基、克隆和批量操作成功。例外有两处小效果：收藏时几点火花、删除成功时的碎散。占位条上的流光表示正在加载，减少动态效果或掉帧时只保留呼吸。概况热力图有常驻的氛围动效：格子像小方块一样随波浪立体起伏，指针所指的一天升到最高并静止，越靠近它越平静；颜色只表示提交量，不参与动效（`features/insights/wave.ts`，画在按钮下面的画布上，按钮本身不动），减少动态效果或掉帧时静止。这些效果盖在页面上但不接收指针。分支行末尾的心跳线是 `ui/Pulse.tsx`：固定宽度的一次心跳，近 30 天提交越多跳得越快，没有提交时是一条短平线；只用来表示分支，文件和贡献者行不加。

常驻的氛围动效按场景写在 `styles/ambient.css`（热力图另在 `features/insights/wave.ts`，历史图谱另在 `features/history/graphLife.ts`），新增时照它开头的规则：动图标和插画，不动正在读的文字和差异；尽量让动效表示状态，有事可做时才动；指针或焦点所在处逐渐加速、移开后逐渐放缓（`motion/hasten.ts`，热力图除外），不瞬间变速也不停住；图标不原地旋转或翻面；不改表示含义的颜色；减少动态效果、掉帧或在设置里关闭“常驻动效”（`data-calm`）时全部停止。

优先只动 `transform` 和 `opacity`。区块和折叠内容的开合要让周围内容跟着移动，允许对这类小范围的元素动宽高和内外边距。减少动态效果时去掉位移、缩放和尺寸变化，保留淡入淡出。

## 主进程

```
src/main/
  index.ts → app.ts   生命周期：单实例、启动、权限
  context.ts          全局共用的窗口、配置、日志、任务队列
  window.ts           创建窗口、背景材质、关闭流程
  shell.ts  notify.ts 跳转列表、角标；任务完成的通知和任务栏进度
  tray.ts   show.ts   托盘；唤回窗口并转到某个仓库
  watchers.ts         文件监视
  repositories.ts     按仓库 id 运行 Git、校验位置、锁
  ipc/channel.ts      所有通道的来源校验与错误脱敏
  ipc/run.ts          Git 命令：读写区分、确认、网络队列
  ipc/manage.ts       仓库列表、设置、打开外部程序
  ipc/window.ts       窗口按钮、角标、日志、询问回复
  git/                参数数组调用系统 Git，解析输出
```

`context.ts` 里的变量只在启动时通过 `setWindow`、`setStore`、`setLogger` 赋值，其他地方只读。

## 复用与提取

先找现有的。下表是最容易被重写的部分，完整清单看各文件夹和展示页（`npm run gallery`）。

| 需要 | 使用 |
|---|---|
| 按钮、图标按钮 | `ui/Button`；由 `Action` 描述的 Git 操作用 `git/ActionButton` |
| 下拉、分段选择、开关 | `ui/Select`、`ui/Segmented`、`ui/Switch` |
| 对话框、菜单、提示 | `ui/Dialog`、`ui/Menu`、`ui/Tooltip`、`ui/Toast` |
| 带图标或工具的输入框（焦点圈画在外框上） | 外框加 `.field-box`（`styles/base.css`），里面的 `input` 作直接子元素，不另写底色和焦点样式 |
| 菜单打开时标出它作用的行 | `menuAt` 自动记下来源；新的行类型加到 `ui/Menu/Menu.css` 的选择器里 |
| 加载、空、错误与重试 | `ui/Skeleton`、`ui/EmptyState` |
| 板块、折叠分组、列表“显示全部” | `ui/Panel`、`ui/Group`、`ui/MoreRows` |
| 相对时间、头像、中间截断的文字 | `ui/Ago`、`ui/Avatar`、`ui/MiddleText` |
| 文件列表、路径、增删行数、引用标签 | `git/FileRows`、`git/PathLabel`、`git/Stat`、`git/RefChips` |
| 读取 Git 数据，旧结果不覆盖新选择 | `git/useRead` |
| 记住界面状态、快捷键、格式化 | `lib/persist`、`lib/shortcuts`、`lib/format` |
| 主进程解析 Git 输出、校验路径、安全替换文件 | `main/git/shared.ts`、`main/git/files.ts` |
| 测试用的临时仓库、启动应用、操作菜单 | `tests/repo.ts`、`tests/app.mjs`、`tests/menu.mjs` |

**什么时候提取**：第二次用到，含义相同，并且以后会一起改。只用一次的留在原处；只是外观相近、变化原因不同的，各写各的。

**提取到哪里**：放在所有使用方都能引用的最低一层。

| 谁在用 | 放在 |
|---|---|
| 同一个功能内 | 该功能文件夹，不从 `index.ts` 导出 |
| 多个功能，与 Git 有关 | `git/` |
| 多处界面，与 Git 无关 | `ui/` |
| 不含界面的纯函数或 hook | `lib/`；动效放 `motion/` |
| 主进程与渲染层都用 | `src/shared/` |

**怎么提取**
- 原来的使用方一起改用，删掉旧写法和旧样式，不留两套。
- 差异用含义明确的参数或 `children` 表达。为迁就某一处不断加开关时，说明它们不是同一个东西，应当拆开。
- 样式随组件走，使用方不改写组件内部的样式。

## 怎么新增

**组件**
1. 新建 `ui/名称/名称.tsx`、`名称.css`、`index.ts`。
2. 外观变化用 `data-*` 表示，类名以 `ui-` 开头，时长和曲线来自 `motion/`。
3. 覆盖默认、悬停、按下、选中、焦点、禁用、忙碌。
4. 加进展示页 `tools/gallery/`，用 `npm run gallery` 查看。展示页不进入正式包。

**图标与插画**
1. 图标画在 16×16 的网格上，线宽 1.4，圆头圆角，只用 `currentColor`，放进 `icons/`。插画放进 `art/`，使用同样的线条。
2. 应用图标的图形在 `tools/icons/icon.svg.cjs`，改后运行 `npm run icons`，会重新生成 `build/`、标题栏图标和安装程序的图片。

**功能**
1. 新建 `features/名称/`，`index.ts` 只导出外部需要的内容。
2. 在 `app/` 里装配。需要其他功能时按上面的规则处理。

**设置项**
1. 在 `src/shared/ipc.ts` 的 `preferences` 和 `preferenceUpdate` 中加字段，在 `src/shared/defaults.ts` 给默认值。
2. 旧配置需要转换时，在 `src/main/store.ts` 提高 `REVISION` 并补迁移和测试。
3. 在 `features/settings/` 加控件。

**Git 命令或通道**
1. 在 `src/shared/ipc.ts` 定义 Zod 结构和返回类型，优先复用现有的 `git` 与 `manage` 通道。
2. Git 命令在 `src/main/git/` 实现，参数一律用数组；只读命令加入 `ipc/run.ts` 的 `reads`，访问网络的加入 `networkOps`，会改变仓库的按需加确认。
3. 确实需要新通道时，用 `ipc/channel.ts` 的 `handle` 或 `listen` 注册，不直接用 `ipcMain`，并校验每个参数。

**界面文字**：代码里写中文，在 `src/shared/en/` 补英文，由 `tests/i18n-coverage.test.ts` 检查。
