import { getJSON, ID } from './api.mjs'

const SPECIALIZED_MODEL = /(^|[-_.])(image|imagine|video|audio|tts|whisper|transcribe|embeddings?|embed|rerank(?:er)?|moderation|realtime|sora|jev|dall-e)([-_.]|$)/
const REASONING_MODEL = /^(gpt-[56]|o[134]|codex-|grok-|claude-(opus|sonnet)|gemini-[23]|deepseek-(reasoner|r1|v4))/

// 普通 /v1/models 只保证返回模型 ID。分组可能用 vendor/model，发请求时保留完整 ID。
function protocolFor(slug) {
  if (slug.startsWith('claude-')) return 'anthropic'
  if (slug.startsWith('gemini-')) return 'google'
  if (/^(gpt-(?!oss)|o[134](?:-|$)|codex-|grok(?:-|$))/.test(slug)) return 'openai'
  return 'openai-compatible'
}

function limitsFor(slug) {
  if (slug === 'gpt-5.4-mini') return { context: 400000, output: 128000 }
  if (/^gpt-(6|5\.[456])(?:[.-]|$)/.test(slug)) return { context: 1050000, output: 128000 }
  if (slug === 'gpt-5.3-codex-spark') return { context: 128000, output: 32000 }
  if (slug.startsWith('claude-')) {
    return { context: slug.includes('1m') ? 1000000 : 200000, output: slug.includes('opus') ? 128000 : 64000 }
  }
  if (slug.startsWith('gemini-')) return { context: 1048576, output: 65536 }
  if (slug.startsWith('deepseek-v4-')) return { context: 131072, output: 65536 }
  return { context: 128000, output: 8192 }
}

export async function listModels(origin, key, signal) {
  const { data } = await getJSON(origin, '/v1/models', key, signal)
  if (!Array.isArray(data)) throw new Error('FennoAPI 模型列表格式异常，请检查服务地址。')
  const models = new Map()
  for (const item of data) {
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    if (!id || Object.hasOwn(Object.prototype, id) || /[\s?#]/.test(id)) continue
    const slug = id.toLowerCase().split('/').at(-1)
    // 混合分组还会列出图像、音视频、向量和 System One 专用模型。
    if (!slug || SPECIALIZED_MODEL.test(slug)) continue

    const protocol = protocolFor(slug)
    const displayName = typeof item.display_name === 'string' ? item.display_name.trim() : ''
    const limit = limitsFor(slug)
    if (Number.isSafeInteger(item.context_window) && item.context_window > 0) limit.context = item.context_window
    if (Number.isSafeInteger(item.max_output_tokens) && item.max_output_tokens > 0) limit.output = item.max_output_tokens
    models.set(id, {
      id,
      name: displayName || id,
      protocol,
      url: origin + (protocol === 'google' ? '/v1beta' : '/v1'),
      limit,
      vision: protocol !== 'openai-compatible',
      reasoning: REASONING_MODEL.test(slug),
    })
  }
  return [...models.values()]
}

export function magpieModel(model) {
  const { id, name, url, protocol, limit, vision, reasoning } = model
  return {
    id, name, providerID: ID,
    api: { id, url, npm: '@ai-sdk/' + protocol },
    status: 'active',
    limit,
    capabilities: {
      toolcall: true, reasoning, attachment: vision,
      input: { text: true, image: vision }, output: { text: true },
    },
    options: protocol === 'openai' ? { store: false } : {},
    headers: {},
    variants: {},
  }
}
