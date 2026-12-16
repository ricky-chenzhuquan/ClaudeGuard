'use strict'
const fs = require('fs')
const path = require('path')
const { IS_MAC, IS_WIN, HOME, exists, lstatSafe, readDirSafe, readJsonSafe, dirSize, statSafe, isBrowserRunning } = require('../util.cjs')
const { hostMatches, textMatches, originMatches } = require('../targets.cjs')
const ld = require('../clean/leveldb.cjs')
const sqlite = require('../clean/sqlite.cjs')
const safari = require('../clean/safari.cjs')

function dataDirs() {
  if (IS_MAC) {
    const base = path.join(HOME, 'Library/Application Support')
    return [
      { id: 'chrome', name: 'Google Chrome', dirs: [path.join(base, 'Google/Chrome')] },
      { id: 'edge', name: 'Microsoft Edge', dirs: [path.join(base, 'Microsoft Edge')] },
      { id: 'brave', name: 'Brave', dirs: [path.join(base, 'BraveSoftware/Brave-Browser')] },
      { id: 'arc', name: 'Arc', dirs: [path.join(base, 'Arc/User Data'), path.join(base, 'Arc')] },
      { id: 'chromium', name: 'Chromium', dirs: [path.join(base, 'Chromium')] }
    ]
  }
  if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData/Local')
    return [
      { id: 'chrome', name: 'Google Chrome', dirs: [path.join(local, 'Google/Chrome/User Data')] },
      { id: 'edge', name: 'Microsoft Edge', dirs: [path.join(local, 'Microsoft/Edge/User Data')] },
      { id: 'brave', name: 'Brave', dirs: [path.join(local, 'BraveSoftware/Brave-Browser/User Data')] },
      { id: 'chromium', name: 'Chromium', dirs: [path.join(local, 'Chromium/User Data')] }
    ]
  }
  return []
}

function isProfileDir(dir) {
  return exists(path.join(dir, 'Preferences')) || exists(path.join(dir, 'Cookies')) || exists(path.join(dir, 'Network/Cookies'))
}

function listProfiles(dataDir) {
  const localState = readJsonSafe(path.join(dataDir, 'Local State'), {})
  const cache = (localState && localState.profile && localState.profile.info_cache) || {}
  const names = Object.keys(cache)
  const candidates = names.length ? names : readDirSafe(dataDir).filter((e) => e.isDirectory()).map((e) => e.name)
  const profiles = []
  for (const pid of candidates) {
    const dir = path.join(dataDir, pid)
    if (!lstatSafe(dir)?.isDirectory()) continue
    if (!names.length && !isProfileDir(dir)) continue
    profiles.push({ id: pid, name: (cache[pid] && cache[pid].name) || (pid === 'Default' ? '默认资料' : pid), dir })
  }
  profiles.sort((a, b) => (a.id === 'Default' ? -1 : b.id === 'Default' ? 1 : a.id.localeCompare(b.id)))
  return profiles
}

/** 目标 origin 匹配（含 "A/^0B" 这种复合 origin） */
function matchOrigin(origin) {
  if (!origin) return false
  if (originMatches(origin)) return true
  return textMatches(origin)
}

function scanLocalStorage(levelDir) {
  const res = { exists: false, count: 0, keys: 0, bytes: 0, origins: [], warning: null }
  if (!lstatSafe(levelDir)?.isDirectory()) return res
  res.exists = true
  const scan = ld.scanDir(levelDir)
  if (scan.warnings.length) res.warning = scan.warnings[0]
  const origins = new Map()
  for (const e of scan.entries) {
    if (e.type !== 1) continue
    res.keys++
    const origin = ld.localStorageOrigin(e.key)
    if (origin && matchOrigin(origin)) {
      res.count++
      res.bytes += e.value.length + e.key.length
      origins.set(origin, (origins.get(origin) || 0) + 1)
    }
  }
  res.origins = [...origins.entries()].map(([origin, count]) => ({ origin, count }))
  res._scan = scan
  return res
}

function bufferHasTarget(buf) {
  const latin = buf.toString('latin1')
  return textMatches(latin) || textMatches(buf.toString('utf8'))
}

function scanSessionStorage(levelDir) {
  const res = { exists: false, hasTarget: false, entries: 0, warning: null }
  if (!lstatSafe(levelDir)?.isDirectory()) return res
  res.exists = true
  const scan = ld.scanDir(levelDir)
  res.entries = scan.entries.length
  res.hasTarget = scan.entries.some((e) => bufferHasTarget(e.key) || bufferHasTarget(e.value))
  if (scan.warnings.length) res.warning = scan.warnings[0]
  return res
}

