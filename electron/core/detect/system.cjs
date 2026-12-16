'use strict'
/**
 * 系统环境检测：系统代理 / TUN / 代理进程 / DNS / 时区与语言 / hosts
 */
const os = require('os')
const fs = require('fs')
const { IS_MAC, IS_WIN, execFileP, execShellP, isProcessRunning } = require('../util.cjs')

const PROXY_APPS = [
  'Clash', 'ClashX', 'Clash Verge', 'clash-verge', 'verge-mihomo', 'mihomo', 'Clash for Windows', 'clash-win64',
  'sing-box', 'SingBox', 'Surge', 'Stash', 'V2rayU', 'v2ray', 'xray', 'Nekoray', 'nekobox', 'FlClash', 'Hiddify',
  'Shadowrocket', 'Quantumult', 'Karing', 'Loon', 'ShadowsocksX', 'ShadowsocksR', 'Outline', 'WireGuard', 'warp-svc', 'tun2socks'
]

function isPrivateIp(ip) {
  if (/^(127\.|::1$|0\.0\.0\.0)/.test(ip)) return 'loopback'
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip) || /^fe80:/i.test(ip) || /^f[cd]/i.test(ip)) return 'private'
  return 'public'
}

const KNOWN_DNS = {
  '1.1.1.1': 'Cloudflare', '1.0.0.1': 'Cloudflare', '8.8.8.8': 'Google', '8.8.4.4': 'Google', '9.9.9.9': 'Quad9',
  '223.5.5.5': '阿里 DNS', '223.6.6.6': '阿里 DNS', '119.29.29.29': '腾讯 DNSPod', '119.28.28.28': '腾讯 DNSPod',
  '114.114.114.114': '114 DNS', '180.76.76.76': '百度 DNS', '101.226.4.6': '360 DNS'
}

function classifyDns(ip) {
  const kind = isPrivateIp(ip)
  const known = KNOWN_DNS[ip]
  if (kind === 'loopback') return { ip, kind: 'loopback', label: known || '本机代理 DNS', risk: 'ok', note: '本机回环地址（通常为 Clash / Mihomo / AdGuard 等本地 DNS），查询经代理发出，一般不会泄露' }
  if (known) {
    const domestic = /阿里|腾讯|114|百度|360/.test(known)
    return { ip, kind: 'public', label: known, risk: domestic ? 'warn' : 'ok', note: domestic ? '国内公共 DNS：解析海外域名时可能暴露真实位置，并返回非最优结果' : '国际公共 DNS，配合代理使用通常安全' }
  }
  if (kind === 'private') return { ip, kind: 'private', label: '路由器 / 局域网 DNS', risk: 'warn', note: '由路由器或局域网下发，最终仍由运营商 DNS 解析，代理模式下存在 DNS 泄露风险' }
  return { ip, kind: 'public', label: '运营商 / 未知 DNS', risk: 'warn', note: '疑似运营商（ISP）DNS，代理模式下可能泄露真实位置，建议改为代理侧 Fake-IP 或 1.1.1.1 / 8.8.8.8' }
}

