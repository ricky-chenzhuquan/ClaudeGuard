'use strict'
/**
 * Claude Code / Claude 桌面端 / IDE 扩展 等本地残留的检测与清理（清理 = 移动到备份目录，可一键恢复）
 */
const fs = require('fs')
const path = require('path')
const {
  IS_MAC, IS_WIN, HOME, exists, lstatSafe, readDirSafe, dirSize, formatBytes,
  isProcessRunning, execFileP
} = require('../util.cjs')
const backup = require('../backup.cjs')
const logger = require('../logger.cjs')

const P = (...a) => path.join(HOME, ...a)

function globDirs(base, prefix) {
  return readDirSafe(base).filter((e) => e.name.startsWith(prefix)).map((e) => path.join(base, e.name))
}

function subBreakdown(dir, limit = 14) {
  const out = []
  for (const ent of readDirSafe(dir)) {
    const fp = path.join(dir, ent.name)
    const { size, files } = dirSize(fp)
    out.push({ name: ent.name, size, files, isDir: ent.isDirectory() })
  }
  out.sort((a, b) => b.size - a.size)
  return out.slice(0, limit)
}

function itemDefs() {
  const items = []
  if (IS_MAC) {
    items.push(
      { id: 'claude-code-data', group: 'Claude Code', name: 'Claude Code 数据目录', pathHint: '~/.claude', desc: '会话记录、项目历史、配置、统计缓存、插件等', risk: 'safe', defaultChecked: true, paths: [P('.claude')] },
      { id: 'claude-code-config', group: 'Claude Code', name: 'Claude Code 配置文件', pathHint: '~/.claude.json', desc: '账号信息、项目信任记录、MCP 配置', risk: 'safe', defaultChecked: true, paths: [P('.claude.json'), P('.claude.json.backup')] },
      { id: 'claude-code-npm-cache', group: 'Claude Code', name: 'Claude Code 运行缓存', pathHint: '~/Library/Caches/claude-cli-nodejs', desc: 'npm 临时运行缓存', risk: 'safe', defaultChecked: true, paths: [P('Library/Caches/claude-cli-nodejs'), P('Library/Caches/claude-code')] },
      { id: 'claude-code-bin', group: 'Claude Code', name: 'Claude Code 可执行文件', pathHint: '~/.local/bin/claude 等', desc: '本地 CLI 二进制与版本目录（清理后需重新安装才能使用 Claude Code）', risk: 'medium', defaultChecked: false, paths: [P('.local/bin/claude'), P('.local/share/claude'), P('.claude/local'), P('.local/state/claude')] },
      { id: 'claude-desktop-data', group: 'Claude 桌面端', name: 'Claude 桌面端应用数据', pathHint: '~/Library/Application Support/Claude', desc: '桌面端登录态、本地存储、配置', risk: 'safe', defaultChecked: true, paths: [P('Library/Application Support/Claude')] },
      { id: 'claude-desktop-cache', group: 'Claude 桌面端', name: 'Claude 桌面端缓存 / 日志 / 偏好', pathHint: '~/Library/Caches/com.anthropic.claudefordesktop 等', desc: '缓存、HTTP 存储、偏好设置、日志', risk: 'safe', defaultChecked: true, paths: [
        P('Library/Caches/com.anthropic.claudefordesktop'), P('Library/Caches/com.anthropic.claudefordesktop.ShipIt'),
        P('Library/HTTPStorages/com.anthropic.claudefordesktop'), P('Library/HTTPStorages/com.anthropic.claudefordesktop.binarycookies'),
        P('Library/WebKit/com.anthropic.claudefordesktop'), P('Library/Preferences/com.anthropic.claudefordesktop.plist'),
        P('Library/Saved Application State/com.anthropic.claudefordesktop.savedState'), P('Library/Logs/Claude'), P('Library/Application Support/Claude/logs')
      ] }
    )
  } else if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || P('AppData/Local')
    const roaming = process.env.APPDATA || P('AppData/Roaming')
    items.push(
      { id: 'claude-code-data', group: 'Claude Code', name: 'Claude Code 数据目录', pathHint: '%USERPROFILE%\\.claude', desc: '会话记录、项目历史、配置、统计缓存、插件等', risk: 'safe', defaultChecked: true, paths: [P('.claude')] },
      { id: 'claude-code-config', group: 'Claude Code', name: 'Claude Code 配置文件', pathHint: '%USERPROFILE%\\.claude.json', desc: '账号信息、项目信任记录、MCP 配置', risk: 'safe', defaultChecked: true, paths: [P('.claude.json'), P('.claude.json.backup')] },
      { id: 'claude-code-npm-cache', group: 'Claude Code', name: 'Claude Code 运行缓存', pathHint: '%LOCALAPPDATA%\\claude-cli-nodejs', desc: 'npm 临时运行缓存', risk: 'safe', defaultChecked: true, paths: [path.join(local, 'claude-cli-nodejs'), path.join(local, 'claude-code')] },
      { id: 'claude-code-bin', group: 'Claude Code', name: 'Claude Code 可执行文件', pathHint: '%USERPROFILE%\\.local\\bin\\claude.exe 等', desc: '本地 CLI 二进制与版本目录（清理后需重新安装才能使用 Claude Code）', risk: 'medium', defaultChecked: false, paths: [P('.local/bin/claude.exe'), P('.local/bin/claude'), P('.local/share/claude'), P('.claude/local'), P('.local/state/claude'), path.join(local, 'Programs', 'claude')] },
      { id: 'claude-desktop-data', group: 'Claude 桌面端', name: 'Claude 桌面端应用数据', pathHint: '%APPDATA%\\Claude', desc: '桌面端登录态、本地存储、配置', risk: 'safe', defaultChecked: true, paths: [path.join(roaming, 'Claude'), path.join(local, 'Claude'), path.join(local, 'AnthropicClaude')] },
      { id: 'claude-desktop-cache', group: 'Claude 桌面端', name: 'Claude 桌面端缓存 / 日志', pathHint: '%LOCALAPPDATA%\\AnthropicClaude 缓存等', desc: '崩溃转储、日志、更新缓存', risk: 'safe', defaultChecked: true, paths: [
        path.join(local, 'AnthropicClaude', 'Cache'), path.join(local, 'AnthropicClaude', 'Code Cache'), path.join(local, 'AnthropicClaude', 'GPUCache'),
        path.join(local, 'AnthropicClaude', 'logs'), path.join(roaming, 'Claude', 'logs'), path.join(roaming, 'Claude', 'Cache'), path.join(roaming, 'Claude', 'Code Cache')
      ] }
    )
  }
  // IDE 扩展（两个平台通用）
  const extBases = [
    P('.vscode', 'extensions'), P('.cursor', 'extensions'), P('.vscode-insiders', 'extensions'), P('.windsurf', 'extensions'), P('.trae', 'extensions')
  ]
  const extPaths = []
  const extNames = []
  for (const base of extBases) {
    for (const d of globDirs(base, 'anthropic.claude-code')) { extPaths.push(d); extNames.push(path.basename(d)) }
  }
  items.push({
    id: 'claude-ide-ext', group: 'IDE 扩展', name: 'VS Code / Cursor Claude 扩展', pathHint: '~/.vscode/extensions/anthropic.claude-code-*',
    desc: extNames.length ? `检测到：${extNames.slice(0, 3).join('、')}${extNames.length > 3 ? ' 等' : ''}` : '未检测到 Claude 扩展',
    risk: 'medium', defaultChecked: false, paths: extPaths
  })
  return items
}

