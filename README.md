# Nova-Git 助手

Windows x64 本地 Git 桌面工作台。应用调用系统 Git，不内置 Git，也不要求登录第三方平台。

## 运行

- 解包目录：保留 `release/win-unpacked/` 内的所有文件，运行 `NovaGit.exe`。不要只复制 exe。
- 安装包：`release/Nova-Git-Assistant-0.1.0-x64-Setup.exe`（NSIS，未签名）。Windows 可能提示未知发布者。安装、卸载流程未在本次交付中运行。
- 使用较新的 [Git for Windows](https://git-scm.com/download/win)，本次验证版本为 2.56.0。若未在 PATH 找到 Git，在右上角设置中指定可信的 `git.exe`。提交前请配置 Git 的 `user.name` 和 `user.email`。

## 日常操作

没有仓库时显示欢迎页，可直接打开、初始化或克隆，也可点选最近仓库。使用顶部加号（Ctrl+O）打开**可信的仓库根目录**，也可选择目录初始化，或从 HTTPS、SSH、本地地址克隆到空目录。左侧是“仓库 → 本地分支 / 工作树 / 远程”的树：每个仓库点箭头展开，已有记录的工作树归在它所属仓库的“工作树”下，不再单独占一行。仓库可搜索、收藏、重新定位；双击打开目录。移除记录不删除仓库。不要打开来历不明的仓库：系统 Git 可能执行本地钩子、过滤器和凭据助手，Electron 的渲染沙箱并不隔离这些程序。

- 单击文件查看差异，双击或使用行末按钮暂存、取消暂存。组标题旁可批量操作（Ctrl+Shift+A 暂存全部）。提交信息分为摘要与详细描述，摘要超过 50/72 字符时给出提示；Ctrl+Enter 提交。勾选“修改上次提交”会预填上一条提交信息并 amend，已推送到远程的提交不可修改。提交成功后提示条可“撤销”，撤销等同 `git reset --soft` 到父提交、保留全部更改，首个提交、合并提交和已推送提交不可撤销。丢弃仅还原已跟踪文件的未暂存修改，确认后不可撤销。
- 左侧分支双击切换，右键或省略号打开分支操作。本地分支和远程分支是两个独立板块，远程分支按远程归类。当前打开的仓库展开后有全部操作（分支、工作树、远程、标签、储藏）；展开其他仓库只读取并显示它的分支、远程和工作树，不会打开它：双击其本地分支会打开该仓库并检出这个分支，双击工作树会打开那个工作树，右键可复制名称或删除工作树；合并、比较、推送等其余操作需先打开该仓库。合并冲突需在外部编辑器解决，再回到工作台暂存并提交。删除使用 Git 的安全删除，不提供强推、硬重置或自动清理。
- 工作区工具栏的储藏按钮（Ctrl+Shift+S）可连同未跟踪文件一起储藏更改；左侧“储藏”分组可应用、弹出或删除储藏，列表变化后需刷新再操作。历史中右键提交可复制哈希、在此创建标签（填写说明则为附注标签），HEAD 提交还可撤销；左侧“标签”分组可推送到远程或删除本地标签。
- 在远程仓库标题旁添加远程。Fetch、Pull、Push 在只有一个远程时直接执行，多个远程时需选择目标，按钮上显示落后/领先提交数；Pull 使用 fetch 后仅快进合并，工作区有变更时拒绝拉取。无上游时首次 Push 会建立同名跟踪关系。请事先使用 Git 凭据管理器或 SSH agent 完成认证，SSH 需已有主机信任记录；应用不提供交互式密码输入，不要把凭据放入 URL。失败后看底部日志，修复原因再手动重试；取消进程不等于回滚已发生的 Git 操作。
- 历史按拓扑排序，每页 50 条，按提交信息搜索；显示彩色分支线、ref 标签、作者与相对时间，详情中可跳转父提交并查看每个文件的增删行数。合并提交相对第一父提交查看差异。Diff 按需加载，超过 10000 行或 200 万字符时请改用本地编辑器。单批文件操作上限 5000 个。大仓库状态扫描可能较慢。
- 顶部工具栏兼作自绘标题栏，拖动空白处可移动窗口，右侧可最小化、最大化、还原或关闭窗口。左侧按钮可折叠侧栏；分割线支持拖动、键盘左右键。设置面板左侧是分类导航（外观、语言、同步与通知、Git、关于），右侧一次显示一个分类，窄窗口下导航移到顶部；可选浅色、深色、跟随系统和字号。外部修改可通过切回窗口或手动刷新（F5 / Ctrl+R）读取；Ctrl+1/Ctrl+2 切换工作区与历史，Ctrl+B 折叠侧栏，Ctrl+/ 查看全部快捷键；前台定期核对状态，文件状态未变但内容再次修改时请手动刷新。
- 设置保存在 Electron `userData` 的 `nova.json`；更新使用临时文件替换，上一版备份为 `nova.json.bak`。损坏配置保留为 `.invalid-…`，可退出应用后手动恢复。操作日志只保留本次会话最近 200 条，常见凭据格式会被遮盖，仍请勿分享包含私人路径或仓库内容的日志。

## 从源码开发

本次环境为 Windows 11 x64、Node.js 26.12.1、npm 11.20.0。建议使用相同版本或兼容的 Node 24 LTS。首次安装需要下载 npm 包和 Electron 运行时。锁文件固定依赖，`postinstall` 调用 `install-electron`。默认下载源不可达时可在当前 PowerShell 会话选择受信任的镜像，例如：

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
```

```powershell
npm ci
```

```powershell
npm run dev
```

开发模式用 F12 打开调试工具。不要把 `src/renderer/index.html` 单独在浏览器中打开，界面依赖沙箱预加载桥接。

## 检查和打包

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm test
```

```powershell
npm run build
```

```powershell
npm run test:e2e
```

```powershell
npm run dist:win
```

```powershell
npm run test:e2e -- release/win-unpacked/NovaGit.exe
```

`test:e2e` 需要已构建的 `out/` 或指定的解包可执行文件，使用 Playwright 启动真实 Electron，隔离用户目录和测试 Git 配置。自动替代目录选择和取消确认的原生对话框返回值，截图输出在 `.test-output/`。Git 集成测试只在系统临时目录创建工作副本和本地裸远程。测试不要求真实网络账号。`dist:win` 先构建再运行 electron-builder，复用已下载的 Electron，若本机没有缓存还需要下载 NSIS 等打包工具；不自动发布。重建前退出正在运行的解包版。

## 工程边界

| 路径 | 职责 |
|---|---|
| `src/main/index.ts`、`guard.ts` | 窗口、受信任的主框架校验、仓库授权、写互斥和确认 |
| `src/main/git/` | 系统 Git 参数数组执行、进程取消、脱敏、机器可读输出解析和业务操作 |
| `src/main/platform/`、`store.ts` | 系统目录、对话框、路径与可恢复配置 |
| `src/shared/ipc.ts`、`src/preload/` | Zod 运行时协议、严格类型、最小化 contextBridge 接口 |
| `src/renderer/src/` | React 工作台、分支和仓库导航、提交图与 Diff；`styles/tokens.css` 管理主题 |
| `tests/` | Vitest 单元及集成测试、Playwright Electron 用户流程 |
| `electron.vite.config.ts`、`electron-builder.yml` | 三端构建与 Windows x64 NSIS 打包 |

当前只验证 Windows。macOS、Linux 未打包或验证。尚未覆盖真实网络认证、超大仓库性能、所有原生弹窗和无障碍组合。代码签名与自动更新不在本版流程中。
