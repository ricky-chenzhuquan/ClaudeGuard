'use strict'
/**
 * 浏览器痕迹精细化清理（Chromium 系 Chrome/Edge/Brave/Arc/Chromium + macOS Safari），全部操作先备份。
 */
const fs = require('fs')
const path = require('path')
const { exists, lstatSafe, rmrf, formatBytes, readDirSafe } = require('../util.cjs')
const { textMatches } = require('../targets.cjs')
const backup = require('../backup.cjs')
const ld = require('./leveldb.cjs')
const sqlite = require('./sqlite.cjs')
const safari = require('./safari.cjs')
const { matchOrigin } = require('../detect/browsers.cjs')
const logger = require('../logger.cjs')

function sidecarFiles(p) {
  return ['-wal', '-shm', '-journal'].map((s) => p + s).filter(exists)
}

function levelDirFiles(dir) {
  return readDirSafe(dir).filter((e) => e.isFile()).map((e) => path.join(dir, e.name))
}

async function cleanChromiumProfile(browser, profile, options = {}) {
  const dir = profile.dir
  const out = { items: [], changed: false, errors: [] }
  const session = backup.createSession(`清理 ${browser.name} · ${profile.name}`)

  const push = (key, name, status, detail, extra = {}) => {
    out.items.push({ key, name, status, detail, ...extra })
    if (status === 'done') out.changed = true
  }

  /* ---- Cookies ---- */
  if (options.cookies) {
    try {
      const cookiesPath = exists(path.join(dir, 'Network/Cookies')) ? path.join(dir, 'Network/Cookies') : (exists(path.join(dir, 'Cookies')) ? path.join(dir, 'Cookies') : null)
      if (!cookiesPath) push('cookies', 'Cookies', 'skipped', '未找到 Cookies 数据库')
      else {
        const info = await sqlite.inspectCookies(cookiesPath)
        if (info.error) push('cookies', 'Cookies', 'error', info.error)
        else if (!info.count) push('cookies', 'Cookies', 'skipped', '没有 Claude / Anthropic 相关 Cookie')
        else {
          backup.addItem(session, cookiesPath, { mode: 'copy', tag: 'cookies', label: `${browser.name}-${profile.id}-Cookies` })
          for (const sc of sidecarFiles(cookiesPath)) backup.addItem(session, sc, { mode: 'copy', tag: 'cookies', label: path.basename(sc) })
          const r = await sqlite.cleanCookies(cookiesPath)
          for (const sc of sidecarFiles(cookiesPath)) { try { rmrf(sc) } catch {} }
          const hosts = r.hosts.map((h) => `${h.host}(${h.count})`).join('、')
          push('cookies', 'Cookies', 'done', `已移除 ${r.removed} 条：${hosts}`, { removed: r.removed })
        }
      }
    } catch (e) { push('cookies', 'Cookies', 'error', String(e.message || e)) }
  }

  /* ---- 历史记录 ---- */
  if (options.history) {
    try {
      const historyPath = exists(path.join(dir, 'History')) ? path.join(dir, 'History') : null
      if (!historyPath) push('history', '历史记录', 'skipped', '未找到 History 数据库')
      else {
        const info = await sqlite.inspectHistory(historyPath)
        if (info.error) push('history', '历史记录', 'error', info.error)
        else if (!info.count) push('history', '历史记录', 'skipped', '没有 Claude 相关访问记录')
        else {
          backup.addItem(session, historyPath, { mode: 'copy', tag: 'history', label: `${browser.name}-${profile.id}-History` })
          for (const sc of sidecarFiles(historyPath)) backup.addItem(session, sc, { mode: 'copy', tag: 'history', label: path.basename(sc) })
          const r = await sqlite.cleanHistory(historyPath)
          for (const sc of sidecarFiles(historyPath)) { try { rmrf(sc) } catch {} }
          push('history', '历史记录', 'done', `已移除 ${r.removed} 条 Claude 相关访问记录`, { removed: r.removed })
        }
      }
    } catch (e) { push('history', '历史记录', 'error', String(e.message || e)) }
  }

  /* ---- Local Storage（LevelDB 墓碑，按 origin 精确移除） ---- */
  if (options.localStorage) {
    try {
      const lsDir = path.join(dir, 'Local Storage/leveldb')
      if (!lstatSafe(lsDir)?.isDirectory()) push('localStorage', 'Local Storage', 'skipped', '未找到 Local Storage')
      else {
        const scan = ld.scanDir(lsDir)
        const keys = []
        let bytes = 0
        const origins = new Set()
        for (const e of scan.entries) {
          if (e.type !== 1) continue
          const origin = ld.localStorageOrigin(e.key)
          if (!origin || !matchOrigin(origin)) continue
          keys.push(e.key); bytes += e.value.length + e.key.length; origins.add(origin)
        }
        if (!keys.length) push('localStorage', 'Local Storage', 'skipped', '没有 Claude 相关站点数据')
        else {
          backup.addItem(session, lsDir, { mode: 'copy', tag: 'localStorage', label: `${browser.name}-${profile.id}-LocalStorage` })
          ld.writeTombstones(lsDir, keys, scan)
          push('localStorage', 'Local Storage', 'done', `已移除 ${keys.length} 项（${formatBytes(bytes)}），来源：${[...origins].slice(0, 4).join('、')}${origins.size > 4 ? ' 等' : ''}`, { removed: keys.length })
        }
      }
    } catch (e) { push('localStorage', 'Local Storage', 'error', String(e.message || e)) }
  }

  /* ---- Session Storage（含目标来源时整库清除，本身为会话级临时数据） ---- */
  if (options.sessionStorage) {
    try {
      const ssDir = path.join(dir, 'Session Storage')
      if (!lstatSafe(ssDir)?.isDirectory()) push('sessionStorage', 'Session Storage', 'skipped', '未找到 Session Storage')
      else {
        const scan = ld.scanDir(path.join(ssDir, 'leveldb'))
        const has = scan.entries.some((e) => textMatches(e.key.toString('latin1')) || textMatches(e.value.toString('latin1')))
        if (!has) push('sessionStorage', 'Session Storage', 'skipped', '没有 Claude 相关会话数据')
        else {
          backup.addItem(session, ssDir, { mode: 'move', tag: 'sessionStorage', label: `${browser.name}-${profile.id}-SessionStorage` })
          push('sessionStorage', 'Session Storage', 'done', '已清除包含 Claude 的会话存储')
        }
      }
    } catch (e) { push('sessionStorage', 'Session Storage', 'error', String(e.message || e)) }
  }

  /* ---- IndexedDB（按站点目录精确移除） ---- */
  if (options.indexedDB) {
    try {
      const idbDir = path.join(dir, 'IndexedDB')
      const entries = readDirSafe(idbDir).filter((e) => textMatches(e.name))
      if (!entries.length) push('indexedDB', 'IndexedDB', 'skipped', '没有 Claude 相关站点数据库')
      else {
        let bytes = 0
        const names = []
        for (const ent of entries) {
          const fp = path.join(idbDir, ent.name)
          const st = lstatSafe(fp)
          backup.addItem(session, fp, { mode: 'move', tag: 'indexedDB', label: `${browser.name}-${profile.id}-${ent.name}` })
          if (st) bytes += st.size || 0
          names.push(ent.name)
        }
        push('indexedDB', 'IndexedDB', 'done', `已移除 ${names.length} 个站点数据库：${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}`, { removed: names.length })
      }
    } catch (e) { push('indexedDB', 'IndexedDB', 'error', String(e.message || e)) }
  }

  /* ---- Service Worker（深度清理，整目录移除） ---- */
  if (options.serviceWorker) {
    try {
      const swDir = path.join(dir, 'Service Worker')
      if (!lstatSafe(swDir)?.isDirectory()) push('serviceWorker', 'Service Worker', 'skipped', '未找到 Service Worker 缓存')
      else {
        backup.addItem(session, swDir, { mode: 'move', tag: 'serviceWorker', label: `${browser.name}-${profile.id}-ServiceWorker` })
        push('serviceWorker', 'Service Worker', 'done', '已移除 Service Worker 缓存（所有站点，下次访问自动重建）')
      }
    } catch (e) { push('serviceWorker', 'Service Worker', 'error', String(e.message || e)) }
  }

  out.backupId = backup.finishSession(session)
  if (out.changed) logger.info('clean:browser', { browser: browser.id, profile: profile.id, backupId: out.backupId, items: out.items.filter((i) => i.status === 'done').map((i) => i.key) })
  return out
}

