'use strict'
const { detectIp } = require('./ip.cjs')
const { detectSystem } = require('./system.cjs')
const { detectBrowsers } = require('./browsers.cjs')
const { scanClaudeCode } = require('./claudecode.cjs')

function tzOffsetMinutes(tz, date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(date)
    const s = (parts.find((p) => p.type === 'timeZoneName') || {}).value || 'GMT'
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(s.replace('GMT+0', 'GMT+').replace('GMT-0', 'GMT-'))
    if (!m) return 0
    const sign = m[1] === '-' ? -1 : 1
    return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3] || '0', 10))
  } catch { return null }
}

/** 对比 IP 地理位置与系统时区 / 语言地区是否一致 */
function evaluateConsistency(ipRes, system) {
  if (!ipRes || !ipRes.ok) return { status: 'unknown', notes: ['未获取到出口 IP，无法比对时区/语言一致性'] }
  const sysTz = system.locale.timezone
  const sysOffset = Math.round(system.locale.offsetHours * 60)
  const ipTz = ipRes.info.timezone
  const ipOffset = ipTz ? tzOffsetMinutes(ipTz) : null
  const tzNameMatch = !!ipTz && sysTz === ipTz
  const tzOffsetMatch = ipOffset !== null && ipOffset === sysOffset
  const region = system.locale.region
  const cc = String(ipRes.info.countryCode || '').toUpperCase()
  const regionMatch = !!region && region === cc
  const notes = []
  if (tzNameMatch) notes.push(`系统时区（${sysTz}）与出口 IP 所在时区一致`)
  else if (tzOffsetMatch) notes.push(`系统时区 ${sysTz} 与 IP 时区 ${ipTz} 偏移相同，但时区名称不一致（部分网站会读取时区名）`)
  else notes.push(`系统时区 ${sysTz} 与出口 IP 所在时区 ${ipTz || '未知'} 不一致，容易被风控判定为环境异常`)
  if (regionMatch) notes.push(`系统语言地区（${region}）与出口 IP 国家（${cc}）一致`)
  else if (region) notes.push(`系统语言地区（${region}）与出口 IP 国家（${cc}）不一致`)
  else notes.push(`未能识别系统语言地区，出口 IP 国家为 ${cc}`)
  let status = 'ok'
  if (!tzOffsetMatch || (region && !regionMatch)) status = 'risk'
  else if (!tzNameMatch) status = 'warn'
  return {
    status, notes, tzNameMatch, tzOffsetMatch, regionMatch,
    systemTz: sysTz, ipTz, systemRegion: region || '-', ipCountry: cc,
    suggestedTimezone: ipTz || '', suggestedLang: cc === 'US' ? 'en-US' : (cc === 'GB' ? 'en-GB' : (cc === 'JP' ? 'ja-JP' : 'en-US'))
  }
}

async function detectAll() {
  const [ip, system, browsers, claude] = await Promise.all([
    detectIp().catch((e) => ({ ok: false, error: String(e.message || e), errors: [] })),
    detectSystem().catch((e) => ({ error: String(e.message || e) })),
    detectBrowsers().catch((e) => []),
    scanClaudeCode().catch((e) => ({ items: [], extras: { npmGlobal: null, processes: [], shell: [], envVars: [] }, totalSize: 0, totalSizeText: '0 B', running: false, error: String(e.message || e) }))
  ])
  const consistency = evaluateConsistency(ip, system)
  return { ip, system, consistency, browsers, claude, ts: Date.now() }
}

module.exports = { detectAll, evaluateConsistency, tzOffsetMinutes }