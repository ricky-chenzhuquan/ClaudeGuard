'use strict'
/**
 * sql.js（纯 wasm，无原生依赖）封装：用于浏览器 Cookies / History 等 SQLite 文件的检查与按域名删除。
 */
const fs = require('fs')
const { DOMAINS, hostMatches, textMatches } = require('../targets.cjs')

let SQLPromise = null
function getSQL() {
  if (!SQLPromise) {
    const initSqlJs = require('sql.js')
    let wasm
    try {
      wasm = require.resolve('sql.js/dist/sql-wasm.wasm').replace('app.asar', 'app.asar.unpacked')
    } catch {
      wasm = require('path').join(__dirname, '../../../node_modules/sql.js/dist/sql-wasm.wasm').replace('app.asar', 'app.asar.unpacked')
    }
    SQLPromise = initSqlJs({ locateFile: () => wasm })
  }
  return SQLPromise
}

async function openFile(filePath) {
  const SQL = await getSQL()
  const bytes = fs.readFileSync(filePath)
  if (!bytes.length) throw new Error('空文件')
  return new SQL.Database(new Uint8Array(bytes))
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql)
  try {
    stmt.bind(params)
    const rows = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    return rows
  } finally {
    stmt.free()
  }
}

function hasTable(db, name) {
  try {
    return all(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name]).length > 0
  } catch { return false }
}

/* ---------------- Cookies ---------------- */
function cookieWhere() {
  const clauses = []
  const params = []
  for (const d of DOMAINS) {
    clauses.push('host_key = ?', 'host_key = ?', 'host_key LIKE ?')
    params.push(d, '.' + d, '%.' + d)
  }
  return { sql: clauses.join(' OR '), params }
}

/** 统计目标域名 Cookie（只读） */
async function inspectCookies(dbPath) {
  let db
  try {
    db = await openFile(dbPath)
    if (!hasTable(db, 'cookies')) return { count: 0, hosts: [], error: null }
    const w = cookieWhere()
    const rows = all(db, `SELECT host_key, COUNT(*) AS c FROM cookies WHERE (${w.sql}) GROUP BY host_key`, w.params)
    return {
      count: rows.reduce((s, r) => s + Number(r.c || 0), 0),
      hosts: rows.map((r) => ({ host: r.host_key, count: Number(r.c) })),
      error: null
    }
  } catch (e) {
    return { count: 0, hosts: [], error: String(e.message || e) }
  } finally {
    try { db && db.close() } catch {}
  }
}

/**
 * 删除目标域名 Cookie 并写回。
 * 返回 { removed, hosts }
 */
async function cleanCookies(dbPath) {
  let db
  try {
    db = await openFile(dbPath)
    if (!hasTable(db, 'cookies')) return { removed: 0, hosts: [] }
    const w = cookieWhere()
    const before = all(db, `SELECT host_key, name, COUNT(*) AS c FROM cookies WHERE (${w.sql}) GROUP BY host_key, name`, w.params)
    const removedRows = all(db, `SELECT COUNT(*) AS c FROM cookies WHERE (${w.sql})`, w.params)
    const total = Number(removedRows[0]?.c || 0)
    if (total > 0) {
      db.run(`DELETE FROM cookies WHERE (${w.sql})`, w.params)
      const data = db.export()
      fs.writeFileSync(dbPath, Buffer.from(data))
    }
    const byHost = {}
    for (const r of before) byHost[r.host_key] = (byHost[r.host_key] || 0) + Number(r.c || 0)
    return { removed: total, hosts: Object.entries(byHost).map(([host, count]) => ({ host, count })) }
  } finally {
    try { db && db.close() } catch {}
  }
}

/* ---------------- History ---------------- */
function historyWhere(col = 'url') {
  const clauses = []
  const params = []
  for (const d of DOMAINS) { clauses.push(`${col} LIKE ?`); params.push('%' + d + '%') }
  return { sql: clauses.join(' OR '), params }
}

async function inspectHistory(dbPath) {
  let db
  try {
    db = await openFile(dbPath)
    if (!hasTable(db, 'urls')) return { count: 0, error: null }
    const w = historyWhere('url')
    const rows = all(db, `SELECT COUNT(*) AS c FROM urls WHERE (${w.sql})`, w.params)
    return { count: Number(rows[0]?.c || 0), error: null }
  } catch (e) {
    return { count: 0, error: String(e.message || e) }
  } finally { try { db && db.close() } catch {} }
}

/** 删除 Chrome 历史记录中 Claude 相关访问（urls / visits / keyword_search_terms） */
async function cleanHistory(dbPath) {
  let db
  try {
    db = await openFile(dbPath)
    if (!hasTable(db, 'urls')) return { removed: 0 }
    const w = historyWhere('url')
    const ids = all(db, `SELECT id FROM urls WHERE (${w.sql})`, w.params).map((r) => r.id)
    if (!ids.length) return { removed: 0 }
    const ph = ids.map(() => '?').join(',')
    if (hasTable(db, 'visits')) db.run(`DELETE FROM visits WHERE url IN (${ph})`, ids)
    if (hasTable(db, 'keyword_search_terms')) db.run(`DELETE FROM keyword_search_terms WHERE url_id IN (${ph})`, ids)
    db.run(`DELETE FROM urls WHERE id IN (${ph})`, ids)
    fs.writeFileSync(dbPath, Buffer.from(db.export()))
    return { removed: ids.length }
  } finally { try { db && db.close() } catch {} }
}

/* ---------------- Safari 历史（History.db） ---------------- */
async function cleanSafariHistory(dbPath) {
  let db
  try {
    db = await openFile(dbPath)
    if (!hasTable(db, 'history_items')) return { removed: 0 }
    const w = historyWhere('url')
    const ids = all(db, `SELECT id FROM history_items WHERE (${w.sql})`, w.params).map((r) => r.id)
    if (!ids.length) return { removed: 0 }
    const ph = ids.map(() => '?').join(',')
    if (hasTable(db, 'history_visits')) db.run(`DELETE FROM history_visits WHERE history_item IN (${ph})`, ids)
    db.run(`DELETE FROM history_items WHERE id IN (${ph})`, ids)
    fs.writeFileSync(dbPath, Buffer.from(db.export()))
    return { removed: ids.length }
  } catch (e) {
    return { removed: 0, error: String(e.message || e) }
  } finally { try { db && db.close() } catch {} }
}

module.exports = {
  inspectCookies, cleanCookies, inspectHistory, cleanHistory, cleanSafariHistory,
  hostMatches, textMatches
}