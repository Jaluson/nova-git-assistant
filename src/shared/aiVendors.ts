// The AI services the app knows by name: offered when one is added by hand, and recognised by a scan.
import type { HttpApi } from './ai'

export type Vendor = {
  /** The name models.dev and opencode use for it. */
  id: string
  /** Other names pi and omp use. */
  aliases?: string[]
  name: string
  api: HttpApi
  baseUrl: string
  /** Environment variables that usually hold its key. */
  env: string[]
  /** A subscription rather than paid per use. */
  plan?: boolean
  /** What to know before its key is used here. */
  note?: string
  /** Where the model list is, when it is not beside the calls. */
  modelsUrl?: string
  /** Models to offer before any list was read. */
  models?: string[]
}

const OPENCODE = 'https://opencode.ai/inference'
const CODING_ONLY = '套餐面向编程工具，在这里调用前请确认条款允许'
const ALIBABA = '条款禁止在编程工具以外调用 API，可能导致密钥被封'
const ZHIPU = '条款只允许在官方支持的工具里使用，在这里调用可能导致权益受限'

const plans: Vendor[] = [
  {
    id: 'opencode-go',
    name: 'OpenCode Go',
    api: 'openai-completions',
    baseUrl: `${OPENCODE}/go/openai/v1`,
    modelsUrl: `${OPENCODE}/go/v1/models`,
    env: ['OPENCODE_API_KEY'],
    note: '官方说明它面向编程代理使用，异常流量会被监控',
  },
  {
    id: 'kimi-for-coding',
    name: 'Kimi Code',
    api: 'openai-completions',
    baseUrl: 'https://api.kimi.com/coding/v1',
    env: ['KIMI_API_KEY'],
    note: '条款不允许在未授权的工具里使用密钥，可能导致访问受限',
    models: ['kimi-for-coding'],
  },
  {
    id: 'zhipuai-coding-plan',
    name: 'GLM Coding Plan (China)',
    api: 'openai-completions',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    env: ['ZHIPU_API_KEY'],
    note: ZHIPU,
  },
  {
    id: 'zai-coding-plan',
    name: 'GLM Coding Plan (Z.AI)',
    api: 'openai-completions',
    baseUrl: 'https://api.z.ai/api/coding/paas/v4',
    env: ['ZHIPU_API_KEY'],
    note: ZHIPU,
  },
  {
    id: 'minimax-cn-coding-plan',
    name: 'MiniMax Token Plan (China)',
    api: 'anthropic-messages',
    baseUrl: 'https://api.minimax.cn/anthropic/v1',
    env: ['MINIMAX_API_KEY'],
  },
  {
    id: 'minimax-coding-plan',
    name: 'MiniMax Token Plan',
    api: 'anthropic-messages',
    baseUrl: 'https://api.minimax.io/anthropic/v1',
    env: ['MINIMAX_API_KEY'],
  },
  {
    id: 'volcengine-coding-plan',
    name: 'Volcengine Ark Coding Plan',
    api: 'openai-completions',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
    env: [],
    note: CODING_ONLY,
  },
  {
    id: 'alibaba-coding-plan-cn',
    name: 'Alibaba Coding Plan (China)',
    api: 'openai-completions',
    baseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
    env: ['ALIBABA_CODING_PLAN_API_KEY'],
    note: ALIBABA,
  },
  {
    id: 'alibaba-coding-plan',
    name: 'Alibaba Coding Plan',
    api: 'openai-completions',
    baseUrl: 'https://coding-intl.dashscope.aliyuncs.com/v1',
    env: ['ALIBABA_CODING_PLAN_API_KEY'],
    note: ALIBABA,
  },
  {
    id: 'alibaba-token-plan-cn',
    name: 'Alibaba Token Plan (China)',
    api: 'openai-completions',
    baseUrl: 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1',
    env: ['ALIBABA_TOKEN_PLAN_API_KEY'],
    note: CODING_ONLY,
  },
  {
    id: 'tencent-coding-plan',
    name: 'Tencent Coding Plan',
    api: 'openai-completions',
    baseUrl: 'https://api.lkeap.cloud.tencent.com/coding/v3',
    env: ['TENCENT_CODING_PLAN_API_KEY'],
    note: CODING_ONLY,
  },
  {
    id: 'xiaomi-token-plan-cn',
    name: 'Xiaomi Token Plan (China)',
    api: 'openai-completions',
    baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
    env: [],
    note: CODING_ONLY,
  },
]

