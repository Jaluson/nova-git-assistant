# 历史与提交管理升级方案

> 本文是历史功能的开发记录，文中的文件路径是当时的位置。2026-12-22 起渲染层和主进程已重新分层，现在的位置见 [architecture.md](architecture.md)。

> 状态：方案稿，待确认后执行。本文件同时作为各子代理的共享规格，执行中如有调整以本文件最新版本为准。

## 1. 目标

一次交付，统一验收。功能覆盖 IDEA、Fork、GitKraken、Sublime Merge 的历史与提交管理能力，交互和视觉对标 Linear，并在以下几点超过它们：

- **执行前冲突预测**：拣选、还原、合并、变基、整理提交之前，在对象库里试算，列出会冲突的文件，不动工作区。
- **内存中整理历史**：改说明、合并、调整顺序、拆分提交在 Git 对象库中完成（`merge-tree --write-tree` + `commit-tree`），最终文件内容不变时工作区有未提交更改也能做。
- **全操作可撤销**：所有移动本地 ref 的写操作自动记入操作记录，任意一步可撤销，撤销本身也可撤销。
- **已推送边界可见**：图上直接画出可改写范围；禁用操作说明原因。
- **行级历史与智能 Blame**：`log -L`、`blame -M -C`、可忽略格式化类提交。

不变的约束（CLAUDE.md「设计取舍」）：不强推、不硬重置、已推送提交不可改写、Git 以参数数组 `shell: false` 启动、认证交给系统、配置写入保留 `.bak`。

## 2. 功能清单（验收对象）

### 2.1 浏览与定位

| # | 功能 | 说明 |
|---|---|---|
| F1 | WIP 行 | 图顶部显示「N 个未提交更改」，虚线节点接在 HEAD 上；点击进入工作区 |
| F2 | 统一搜索 | 一个输入框；模式：提交信息 / 作者 / 代码内容（`-S` 精确、`-G` 正则）；正则开关、大小写开关；形如哈希的输入同时按哈希查（服务端，不限已加载）；可取消，旧请求结果不覆盖新请求 |
| F3 | 筛选芯片 | 作者、路径、时间、分支、搜索模式都以芯片显示，单独清除或全部清除 |
| F4 | 显示控制 | 淡化非当前分支、只看第一父提交、折叠线性段、隐藏分支、收藏分支置顶、三档密度；按仓库记忆 |
| F5 | 包含于 | 详情中按需读取包含此提交的本地分支、远程分支、标签 |
| F6 | 父子导航 | 详情头部有父提交 / 子提交箭头（子提交从已加载列表计算） |
| F7 | 悬停卡片 | 悬停 400ms：完整说明、作者与提交者、签名状态、trailer、包含于 |
| F8 | 文件历史 | 从详情文件列表、工作区文件右键进入；`--follow` 跟踪改名；时间线 + 每次改动的 diff |
| F9 | 行历史 | 在 diff 或 Blame 中选中行 →「这几行的历史」（`log -L`） |
| F10 | Blame | 同一提交的连续行合并成色块，按时间远近着色；`-M -C` 跟踪移动复制；可加入「忽略的提交」；点击跳到提交；可「查看此提交之前的 Blame」 |
| F11 | 跳转 | 回到 HEAD、上游、某分支头；按日期跳转 |

### 2.2 选择与比较

| # | 功能 | 说明 |
|---|---|---|
| F12 | 多选 | Ctrl 点选、Shift 区间、`x` 勾选、`Esc` 清空；窗口化列表中跨越不可见行仍正确 |
| F13 | 批量操作条 | 多选后底部浮出：已选数量、比较、拣选到当前分支、合并为一个、复制哈希 |
| F14 | 两点比较 | 选 2 个提交：两者之间的文件与 diff，顶部 `A … B` 范围条，可交换方向 |
| F15 | 区间合并 diff | 选一段连续提交：合并后的改动 |
| F16 | 与工作区比较 | 单个提交 vs 当前工作区文件 |

### 2.3 本地提交整理（只针对未推送提交）

| # | 功能 | 说明 |
|---|---|---|
| F17 | 改说明（Reword） | 任意未推送提交，不只 HEAD |
| F18 | Fixup / Squash 到此 | 选中提交合入目标提交；Squash 可编辑合并后的说明 |
| F19 | 删除提交（Drop） | 最终文件内容会变，需工作区已跟踪文件干净 |
| F20 | 上移 / 下移 | 单步调整顺序 |
| F21 | 拆分提交 | 按文件分组拆成多个提交，每组填说明 |
| F22 | 交互式变基面板 | 从选中提交到 HEAD 列出全部提交；每行 pick/reword/squash/fixup/drop；拖拽排序；实时预览新历史与预测冲突；执行后显示 range-diff |
| F23 | 拖拽 | 提交拖到另一提交 = fixup（松手前高亮目标并提示）；提交拖到侧栏分支 = 弹出拣选到该分支 / 从此新建分支 |
| F24 | 冲突预测 | 拣选、还原、合并、变基、F17–F22 执行前自动试算，确认框里列出会冲突的文件 |

### 2.4 推送与安全网

