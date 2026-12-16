'use strict'
const fs = require('fs')
const path = require('path')
const { app } = require('electron')
const { dirSize, copyPath, movePath, lstatSafe, readDirSafe, readJsonSafe, rmrf } = require('./util.cjs')
const logger = require('./logger.cjs')

const MAX_BACKUPS = 30

function rootDir() {
  const d = path.join(app.getPath('userData'), 'backups')
  fs.mkdirSync(d, { recursive: true })
  return d
}

function timestampId(d = new Date()) {
  const p = (n, l = 2) => String(n).padStart(l, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
}

/** 新建一次备份会话 */
function createSession(desc) {
  const id = timestampId()
  const dir = path.join(rootDir(), id)
  fs.mkdirSync(dir, { recursive: true })
  const manifest = { id, desc: desc || '', createdAt: new Date().toISOString(), items: [], restoredAt: null }
  saveManifest(dir, manifest)
  return { id, dir, manifest }
}

function saveManifest(dir, manifest) {
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
}

function sanitize(name) {
  return String(name).replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').slice(-60)
}

/**
 * 把文件/目录加入备份会话
 * mode = 'copy'（保留原文件，如 SQLite 编辑前备份）| 'move'（移动到备份目录，用于删除类操作，恢复即移回）
 */
function addItem(session, originalPath, { mode = 'move', tag = '', label = '' } = {}) {
  const st = lstatSafe(originalPath)
  if (!st) return null
  const idx = session.manifest.items.length + 1
  const base = sanitize(path.basename(originalPath)) || 'item'
  const storedRel = path.join('files', `${String(idx).padStart(3, '0')}_${base}`)
  const storedPath = path.join(session.dir, storedRel)
  const { size, files } = dirSize(originalPath)
  if (mode === 'move') movePath(originalPath, storedPath)
  else copyPath(originalPath, storedPath)
  const item = {
    idx, originalPath, storedRel, kind: st.isDirectory() ? 'dir' : 'file',
    mode, size, files, tag, label: label || path.basename(originalPath), restored: false
  }
  session.manifest.items.push(item)
  saveManifest(session.dir, session.manifest)
  return item
}

/** 结束会话：没有备份任何条目则删除空目录 */
function finishSession(session) {
  if (!session.manifest.items.length) {
    try { rmrf(session.dir) } catch {}
    return null
  }
  session.manifest.finishedAt = new Date().toISOString()
  saveManifest(session.dir, session.manifest)
  logger.info('backup:create', { id: session.id, desc: session.manifest.desc, items: session.manifest.items.length })
  pruneOld()
  return session.id
}

function pruneOld() {
  try {
    const dirs = fs.readdirSync(rootDir()).filter((f) => /^\d{8}-\d{6}-\d{3}$/.test(f)).sort()
    while (dirs.length > MAX_BACKUPS) {
      const old = dirs.shift()
      rmrf(path.join(rootDir(), old))
    }
  } catch {}
}

function listBackups() {
  const root = rootDir()
  const out = []
  for (const name of readDirSafe(root)) {
    if (!name.isDirectory()) continue
    const dir = path.join(root, name.name)
    const manifest = readJsonSafe(path.join(dir, 'manifest.json'))
    if (!manifest) continue
    const { size } = dirSize(dir)
    out.push({
      id: manifest.id, desc: manifest.desc, createdAt: manifest.createdAt,
      restoredAt: manifest.restoredAt || null, itemCount: manifest.items.length,
      size, dir,
      items: manifest.items.map((i) => ({ idx: i.idx, originalPath: i.originalPath, label: i.label, kind: i.kind, size: i.size, mode: i.mode, restored: !!i.restored }))
    })
  }
  out.sort((a, b) => (a.id < b.id ? 1 : -1))
  return out
}

/** 恢复一个备份会话 */
function restoreBackup(id) {
  const dir = path.join(rootDir(), id)
  const manifest = readJsonSafe(path.join(dir, 'manifest.json'))
  if (!manifest) return { ok: false, message: '备份不存在或已损坏' }
  const results = []
  for (const item of manifest.items) {
    if (item.restored) { results.push({ label: item.label, originalPath: item.originalPath, ok: true, message: '此前已恢复' }); continue }
    const storedPath = path.join(dir, item.storedRel)
    try {
      if (!lstatSafe(storedPath)) { results.push({ label: item.label, originalPath: item.originalPath, ok: false, message: '备份文件缺失' }); continue }
      // 目标位置若已重新生成（例如浏览器重建了 Cookies），先移除再恢复
      if (lstatSafe(item.originalPath)) rmrf(item.originalPath)
      movePath(storedPath, item.originalPath)
      item.restored = true
      results.push({ label: item.label, originalPath: item.originalPath, ok: true, message: '已恢复' })
    } catch (e) {
      results.push({ label: item.label, originalPath: item.originalPath, ok: false, message: String(e.message || e) })
    }
  }
  manifest.restoredAt = new Date().toISOString()
  saveManifest(dir, manifest)
  const allOk = results.every((r) => r.ok)
  logger.info('backup:restore', { id, allOk, count: results.length })
  if (results.every((r) => r.ok)) {
    // 全部恢复完成后清理该备份目录（避免备份里长期残留 Cookie / 凭证）
    try { rmrf(dir) } catch {}
  }
  return { ok: allOk, results, removed: results.every((r) => r.ok) }
}

function deleteBackup(id) {
  const dir = path.join(rootDir(), id)
  if (!lstatSafe(dir)) return { ok: false, message: '备份不存在' }
  rmrf(dir)
  logger.info('backup:delete', { id })
  return { ok: true }
}

module.exports = { rootDir, createSession, addItem, finishSession, listBackups, restoreBackup, deleteBackup, saveManifest }