async function getProxyInfo() {
  const info = { env: {}, system: { http: null, https: null, socks: null, pac: null }, tun: { enabled: null, detail: '' }, apps: [], enabled: false, summary: [] }
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
    if (process.env[k]) info.env[k] = process.env[k]
  }
  if (IS_MAC) {
    const r = await execFileP('scutil', ['--proxy'], { timeout: 5000 })
    const map = {}
    for (const line of r.stdout.split('\n')) {
      const m = /^\s*([A-Za-z0-9]+)\s*:\s*(.+)$/.exec(line)
      if (m) map[m[1]] = m[2].trim()
    }
    if (map.HTTPEnable === '1') info.system.http = `${map.HTTPProxy || ''}:${map.HTTPPort || ''}`
    if (map.HTTPSEnable === '1') info.system.https = `${map.HTTPSProxy || ''}:${map.HTTPSPort || ''}`
    if (map.SOCKSEnable === '1') info.system.socks = `${map.SOCKSProxy || ''}:${map.SOCKSPort || ''}`
    if (map.ProxyAutoConfigEnable === '1') info.system.pac = map.ProxyAutoConfigURLString || 'PAC'
    if (map.AutoDiscoveryEnabled === '1') info.system.pac = info.system.pac || 'WPAD 自动发现'
    // TUN / utun 默认路由
    const r2 = await execFileP('netstat', ['-nr', '-f', 'inet'], { timeout: 5000 })
    const def = r2.stdout.split('\n').find((l) => /^default\s/.test(l.trim()))
    if (def) {
      const iface = def.trim().split(/\s+/).pop()
      info.tun.detail = `默认路由网卡：${iface}`
      info.tun.enabled = /^utun/i.test(iface) ? true : (iface ? false : null)
      info.tun.iface = iface
    }
  } else if (IS_WIN) {
    const r = await execShellP('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"', { timeout: 6000 })
    const get = (key) => { const m = new RegExp(key + '\\s+REG_\\w+\\s+(.+)', 'i').exec(r.stdout); return m ? m[1].trim() : null }
    const enable = get('ProxyEnable')
    const server = get('ProxyServer')
    if (enable === '0x1' && server) {
      if (/socks/i.test(server)) info.system.socks = server.replace(/^socks(:\/\/)?=/i, '')
      else { info.system.http = server; info.system.https = server }
    }
    const pac = get('AutoConfigURL')
    if (pac) info.system.pac = pac
    // TUN 网卡识别
    const r2 = await execFileP('powershell', ['-NoProfile', '-Command', "(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).InterfaceAlias"], { timeout: 9000 })
    const alias = r2.stdout.trim()
    if (alias) {
      info.tun.detail = `默认路由网卡：${alias}`
      info.tun.enabled = /(tun|tap|wintun|wireguard|clash|mihomo|sing-?box|meta|warp|utun)/i.test(alias) ? true : false
      info.tun.iface = alias
    }
  }
  for (const [k, v] of Object.entries(info.env)) info.summary.push({ type: '环境变量', name: k, value: v })
  if (info.system.http) info.summary.push({ type: 'HTTP 代理', name: 'http', value: info.system.http })
  if (info.system.https) info.summary.push({ type: 'HTTPS 代理', name: 'https', value: info.system.https })
  if (info.system.socks) info.summary.push({ type: 'SOCKS 代理', name: 'socks', value: info.system.socks })
  if (info.system.pac) info.summary.push({ type: 'PAC', name: 'pac', value: info.system.pac })
  info.apps = await isProcessRunning(PROXY_APPS)
  const hasSystem = !!(info.system.http || info.system.https || info.system.socks || info.system.pac)
  const envOnly = !hasSystem && Object.keys(info.env).length > 0
  info.enabled = hasSystem || info.tun.enabled === true || info.apps.length > 0 || envOnly
  info.mode = info.tun.enabled === true ? 'TUN / 虚拟网卡模式'
    : hasSystem ? '系统代理 / PAC 模式'
      : info.apps.length ? '代理软件运行中（未配置系统代理，可能为 TUN 模式）'
        : envOnly ? '仅环境变量代理（浏览器可能未走代理）'
          : '未检测到代理'
  return info
}

