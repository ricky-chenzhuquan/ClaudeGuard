'use strict'
/**
 * 防封保护：
 *  - 刷新 DNS 缓存
 *  - 以「隔离资料 + 防泄露启动参数」启动 Chrome/Edge/Brave（屏蔽 WebRTC 泄露、拒绝定位等权限弹窗、固定语言、时区跟随出口 IP）
 */
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const { app } = require('electron')
const { IS_MAC, IS_WIN, exists, execFileP, execShellP, runAsAdmin } = require('./util.cjs')
const logger = require('./logger.cjs')

function findBrowsers() {
  const list = []
  if (IS_MAC) {
    const defs = [
      ['chrome', 'Google Chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      ['edge', 'Microsoft Edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      ['brave', 'Brave', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
      ['arc', 'Arc', '/Applications/Arc.app/Contents/MacOS/Arc']
    ]
    for (const [id, name, p] of defs) if (exists(p)) list.push({ id, name, path: p })
  } else if (IS_WIN) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || ''
    const defs = [
      ['chrome', 'Google Chrome', [path.join(pf, 'Google/Chrome/Application/chrome.exe'), path.join(pf86, 'Google/Chrome/Application/chrome.exe'), path.join(local, 'Google/Chrome/Application/chrome.exe')]],
      ['edge', 'Microsoft Edge', [path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'), path.join(pf, 'Microsoft/Edge/Application/msedge.exe')]],
      ['brave', 'Brave', [path.join(pf, 'BraveSoftware/Brave-Browser/Application/brave.exe'), path.join(local, 'BraveSoftware/Brave-Browser/Application/brave.exe')]]
    ]
    for (const [id, name, paths] of defs) { const p = paths.find(exists); if (p) list.push({ id, name, path: p }) }
  }
  return list
}

function protectProfileDir(browserId) {
  const dir = path.join(app.getPath('userData'), 'protected-profile-' + browserId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 启动受保护的浏览器窗口，返回 { ok, pid, args, timezone } */
function launchProtected(opts = {}) {
  const browsers = findBrowsers()
  const target = browsers.find((b) => b.id === (opts.browserId || 'chrome')) || browsers[0]
  if (!target) return { ok: false, message: '未找到可用的 Chrome / Edge / Brave 浏览器' }
  const url = opts.url || 'https://claude.ai/'
  const flags = opts.flags || {}
  const args = [
    `--user-data-dir=${protectProfileDir(target.id)}`,
    '--no-first-run',
    '--no-default-browser-check'
  ]
  if (flags.webrtc !== false) {
    // 禁止 WebRTC 走非代理 UDP，避免 STUN 暴露真实 IP
    args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp')
  }
  if (flags.geolocation !== false) {
    // 拒绝所有权限弹窗（定位、通知、摄像头等）
    args.push('--deny-permission-prompts')
  }
  if (flags.lang !== false) {
    const lang = flags.langValue || 'en-US'
    args.push(`--lang=${lang}`)
    args.push(`--accept-lang=${lang},en`)
  }
  args.push(url)

  const env = { ...process.env }
  let timezone = null
  if (flags.timezone !== false && opts.timezone) {
    // macOS / Linux 下 Chromium 读取 TZ 环境变量（Windows 不支持进程级时区覆盖，需系统时区一致）
    env.TZ = opts.timezone
    timezone = opts.timezone
  }
  try {
    const child = spawn(target.path, args, { env, detached: true, stdio: 'ignore' })
    child.unref()
    logger.info('protect:launch', { browser: target.id, url, flags, timezone, pid: child.pid })
    return { ok: true, pid: child.pid, browser: target.name, args, timezone, timezoneApplied: !!timezone && !IS_WIN, message: `已启动受保护的 ${target.name} 窗口` }
  } catch (e) {
    logger.error('protect:launch-failed', String(e.message || e))
    return { ok: false, message: String(e.message || e) }
  }
}

async function flushDns() {
  if (IS_MAC) {
    const r = await runAsAdmin('dscacheutil -flushcache; killall -HUP mDNSResponder')
    logger.info('dns:flush', r)
    return r.ok ? { ok: true, message: 'DNS 缓存已刷新' } : { ok: false, message: r.message || '刷新失败（可能取消了管理员授权）' }
  }
  if (IS_WIN) {
    const r = await execFileP('ipconfig', ['/flushdns'], { timeout: 15000 })
    if (r.code === 0) { logger.info('dns:flush', 'ok'); return { ok: true, message: 'DNS 缓存已刷新' } }
    const r2 = await runAsAdmin('ipconfig /flushdns')
    return r2.ok ? { ok: true, message: 'DNS 缓存已刷新' } : { ok: false, message: r2.message || '刷新失败' }
  }
  return { ok: false, message: '不支持的系统' }
}

/** 清空当前用户的 Chrome/Edge DNS 套接字池等（通过重启浏览器生效），此处仅提供说明 */
module.exports = { findBrowsers, launchProtected, flushDns }