| # | 功能 | 说明 |
|---|---|---|
| F25 | 推送到此为止 | `git push <remote> <hash>:refs/heads/<branch>`，只允许快进，不带 force |
| F26 | 已推送边界 | 图上画分界线：「以下已推送，不可改写」 |
| F27 | 操作记录 | 工具条时钟按钮弹出面板：时间、操作、影响的分支、前后提交；每条可撤销；撤销也进入记录（即重做）；保留条数可在设置中调整，可清空 |
| F28 | 撤销提示 | 每个改写类操作完成后的提示条带「撤销」按钮 |

### 2.5 提交编写

| # | 功能 | 说明 |
|---|---|---|
| F29 | 说明模板与规范提示 | 可选 Conventional Commits 前缀提示；摘要长度提示沿用现有 |
| F30 | Co-authored-by | 从最近作者中选择追加 trailer |
| F31 | amend 预览 | 勾选「修改上次提交」时显示会并入的文件 |

### 2.6 UI 与动效

见第 6 节。全部属于验收对象。

## 3. 技术设计

### 3.1 IPC 协议新增（`src/shared/ipc.ts`）

读操作（加入 `src/main/index.ts` 的 `reads`）：

```ts
// history 扩展字段
history: { ...现有, scope?: 'message' | 'author' | 'code', regex?: boolean, caseSensitive?: boolean,
           firstParent?: boolean, hidden?: text[] /* 不显示的分支，--exclude */ }
contains:      { hash } → { branches: string[]; remotes: string[]; tags: string[]; more: boolean }
fileHistory:   { path, skip, follow: boolean } → FileCommit[]          // Commit & { path; oldPath?; status; added; removed }
lineHistory:   { path, from, to, hash? } → { commit: Commit; diff: string }[]   // 最多 100 条
blame:         { path, hash?, ignore?: hash[], moves: boolean } → Blame   // 分组 + 提交表
compareRange:  { from: hash, to: hash | 'work' } → { files: DetailFile[]; commits: Commit[]; more: boolean }
rangeFileDiff: { from: hash, to: hash | 'work', path, context?, ignoreSpace? } → string
predict:       { kind: 'cherryPick' | 'revert' | 'merge' | 'rebase', hash?, name?, onto? }
             | { kind: 'rewrite', plan: RewritePlan } → Prediction       // { available; clean; conflicts: { path; step? }[] }
rewritePreview:{ plan: RewritePlan } → { commits: PreviewCommit[]; sameTree: boolean; conflicts: …; path: 'memory' | 'rebase' }
rangeDiff:     { base, before, after } → string                          // git range-diff 原文，渲染侧解析
undoLog:       {} → UndoEntry[]
detail 扩展：  Detail.signature?: { state: 'good' | 'bad' | 'unknown' | 'none'; signer: string }
```

写操作（加确认文案与授权，见 3.4）：

```ts
rewrite:     { plan: RewritePlan }        // RewritePlan = { base: hash; head: hash; steps: { hash; action: 'pick'|'reword'|'squash'|'fixup'|'drop'; message? }[] } ≤ 300 步
splitCommit: { hash, head, groups: { files: text[]; message: text }[] }   // 2–20 组，覆盖该提交全部文件
undo:        { id: text }                 // 撤销一条记录；本身也记入记录
undoClear:   {}
pushTo:      { remote, hash, branch }     // networkOps
```

偏好新增（`preferences`，带默认值保证旧配置可读）：`undoKeep`（10–500，默认 50）、`undoDays`（1–365，默认 30）、`commitLint`（boolean，默认 false）。

### 3.2 主进程

- **模块拆分**：新逻辑放进独立文件，`git/index.ts` 的 `switch` 只加一行转发。由总控抽出 `src/main/git/context.ts`，导出 `RepoCtx`（`git`、`write`、`state`、`ref`、`isCommit`、`operation`、`unpushedRange`、`hasHead`、`checkPath`、`version`），各模块只依赖它。
- **runner**：总控为 `Options` 增加 `env?: Record<string, string>`（白名单：`GIT_INDEX_FILE`、`GIT_SEQUENCE_EDITOR`、`GIT_EDITOR`、`GIT_REFLOG_ACTION`），仍然 `shell: false`。
- **对象库操作**（`plumbing.ts`）：
  - `pick(onto, commit)`：`merge-tree --write-tree --merge-base=<commit^> <onto> <commit>`，返回新树或冲突文件列表。
  - `revertTree`、`mergeTree` 同理。
  - `commitTree(tree, parents, meta)`：保留原作者与日期，提交者为当前身份。
  - `updateRefs(txn)`：`update-ref --stdin` 事务，每条带旧值校验，原子生效。
  - 需要 Git ≥ 2.40（`--merge-base`）。低于此版本：预测返回 `available: false`，整理只走 rebase 路径。
- **改写引擎**（`rewrite.ts`）：
  1. 校验：`head` 等于当前 HEAD；没有进行中的操作；范围 `base..HEAD` 全部未推送、无合并提交、≤300；`steps` 恰好覆盖范围内全部提交。
  2. 在对象库中逐步重放，得到新链。
  3. 无冲突且新旧最终树相同 → 事务更新当前分支，以及指向范围内提交的其他本地分支（等同 `--update-refs`）。工作区和索引不动。
  4. 无冲突但最终树不同（含 drop）→ 要求已跟踪文件干净，事务更新后 `reset --keep <新头>`（Git 自带保护，有冲突的本地改动会拒绝）。
  5. 有冲突 → 回退到真正的 `rebase -i`：把 reword 和 squash 的说明预先做成对象库中的提交，todo 里只有 `pick` 和 `fixup -C`，不需要编辑器。todo 由 `GIT_SEQUENCE_EDITOR` 指向应用自带的小脚本写入（以 `ELECTRON_RUN_AS_NODE` 运行，路径由应用控制并校验无引号）。冲突后沿用现有的继续/中止。
  - `splitCommit` 用临时索引文件（`GIT_INDEX_FILE` 指向系统临时目录）逐组 `read-tree` + `update-index` + `write-tree`，最终树与原提交相同，走第 3 步。
