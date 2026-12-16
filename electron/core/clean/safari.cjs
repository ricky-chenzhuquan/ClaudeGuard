'use strict'
/**
 * Safari（macOS）痕迹：binarycookies 解析/重写 + WebsiteData 站点目录 + History.db
 */
const fs = require('fs')
const path = require('path')
const os = require('os')
const { hostMatches, textMatches } = require('../targets.cjs')
const { dirSize, lstatSafe, exists, rmrf } = require('../util.cjs')

const HOME = os.homedir()

function cookieFiles() {
  return [
    path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'),
    path.join(HOME, 'Library/Cookies/Cookies.binarycookies')
  ]
}

function readCString(buf, start) {
  if (start < 0 || start >= buf.length) return ''
  let end = start
  while (end < buf.length && buf[end] !== 0) end++
  return buf.subarray(start, end).toString('utf8')
}

function parseBinaryCookies(buf) {
  if (buf.length < 8 || buf.subarray(0, 4).toString('latin1') !== 'cook') throw new Error('不是有效的 Safari Cookies 文件')
  const numPages = buf.readUInt32BE(4)
  if (numPages > 10000) throw new Error('Safari Cookies 文件页数异常')
  const pageSizes = []
  for (let i = 0; i < numPages; i++) pageSizes.push(buf.readUInt32BE(8 + 4 * i))
  let pageStart = 8 + 4 * numPages
  const cookies = []
  for (const ps of pageSizes) {
    if (pageStart + ps > buf.length) break
    const page = buf.subarray(pageStart, pageStart + ps)
    pageStart += ps
    if (page.length < 8) continue
    const numCookies = page.readUInt32LE(4)
    for (let i = 0; i < numCookies; i++) {
      const offPos = 8 + 4 * i
      if (offPos + 4 > page.length) break
      const off = page.readUInt32LE(offPos)
      if (off + 52 > page.length) continue
      try {
        let p = off
        const size = page.readUInt32LE(p); p += 4
        const unknown1 = page.readUInt32LE(p); p += 4
        const flags = page.readUInt32LE(p); p += 4
        const unknown2 = page.readUInt32LE(p); p += 4
        const urlOff = page.readUInt32LE(p); p += 4
        const nameOff = page.readUInt32LE(p); p += 4
        const pathOff = page.readUInt32LE(p); p += 4
        const valueOff = page.readUInt32LE(p); p += 4
        const endOff = page.readUInt32LE(p); p += 4
        const expiry = page.readDoubleLE(p); p += 8
        const creation = page.readDoubleLE(p); p += 8
        cookies.push({
          size, unknown1, flags, unknown2, endOff, expiry, creation,
          domain: readCString(page, off + urlOff),
          name: readCString(page, off + nameOff),
          cookiePath: readCString(page, off + pathOff),
          value: readCString(page, off + valueOff)
        })
      } catch { /* 跳过坏记录 */ }
    }
  }
  return cookies
}

function buildCookieRecord(c) {
  const header = Buffer.alloc(52)
  const enc = (s) => Buffer.from(String(s) + '\0', 'utf8')
  const bUrl = enc(c.domain), bName = enc(c.name), bPath = enc(c.cookiePath), bValue = enc(c.value)
  const urlOff = 52
  const nameOff = urlOff + bUrl.length
  const pathOff = nameOff + bName.length
  const valueOff = pathOff + bPath.length
  const size = valueOff + bValue.length
  header.writeUInt32LE(size, 0)
  header.writeUInt32LE(c.unknown1 || 0x100, 4)
  header.writeUInt32LE(c.flags || 0, 8)
  header.writeUInt32LE(c.unknown2 || 0, 12)
  header.writeUInt32LE(urlOff, 16)
  header.writeUInt32LE(nameOff, 20)
  header.writeUInt32LE(pathOff, 24)
  header.writeUInt32LE(valueOff, 28)
  header.writeUInt32LE(c.endOff || 0, 32)
  header.writeDoubleLE(c.expiry || 0, 36)
  header.writeDoubleLE(c.creation || 0, 44)
  return Buffer.concat([header, bUrl, bName, bPath, bValue])
}

