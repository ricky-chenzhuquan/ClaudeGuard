import { reactive } from 'vue'
import { testWebrtc } from './utils/fingerprint.js'

export const state = reactive({
  page: new URLSearchParams(window.location.search).get('page') || 'overview',
  info: null,
  detect: null,
  webrtc: null,
  fp: null,
  backups: [],
  logs: [],
  protectBrowsers: [],
  keychain: [],
  loading: { detect: false, webrtc: false, clean: false },
  lastDetectAt: 0,
  detectError: '',
  loadingStep: ''
})

export async function call(channel, ...args) {
  const r = await window.api[channel](...args)
  if (!r || r.ok === false) throw new Error((r && r.error) || '操作失败')
  return r.data
}

export async function loadAppInfo() {
  state.info = await call('appInfo')
}

export async function refreshBackups() {
  try { state.backups = await call('listBackups') } catch { state.backups = [] }
}
export async function refreshLogs() {
  try { state.logs = await call('listLogs', 300) } catch { state.logs = [] }
}
export async function refreshKeychain() {
  try { state.keychain = await call('listKeychain') } catch { state.keychain = [] }
}
export async function refreshProtectBrowsers() {
  try { state.protectBrowsers = await call('protectBrowsers') } catch { state.protectBrowsers = [] }
}

export async function runDetect() {
  state.loading.detect = true
  state.detectError = ''
  try {
    state.detect = await call('detectAll')
    state.lastDetectAt = Date.now()
  } catch (e) {
    state.detectError = String(e.message || e)
    throw e
  } finally {
    state.loading.detect = false
  }
  await Promise.all([refreshBackups(), refreshLogs(), refreshKeychain(), refreshProtectBrowsers()])
}

/** 综合风险评分 */
export function computeRisk() {
  const d = state.detect
  if (!d) return { score: 0, level: 'unknown', label: '待检测', parts: [] }
  let score = 100
  const parts = []
  const sub = (label, pen, type = 'warn') => { if (pen > 0) { score -= pen; parts.push({ label, pen, type }) } }
  const ip = d.ip
  if (ip && ip.ok) sub('出口 IP 纯净度不足', Math.round((100 - ip.score) * 0.45), ip.score < 55 ? 'risk' : 'warn')
  else sub('无法获取出口 IP', 25, 'warn')
  const dns = d.system && d.system.dns
  if (dns && dns.status === 'warn') sub('DNS 配置可能泄露真实位置', 15)
  const c = d.consistency
  if (c && c.status === 'risk') sub('时区 / 语言与出口 IP 不一致', 20, 'risk')
  else if (c && c.status === 'warn') sub('时区名称与出口 IP 不完全一致', 8)
  const w = state.webrtc
  if (w && w.leak) sub('WebRTC 暴露真实出口 IP', 20, 'risk')
  const claudeResidue = (d.claude && d.claude.items || []).filter((i) => i.exists).length
  if (claudeResidue) sub(`存在 ${claudeResidue} 处 Claude 本地残留`, 8)
  const browserHits = (d.browsers || []).reduce((s, b) => s + (b.totalHits || 0), 0)
  if (browserHits) sub(`浏览器残留 ${browserHits} 项 Claude 痕迹`, 6)
  score = Math.max(0, Math.min(100, score))
  const level = score >= 80 ? 'good' : score >= 55 ? 'warn' : 'risk'
  const label = level === 'good' ? '环境良好' : level === 'warn' ? '存在风险' : '高风险'
  return { score, level, label, parts }
}

/** WebRTC 结果判定 */
export function webrtcVerdict() {
  const w = state.webrtc
  const ip = state.detect && state.detect.ip && state.detect.ip.ok ? state.detect.ip.info.ip : ''
  if (!w) return { status: 'unknown', text: '尚未检测' }
  if (!w.supported) return { status: 'warn', text: '当前环境不支持 WebRTC 检测' }
  const publicSrflx = w.srflx.filter((a) => a !== ip)
  if (publicSrflx.length > 0) return { status: 'risk', leak: true, text: `WebRTC 通过 STUN 暴露了真实出口 IP：${publicSrflx.join('、')}` }
  if (w.srflx.length > 0 && ip && w.srflx.every((a) => a === ip)) return { status: 'ok', leak: false, text: `WebRTC 出口 IP 与当前公网 IP 一致（${ip}），未绕过代理暴露其他 IP` }
  if (w.srflx.length > 0 && !ip) return { status: 'warn', leak: false, text: `WebRTC 暴露了候选 IP：${w.srflx.join('、')}（未获取到公网 IP，无法比对）` }
  if (w.host.some((a) => !isPrivateHost(a))) return { status: 'warn', leak: false, text: 'WebRTC 返回了非内网 host 候选地址，请留意' }
  return { status: 'ok', leak: false, text: '未获取到 STUN 候选地址，WebRTC 未暴露公网 IP（已被代理拦截或禁用）' }
}
function isPrivateHost(a) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|fe80:|f[cd]|::1)/i.test(a) || /\.local$/i.test(a)
}