- **操作记录**（`undo.ts`）：
  - 记录范围：`commit`（含 amend）、`cherryPick`、`revert`、`merge`、`pull`、`rebase`、`resetTo`、`undoCommit`、`rewrite`、`splitCommit`、`checkout`、`switch`、`delete`、`deleteBranches`、`pruneMerged`、`stashBranch`、`undo`。
  - 做法：写操作前后各读一次 `HEAD`（含符号引用）与 `refs/heads/*`；有变化就生成一条记录。记录存成提交对象：树为空树，说明是 JSON（操作、时间、各 ref 的前后值），父提交是所有「前值」提交（防止被 gc 回收）。ref 为 `refs/nova/undo/<毫秒时间>`。
  - 撤销：要求各 ref 当前值等于记录里的「后值」（否则说明「之后又有改动」并拒绝）；被撤销的「后值」提交若已在任何远程上则拒绝。当前分支：已跟踪文件干净时 `reset --keep`，否则拒绝并建议先储藏。其他分支：事务更新。
  - 清理：每次写入后按 `undoKeep` / `undoDays` 删除旧记录。`refs/nova/*` 不在默认 refspec 中，不会被推送或拉取。
  - 包装点：总控在 `git/index.ts` 的写路径调用 `undo.record(ctx, op, run)`。
- **冲突预测**（`predict.ts`）：基于 `plumbing.ts`；rebase 预测为按顺序在对象库中重放；结果带「第几步冲突」。
- **查询**（`query.ts`）：`contains`、`fileHistory`、`lineHistory`（输出按提交分段解析）、`blame`（`--porcelain`，`--ignore-rev` 逐个传入）、`compareRange`、`rangeFileDiff`、`rangeDiff`、history 扩展参数、签名（只在 `detail` 中读 `%G?%x00%GS`）。所有输出经过 `redact`；路径经过 `checkPath`。
- **性能**：「Git 加速」开启时额外执行 `commit-graph write --reachable --changed-paths`（文件历史与路径筛选显著加速）。

### 3.3 渲染侧结构

新文件统一放在 `src/renderer/src/history/`。总控先把现有 `History.tsx`（1189 行）按现有边界拆开，行为不变：

| 文件 | 内容 |
|---|---|
| `History.tsx` | 只保留 `HistoryView` 外壳：数据加载、分页、布局、各子组件装配 |
| `history/types.ts` | 共享类型：`Shared`、`Action`、选择模型、显示选项、面板状态 |
| `history/HistoryList.tsx` | 原 `HistoryRows` |
| `history/CommitDetail.tsx` | 原 `CommitDetail`、`CommitTags`、`FileList`、`MessageBody` |
| `history/commitActions.ts` | 原 `commitActions` 与各提示框 |
| `history/HistoryToolbar.tsx` | 原搜索与筛选 |

拆分后每个文件只归一个子代理（见第 4 节）。

### 3.4 授权与确认（`src/main/index.ts`）

- `rewrite`、`splitCommit`：确认框列出范围内每个提交的前后变化；有预测冲突时以危险样式提示。
- `undo`：确认框列出会移动的分支与前后提交。
- `undoClear`：危险确认，说明不可恢复。
- `pushTo`：确认框显示 `<hash> → <remote>/<branch>` 与提交数。
- `rewrite`、`splitCommit`、`undo` 加入 `rewrites`（开发模式自我仓库提醒）。

### 3.5 文案

`i18n-en.ts` 是单文件字典。总控改为在末尾展开 `src/shared/i18n/en-*.ts` 分区字典，每个子代理只写自己的分区文件，避免同时改一个文件。中文为键，英文为值，`i18n-coverage.test.ts` 继续生效。

### 3.6 快捷键

`shortcuts.ts` 增加 `scope` 字段，历史面板专用的单键只在焦点位于历史面板内时生效：

| 键 | 作用 | 键 | 作用 |
|---|---|---|---|
| `J` / `↓` | 下一个提交 | `K` / `↑` | 上一个提交 |
| `x` | 勾选 | `Esc` | 清空选择 / 关闭面板 |
| `Enter` | 打开详情 | `Space` | 快速预览 diff |
| `/` | 聚焦搜索 | `C` | 拣选 |
| `R` | 改说明 | `F` | fixup 到… |
| `D` | 删除提交 | `I` | 从此处交互式变基 |
| `B` | Blame 当前文件 | `H` | 文件历史 |
| `Ctrl+Z` | 撤销上一次操作（历史面板内） | `G` 然后 `H` | 回到 HEAD |

差异视图的 `N` / `P` 与历史面板不同作用域，互不影响。

## 4. 子代理分工

### 4.1 原则

