import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FennoAPIPlugin } from '../index.mjs'
import openCode2 from '../opencode2.mjs'

const origin = 'https://api.fenno.ai'
const auth = { type: 'api', key: 'test-account' }
const magpie = () => FennoAPIPlugin({ magpie: {}, client: {} })

// 测试只使用模拟的宿主和 HTTP 响应。
delete process.env.FENNO_BASE_URL
delete process.env.FENNO_API_KEY

test('Magpie validates a key against the scoped catalog before saving it', async (t) => {
  const hooks = await magpie()
  const cfg = { provider: { other: { name: 'Existing' } } }
  await hooks.config(cfg)
  assert.equal(cfg.provider.other.name, 'Existing')
  assert.equal(cfg.provider.fennoapi.api, origin + '/v1')
  assert.equal(hooks.auth.keysUrl, origin + '/keys')
  const [method] = hooks.auth.methods
  assert.equal(method.prompts[0].type, 'password')
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ id: 'gpt-6' }] }))
  assert.equal((await method.authorize({ apiKey: ' ' })).type, 'failed')
  assert.equal(fetch.mock.callCount(), 0)
  const result = await method.authorize({ apiKey: '  test-account  ' })
  assert.equal(result.type, 'success')
  assert.equal(result.key, auth.key)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, origin + '/v1/models')
  assert.equal(init.headers.authorization, 'Bearer ' + auth.key)
  assert.equal(init.redirect, 'error')
  await assert.rejects(hooks.auth.loader(() => ({ ...auth, metadata: { origin: 'https://other.example' } })))
  fetch.mock.mockImplementation(async () => Response.json({ data: [{ id: 'gpt-image-1' }] }))
  assert.equal((await method.authorize({ apiKey: auth.key })).type, 'failed')
})

test('Magpie isolates accounts, filters specialized models and preserves model IDs', async (t) => {
  const { provider } = await magpie()
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const data = init.headers.authorization === 'Bearer test-account'
      ? [{ id: 'gpt-6', display_name: 'GPT-6' }, { id: 'vendor/claude-sonnet-4-6' }, { id: 'jev-latest' }]
      : [{ id: 'gemini-3-pro' }, { id: 'custom' }, { id: 'text-embedding-3-small' }, { id: '__proto__' }]
    return Response.json({ data })
  })
  const [first, second] = await Promise.all([
    provider.models({}, { auth }),
    provider.models({}, { auth: { type: 'api', key: 'second-account' } }),
  ])
  assert.deepEqual(Object.keys(first), ['gpt-6', 'vendor/claude-sonnet-4-6'])
  assert.equal(first['gpt-6'].name, 'GPT-6')
  assert.equal(first['gpt-6'].api.npm, '@ai-sdk/openai')
  assert.equal(first['vendor/claude-sonnet-4-6'].api.npm, '@ai-sdk/anthropic')
  assert.deepEqual(Object.keys(second), ['gemini-3-pro', 'custom'])
  assert.equal(second['gemini-3-pro'].api.url, origin + '/v1beta')
  assert.equal(second.custom.api.npm, '@ai-sdk/openai-compatible')
})

test('Only rejected credentials expire a sign-in and raw error responses stay private', async (t) => {
  const hooks = await magpie()
  let status = 401
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: auth.key }, { status }))
  const login = await hooks.auth.methods[0].authorize({ apiKey: auth.key })
  assert.equal(login.type, 'failed')
  assert.ok(!login.error.includes(auth.key))
  await assert.rejects(hooks.provider.models({}, { auth }), { signIn: 'expired' })
  for (status of [403, 429, 503]) {
    const usage = await hooks.auth.usage(() => auth)
    assert.equal(usage.signIn, 'kept')
    assert.ok(!usage.error.includes(auth.key))
  }
})