function buildBinaryCookies(cookies) {
  if (!cookies.length) {
    const b = Buffer.alloc(8); b.write('cook', 0, 'latin1'); b.writeUInt32BE(0, 4); return b
  }
  const recs = cookies.map(buildCookieRecord)
  const headerLen = 8 + 4 * recs.length
  let pos = headerLen
  const offsets = recs.map((r) => { const o = pos; pos += r.length; return o })
  const page = Buffer.alloc(pos)
  page.writeUInt32BE(0x100, 0)
  page.writeUInt32LE(recs.length, 4)
  offsets.forEach((o, i) => page.writeUInt32LE(o, 8 + 4 * i))
  let cur = headerLen
  for (const r of recs) { r.copy(page, cur); cur += r.length }
  const out = Buffer.alloc(8 + 4 + page.length)
  out.write('cook', 0, 'latin1')
  out.writeUInt32BE(1, 4)
  out.writeUInt32BE(page.length, 8)
  page.copy(out, 12)
  return out
}

function safarCookiesInfo() {
  for (const f of cookieFiles()) {
    if (!exists(f)) continue
    try {
      const cookies = parseBinaryCookies(fs.readFileSync(f))
      const hits = cookies.filter((c) => hostMatches(c.domain))
      return { file: f, exists: true, total: cookies.length, count: hits.length, domains: [...new Set(hits.map((c) => c.domain))], error: null }
    } catch (e) {
      return { file: f, exists: true, total: 0, count: 0, domains: [], error: String(e.message || e) }
    }
  }
  return { file: null, exists: false, total: 0, count: 0, domains: [], error: null }
}

/** 清理 Safari Cookie（调用方负责备份），返回移除数量；无权限时抛错 */
function cleanSafariCookies() {
  let removed = 0
  const files = []
  for (const f of cookieFiles()) {
    if (!exists(f)) continue
    const buf = fs.readFileSync(f) // 无权限时在此抛 EACCES/EPERM
    const cookies = parseBinaryCookies(buf)
    const keep = cookies.filter((c) => !hostMatches(c.domain))
    removed += cookies.length - keep.length
    if (keep.length !== cookies.length) fs.writeFileSync(f, buildBinaryCookies(keep))
    files.push(f)
  }
  return { removed, files }
}

/** Safari 站点数据目录（LocalStorage / IndexedDB / ServiceWorkers 等） */
function safariDataDirs() {
  const roots = [
    path.join(HOME, 'Library/Safari/LocalStorage'),
    path.join(HOME, 'Library/WebKit/com.apple.Safari/WebsiteData/LocalStorage'),
    path.join(HOME, 'Library/WebKit/com.apple.Safari/WebsiteData/IndexedDB'),
    path.join(HOME, 'Library/WebKit/com.apple.Safari/WebsiteData/ServiceWorkers'),
    path.join(HOME, 'Library/WebKit/com.apple.Safari/WebsiteData/MediaCache'),
    path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library/WebKit/WebsiteData/LocalStorage'),
    path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library/WebKit/WebsiteData/IndexedDB'),
    path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library/WebKit/WebsiteData/ServiceWorkers')
  ]
  const hits = []
  for (const root of roots) {
    if (!exists(root)) continue
    for (const ent of (() => { try { return fs.readdirSync(root, { withFileTypes: true }) } catch { return [] } })()) {
      if (!textMatches(ent.name)) continue
      const fp = path.join(root, ent.name)
      const { size } = dirSize(fp)
      hits.push({ path: fp, name: ent.name, size, root })
    }
  }
  // 去重（同一站点可能出现在多个根目录）
  const seen = new Set()
  return hits.filter((h) => (seen.has(h.path) ? false : seen.add(h.path)))
}

function safariHistoryFiles() {
  return [
    path.join(HOME, 'Library/Safari/History.db'),
    path.join(HOME, 'Library/Containers/com.apple.Safari/Data/Library/Safari/History.db')
  ].filter(exists)
}

module.exports = {
  parseBinaryCookies, buildBinaryCookies, safarCookiesInfo, cleanSafariCookies,
  safariDataDirs, safariHistoryFiles, cookieFiles,
  lstatSafe, rmrf
}