- **一个文件只归一人写。** 所有人可读全部代码，只能写自己名下的文件。需要改别人的文件或契约时，停下来在报告里提出，由总控调整后通知相关人。
- **同一工作树并行。** 不建 worktree，文件不重叠即无冲突；现有未提交改动保留不动。
- **按契约开发。** 契约由总控在开工前一次写完（第 5 节步骤 1）：协议、类型、函数签名、组件 props、`data-testid` 和 aria 命名都先定好，桩函数抛出「未实现」。
- **自检范围。** 每人只跑与自己文件相关的检查：`npx tsc --noEmit` 输出中过滤自己的文件、`npx eslint <自己的文件>`、`npx vitest run <自己的测试>`。e2e 统一跑。
- **交付报告。** 改了哪些文件；对外 API；与契约的偏差；跑了哪些检查、结果；未完成或有风险的项。

### 4.2 名单

| 代号 | 职责 | 拥有的文件 | 依赖 | 交付标准 |
|---|---|---|---|---|
| **总控** | 契约、拆分 History.tsx、热点文件、集成、统一测试、审查收尾 | `shared/ipc.ts`、`main/index.ts`、`main/git/index.ts`、`main/git/context.ts`、`main/git/runner.ts`、`History.tsx`、`history/types.ts`、`Sidebar.tsx`、`Palette.tsx`、`Workspace.tsx`、`index.tsx`、`shortcuts.ts`、`shared/i18n-en.ts`、`styles/tokens.css`、`package.json`、`README.md`、本文件 | — | 见第 5 节 |
| **M1 查询** | F2、F5、F8、F9、F10、F14–F16 的主进程部分；签名；commit-graph | `main/git/query.ts`、`tests/query.test.ts`、`shared/i18n/en-query.ts` | context | 每个查询在临时仓库集成测试中与命令行结果一致；改名跟踪、二进制文件、空仓库、路径非法都有用例 |
| **M2 改写引擎** | `plumbing.ts`、F17–F22 主进程；sequence editor 脚本 | `main/git/plumbing.ts`、`main/git/rewrite.ts`、`main/git/seq-editor.cjs`、`tests/rewrite.test.ts`、`shared/i18n/en-rewrite.ts` | context、runner env | 每种动作在内存路径和 rebase 路径各有集成测试；已推送、合并提交、HEAD 已变、进行中操作都被拒绝；依附分支正确移动；工作区有改动时同树操作不碰工作区 |
| **M3 安全网** | F24、F25、F27 主进程：预测、操作记录、推送到此 | `main/git/predict.ts`、`main/git/undo.ts`、`main/git/pushTo.ts`、`tests/undo.test.ts`、`tests/predict.test.ts`、`shared/i18n/en-safety.ts` | plumbing 签名 | 预测与实际执行结果一致；撤销与重做多步往返；之后又有改动时拒绝；已推送时拒绝；清理按条数和天数生效；推送只快进 |
| **R1 列表与选择** | F1、F12、F26、行布局与密度、键盘导航与快捷键处理、悬停分支线高亮的行侧部分 | `history/HistoryList.tsx`、`history/selection.ts`、`history/keys.ts`、`styles/history-list.css`、`tests/selection.test.ts`、`shared/i18n/en-list.ts` | motion 原语签名 | 多选模型单测覆盖窗口化与翻页；键盘全流程可用；WIP 行、已推送边界在各种筛选下正确 |
| **R2 提交图** | 图布局升级：稳定颜色、贝塞尔曲线、第一父提交、折叠线性段、隐藏分支、Worker 计算 | `commitGraph.ts`、`history/graphWorker.ts`、`history/Graph.tsx`、`styles/history-graph.css`、`tests/commitGraph.test.ts`、`tests/graphLayout.test.ts` | — | 已有图测试全部通过；新增布局用例；Worker 不可用时回退主线程；10 万提交布局 < 300ms |
| **R3 工具条与卡片** | F2、F3、F4、F7、F11 的界面；隐藏 / 收藏分支的设置界面 | `history/HistoryToolbar.tsx`、`history/HoverCard.tsx`、`history/displayPrefs.ts`、`styles/history-toolbar.css`、`tests/displayPrefs.test.ts`、`shared/i18n/en-toolbar.ts` | motion 原语 | 搜索请求乱序返回不覆盖；可取消；偏好按仓库保存并可恢复 |
| **R4 详情与比较** | F5、F6、F13–F16 界面、批量操作条、签名与 trailer 展示、F31 | `history/CommitDetail.tsx`、`history/BatchBar.tsx`、`history/CommitCompare.tsx`、`history/RangeBar.tsx`、`styles/history-detail.css`、`shared/i18n/en-detail.ts` | motion 原语 | 两点、区间、与工作区三种比较可用；详情各区块独立加载、单区块失败不影响其他 |
| **R5 文件历史与 Blame** | F8、F9、F10 界面 | `history/FileHistory.tsx`、`history/LineHistory.tsx`、`history/Blame.tsx`、`history/blameModel.ts`、`styles/history-blame.css`、`tests/blameModel.test.ts`、`shared/i18n/en-blame.ts` | motion 原语 | 大文件（1 万行）Blame 滚动流畅；跳转提交、忽略提交、「之前的 Blame」可用 |
| **R6 整理交互** | F17–F25、F27、F28 界面：右键新增项、提示框、交互式变基面板、拖拽、冲突预测展示、操作记录面板、range-diff 视图、上下文命令列表 | `history/commitActions.ts`、`history/RebasePanel.tsx`、`history/rebaseModel.ts`、`history/drag.ts`、`history/UndoLog.tsx`、`history/Prediction.tsx`、`history/RangeDiff.tsx`、`history/contextCommands.ts`、`styles/history-rewrite.css`、`tests/rebaseModel.test.ts`、`shared/i18n/en-rewrite-ui.ts` | M2/M3 协议、motion 原语 | 面板模型单测覆盖每种动作组合与非法组合；拖拽可用键盘替代；禁用项带原因 |
| **R7 动效与视觉基础** | 第 6 节动效系统；骨架、空状态、错误状态组件；F29、F30 | `history/motion.ts`、`history/Skeleton.tsx`、`history/EmptyState.tsx`、`styles/history-motion.css`、`commitMessage.ts`、`tests/historyMotion.test.ts`、`shared/i18n/en-motion.ts` | — | 每个原语在正常与减少动态效果下都有单测；动画只用 transform/opacity；可打断 |
| **T1 测试与基准** | 大仓库夹具、e2e 场景、动效录制与核对、性能基线 | `tests/fixtures/big-repo.mjs`、`tests/e2e-history-browse.mjs`、`tests/e2e-history-rewrite.mjs`、`tests/e2e-history-motion.mjs`、`tests/perf-history.mjs` | 契约中的 testid 与 aria | 场景覆盖第 2 节每个功能；动效脚本在两种模式下逐帧采样，断言中间帧存在或不存在；性能脚本输出基线 JSON |

