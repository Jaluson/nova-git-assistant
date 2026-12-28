// How much a model is asked to reason, and which choices each service takes.
import type { AiProvider, Effort, HttpApi } from './ai'
import { route } from './aiVendors'

/** How a service wants to be asked. `thinking` has a switch next to the level, `switch` has nothing but the switch. */
export type Style = 'openai' | 'openrouter' | 'thinking' | 'switch'

export function style(baseUrl: string): Style {
  const host = URL.parse(baseUrl)?.hostname ?? ''
  if (host === 'openrouter.ai') return 'openrouter'
  if (['api.deepseek.com', 'open.bigmodel.cn', 'api.z.ai', 'api.moonshot.cn'].includes(host)) return 'thinking'
  if (/(^|[.-])dashscope[\w-]*\.aliyuncs\.com$|^token-plan\.maas\.qianwenaiapi\.com$/.test(host)) return 'switch'
  return 'openai'
}

const ALL: Effort[] = ['off', 'low', 'medium', 'high', 'xhigh', 'max']

/** The choices for a model, the service's own default aside. A single model may still refuse one of them. */
export function efforts(provider: Pick<AiProvider, 'api' | 'baseUrl' | 'efforts'>, model: string): Effort[] {
  if (provider.api === 'codex-cli') return provider.efforts?.[model] ?? ['low', 'medium', 'high', 'xhigh']
  const to = route(provider.api as HttpApi, provider.baseUrl ?? '', model)
  if (to.api === 'anthropic-messages') return ALL
  if (to.api === 'google-generative-ai') return model.includes('gemini-2.5') ? ['off', 'low', 'medium', 'high'] : ['low', 'medium', 'high']
  if (to.api === 'openai-responses') return ALL
  const host = URL.parse(to.baseUrl)?.hostname
  if (host === 'api.kimi.com') return ['low', 'high', 'max']
  if (host === 'api.moonshot.cn') return model.startsWith('kimi-k3') ? ['low', 'high', 'max'] : ['off', 'high']
  if (style(to.baseUrl) === 'thinking') return ['off', 'low', 'high', 'max']
  return style(to.baseUrl) === 'switch' ? ['off', 'high'] : ALL
}
