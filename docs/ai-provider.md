# AI provider 设计

状态：第 1～4 阶段已实现。本机 Codex CLI 这条路径上，第 1～3 阶段的功能已在应用里实际走通（2026-12-28，GPT-6 Luna medium），第 4 阶段只有单元测试；HTTP 供应商和 ChatGPT 登录还没有实际请求过。日期：2026-12-28。

## 1. 目标

- 像 pi / omp 那样支持多个供应商：协议、供应商、模型三层分开。
- 扫描本机已有的 AI 订阅和配置，一键添加。
- 第一个功能：根据已暂存的改动生成提交说明。只填进输入框，不自动提交。

不做：聊天界面、让 AI 执行 Git 操作、借用 Claude 订阅。

## 2. 协议与供应商

| 协议 | 用途 | 阶段 |
|---|---|---|
| `openai-completions` | 中转站、DeepSeek、OpenRouter、Ollama、LM Studio 等 | 已实现 |
| `anthropic-messages` | Anthropic API Key 及兼容中转 | 已实现 |
| `codex-cli` | 借本机 Codex CLI 的登录用 ChatGPT 订阅 | 已实现 |
| `openai-responses` | OpenAI API Key | 已实现 |
| `google-generative-ai` | Gemini API Key | 已实现 |
| `openai-responses` + ChatGPT 登录 | Nova 自己登录 ChatGPT 订阅 | 已实现，未实际登录过 |

手动添加时可以直接选服务商（`src/shared/aiVendors.ts`），地址和协议自动填好。扫描按同一份清单识别环境变量和 pi / omp / opencode 里的供应商名。

清单里有订阅套餐：OpenCode Go、Kimi Code、GLM、MiniMax、火山方舟、阿里、腾讯、小米。其中多家的条款把用途限制在编程工具内，界面和首次发送的确认框会写明。OpenCode Zen / Go 按模型名选协议，并发送 `x-opencode-session` 请求头。