共 11 个子代理加总控。M1–M3 与 R1–R7、T1 同时开工，互相只依赖契约，不等对方完成。

### 4.3 交接点

| 接口 | 定义者 | 使用者 |
|---|---|---|
| IPC 协议与类型 | 总控 | 全部 |
| `RepoCtx`、runner `env` | 总控 | M1–M3 |
| `plumbing.ts` 签名 | 总控先写桩，M2 实现 | M3 |
| `undo.record` 包装点 | M3 实现，总控接线 | — |
| motion 原语签名（`useFlipList`、`useEnterHighlight`、`useReducedMotion`、`springTo`、`stagger`） | 总控先写桩，R7 实现 | R1、R3–R6 |
| `Skeleton`、`EmptyState`、`HoverCard` props | 总控先写桩，R7/R3 实现 | R1、R4–R6 |
| 选择模型 API | 总控在 `types.ts` 定义，R1 实现 | R4、R6 |
| `data-testid` / aria 命名表 | 总控 | R1–R7、T1 |

## 5. 执行流程

1. **准备**：先把现有未提交改动提交到 `dev`（需你同意），得到干净的回退点。
2. **契约（总控独立完成）**：3.1–3.6 的协议、偏好、确认文案、`RepoCtx`、runner `env`、分区文案字典、快捷键作用域、History.tsx 拆分、全部桩与类型、命名表、tokens 新变量。完成标志：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、`npm run test:e2e` 全部通过（拆分不改行为）。
3. **并行实现**：一次派出 11 个子代理，每人拿到本文件、自己的文件清单和交付标准。
4. **集成（总控）**：把各部分接入 `History.tsx`、`Sidebar.tsx`（拖拽目标、隐藏/收藏）、`Palette.tsx`（上下文命令）、`Workspace.tsx`（文件历史、Blame 入口、WIP）；`undo.record` 接线；`package.json` 的 `test:e2e` 加入新脚本；README 更新。
5. **统一测试**：typecheck、lint、全部单测、build、全部 e2e、动效脚本、性能脚本。失败按文件归属通过 SendMessage 交回原子代理修复（保留其上下文），修复后整轮重跑。
6. **收尾**：`/code-review`、`/simplify`，修复发现的问题，再整轮重跑；最终说明列出验证结果、未验证项和发现但未处理的问题。

## 6. UI 与动效

### 6.1 布局

- 宽窗口三栏：提交列表（含图）｜详情｜diff；中等宽度两栏，diff 进入详情下方；窄窗口「列表 → 详情」推入式导航，返回键回到列表。
- 顶部一条工具条：搜索、模式切换、筛选芯片、显示控制菜单、操作记录按钮。
- 多选时底部浮出批量操作条；交互式变基面板从右侧滑出覆盖详情栏。

### 6.2 提交行与图

- 行：分支线｜头像｜标题｜ref 芯片｜作者｜相对时间；三档密度行高 24 / 28 / 34。
- 已推送边界：细分界线加右侧小标签。
- 非当前分支提交不透明度 0.55，悬停恢复。
- 分支颜色：按分支名哈希取色板，翻页刷新不变。
- 线条：圆角贝塞尔转折；合并节点空心圆；HEAD 实心圆加光晕；WIP 虚线空心圆。
- 悬停分支线：该线及其提交高亮，其他线降低不透明度。
- 线性段折叠：「… 12 个提交」占一行，点击展开。

### 6.3 详情、查看器、面板

