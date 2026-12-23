import { getJSON } from './api.mjs'

const money = (amount) => '$' + amount.toFixed(2)

export async function readUsage(origin, key, signal) {
  const data = await getJSON(origin, '/v1/usage', key, signal)
  if (data.isValid === false || data.status === 'expired') {
    return { windows: [], signIn: 'expired', error: 'FennoAPI 密钥已失效，请重新登录。' }
  }
  if (!['quota_limited', 'unrestricted'].includes(data.mode)) throw new Error('无法识别 FennoAPI 用量信息。')

  const windows = []
  function addLimit(name, amount, limit, resetsAt) {
    if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(amount)) return
    windows.push({
      name, amount, limit, used: amount / limit * 100,
      display: money(amount) + ' / ' + money(limit),
      resetsAt,
    })
  }

  const plan = data.planName || '密钥额度'
  const result = { plan, windows, signIn: 'kept', until: data.expires_at ?? data.subscription?.expires_at }
  if (Number.isFinite(data.balance)) {
    result.balance = money(data.balance)
    windows.push({ name: '钱包余额', balance: data.balance, balanceText: result.balance })
  } else if (Number.isFinite(data.remaining) && data.remaining >= 0) {
    // 无上限订阅的 remaining 为 -1。
    result.balance = money(data.remaining)
  }
  addLimit('密钥总额度', data.quota?.used, data.quota?.limit)
  for (const rate of data.rate_limits ?? []) {
    addLimit(rate.window, rate.used, rate.limit, rate.reset_at)
  }
  const sub = data.subscription
  if (sub) {
    addLimit('每日', sub.daily_usage_usd, sub.daily_limit_usd)
    addLimit('每周', sub.weekly_usage_usd, sub.weekly_limit_usd)
    addLimit('每月', sub.monthly_usage_usd, sub.monthly_limit_usd)
  }
  return result
}
