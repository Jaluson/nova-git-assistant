# CLAUDE.md

通用原则导入如下，本文件只放 Claude Code 需要知道、且 AGENTS.md 与 README 都没有覆盖的项目信息。

@AGENTS.md

## 项目背景

- Windows x64 Electron 桌面 Git 工作台，调用系统 Git，不内置 Git。模块边界见 `README.md`「工程边界」，不在此重复。
- 当前只在 Windows 上验证。不要声称 macOS 或 Linux 通过。

## 验证入口

- 日常改动：`npm run typecheck`、`npm run lint`、`npm test`。
- 改动 UI、IPC 或主进程流程：先 `npm run build`，再 `npm run test:e2e`。e2e 使用 Playwright 启动真实 Electron，截图写入 `.test-output/`。
- 命令细节和打包步骤见 `README.md`「检查和打包」。

## 设计取舍（改动时不要破坏）

- 认证交给系统 Git 的凭据管理器或 SSH agent。应用不提供交互式密码输入，也不把凭据放进 URL。
- 渲染进程只通过 preload 的最小 contextBridge 接口和 `src/shared/ipc.ts` 中的 Zod 协议访问主进程。新增通道要同时补校验和授权（`src/main/guard.ts`）。
- Git 通过 `src/main/git/runner.ts` 以参数数组启动，`shell: false`。不要改成拼接 shell 字符串。
- 不提供强推、硬重置或自动清理。撤销提交只限 README 写明的情况，已推送的提交不可改。
- 配置写入使用临时文件替换并保留 `.bak`，损坏配置保留为 `.invalid-…`。不要改成直接覆盖。

## 测试隔离

- e2e 与 Git 集成测试只在隔离的用户目录和系统临时目录中创建仓库与裸远程。不要让测试操作用户真实仓库。
- 测试失败时先判断是代码问题还是环境问题，不通过放宽断言或跳过用例来让测试通过。

## 分支约定

- 日常开发直接在 `dev` 分支进行，不为每个任务另建分支，也不直接在 `main` 上开发。

## 收尾审查

- 编码任务（新增或修改代码、测试、IPC、主进程或构建相关改动）结束前，必须依次运行 `/code-review` 和 `/simplify`，并自动修复审查发现的问题，以这两步作为收尾。
- 仅限编码任务。普通文档修正等不涉及编码的改动无需这两步审查。

## 维护本文件

- 只记录无法从代码、README 或 AGENTS.md 推断、且会反复影响改动的信息。
- 可执行约束以代码和 CI 为准。CI 尚未配置（仓库中没有 `.github/workflows`）。
