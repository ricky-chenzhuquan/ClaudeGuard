'use strict'
const fs = require('fs')
const path = require('path')
const { app } = require('electron')

let logDir = null
function dir() {
  if (!logDir) {
    logDir = path.join(app.getPath('userData'), 'logs')
    try { fs.mkdirSync(logDir, { recursive: true }) } catch {}
  }
  return logDir
}
function todayFile() {
  const d = new Date()
  const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return path.join(dir(), `guard-${s}.log`)
}

function write(level, action, detail) {
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), level, action, detail: detail === undefined ? '' : detail })
    fs.appendFileSync(todayFile(), line + '\n', 'utf8')
  } catch {}
}

const logger = {
  info: (action, detail) => write('info', action, detail),
  warn: (action, detail) => write('warn', action, detail),
  error: (action, detail) => write('error', action, detail),
  dir
}

/** 读取最近 N 条日志（跨文件，按时间倒序） */
function readRecent(limit = 400) {
  const d = dir()
  let files = []
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.log')).sort() } catch { return [] }
  const out = []
  for (let i = files.length - 1; i >= 0 && out.length < limit; i--) {
    let content = ''
    try { content = fs.readFileSync(path.join(d, files[i]), 'utf8') } catch { continue }
    const lines = content.split('\n').filter(Boolean)
    for (let j = lines.length - 1; j >= 0 && out.length < limit; j--) {
      try { out.push(JSON.parse(lines[j])) } catch {}
    }
  }
  return out
}

/** 导出全部日志为单个文本文件，返回路径 */
function exportAll(destPath) {
  const d = dir()
  let files = []
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.log')).sort() } catch {}
  const lines = []
  for (const f of files) {
    try {
      for (const l of fs.readFileSync(path.join(d, f), 'utf8').split('\n')) {
        if (!l.trim()) continue
        try {
          const o = JSON.parse(l)
          lines.push(`[${o.ts}] [${String(o.level).toUpperCase()}] ${o.action} ${typeof o.detail === 'string' ? o.detail : JSON.stringify(o.detail)}`)
        } catch { lines.push(l) }
      }
    } catch {}
  }
  fs.writeFileSync(destPath, lines.join('\n') + '\n', 'utf8')
  return destPath
}

module.exports = logger
module.exports.readRecent = readRecent
module.exports.exportAll = exportAll