function shellReportFiles() {
  if (IS_WIN) {
    const appdata = process.env.APPDATA || P('AppData/Roaming')
    return [P('.zsh_history'), P('.bash_history'), P('.zshrc'), P('.bashrc'), P('.profile'), path.join(appdata, 'Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt')]
  }
  return [P('.zsh_history'), P('.bash_history'), P('.zshrc'), P('.bash_profile'), P('.profile'), P('.config/fish/config.fish'), P('.config/fish/fish_history')]
}

async function scanClaudeCode() {
  const defs = itemDefs()
  const items = []
  for (const def of defs) {
    const existing = []
    let size = 0, files = 0
    for (const p of def.paths) {
      const st = lstatSafe(p)
      if (!st) continue
      const ds = dirSize(p)
      existing.push({ path: p, size: ds.size, files: ds.files, isDir: st.isDirectory() })
      size += ds.size; files += ds.files
    }
    const item = {
      id: def.id, group: def.group, name: def.name, pathHint: def.pathHint, desc: def.desc,
      risk: def.risk, defaultChecked: def.defaultChecked, exists: existing.length > 0,
      paths: existing, size, files, sizeText: formatBytes(size)
    }
    if (def.id === 'claude-code-data' && existing.length) {
      const dir = existing[0].path
      item.breakdown = subBreakdown(dir)
      item.hasCredentials = exists(path.join(dir, '.credentials.json'))
      item.projects = readDirSafe(path.join(dir, 'projects')).length
      let sessions = 0
      const projDir = path.join(dir, 'projects')
      for (const proj of readDirSafe(projDir)) {
        if (!proj.isDirectory()) continue
        sessions += readDirSafe(path.join(projDir, proj.name)).filter((f) => f.name.endsWith('.jsonl')).length
      }
      item.sessions = sessions
    }
    if (def.id === 'claude-desktop-data' && existing.length) {
      item.breakdown = subBreakdown(existing[0].path, 8)
    }
    items.push(item)
  }

  // npm 全局包 & 进程 & Shell 配置中的痕迹（仅报告）
  const extras = { npmGlobal: null, processes: [], shell: [], envVars: [] }
  try {
    const r = await execFileP(IS_WIN ? 'npm.cmd' : 'npm', ['ls', '-g', '--depth=0', '--json'], { timeout: 8000, shell: IS_WIN })
    if (r.stdout.trim().startsWith('{')) {
      const j = JSON.parse(r.stdout)
      const dep = j.dependencies && j.dependencies['@anthropic-ai/claude-code']
      if (dep) extras.npmGlobal = { version: dep.version || '', path: dep.resolved || j.path || '' }
    }
  } catch {}
  extras.processes = await isProcessRunning(IS_WIN ? ['claude.exe', 'claude-code'] : ['claude-code', '/claude', ' claude '])
  for (const f of shellReportFiles()) {
    if (!exists(f)) continue
    try {
      const st = fs.statSync(f)
      if (st.size > 20 * 1024 * 1024) continue
      const content = fs.readFileSync(f, 'utf8')
      const lines = content.split('\n')
      const hits = lines.filter((l) => /(\bclaude\b|anthropic)/i.test(l)).length
      if (hits > 0) extras.shell.push({ file: f, lines: hits })
    } catch {}
  }
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR']) {
    if (process.env[k]) extras.envVars.push(k)
  }
  // 当前终端进程环境里的 ANTHROPIC_*（macOS 可通过 ps eww 获取，可能为空）
  if (IS_MAC) {
    try {
      const r = await execFileP('ps', ['eww', '-ax'], { timeout: 5000 })
      const found = new Set()
      for (const line of r.stdout.split('\n')) {
        if (/ANTHROPIC_API_KEY=|ANTHROPIC_AUTH_TOKEN=|ANTHROPIC_BASE_URL=/.test(line)) {
          for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) if (line.includes(k + '=')) found.add(k)
        }
      }
      for (const k of found) if (!extras.envVars.includes(k)) extras.envVars.push(k)
    } catch {}
  }

  const totalSize = items.reduce((s, i) => s + i.size, 0)
  return { items, extras, totalSize, totalSizeText: formatBytes(totalSize), running: extras.processes.length > 0 }
}