async function cleanSafariProfile(_browser, _profile, options = {}) {
  const out = { items: [], changed: false, errors: [] }
  const session = backup.createSession('清理 Safari')
  const push = (key, name, status, detail, extra = {}) => {
    out.items.push({ key, name, status, detail, ...extra })
    if (status === 'done') out.changed = true
  }
  const permHint = '无访问权限：请到 系统设置 → 隐私与安全性 → 完全磁盘访问权限 中授权「Claude防封助手」（或运行终端），然后重试'

  if (options.cookies) {
    try {
      const info = safari.safarCookiesInfo()
      if (!info.exists) push('cookies', 'Safari Cookies', 'skipped', '未找到 Safari Cookies 文件')
      else if (info.error) push('cookies', 'Safari Cookies', 'error', /EPERM|EACCES|operation not permitted/i.test(info.error) ? permHint : info.error)
      else if (!info.count) push('cookies', 'Safari Cookies', 'skipped', '没有 Claude / Anthropic 相关 Cookie')
      else {
        for (const f of safari.cookieFiles()) if (exists(f)) backup.addItem(session, f, { mode: 'copy', tag: 'safari-cookies', label: 'Safari-Cookies' })
        const r = safari.cleanSafariCookies()
        push('cookies', 'Safari Cookies', 'done', `已移除 ${r.removed} 条 Cookie`, { removed: r.removed })
      }
    } catch (e) {
      const msg = String(e.message || e)
      push('cookies', 'Safari Cookies', 'error', /EPERM|EACCES|operation not permitted/i.test(msg) ? permHint : msg)
    }
  }

  if (options.websiteData) {
    try {
      const dirs = safari.safariDataDirs()
      if (!dirs.length) push('websiteData', 'Safari 站点数据', 'skipped', '没有 Claude 相关站点数据')
      else {
        for (const d of dirs) backup.addItem(session, d.path, { mode: 'move', tag: 'safari-data', label: 'Safari-' + d.name })
        push('websiteData', 'Safari 站点数据', 'done', `已移除 ${dirs.length} 个站点数据目录：${dirs.slice(0, 3).map((d) => d.name).join('、')}${dirs.length > 3 ? ' 等' : ''}`, { removed: dirs.length })
      }
    } catch (e) {
      const msg = String(e.message || e)
      push('websiteData', 'Safari 站点数据', 'error', /EPERM|EACCES|operation not permitted/i.test(msg) ? permHint : msg)
    }
  }

  if (options.history) {
    try {
      const files = safari.safariHistoryFiles()
      if (!files.length) push('history', 'Safari 历史记录', 'skipped', '未找到 Safari 历史数据库')
      else {
        let removed = 0
        for (const f of files) {
          try {
            const info = await sqlite.inspectHistory(f)
            if (info.error) { out.errors.push(info.error); continue }
            if (!info.count) continue
            backup.addItem(session, f, { mode: 'copy', tag: 'safari-history', label: 'Safari-History.db' })
            for (const sc of sidecarFiles(f)) backup.addItem(session, sc, { mode: 'copy', tag: 'safari-history', label: path.basename(sc) })
            const r = await sqlite.cleanSafariHistory(f)
            for (const sc of sidecarFiles(f)) { try { rmrf(sc) } catch {} }
            removed += r.removed || 0
          } catch (e) {
            const msg = String(e.message || e)
            if (/EPERM|EACCES|operation not permitted/i.test(msg)) out.errors.push(permHint)
          }
        }
        if (removed > 0) push('history', 'Safari 历史记录', 'done', `已移除 ${removed} 条 Claude 相关访问记录`, { removed })
        else if (out.errors.length) push('history', 'Safari 历史记录', 'error', out.errors[0])
        else push('history', 'Safari 历史记录', 'skipped', '没有 Claude 相关访问记录，或文件无权限访问')
      }
    } catch (e) { push('history', 'Safari 历史记录', 'error', String(e.message || e)) }
  }

  out.backupId = backup.finishSession(session)
  if (out.changed) logger.info('clean:safari', { backupId: out.backupId })
  return out
}

module.exports = { cleanChromiumProfile, cleanSafariProfile }