export function fmtBytes(n) {
  if (n === null || n === undefined) return '-'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB'
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}
export function fmtTime(ts) {
  if (!ts) return '-'
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
/** 汇总「一键清理」将要处理的内容（供确认框展示） */
export function collectOneClickPlan() {
  const d = state.detect
  if (!d) return { plan: [], claudeIds: [] }
  const plan = []
  for (const b of d.browsers || []) {
    for (const p of b.profiles) {
      const it = p.items || {}
      const labels = []
      if (b.safari) {
        if (it.cookies && it.cookies.count > 0) labels.push(`Cookies ${it.cookies.count} 条`)
        if (it.websiteData && it.websiteData.entries && it.websiteData.entries.length) labels.push(`站点数据 ${it.websiteData.entries.length} 项`)
        if (it.history && it.history.count > 0) labels.push(`历史记录 ${it.history.count} 条`)
      } else {
        if (it.cookies && it.cookies.count > 0) labels.push(`Cookies ${it.cookies.count} 条`)
        if (it.localStorage && it.localStorage.count > 0) labels.push(`Local Storage ${it.localStorage.count} 项`)
        if (it.sessionStorage && it.sessionStorage.hasTarget) labels.push('Session Storage')
        if (it.indexedDB && it.indexedDB.entries && it.indexedDB.entries.length) labels.push(`IndexedDB ${it.indexedDB.entries.length} 个`)
        if (it.history && it.history.count > 0) labels.push(`历史记录 ${it.history.count} 条`)
      }
      if (labels.length) plan.push({ scope: `${b.name} · ${p.name}`, labels, running: !!b.running, browserId: b.id })
    }
  }
  const claudeIds = ((d.claude && d.claude.items) || []).filter((i) => i.exists && i.defaultChecked).map((i) => i.id)
  return { plan, claudeIds }
}

export async function oneClickClean() {
  const d = state.detect
  if (!d) throw new Error('请先完成体检')
  const results = []
  for (const b of d.browsers || []) {
    for (const p of b.profiles) {
      const it = p.items || {}
      const options = {}
      if (b.safari) {
        if (it.cookies && it.cookies.count > 0) options.cookies = true
        if (it.websiteData && it.websiteData.entries && it.websiteData.entries.length) options.websiteData = true
        if (it.history && it.history.count > 0) options.history = true
      } else {
        if (it.cookies && it.cookies.count > 0) options.cookies = true
        if (it.localStorage && it.localStorage.count > 0) options.localStorage = true
        if (it.sessionStorage && it.sessionStorage.hasTarget) options.sessionStorage = true
        if (it.indexedDB && it.indexedDB.entries && it.indexedDB.entries.length) options.indexedDB = true
        if (it.history && it.history.count > 0) options.history = true
      }
      if (!Object.keys(options).length) continue
      const r = await call('cleanBrowser', { browserId: b.id, profileId: p.id, options })
      results.push({ scope: `${b.name} · ${p.name}`, busy: r.busy, message: r.message, items: r.items || [], backupId: r.backupId })
    }
  }
  const claudeIds = ((d.claude && d.claude.items) || []).filter((i) => i.exists && i.defaultChecked).map((i) => i.id)
  if (claudeIds.length) {
    const r = await call('cleanClaudeItems', claudeIds)
    results.push({ scope: 'Claude 本地残留', items: r.items || [], backupId: r.backupId })
  }
  await runDetect()
  try { state.webrtc = await testWebrtc() } catch {}
  await Promise.all([refreshBackups(), refreshLogs()])
  return results
}

export function scopeCounts() {
  const d = state.detect
  if (!d) return { browserHits: 0, claudeSize: 0, backups: state.backups.length }
  return {
    browserHits: (d.browsers || []).reduce((s, b) => s + (b.totalHits || 0), 0),
    claudeCount: (d.claude && d.claude.items || []).filter((i) => i.exists).length,
    claudeSize: d.claude ? d.claude.totalSize : 0
  }
}