地址来源（2026-12-28 查证，均未实际请求过）：多数来自 [models.dev](https://github.com/anomalyco/models.dev) 的供应商定义；Kimi 来自[官方文档](https://www.kimi.com/code/docs/en/third-party-tools/other-coding-agents.html)；方舟套餐地址来自[火山引擎开发者文章](https://developer.volcengine.com/articles/7615528054736945158)。OpenCode Zen 官方文档页没能读取。

```ts
// src/shared/ai.ts（zod 定义，这里写成类型）
type Api = 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'codex-cli'
type Auth = { type: 'key' } | { type: 'none' } | { type: 'chatgpt' } | { type: 'cli' }
type Model = { id: string; name?: string; contextWindow?: number; reasoning?: boolean }
type Provider = { id: string; name: string; api: Api; baseUrl?: string; auth: Auth; models: Model[] }
type AiConfig = { providers: Provider[]; commit?: { provider: string; model: string } }
```

界面拿到的 `Provider` 不含任何密钥，只多一个 `hasKey` 标记。

## 3. Codex 订阅怎么用

| 方案 | 做法 | 结论 |
|---|---|---|
| A. 调本机 CLI | 启动 `codex exec`，登录和续期都由 Codex 自己管 | **阶段 1**。免登录，Nova 不接触令牌 |
| B. Sign in with ChatGPT | Nova 走 OAuth，令牌调 `api.openai.com/v1/responses` | **阶段 2，已实现**。官方给本地开源应用的方式 |
| C. 读 `~/.codex/auth.json` 调内部接口 | pi 一类工具的做法 | 不做 |

不做 C 的原因：内部接口和这种用法没有官方文档；刷新令牌是轮换的，两个程序共用一份会把对方挤下线。

### A 的调用方式

本机是 codex-cli 0.179.0，`codex login status` 返回 `Logged in using ChatGPT`。

```
codex exec --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check
           --sandbox read-only --disable shell_tool --disable unified_exec
           -C <空的临时目录> --output-schema <schema.json> -o <结果文件> -m <模型> -
```

- 提示词和 diff 从 stdin 传入，不放在命令行参数里。
- `--ignore-user-config` 避免触发用户配置里的 `notify`、插件和 MCP 服务。
- diff 是不可信内容，里面可能夹带指令。所以关掉命令工具、用只读沙箱、在空目录运行。
- Windows 上 npm 装的 `codex` 是脚本外壳，需要解析到实际入口再启动，不能用 `shell: true`。
- 代价：比直接调接口慢，提示词开销大，控制不了输出长度。

以上参数来自 `--help`，还没有实际调用过。

### B 的要点

依据 [Sign in with ChatGPT 文档](https://developers.openai.com/siwc/token-sharing-open-source.md)：

- 首次登录用 `client_id=dynamic_agent_client`，PKCE，回调只能是 `127.0.0.1`；保存返回的客户端 ID。
- 访问令牌 1 小时；刷新令牌 30 天且每次轮换，刷新要串行。
- 请求必须 `store: false`、`stream: true`；不支持 `temperature` 和 `max_output_tokens`。
- 模型列表从 `GET /v1/models` 取，不写死。
- 付费或远程托管的应用要另外申请。文档没写清动态注册现在是否对所有开源应用开放，**要实际登录一次才知道**。

## 4. 扫描本机订阅

规则：

- 只在用户点“扫描本机”时运行，先列出会读哪些位置。不在启动时或后台扫描。
- 只读，绝不写入别的工具的文件。
- 密钥不传给界面。导入时界面只传条目编号，主进程重新读取。
- 配置里 `!命令` 形式的 `apiKey` 一律不执行，标为不支持；环境变量名形式在调用时读取。
- 导入前显示接口地址，因为 diff 会发到那里。

| 来源 | 检测方式 | 能否添加 |
|---|---|---|
| Codex CLI（ChatGPT 订阅） | `codex login status` | 一键添加（方案 A） |
| omp `~/.omp/agent/models.yml` | 读 `providers` | 导入地址、协议、模型、密钥 |
| omp `~/.omp/agent/agent.db` | 第一版不读（本机没有可用条目，数据格式未核实） | 暂不支持 |
| pi `~/.pi/agent/models.json`、`auth.json` | 读文件 | 同上 |
| Claude Code `~/.claude/.credentials.json` | 只看文件是否存在 | 不支持：订阅不允许给第三方应用用 |
| 环境变量 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 等 | 读进程环境 | 按变量名引用 |
| Ollama / LM Studio | 请求本机默认端口 | 一键添加 |

本机现状：Codex 可添加；omp 的 `models.yml` 有一个 `vmagpie` 供应商可导入；`agent.db` 没有可用凭据；有 Claude Code 凭据文件；没有 pi。

## 5. 存储与进程划分

```
渲染进程 ──IPC 'ai'──▶ 主进程 src/main/ai/
                        config.ts     userData/ai.json（密钥经 safeStorage 加密后存入）
                        discover.ts   扫描与导入
                        commit.ts     组提示词、整理回答
                        http.ts       两种 HTTP 协议
                        codex.ts      调本机 Codex
```

- AI 配置不进现有的 `settings.json`，避免密钥进入它的 `.bak` 备份，也不受“恢复默认设置”影响。
- `safeStorage` 不可用时拒绝保存密钥，不退回明文。便携版换电脑后密钥要重新填。
- 网络请求用 Electron 的 `net.fetch`，这样能走系统代理。
- IPC 沿用 `handle()` 的来源校验和 zod 校验。操作：`state`、`scan`、`import`、`add`、`remove`、`test`、`use`、`commit`、`cancel`。第一版不做流式输出，生成完一次性填入。

## 6. 发给模型的内容

- 只发要提交的 diff、文件名和最近几条提交标题（用来学习写法）。有暂存内容时只看暂存区；什么都没暂存时（提交按钮会全部暂存并提交），在索引副本上读取全部改动，不改动真实暂存区。
- 排除二进制、锁文件、`.env*`、`*.pem`、`*.key`。
- 超过约 6 万字符时按文件截断，并在界面上说明。
- 每个供应商第一次使用前弹一次确认，写明内容会发到哪个地址。

## 7. 界面

设置新增“AI”分类（独立成 `features/settings/AiSection.tsx`，间距只用布局加 `gap`）：

```
AI
  已添加
  [ Codex（ChatGPT 订阅）   通过本机 CLI      测试  删除 ]
  [ vmagpie                 openai 兼容       测试  删除 ]
  [ + 手动添加 ]  [ 扫描本机 ]

  扫描结果
  [ Codex CLI     已登录 ChatGPT              添加 ]
  [ omp · vmagpie 地址 https://…  3 个模型    添加 ]
  [ Claude Code   订阅不支持第三方使用             ]

  用途
  提交说明        [ 供应商 ▾ ] [ 模型 ▾ ]
```

提交框旁加“生成说明”按钮：

- 没配置时点击跳到设置；没有可提交的内容时禁用。
- 生成中变为“停止”。
- 输入框已有文字时，替换后给一个“撤销”。

新文案都要补英文词条（`i18n-coverage` 测试会检查）。

## 8. 分阶段

1. （已实现）配置与密钥存储、三种协议、扫描导入、生成提交说明。
2. （已实现）Sign in with ChatGPT、`openai-responses`、Gemini、服务商预设。

没做：GitHub Copilot、Gemini CLI 登录（没有确认过对第三方应用开放的接入方式），`agent.db` 读取。
3. （已实现）解释改动（单个文件或整次提交）、提交前审查、逐处建议冲突合并。结果只显示在发起处；合并建议点“采用”后才进入结果区。
   - 通用流程在 `src/main/ipc/ai.ts`（确认、超时、进度），提示词在 `src/main/ai/prompts.ts`，界面是 `src/renderer/src/git/AiPanel.tsx`。
   - 确认分两级：只同意过“发送要提交的改动”的供应商，在解释改动或解决冲突前会再问一次。
   - 可能含密钥的文件不解释、不合并。
   - 所有 AI 入口和结果都带同一个图标（`IconSparkle`）。
4. （已实现）报错解释（操作日志里的错误条目）、分支摘要（比较分支页，PR 描述或更新日志）、拆分建议（拆分提交对话框）、整理建议（交互式变基面板）。
   - 报错内容发出前遮掉凭据、邮箱、用户目录和仓库路径。
   - 拆分和整理只填进原有的对话框和面板，执行仍由用户点。整理建议不会删除提交，回答里少了、多了或重复了提交就整个拒绝。一次最多 30 个提交。
   - 每个 AI 请求都可以带 `dry`：只组装内容、不发送，结果面板上的“查看将发送的内容”用的就是它。拒绝确认后面板留着，可以先看再决定。

## 模型列表与推理强度

模型列表在添加或导入供应商后自动获取（已手动填了模型的不覆盖），之后用“获取模型”刷新。本机 Codex 的列表来自 `codex debug models`，同时带有每个模型支持的推理档位。

推理强度在“用途”里选，默认不发送任何参数。可选项见 `src/shared/aiEffort.ts`，请求字段见 `http.ts` 的 `reasoning()`：

| 服务 | 字段 |
| --- | --- |
| OpenAI Responses | `reasoning.effort` |
| OpenAI 兼容 | `reasoning_effort` |
| Anthropic | `output_config.effort`，关闭为 `thinking.type: disabled` |
| Gemini | `thinkingConfig.thinkingLevel`，2.5 系列用 `thinkingBudget` |
| OpenRouter | `reasoning.effort` |
| DeepSeek、GLM、Kimi | `thinking.type` 加 `reasoning_effort` |
| DashScope | `enable_thinking` |
| 本机 Codex | `-c model_reasoning_effort=` |

单个模型可能不接受某一档（例如一些模型不能关闭推理），这时服务返回 400，界面提示改回默认。字段按各家官方文档编写（2026-12-28），均未实际请求过。