/** 清理选中的 Claude 残留（移动到备份） */
async function cleanClaudeItems(ids = []) {
  const defs = itemDefs().filter((d) => ids.includes(d.id))
  const session = backup.createSession('清理 Claude 本地残留')
  const results = []
  for (const def of defs) {
    let removedCount = 0, removedBytes = 0
    const done = []
    for (const p of def.paths) {
      const st = lstatSafe(p)
      if (!st) continue
      try {
        const item = backup.addItem(session, p, { mode: 'move', tag: def.id, label: `${def.name} · ${path.basename(p)}` })
        if (item) { removedCount++; removedBytes += item.size; done.push(p) }
      } catch (e) {
        results.push({ id: def.id, name: def.name, status: 'error', detail: String(e.message || e) })
      }
    }
    if (done.length) results.push({ id: def.id, name: def.name, status: 'done', detail: `已移除 ${done.length} 处（${formatBytes(removedBytes)}）` })
    else if (!results.some((r) => r.id === def.id)) results.push({ id: def.id, name: def.name, status: 'skipped', detail: '未找到对应文件' })
  }
  const backupId = backup.finishSession(session)
  const changed = results.some((r) => r.status === 'done')
  if (changed) logger.info('clean:claude-items', { backupId, ids })
  return { items: results, backupId, changed }
}

module.exports = { scanClaudeCode, cleanClaudeItems }