test('The relay selects one auth header, keeps the stream and refuses foreign origins', async (t) => {
  const { fetch: relay } = await (await magpie()).auth.loader(() => auth)
  const response = new Response('data: test\n\n')
  const fetch = t.mock.method(globalThis, 'fetch', async () => response)
  await assert.rejects(relay('https://other.example/v1/messages'))
  assert.equal(fetch.mock.callCount(), 0)
  for (const [path, header, credential] of [
    ['messages', 'x-api-key', auth.key],
    ['responses', 'authorization', 'Bearer ' + auth.key],
    ['chat/completions', 'authorization', 'Bearer ' + auth.key],
    ['models/gemini-3-pro:streamGenerateContent', 'x-goog-api-key', auth.key],
  ]) {
    const request = new Request(origin + '/v1/' + path + '?key=old&alt=sse', {
      method: 'POST', body: '{ "stream": true }',
      headers: { 'content-type': 'application/json', authorization: 'old', 'x-api-key': 'old', 'x-magpie-session': 'old' },
    })
    assert.equal(await relay(request), response)
    const [url, init] = fetch.mock.calls.at(-1).arguments
    assert.equal(url.pathname, (header === 'x-goog-api-key' ? '/v1beta/' : '/v1/') + path)
    assert.equal(url.search, '?alt=sse')
    assert.equal(init.headers.get(header), credential)
    assert.ok(![...init.headers.values()].includes('old'))
    assert.equal(init.redirect, 'error')
    assert.equal(await new Response(init.body).text(), '{ "stream": true }')
  }
})

test('Usage distinguishes zero wallet balance, key limits and unlimited subscriptions', async (t) => {
  const { usage } = (await magpie()).auth
  const reset = '2027-02-01T00:00:00Z'
  let data = { mode: 'unrestricted', planName: '钱包余额', balance: 0 }
  t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  assert.equal((await usage(() => auth)).windows[0].balance, 0)
  data = {
    mode: 'quota_limited', quota: { used: 3, limit: 10 }, remaining: 7,
    rate_limits: [{ window: '5h', used: 1, limit: 2, reset_at: reset }],
  }
  const quota = await usage(() => auth)
  assert.equal(quota.balance, '$7.00')
  assert.deepEqual(quota.windows.map((w) => w.used), [30, 50])
  assert.equal(quota.windows[1].resetsAt, reset)
  data = { mode: 'unrestricted', planName: 'Pro', remaining: -1, subscription: { expires_at: reset } }
  const unlimited = await usage(() => auth)
  assert.equal(unlimited.until, reset)
  assert.equal(unlimited.balance, undefined)
  data.subscription = { daily_limit_usd: 0, weekly_limit_usd: 50, weekly_usage_usd: 10 }
  assert.deepEqual((await usage(() => auth)).windows.map((w) => w.used), [20])
})

test('OpenCode 2 waits for the initial account and reloads on switches', async (t) => {
  const first = { type: 'credential', id: 'first' }
  let active = first
  let transform, source, notifySwitch, reportReload
  const ready = new Promise((resolve) => { notifySwitch = resolve })
  const reloaded = new Promise((resolve) => { reportReload = resolve })
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    await new Promise((resolve) => setImmediate(resolve))
    const id = init.headers.authorization === 'Bearer first' ? 'gpt-6' : 'gemini-3-pro'
    return Response.json({ data: [{ id }] })
  })
  const dispose = await openCode2.setup({
    integration: {
      transform: () => {},
      connection: { active: () => active, resolve: (c) => ({ type: 'key', key: c.id }) },
    },
    provider: {
      transform: (callback) => { transform = callback },
      reload: () => {
        transform({ add: (value) => { source = value } })
        if (source.sourceConnection !== first) reportReload()
      },
    },
    event: {
      async *subscribe() {
        await ready
        yield { type: 'credential.switched', data: { integrationID: 'fennoapi' } }
      },
    },
  })
  t.after(dispose)
  assert.equal(source.models[0].id, 'gpt-6')
  active = { type: 'credential', id: 'second' }
  notifySwitch()
  await reloaded
  assert.equal(source.sourceConnection, active)
  assert.deepEqual(source.models.map((model) => model.id), ['gemini-3-pro'])
})
