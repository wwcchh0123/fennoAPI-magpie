import { apiOrigin, createFetch, ID, NAME, SITE, validateKey } from './src/api.mjs'
import { listModels, magpieModel } from './src/models.mjs'
import { readUsage } from './src/usage.mjs'

function accountKey(auth, origin) {
  const key = auth == null ? process.env.FENNO_API_KEY : auth.key
  if (validateKey(key)) throw new Error('请先登录 FennoAPI。')
  if (auth?.metadata?.origin && auth.metadata.origin !== origin) {
    throw new Error('FennoAPI 服务地址已变更，请为新地址重新登录。')
  }
  return key.trim()
}

// OpenCode 1.x 在注册自定义 provider 之前调用 models 钩子，需在 config 阶段生成模型表。
async function configureOpenCode(cfg, origin) {
  const key = process.env.FENNO_API_KEY?.trim()
  if (!key || cfg.provider?.[ID]) return
  let models
  try {
    models = await listModels(origin, key)
  } catch (error) {
    console.warn(error.message)
    return
  }
  cfg.provider ??= {}
  cfg.provider[ID] = {
    name: NAME,
    env: ['FENNO_API_KEY'],
    options: { fetch: createFetch(origin, key) },
    models: Object.fromEntries(models.map((model) => [model.id, {
      name: model.name,
      provider: { api: model.url, npm: '@ai-sdk/' + model.protocol },
      limit: model.limit,
      attachment: model.vision,
      reasoning: model.reasoning,
      modalities: { input: model.vision ? ['text', 'image'] : ['text'], output: ['text'] },
      options: model.protocol === 'openai' ? { store: false } : {},
    }])),
  }
}

export async function FennoAPIPlugin(input) {
  const origin = apiOrigin()
  if (input?.client && !input.magpie) {
    return { config: (cfg) => configureOpenCode(cfg, origin) }
  }

  return {
    async config(cfg) {
      cfg.provider ??= {}
      cfg.provider[ID] = {
        name: NAME,
        npm: '@ai-sdk/openai-compatible',
        api: origin + '/v1',
        env: ['FENNO_API_KEY'],
        passthrough: true,
        models: {},
        ...cfg.provider[ID],
      }
    },
    provider: {
      id: ID,
      async models(provider, { auth, signal } = {}) {
        if (!auth && !process.env.FENNO_API_KEY) return provider.models
        const models = await listModels(origin, accountKey(auth, origin), signal)
        return Object.fromEntries(models.map((model) => [model.id, magpieModel(model)]))
      },
    },
    auth: {
      provider: ID,
      keysUrl: SITE + '/keys',
      methods: [{
        type: 'api',
        label: 'API Key',
        labels: { zh: 'API 密钥' },
        prompts: [{
          type: 'password',
          key: 'apiKey',
          message: 'Paste your FennoAPI key',
          messages: { zh: '粘贴 FennoAPI 密钥' },
          validate: validateKey,
        }],
        async authorize(inputs, { signal } = {}) {
          const key = inputs?.apiKey
          try {
            const models = await listModels(origin, key, signal)
            if (!models.length) return { type: 'failed', error: '该密钥没有可用的对话模型，请检查分组设置。' }
            return { type: 'success', key: key.trim(), metadata: { origin } }
          } catch (error) {
            return { type: 'failed', error: error.message }
          }
        },
      }],
      async loader(getAuth) {
        const key = accountKey(await getAuth(), origin)
        return { apiKey: key, fetch: createFetch(origin, key) }
      },
      async usage(getAuth, _provider, { signal } = {}) {
        try {
          return await readUsage(origin, accountKey(await getAuth(), origin), signal)
        } catch (error) {
          return { windows: [], error: error.message, signIn: error.signIn ?? 'kept' }
        }
      },
    },
  }
}
