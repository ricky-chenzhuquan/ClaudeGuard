'use strict'
/**
 * 出口 IP 纯净度检测：优先走系统代理（Electron net.fetch 与 Chrome 一致），失败回退 Node fetch
 */
const logger = require('../logger.cjs')

const RESTRICTED = ['CN', 'HK', 'MO', 'RU', 'IR', 'KP', 'SY', 'CU']
const DC_KEYWORDS = [
  'amazon', 'aws', 'google cloud', 'google llc', 'microsoft', 'azure', 'digitalocean', 'vultr', 'hetzner', 'ovh',
  'oracle', 'alibaba', 'aliyun', 'tencent', 'contabo', 'linode', 'akamai', 'cloudflare', 'm247', 'datacamp',
  'leaseweb', 'choopa', 'packethub', 'hostinger', 'kamatera', 'ionos', 'scaleway', 'upcloud', 'heroku', 'fly.io',
  'racknerd', 'colocrossing', 'zenlayer', 'gcore', 'melbicom', 'aeza', 'it7', 'vps', 'hosting', 'server', 'datacenter',
  'data center', 'cloud', 'colocation', 'cdn77', 'constant company', 'frantech', 'buyvm', 'psychz', 'quadranet'
]

async function fetchJson(url, timeoutMs = 7000) {
  const signal = AbortSignal.timeout(timeoutMs)
  let doFetch = fetch
  try {
    const { net } = require('electron')
    if (net && typeof net.fetch === 'function') doFetch = net.fetch
  } catch {}
  const res = await doFetch(url, { signal, headers: { 'User-Agent': 'ClaudeGuard/1.0' } })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return await res.json()
}

function normalizeIpApi(j) {
  if (!j || j.status !== 'success') throw new Error('ip-api 返回失败')
  return {
    ip: j.query, country: j.country, countryCode: j.countryCode, region: j.regionName, city: j.city,
    isp: j.isp, org: j.org, asn: j.as || '', asnName: j.asname || '', timezone: j.timezone,
    mobile: !!j.mobile, proxy: !!j.proxy, hosting: !!j.hosting, source: 'ip-api.com'
  }
}
function normalizeIpwho(j) {
  if (!j || j.success === false) throw new Error('ipwho.is 返回失败')
  return {
    ip: j.ip, country: j.country, countryCode: j.country_code, region: j.region, city: j.city,
    isp: (j.connection && j.connection.isp) || '', org: (j.connection && j.connection.org) || '',
    asn: j.connection && j.connection.asn ? 'AS' + j.connection.asn : '', asnName: (j.connection && j.connection.org) || '',
    timezone: (j.timezone && j.timezone.id) || '', mobile: false,
    proxy: false, hosting: false, source: 'ipwho.is'
  }
}
function normalizeIpsb(j) {
  if (!j || !j.ip) throw new Error('ip.sb 返回失败')
  return {
    ip: j.ip, country: j.country, countryCode: j.country_code, region: j.region || '', city: j.city || '',
    isp: j.isp || '', org: j.asn_organization || j.organization || '', asn: j.asn ? 'AS' + j.asn : '', asnName: j.asn_organization || '',
    timezone: j.timezone || '', mobile: false, proxy: false, hosting: false, source: 'api.ip.sb'
  }
}

function isDatacenter(info) {
  const text = `${info.isp} ${info.org} ${info.asn} ${info.asnName}`.toLowerCase()
  return DC_KEYWORDS.some((k) => text.includes(k))
}

function evaluate(info) {
  const flags = []
  const advice = []
  let score = 100
  const dc = info.hosting || isDatacenter(info)
  if (info.proxy) { score -= 30; flags.push({ type: 'danger', text: '被标记为代理 / VPN 出口' }); advice.push('该 IP 已被公开库标记为代理，建议更换为干净的住宅 IP') }
  if (dc) { score -= (info.hosting ? 45 : 35); flags.push({ type: 'danger', text: '机房 / 云服务器 IP' }); advice.push('机房 IP 极易触发风控，请使用当地住宅宽带或原生移动网络出口') }
  if (info.mobile) { score += 5; flags.push({ type: 'success', text: '移动网络出口' }) }
  if (!info.proxy && !dc) flags.push({ type: 'success', text: '未被标记为代理 / 机房' })
  const cc = String(info.countryCode || '').toUpperCase()
  if (RESTRICTED.includes(cc)) {
    score -= 55
    flags.push({ type: 'danger', text: `${info.country || cc} 属于 Claude 不支持 / 受限地区` })
    advice.push('当前出口位于 Claude 不支持的地区，请使用受支持地区（如美国、日本、新加坡）的出口')
  }
  score = Math.max(0, Math.min(100, score))
  const level = score >= 80 ? 'good' : score >= 55 ? 'warn' : 'risk'
  if (level === 'good') advice.unshift('出口 IP 纯净度良好，保持该出口稳定使用即可')
  else if (!advice.length) advice.push('纯净度一般，建议优先使用住宅宽带出口并减少频繁切换')
  return { score, level, flags, advice, isDatacenter: dc }
}

async function detectIp() {
  const providers = [
    ['http://ip-api.com/json/?lang=zh-CN', normalizeIpApi],
    ['https://ipwho.is/', normalizeIpwho],
    ['https://api.ip.sb/geoip', normalizeIpsb]
  ]
  const errors = []
  for (const [url, norm] of providers) {
    try {
      const json = await fetchJson(url)
      const info = norm(json)
      if (!info.ip) throw new Error('未返回 IP')
      const eva = evaluate(info)
      logger.info('detect:ip', { ip: info.ip, cc: info.countryCode, source: info.source, score: eva.score })
      return { ok: true, info, ...eva, errors }
    } catch (e) {
      errors.push(`${new URL(url).host}: ${String(e.message || e)}`)
    }
  }
  logger.warn('detect:ip-failed', errors)
  return { ok: false, error: '无法获取出口 IP（请检查网络或代理是否可用）', errors }
}

module.exports = { detectIp }