const paid: [id: string, name: string, baseUrl: string, env: string, aliases?: string[]][] = [
  ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY'],
  ['deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', 'DEEPSEEK_API_KEY'],
  ['moonshotai-cn', 'Moonshot (Kimi)', 'https://api.moonshot.cn/v1', 'MOONSHOT_API_KEY', ['moonshot', 'moonshotai']],
  ['zhipuai', 'Zhipu GLM', 'https://open.bigmodel.cn/api/paas/v4', 'ZHIPUAI_API_KEY', ['zhipu']],
  ['alibaba-cn', 'Alibaba DashScope', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'DASHSCOPE_API_KEY', ['dashscope']],
  ['siliconflow-cn', 'SiliconFlow', 'https://api.siliconflow.cn/v1', 'SILICONFLOW_API_KEY', ['siliconflow']],
  ['volcengine', 'Volcengine Ark', 'https://ark.cn-beijing.volces.com/api/v3', 'ARK_API_KEY'],
  ['tencent-tokenhub', 'Tencent TokenHub', 'https://tokenhub.tencentmaas.com/v1', 'TENCENT_TOKENHUB_API_KEY'],
  ['ollama-cloud', 'Ollama Cloud', 'https://ollama.com/v1', 'OLLAMA_API_KEY'],
  ['zenmux', 'ZenMux', 'https://zenmux.ai/api/v1', 'ZENMUX_API_KEY'],
  ['aihubmix', 'AIHubMix', 'https://aihubmix.com/v1', 'AIHUBMIX_API_KEY'],
  ['synthetic', 'Synthetic', 'https://api.synthetic.new/openai/v1', 'SYNTHETIC_API_KEY'],
  ['togetherai', 'Together AI', 'https://api.together.ai/v1', 'TOGETHER_API_KEY', ['together']],
  ['fireworks-ai', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'FIREWORKS_API_KEY', ['fireworks']],
  ['cerebras', 'Cerebras', 'https://api.cerebras.ai/v1', 'CEREBRAS_API_KEY'],
  ['nvidia', 'Nvidia', 'https://integrate.api.nvidia.com/v1', 'NVIDIA_API_KEY'],
  ['groq', 'Groq', 'https://api.groq.com/openai/v1', 'GROQ_API_KEY'],
  ['mistral', 'Mistral', 'https://api.mistral.ai/v1', 'MISTRAL_API_KEY'],
  ['xai', 'xAI', 'https://api.x.ai/v1', 'XAI_API_KEY'],
]

export const vendors: Vendor[] = [
  // Pays per use, but one key reaches the models of several makers, each in its own format (see `route`).
  { id: 'opencode', name: 'OpenCode Zen', api: 'openai-completions', baseUrl: `${OPENCODE}/openai/v1`, env: ['OPENCODE_API_KEY'] },
  ...plans.map((v) => ({ ...v, plan: true })),
  { id: 'openai', name: 'OpenAI', api: 'openai-responses', baseUrl: 'https://api.openai.com/v1', env: ['OPENAI_API_KEY'] },
  { id: 'anthropic', name: 'Anthropic', api: 'anthropic-messages', baseUrl: 'https://api.anthropic.com', env: ['ANTHROPIC_API_KEY'] },
  {
    id: 'google',
    name: 'Google Gemini',
    api: 'google-generative-ai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  },
  ...paid.map(([id, name, baseUrl, env, aliases]): Vendor => ({ id, name, api: 'openai-completions', baseUrl, env: [env], ...(aliases && { aliases }) })),
  { id: 'ollama', name: 'Ollama', api: 'openai-completions', baseUrl: 'http://127.0.0.1:11434/v1', env: [] },
  { id: 'lmstudio', name: 'LM Studio', api: 'openai-completions', baseUrl: 'http://127.0.0.1:1234/v1', env: [] },
]

export const vendorNamed = (name: string) => vendors.find((v) => v.id === name || v.aliases?.includes(name))
export const vendorAt = (baseUrl: string | undefined) => vendors.find((v) => v.baseUrl === baseUrl)

/** OpenCode serves each family of models in its maker's format; the other services use one format for all. */
export function route(api: HttpApi, baseUrl: string, model: string): { api: HttpApi; baseUrl: string } {
  const zen = baseUrl === `${OPENCODE}/openai/v1`
  if ((zen || baseUrl === `${OPENCODE}/go/openai/v1`) && model.startsWith('gpt-')) return { api: 'openai-responses', baseUrl }
  if (zen && model.startsWith('claude-')) return { api: 'anthropic-messages', baseUrl: `${OPENCODE}/anthropic/v1` }
  if (zen && model.startsWith('gemini-')) return { api: 'google-generative-ai', baseUrl: `${OPENCODE}/google/v1beta` }
  return { api, baseUrl }
}
