export const ID = 'fennoapi'
export const NAME = 'FennoAPI'
export const SITE = 'https://api.fenno.ai'

const FORWARDED_HEADERS = [
  'accept', 'content-type', 'content-encoding', 'user-agent', 'x-app', 'x-client-request-id',
  'anthropic-version', 'anthropic-beta', 'openai-beta', 'originator', 'session_id', 'conversation_id',
]

export function apiOrigin() {
  const url = new URL(process.env.FENNO_BASE_URL?.trim() || SITE)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || !/^\/(v1\/?)?$/.test(url.pathname)) {
    throw new Error('FENNO_BASE_URL 需要填写 HTTPS 服务地址或本地测试地址。')
  }
  return url.origin
}

export function validateKey(value) {
  if (typeof value !== 'string' || !/^[!-~]+$/.test(value.trim())) {
    return '请粘贴一条完整的 FennoAPI 密钥。'
  }
}

function responseError(status, code) {
  if (status === 401 || code === 'API_KEY_EXPIRED') {
    return Object.assign(new Error('FennoAPI 密钥无效、已停用或已过期，请重新登录。'), { signIn: 'expired' })
  }
  if (code === 'INSUFFICIENT_BALANCE') return new Error('FennoAPI 账户余额不足，请充值后重试。')
  if (code === 'SUBSCRIPTION_NOT_FOUND') return new Error('该密钥所属分组缺少有效订阅，请检查订阅状态。')
  if (status === 403) return new Error('FennoAPI 拒绝访问，请检查密钥分组、订阅和 IP 限制。')
  if (status === 429) return new Error('FennoAPI 已达到请求或额度上限，请检查用量或稍后重试。')
  return new Error('FennoAPI 请求失败（HTTP ' + status + '），请稍后重试。')
}

export async function getJSON(origin, path, key, signal) {
  const problem = validateKey(key)
  if (problem) throw new Error(problem)
  const timeout = AbortSignal.timeout(10000)
  let response
  try {
    response = await fetch(origin + path, {
      headers: { authorization: 'Bearer ' + key.trim(), accept: 'application/json' },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch {
    signal?.throwIfAborted()
    throw new Error('连接 FennoAPI 失败，请检查网络后重试。')
  }
  const data = await response.json().catch(() => null)
  signal?.throwIfAborted()
  // 只使用已知错误码，避免把代理返回的原文或请求头显示在登录窗口。
  if (!response.ok) throw responseError(response.status, data?.code ?? data?.error?.code)
  if (!data || typeof data !== 'object') throw new Error('FennoAPI 返回了无法识别的数据。')
  return data
}

// Magpie 在同一个账号下可能交替调用四种协议。按本次请求选取认证头，原样传递请求体和响应流。
export function createFetch(origin, key) {
  return async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.origin !== origin) throw new Error('请求地址与 FennoAPI 服务地址不匹配。')

    const google = /^\/v1(?:beta)?\/models\//.test(url.pathname)
    const anthropic = url.pathname.startsWith('/v1/messages')
    if (google) url.pathname = url.pathname.replace(/^\/v1\//, '/v1beta/')
    for (const param of [...url.searchParams.keys()]) {
      if (/^(key|api_key|access_token)$/i.test(param)) url.searchParams.delete(param)
    }

    const headers = new Headers()
    for (const name of FORWARDED_HEADERS) {
      const value = request.headers.get(name)
      if (value) headers.set(name, value)
    }
    if (google) headers.set('x-goog-api-key', key)
    else if (anthropic) headers.set('x-api-key', key)
    else headers.set('authorization', 'Bearer ' + key)

    return fetch(url, {
      method: request.method,
      headers,
      body: request.body,
      duplex: 'half',
      signal: request.signal,
      redirect: 'error',
    })
  }
}