async function getDnsInfo() {
  const servers = []
  const searchDomains = []
  if (IS_MAC) {
    const r = await execFileP('scutil', ['--dns'], { timeout: 5000 })
    let current = null
    for (const line of r.stdout.split('\n')) {
      const ns = /nameserver\[\d+\]\s*:\s*(\S+)/.exec(line)
      if (ns) { const ip = ns[1]; if (!servers.includes(ip)) { servers.push(ip); current = ip } }
      const sd = /search domain\[\d+\]\s*:\s*(\S+)/.exec(line)
      if (sd && !searchDomains.includes(sd[1])) searchDomains.push(sd[1])
    }
  } else if (IS_WIN) {
    const r = await execShellP('powershell -NoProfile -Command "Get-DnsClientServerAddress -AddressFamily IPv4 | Select-Object InterfaceAlias,ServerAddresses | ConvertTo-Json -Compress"', { timeout: 9000 })
    try {
      const arr = JSON.parse(r.stdout || '[]')
      for (const row of Array.isArray(arr) ? arr : [arr]) {
        for (const ip of (row.ServerAddresses || [])) if (ip && !servers.includes(ip)) servers.push(ip)
      }
    } catch {}
  }
  const list = servers.map(classifyDns)
  const hasRisk = list.some((d) => d.risk === 'warn')
  const allLoopback = list.length > 0 && list.every((d) => d.kind === 'loopback')
  return {
    servers: list, searchDomains,
    status: !list.length ? 'unknown' : (hasRisk && !allLoopback ? 'warn' : 'ok'),
    summary: !list.length ? '未读取到 DNS 配置' : (allLoopback ? 'DNS 指向本机代理，未发现泄露' : (hasRisk ? '检测到可能泄露真实位置的 DNS 配置' : 'DNS 为国际公共解析，基本安全'))
  }
}

function regionFromLocale(locale) {
  const m = /[-_]([A-Za-z]{2})$/.exec(locale || '')
  return m ? m[1].toUpperCase() : ''
}

async function getLocaleInfo() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  const offsetHours = -new Date().getTimezoneOffset() / 60
  const locales = []
  const push = (l) => { if (l && !locales.includes(l)) locales.push(l) }
  push(Intl.DateTimeFormat().resolvedOptions().locale)
  push(process.env.LANG); push(process.env.LC_ALL)
  if (IS_MAC) {
    const r1 = await execFileP('defaults', ['read', '-g', 'AppleLocale'], { timeout: 4000 })
    push(r1.stdout.trim())
    const r2 = await execFileP('defaults', ['read', '-g', 'AppleLanguages'], { timeout: 4000 })
    const m = /"([^"]+)"/.exec(r2.stdout)
    if (m) push(m[1])
    const r3 = await execShellP('readlink /etc/localtime', { timeout: 4000 })
    const m3 = /zoneinfo\/(.+)$/.exec(r3.stdout.trim())
    if (m3 && !tz) push(m3[1])
  } else if (IS_WIN) {
    const r = await execShellP('powershell -NoProfile -Command "[System.Globalization.CultureInfo]::CurrentCulture.Name; [System.Globalization.CultureInfo]::CurrentUICulture.Name"', { timeout: 7000 })
    for (const l of r.stdout.split('\n')) push(l.trim())
  }
  const region = regionFromLocale(locales.find((l) => regionFromLocale(l)) || '')
  return { timezone: tz, offsetHours, locales: locales.filter(Boolean), region, tzEnv: process.env.TZ || null }
}

function getHostsInfo() {
  const out = []
  try {
    const content = fs.readFileSync(IS_WIN ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts', 'utf8')
    for (const line of content.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      if (/(claude|anthropic)/i.test(t)) out.push(t)
    }
  } catch {}
  return out
}

function getOsInfo() {
  let arch = os.arch()
  let archLabel = arch
  if (process.platform === 'darwin') archLabel = arch === 'arm64' ? 'Apple Silicon (M 系列)' : 'Intel (x64)'
  else if (process.platform === 'win32') archLabel = arch === 'arm64' ? 'ARM64' : 'x64'
  const names = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }
  return { platform: process.platform, platformName: names[process.platform] || process.platform, release: os.release(), arch, archLabel, hostname: os.hostname(), version: os.version ? os.version() : '' }
}

async function detectSystem() {
  const [proxy, dns, locale] = await Promise.all([getProxyInfo(), getDnsInfo(), getLocaleInfo()])
  return { os: getOsInfo(), proxy, dns, locale, hosts: getHostsInfo() }
}

module.exports = { detectSystem, getProxyInfo, getDnsInfo, getLocaleInfo, getHostsInfo, getOsInfo }