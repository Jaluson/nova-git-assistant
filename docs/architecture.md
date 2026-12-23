# 代码结构

说明代码怎么分层，以及新增内容放在哪里。分层规则由 `tests/architecture.test.ts` 检查，本文只解释原因和做法。

## 渲染层

```
src/renderer/src/
  app/        入口、窗口框架、全局状态；把各功能装配在一起
  features/   一个业务功能一个文件夹，只通过 index.ts 对外
  git/        多个功能共用的 Git 数据读取、显示和对话框（git/prompts/）
  ui/         通用组件，一个组件一个文件夹，不认识 Git 和主进程
  motion/     时长、弹簧、列表补位、滑动底色、视图切换
  icons/ art/ 图标、插画与背景（升级阶段 3 加入）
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

`styles/index.css` 是唯一入口，层的顺序固定为 `splash, legacy, base, ui, git, features, app`。后面的层总是优先，不需要靠更长的选择器取胜。

- 旧样式都在 `legacy`，只减不增。其中的引入顺序会影响显示，不要调整。
- 新样式写在组件旁边，放进对应的层，只使用 `styles/tokens.css` 的变量。
- 在层之间，`!important` 的优先级是反过来的（越早的层越优先），新代码不要使用。
- 不写在任何层里的样式会压过所有层，因此 `index.html` 里启动画面的样式放在 `splash` 层。

## 主进程

```
src/main/
  index.ts → app.ts   生命周期：单实例、启动、权限
  context.ts          全局共用的窗口、配置、日志、任务队列
  window.ts           创建窗口、背景材质、关闭流程
  shell.ts  notify.ts 跳转列表、角标；任务完成的通知和任务栏进度
  watchers.ts         文件监视
  repositories.ts     按仓库 id 运行 Git、校验位置、锁
  ipc/channel.ts      所有通道的来源校验与错误脱敏
  ipc/run.ts          Git 命令：读写区分、确认、网络队列
  ipc/manage.ts       仓库列表、设置、打开外部程序
  ipc/window.ts       窗口按钮、角标、日志、询问回复
  git/                参数数组调用系统 Git，解析输出
```

`context.ts` 里的变量只在启动时通过 `setWindow`、`setStore`、`setLogger` 赋值，其他地方只读。

## 怎么新增

**组件**
1. 新建 `ui/名称/名称.tsx`、`名称.css`、`index.ts`。
2. 外观变化用 `data-*` 表示，类名以 `ui-` 开头，时长和曲线来自 `motion/`。
3. 覆盖默认、悬停、按下、选中、焦点、禁用、忙碌。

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