function scanIndexedDb(dir) {
  const out = { entries: [], bytes: 0 }
  if (!lstatSafe(dir)?.isDirectory()) return out
  for (const ent of readDirSafe(dir)) {
    if (!textMatches(ent.name)) continue
    const fp = path.join(dir, ent.name)
    const { size } = dirSize(fp)
    out.entries.push({ name: ent.name, path: fp, size })
    out.bytes += size
  }
  return out
}

/** 检查一个 Chromium 系 profile 中的 Claude 痕迹 */
async function inspectProfile(profile) {
  const dir = profile.dir
  const cookiesPath = exists(path.join(dir, 'Network/Cookies')) ? path.join(dir, 'Network/Cookies') : (exists(path.join(dir, 'Cookies')) ? path.join(dir, 'Cookies') : null)
  const lsDir = path.join(dir, 'Local Storage/leveldb')
  const ssDir = path.join(dir, 'Session Storage/leveldb')
  const idbDir = path.join(dir, 'IndexedDB')
  const historyPath = exists(path.join(dir, 'History')) ? path.join(dir, 'History') : null
  const swDir = path.join(dir, 'Service Worker')

  const [cookiesInfo, historyInfo] = await Promise.all([
    cookiesPath ? sqlite.inspectCookies(cookiesPath) : Promise.resolve({ count: 0, hosts: [], error: null }),
    historyPath ? sqlite.inspectHistory(historyPath) : Promise.resolve({ count: 0, error: null })
  ])
  const localStorage = scanLocalStorage(lsDir)
  const sessionStorage = scanSessionStorage(ssDir)
  const indexedDB = scanIndexedDb(idbDir)
  const swSize = dirSize(swDir)
  delete localStorage._scan

  const items = {
    cookies: { exists: !!cookiesPath, path: cookiesPath, count: cookiesInfo.count, hosts: cookiesInfo.hosts, error: cookiesInfo.error },
    localStorage: { exists: localStorage.exists, path: lsDir, count: localStorage.count, keys: localStorage.keys, size: localStorage.bytes, origins: localStorage.origins, warning: localStorage.warning },
    sessionStorage: { exists: sessionStorage.exists, path: ssDir, hasTarget: sessionStorage.hasTarget, size: sessionStorage.entries },
    indexedDB: { exists: indexedDB.entries.length > 0, entries: indexedDB.entries.map((e) => ({ name: e.name, size: e.size })), bytes: indexedDB.bytes },
    history: { exists: !!historyPath, path: historyPath, count: historyInfo.count, error: historyInfo.error },
    serviceWorker: { exists: swSize.files > 0, size: swSize.size }
  }
  const total = items.cookies.count + items.localStorage.count + (items.sessionStorage.hasTarget ? 1 : 0) + items.indexedDB.entries.length + items.history.count
  return { ...profile, items, totalHits: total }
}

/** 检测全部浏览器（含 Safari） */
async function detectBrowsers() {
  const browsers = []
  for (const def of dataDirs()) {
    let dataDir = null
    for (const d of def.dirs) { if (exists(d)) { dataDir = d; break } }
    if (!dataDir) continue
    const profiles = []
    for (const p of listProfiles(dataDir)) {
      try { profiles.push(await inspectProfile(p)) } catch (e) { profiles.push({ ...p, items: null, totalHits: 0, error: String(e.message || e) }) }
    }
    if (!profiles.length) continue
    browsers.push({ id: def.id, name: def.name, dataDir, profiles, totalHits: profiles.reduce((s, p) => s + (p.totalHits || 0), 0) })
  }
  if (IS_MAC) {
    const ck = safari.safarCookiesInfo()
    const dirs = safari.safariDataDirs()
    const hist = safari.safariHistoryFiles()
    let histCount = 0
    for (const h of hist) {
      try {
        const r = await sqlite.inspectHistory(h)
        histCount += r.count || 0
      } catch {}
    }
    const total = ck.count + dirs.length + histCount
    browsers.push({
      id: 'safari', name: 'Safari', dataDir: path.join(HOME, 'Library/Containers/com.apple.Safari'), safari: true,
      profiles: [{
        id: 'default', name: 'Safari 主资料', dir: path.join(HOME, 'Library/Safari'),
        totalHits: total,
        permissionError: ck.error || null,
        items: {
          cookies: { exists: ck.exists, count: ck.count, domains: ck.domains, error: ck.error, file: ck.file },
          websiteData: { entries: dirs.map((d) => ({ name: d.name, size: d.size, path: d.path })), bytes: dirs.reduce((s, d) => s + d.size, 0), error: dirs.length ? null : null },
          history: { exists: hist.length > 0, count: histCount, files: hist }
        }
      }]
    })
  }
  for (const b of browsers) { try { b.running = await isBrowserRunning(b.id) } catch { b.running = false } }
  return browsers
}

module.exports = { detectBrowsers, inspectProfile, listProfiles, dataDirs, scanLocalStorage, scanSessionStorage, matchOrigin }