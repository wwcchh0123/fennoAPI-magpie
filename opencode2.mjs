import { apiOrigin, ID, NAME } from './src/api.mjs'
import { listModels } from './src/models.mjs'

function nativeModel({ id, name, protocol, url, vision, limit }) {
  return {
    id, modelID: id, providerID: ID, name,
    package: '@opencode/ai/providers/' + protocol,
    settings: { baseURL: url },
    capabilities: { tools: true, input: vision ? ['text', 'image'] : ['text'], output: ['text'] },
    limit,
    variants: [],
    time: { released: 0 },
    cost: [],
    status: 'active',
    enabled: true,
  }
}

async function setup(ctx) {
  const origin = apiOrigin()
  await ctx.integration.transform((editor) => {
    editor.method.update({ integrationID: ID, method: { type: 'key', label: 'FennoAPI Key' } })
    editor.method.update({ integrationID: ID, method: { type: 'env', names: ['FENNO_API_KEY'] } })
    editor.update(ID, (integration) => { integration.name = NAME })
  })

  const info = {
    id: ID, integrationID: ID, name: NAME,
    activation: 'auto',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: origin + '/v1' },
  }
  let source = { info, models: [] }
  await ctx.provider.transform((editor) => editor.add(source))

  // 只把模型表交给宿主，推理时由原生 provider 使用当前连接的凭证。
  const controller = new AbortController()
  const { signal } = controller
  async function refresh() {
    const connection = await ctx.integration.connection.active(ID)
    const credential = connection && await ctx.integration.connection.resolve(connection)
    let models = []
    if (credential?.type === 'key') {
      try {
        models = (await listModels(origin, credential.key, signal)).map(nativeModel)
      } catch (error) {
        if (signal.aborted) return
        if (error.signIn === 'expired') {
          await ctx.integration.connection.status({
            integrationID: ID, connection, status: { status: 'needs_auth', message: error.message },
          })
        } else {
          console.warn(error.message)
          return
        }
      }
    }
    if (signal.aborted) return
    source = { info, models, sourceConnection: connection }
    await ctx.provider.reload()
  }

  // CLI 启动后会立即解析 -m，需要等首次发现结束。
  await refresh()
  async function watch() {
    const events = ctx.event.subscribe({ types: ['credential.switched', 'credential.updated'], signal })
    for await (const event of events) {
      if (signal.aborted) break
      if (!event.data?.integrationID || event.data.integrationID === ID) await refresh()
    }
  }
  void watch().catch(() => {
    if (!signal.aborted) console.warn('无法刷新 FennoAPI 模型列表，请检查连接。')
  })
  return () => controller.abort()
}

export default { id: 'fennoapi-magpie', setup }