- 详情头部：标题、哈希（点击复制）、作者头像、时间、父 / 子导航；下方依次为说明、标签、包含于、文件列表。
- Blame：同提交连续行合并色块；提交时间按从旧到新逐渐染上强调色；悬停显示卡片。
- 文件历史 / 行历史：左侧时间线节点，右侧 diff 片段。
- 比较：顶部 `A … B` 范围条，可交换方向。
- 交互式变基面板：每行拖拽手柄｜动作下拉｜标题｜冲突标记；顶部预览新历史；drop 行加删除线并淡化；squash / fixup 行缩进挂在目标下；执行后切换为 range-diff 视图。
- 状态：加载显示骨架行；空状态说明原因并给下一步按钮；错误就地提示加重试，不清除其他面板结果；禁用项悬停说明原因。

### 6.4 视觉基调

延续上一轮 Linear 方向：少边框，靠背景层级和阴影分层；选中态强调色细条加浅底；颜色全部取 `tokens.css` 变量；浅色、深色主题都通过 `contrast.test.ts`。

### 6.5 动效

> 全应用升级（[upgrade-plan.md](upgrade-plan.md) 第 6 节）之后，时长、曲线和弹簧以那里为准：弹簧为 400 / 38 / 1，几乎没有回弹，下表中的“回弹”“弹入”都改为平稳到位。

时长取 `MOTION` 表，弹簧取 `SPRING`；只动 `transform` 和 `opacity`；窗口化后只对可见行做动画；动画可打断，从当前位置继续。

| 场景 | 正常 | 减少动态效果 |
|---|---|---|
| 筛选、显示控制变化 | 行 FLIP 移动，分支线路径同步过渡 | 直接切换 |
| 新提交出现 | 从顶部滑入，强调色高亮 1 秒后消退 | 只保留高亮 |
| 选中提交 | 选中条弹簧滑动 | 直接跳到 |
| 详情切换 | 旧内容淡出，新内容上移淡入；加载时骨架 | 不过渡 |
| 多选 | 勾选标记弹入；批量操作条从底部弹出 | 直接出现 |
| 拖拽排序 | 被拖行浮起加阴影，其他行弹簧让位，落位回弹 | 只显示插入线 |
| squash / fixup 完成 | 被合并行收拢进目标行，目标行轻微放大回弹 | 直接替换并原位提示 |
| drop | 行向左滑出，下方补位 | 直接移除 |
| 撤销 | 按相反方向回放 | 直接替换 |
| 冲突预测结果 | 冲突文件间隔 30ms 依次出现 | 一次出现 |
| 悬停卡片 | 从锚点方向缩放加淡入 | 只淡入 |
| 分支线高亮 | 线宽、不透明度过渡 | 直接切换 |
| 折叠段展开 | 高度过渡，展开行依次出现 | 直接展开 |
| 面板滑出 | 从右侧滑入 | 直接出现 |

验证：T1 用 Playwright 在两种模式下逐帧采样，断言正常模式下存在中间帧、减少动态效果模式下不存在；另录屏供人工检查。静态截图不作为动效证据。

## 7. 统一验收清单

