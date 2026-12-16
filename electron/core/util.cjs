'use strict'
const { execFile, exec } = require('child_process')
const fs = require('fs')
const path = require('path')
const os = require('os')

const IS_MAC = process.platform === 'darwin'
const IS_WIN = process.platform === 'win32'
const HOME = os.homedir()

function execFileP(cmd, args = [], opts = {}) {
  return new Promise((resolve) => {
    const { timeout = 15000, env, shell = false } = opts
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024, env: env || process.env, shell, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: err || null
      })
    })
  })
}

/** 纯 shell 字符串（需要管道时用） */
function execShellP(cmdLine, opts = {}) {
  return new Promise((resolve) => {
    const { timeout = 15000 } = opts
    exec(cmdLine, { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '')
      })
    })
  })
}

function exists(p) {
  try { fs.accessSync(p); return true } catch { return false }
}
function statSafe(p) {
  try { return fs.statSync(p) } catch { return null }
}
function lstatSafe(p) {
  try { return fs.lstatSync(p) } catch { return null }
}
function readDirSafe(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }) } catch { return [] }
}
function readJsonSafe(p, fallback = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return fallback }
}

function dirSize(p) {
  const st = lstatSafe(p)
  if (!st) return { size: 0, files: 0 }
  if (!st.isDirectory()) return { size: st.size, files: 1 }
  let size = 0, files = 0
  const stack = [p]
  let guard = 0
  while (stack.length && guard < 20000) {
    guard++
    const cur = stack.pop()
    for (const ent of readDirSafe(cur)) {
      const fp = path.join(cur, ent.name)
      const s = lstatSafe(fp)
      if (!s) continue
      if (s.isDirectory()) stack.push(fp)
      else { size += s.size; files++ }
    }
  }
  return { size, files }
}

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 })
}

/** 移动（同盘 rename，跨盘 copy+rm） */
function movePath(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    fs.renameSync(src, dest)
  } catch (e) {
    if (e && e.code === 'EXDEV') {
      fs.cpSync(src, dest, { recursive: true, preserveTimestamps: true })
      fs.rmSync(src, { recursive: true, force: true })
    } else throw e
  }
}
function copyPath(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const st = fs.lstatSync(src)
  if (st.isDirectory()) fs.cpSync(src, dest, { recursive: true, preserveTimestamps: true, dereference: false })
  else fs.copyFileSync(src, dest)
}

/** 以管理员权限执行 shell 命令（macOS 弹系统授权框；Windows UAC） */
function runAsAdmin(cmdLine) {
  return new Promise((resolve) => {
    if (IS_MAC) {
      const esc = cmdLine.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      execFile('osascript', ['-e', `do shell script "${esc}" with administrator privileges`], { timeout: 90000 }, (err, stdout, stderr) => {
        resolve({ ok: !err, message: err ? String(stderr || err.message || err).trim() : String(stdout || '完成').trim() })
      })
    } else if (IS_WIN) {
      const ps = `Start-Process -FilePath cmd.exe -ArgumentList '/c ${cmdLine.replace(/'/g, "''")}' -Verb RunAs -Wait -WindowStyle Hidden`
      execFile('powershell', ['-NoProfile', '-Command', ps], { timeout: 90000, windowsHide: true }, (err) => {
        resolve({ ok: !err, message: err ? String(err.message || err).trim() : '完成' })
      })
    } else {
      resolve({ ok: false, message: '不支持的系统' })
    }
  })
}

/** 某浏览器是否正在运行 */
async function isBrowserRunning(browserId) {
  if (IS_MAC) {
    const names = {
      chrome: ['Google Chrome'], edge: ['Microsoft Edge'], brave: ['Brave Browser'], arc: ['Arc'], chromium: ['Chromium'], safari: ['Safari']
    }[browserId] || []
    for (const n of names) {
      const r = await execFileP('pgrep', ['-x', n], { timeout: 4000 })
      if (r.code === 0 && r.stdout.trim()) return true
    }
    return false
  }
  if (IS_WIN) {
    const imgs = {
      chrome: ['chrome.exe'], edge: ['msedge.exe'], brave: ['brave.exe'], arc: ['Arc.exe'], chromium: ['chromium.exe'], safari: []
    }[browserId] || []
    if (!imgs.length) return false
    const r = await execFileP('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 8000 })
    const out = r.stdout.toLowerCase()
    return imgs.some((i) => out.includes(`"${i.toLowerCase()}"`))
  }
  return false
}

async function isProcessRunning(keywords) {
  if (IS_MAC) {
    const r = await execFileP('ps', ['-axo', 'pid,comm'], { timeout: 5000 })
    const lines = r.stdout.split('\n')
    return lines.filter((l) => keywords.some((k) => l.toLowerCase().includes(k.toLowerCase()))).map((l) => l.trim()).slice(0, 10)
  }
  if (IS_WIN) {
    const r = await execFileP('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 8000 })
    const lines = r.stdout.split('\n')
    return lines.filter((l) => keywords.some((k) => l.toLowerCase().includes(k.toLowerCase()))).map((l) => l.trim()).slice(0, 10)
  }
  return []
}

function formatBytes(n) {
  if (!n && n !== 0) return '-'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB'
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

module.exports = {
  IS_MAC, IS_WIN, HOME,
  execFileP, execShellP, exists, statSafe, lstatSafe, readDirSafe, readJsonSafe,
  dirSize, rmrf, movePath, copyPath, runAsAdmin, isBrowserRunning, isProcessRunning,
  formatBytes, sleep
}