- 第 2 节 F1–F31 每项在 e2e 或集成测试中有覆盖。
- 安全：已推送提交不能被任何整理或撤销改动；不出现 force 推送；`reset` 只有 `--soft`、`--mixed`、`--keep`；所有新写操作都有确认与 guard 校验；测试只在系统临时目录的隔离仓库运行。
- 可恢复：每个改写操作可撤销并可重做；撤销在「之后又有改动」时拒绝。
- 一致性：冲突预测与实际执行结果一致；比较结果与命令行 `git diff` 一致。
- 交互：键盘可完成全部操作；单键快捷键只在历史面板生效；焦点顺序合理；窄屏三种布局正确。
- 动效：两种模式分别通过 T1 的逐帧断言。
- 性能（10 万提交夹具，记录为基线）：首屏 < 1.5s，滚动无掉帧，搜索可取消。
- 多语言：新增文案中英齐全，`i18n-coverage.test.ts` 通过。
- 全部检查：`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、`npm run test:e2e` 通过；`/code-review`、`/simplify` 的发现已修复。
- 只在 Windows 上验证，不声称其他平台通过。

## 8. 风险与需要确认的取舍

1. **`refs/nova/undo/*`**：应用在仓库里写自己的 ref，`git log --all`、`for-each-ref` 能看到。不推送、可清空、按条数和天数自动清理。
2. **冲突时的 rebase 回退**：`GIT_SEQUENCE_EDITOR` 由 Git 经 shell 调用，值是应用自己的固定路径（校验无引号与特殊字符），不含用户输入。若不接受，替代方案是有冲突的整理直接拒绝，只报告冲突文件。
3. **`reset --keep`**：用于 drop 与撤销时更新工作区文件，Git 会拒绝覆盖有冲突的本地改动，不是硬重置。
4. **Git 版本**：内存整理和冲突预测需要 Git ≥ 2.40，低版本自动降级。
5. **History.tsx 拆分**：属于为并行开发做的结构调整，行为不变，由现有 e2e-history 覆盖。
6. **Worker**：CSP 为 `default-src 'self'`，打包后从 `file://` 加载模块 Worker 需要验证；不可用时回退主线程。
7. **成本**：11 个子代理并行，消耗显著高于平时。
8. **中间不可用**：统一验收前不保证可运行版本；第 2 步结束时有一个行为不变、全绿的检查点。

## 附录 A：契约已落地的文件（总控已写好，子代理只读，需改动时在报告中提出）

- `src/shared/ipc.ts`：新命令、`rewritePlan`、`prediction`、全部输出类型（`Contains`、`FileCommit`、`LineHistoryEntry`、`Blame*`、`CompareRange`、`Prediction`、`PreviewCommit`、`RewritePreview`、`UndoEntry`、`Detail.signature`）；偏好 `undoKeep`、`undoDays`、`commitLint`。
- `src/main/git/context.ts`：`RepoCtx`、`todo()`。`src/main/git/shared.ts`：`lines`、`records`、`COMMIT_FORMAT`、`parseCommits`、`checkName`、`checkPath`、`parseNumstat`、`parseDetailFiles`。
- `src/main/git/runner.ts`：`Options.env`（白名单 `ALLOWED_ENV`）。
- `src/main/git/index.ts`：新命令已转发到 `query.ts`、`rewrite.ts`、`predict.ts`、`undo.ts`、`pushTo.ts`；写操作经 `undo.record` 包装（`RECORDED` 中的操作）；`history` 的 ref 选择与过滤参数由 `query.historyRefs`、`query.historyArgs` 生成；`detail` 调用 `query.signature`。
- `src/main/index.ts`：新读操作加入 `reads`，`pushTo` 加入网络队列，`rewrite`、`splitCommit`、`undo`、`undoClear`、`pushTo` 的确认框，`undo.limits` 每次调用前从偏好同步。
- 渲染侧：`History.tsx` 只剩 `HistoryView` 外壳；`history/types.ts`（`Shared` 新增 `open`、`picked`，`HistoryPanel` 面板联合类型）、`history/HistoryList.tsx`、`history/GraphCell.tsx`、`history/CommitDetail.tsx`、`history/commitActions.ts`、`history/HistoryToolbar.tsx`、`history/selection.ts`、`history/displayPrefs.ts`、`history/motion.ts`、`history/States.tsx`、`history/HoverCard.tsx`。
- `src/renderer/src/shortcuts.ts`：`scope: 'history'` 的快捷键条目（全局处理器跳过它们，由 `history/keys.ts` 处理）。
- 英文文案：`src/shared/en/<区域>.ts`，已在 `i18n-en.ts` 中展开。

占位实现：主进程桩函数返回「尚未实现」的 rejected promise，文件顶部有一行 `eslint-disable` 注释，实现完成后删除该行。渲染侧占位是可用的最小实现，可直接替换。

## 附录 B：子代理通用规则

1. 先读本文件全文，再读自己拥有的文件和它们依赖的契约文件，以及相关的现有实现与测试。
2. **只写自己名下的文件**（第 4.2 节 + 附录 C）。可以新建自己名下的文件。不得修改其他文件；需要时在最终报告「契约变更请求」里写清楚。
3. **不做任何 git 操作**（不提交、不储藏、不切分支、不 checkout 文件）。不运行 `npm run build`、`npm run test:e2e`、`npm run dist:win`（统一由总控运行）。不安装或升级依赖。
4. 文件换行：现有文件是 CRLF。用 Edit 工具编辑会保留；用脚本整体写文件时保持原有换行。新文件用 LF 即可。
5. 代码风格：沿用仓库现有写法（两空格缩进、无分号、单引号、注释写「为什么」、英文注释）。UI 文案写中文作为键，并在自己的 `src/shared/en/<区域>.ts` 中给出英文。`tests/i18n-coverage.test.ts` 会扫描全部源码中的中文字面量，包括主进程报错。
6. 安全约束（CLAUDE.md）：Git 只经 `RepoCtx.git` / `write` 以参数数组调用；路径用 `checkPath` 校验，名称用 `checkName`；输出里可能含 URL 的经过 `redact`；不强推、不硬重置（`reset` 只允许 `--soft`、`--mixed`、`--keep`）；已推送提交（`rev-list <range> --not --remotes` 非空）不可改写。
7. 测试只在系统临时目录的隔离仓库里进行（参照 `tests/git.test.ts` 的环境隔离写法：`GIT_CONFIG_NOSYSTEM`、`GIT_CONFIG_GLOBAL` 指向临时文件、`GIT_CEILING_DIRECTORIES`）。
8. 自检：`npx tsc --noEmit -p .`（只看自己文件的报错；别人进行中的文件报错忽略）、`npx eslint <自己的文件>`、`npx vitest run <自己的测试文件>`、`npx vitest run tests/i18n-coverage.test.ts`（只看自己文件的缺失项）。
9. UI：颜色、圆角、阴影、时长全部取 `styles/tokens.css` 的变量与 `src/renderer/src/motion/timing.ts` 的 `MOTION`、`SPRING`；样式写在自己的 `src/renderer/src/features/history/<区域>.css`；类名前缀 `hx-<区域>-`。浅色、深色主题都要可读。每个可交互元素有可见焦点和 aria 标签；动画只用 transform 和 opacity，并在 `prefers-reduced-motion: reduce` 下按第 6.5 节降级。
10. 遇到契约不够用：先用最小的、不越界的办法继续（例如在自己文件里加内部类型或适配函数），并在报告中说明；确实无法继续时停下并报告。
11. 最终报告（中文）：改动的文件；对外 API（组件 props、函数签名）；与契约的偏差；契约变更请求；跑过的检查与结果；未完成或有风险的项；集成时总控需要做的事情（例如要在哪里渲染你的组件、传什么 props）。

## 附录 C：渲染侧文件归属补充与集成接口

| 代号 | 已有文件（从 History.tsx 拆出或占位） | 新建文件（建议） | 英文文案文件 |
|---|---|---|---|
| R1 | `history/HistoryList.tsx`、`history/selection.ts` | `history/keys.ts`、`styles/history-list.css`、`tests/selection.test.ts` | `en/list.ts` |
| R2 | `commitGraph.ts`、`history/GraphCell.tsx` | `history/graphLayout.ts`、`history/graphWorker.ts`、`styles/history-graph.css`、`tests/graphLayout.test.ts` | `en/graph.ts` |
| R3 | `history/HistoryToolbar.tsx`、`history/HoverCard.tsx`、`history/displayPrefs.ts` | `styles/history-toolbar.css`、`tests/displayPrefs.test.ts` | `en/toolbar.ts` |
| R4 | `history/CommitDetail.tsx` | `history/BatchBar.tsx`、`history/CommitCompare.tsx`、`history/RangeBar.tsx`、`styles/history-detail.css` | `en/detail.ts` |
| R5 | — | `history/FileHistory.tsx`、`history/LineHistory.tsx`、`history/Blame.tsx`、`history/blameModel.ts`、`styles/history-blame.css`、`tests/blameModel.test.ts` | `en/blame.ts` |
| R6 | `history/commitActions.ts` | `history/RebasePanel.tsx`、`history/rebaseModel.ts`、`history/drag.ts`、`history/UndoLog.tsx`、`history/Prediction.tsx`、`history/RangeDiff.tsx`、`history/contextCommands.ts`、`history/SplitDialog.tsx`、`styles/history-rewrite.css`、`tests/rebaseModel.test.ts` | `en/rewriteUi.ts` |
| R7 | `history/motion.ts`、`history/States.tsx`、`commitMessage.ts` | `styles/history-motion.css`、`history/CommitAssist.tsx`、`tests/historyMotion.test.ts` | `en/motion.ts` |

`src/renderer/src/motion.ts`（全局）、`styles/motion.css`、`styles/tokens.css`、`workspace.css` 归总控；子代理只读。需要新的 token 时在报告中提出，先在自己的 css 文件里用局部变量。

**面板组件约定**（总控在 `History.tsx` 中按 `HistoryPanel` 渲染到详情栏；`close()` 回到提交详情）：

```tsx
<CommitCompare shared={Shared} from={string} to={string | 'work'} close={() => void} />          // R4
<BatchBar shared={Shared} commits={Commit[]} clear={() => void} />                                 // R4，多选时浮在列表底部
<FileHistory shared={Shared} path={string} hash?={string} close={() => void} />                    // R5
<LineHistory shared={Shared} path={string} from={number} to={number} hash?={string} close={() => void} /> // R5
<Blame shared={Shared} path={string} hash?={string} close={() => void} />                           // R5
<RebasePanel shared={Shared} from={string} list={Commit[]} close={() => void} />                   // R6，list 为已加载提交
<RangeDiff shared={Shared} base={string} before={string} after={string} close={() => void} />      // R6
<UndoLog shared={Shared} />                                                                         // R6，工具条按钮 + 弹出面板
<Prediction shared={Shared} what={PredictWhat} />                                                   // R6，确认前显示
selectionActions(shared: Shared, commits: Commit[]): Option[]                                      // R6，多选右键菜单与 BatchBar
contextCommands(shared: Shared, commits: Commit[]): { label: string; keys?: string; run: () => void; disabled?: string }[] // R6，命令面板
```

- 打开面板：`shared.open?.({ kind: 'blame', path, hash })` 等；`shared.open` 不存在时不提供入口。
- 多选结果：`shared.picked`（列表顺序）。
- R3 的 `HistoryToolbar` 增加 `extra?: ReactNode` 插槽（右侧），总控在此放 `<UndoLog>` 与显示控制入口。
- R1 的 `HistoryList` 新增 props 自行定义（选择、显示偏好、WIP 数量、已推送集合等），在报告中给出；总控据此接线。

**测试 id**（`data-testid`；T1 依赖，渲染侧必须提供）：

| id | 位置 | id | 位置 |
|---|---|---|---|
| `history-row`（带 `data-hash`、`data-picked`） | 每个提交行 | `history-wip` | WIP 行 |
| `history-boundary` | 已推送分界线 | `history-collapsed` | 折叠段 |
| `history-search` | 搜索输入框 | `history-search-scope` | 搜索模式切换 |
| `history-display` | 显示控制按钮 | `hover-card` | 悬停卡片 |
| `batch-bar` | 批量操作条 | `compare-panel` | 比较面板 |
| `range-bar` | 范围条 | `contains` | 包含于区块 |
| `commit-nav-parent` / `commit-nav-child` | 父子导航 | `file-history` | 文件历史面板 |
| `line-history` | 行历史面板 | `blame-panel` / `blame-group` | Blame 面板 / 色块 |
| `rebase-panel` / `rebase-row` / `rebase-action` / `rebase-run` | 变基面板 / 行 / 动作下拉 / 执行按钮 | `prediction` | 冲突预测区 |
| `undo-log-button` / `undo-log` / `undo-entry` | 操作记录按钮 / 面板 / 条目 | `range-diff` | range-diff 视图 |
| `skeleton` | 骨架 | `split-dialog` | 拆分提交对话框 |
