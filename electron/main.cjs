'use strict'
const path = require('path')
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron')
const logger = require('./core/logger.cjs')
const backup = require('./core/backup.cjs')
const { detectAll, evaluateConsistency } = require('./core/detect/index.cjs')
const { detectBrowsers } = require('./core/detect/browsers.cjs')
const { getProxyInfo, getDnsInfo, getLocaleInfo, getOsInfo } = require('./core/detect/system.cjs')
const { detectIp } = require('./core/detect/ip.cjs')
const { scanClaudeCode, cleanClaudeItems } = require('./core/detect/claudecode.cjs')
const storage = require('./core/clean/storage.cjs')
const keychain = require('./core/clean/keychain.cjs')
const protect = require('./core/protect.cjs')
const { isBrowserRunning, IS_MAC, IS_WIN } = require('./core/util.cjs')

let mainWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240, height: 820, minWidth: 1040, minHeight: 700,
    title: 'Claude 防封助手',
    backgroundColor: '#f4f5f7',
    icon: path.join(__dirname, '../build/icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow.show())
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) mainWindow.loadURL(devUrl)
  else mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), process.env.CG_PAGE ? { query: { page: process.env.CG_PAGE } } : undefined)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' } })
  mainWindow.on('closed', () => { mainWindow = null })
}

const ok = (data) => ({ ok: true, data })
const fail = (e) => ({ ok: false, error: String((e && e.message) || e) })

function handle(channel, fn) {
  ipcMain.handle(channel, async (_evt, ...args) => {
    try { return ok(await fn(...args)) } catch (e) { logger.error('ipc:' + channel, String(e.message || e)); return fail(e) }
  })
}

/* ---------------- 环境检测 ---------------- */
handle('app:info', async () => ({
  version: app.getVersion(),
  name: 'Claude 防封助手',
  os: getOsInfo(),
  userData: app.getPath('userData'),
  backupDir: backup.rootDir(),
  logDir: logger.dir(),
  electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node
}))
handle('detect:all', async () => detectAll())
handle('detect:ip', async () => detectIp())
handle('detect:system', async () => ({ os: getOsInfo(), proxy: await getProxyInfo(), dns: await getDnsInfo(), locale: await getLocaleInfo() }))
handle('detect:browsers', async () => detectBrowsers())
handle('detect:claude', async () => scanClaudeCode())
handle('detect:consistency', async (ipRes) => evaluateConsistency(ipRes, { locale: await getLocaleInfo() }))

/* ---------------- 清理 ---------------- */
handle('clean:browser', async ({ browserId, profileId, options }) => {
  const browsers = await detectBrowsers()
  const browser = browsers.find((b) => b.id === browserId)
  if (!browser) throw new Error('浏览器不存在或已卸载')
  const profile = browser.profiles.find((p) => p.id === profileId)
  if (!profile) throw new Error('浏览器资料不存在')
  if (await isBrowserRunning(browserId)) {
    return { busy: true, message: `请先完全退出 ${browser.name}（含后台进程）后再清理，否则数据库可能被占用或清理失效` }
  }
  if (browserId === 'safari') return storage.cleanSafariProfile(browser, profile, options || {})
  return storage.cleanChromiumProfile(browser, profile, options || {})
})
handle('clean:claude-items', async (ids) => cleanClaudeItems(ids || []))
handle('clean:keychain', async () => {
  const items = await keychain.listKeychainItems()
  if (!items.length) return { items: [], message: '未发现 Claude 相关凭据' }
  const res = await keychain.deleteKeychainItems(items)
  return { items: res }
})
handle('keychain:list', async () => keychain.listKeychainItems())
handle('dns:flush', async () => protect.flushDns())

/* ---------------- 备份 / 日志 ---------------- */
handle('backup:list', async () => backup.listBackups())
handle('backup:restore', async (id) => backup.restoreBackup(id))
handle('backup:delete', async (id) => backup.deleteBackup(id))
handle('backup:open', async (id) => {
  const dir = id ? path.join(backup.rootDir(), id) : backup.rootDir()
  shell.openPath(dir)
  return true
})
handle('logs:list', async (limit) => logger.readRecent(limit || 400))
handle('logs:export', async () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const r = await dialog.showSaveDialog(mainWindow, {
    title: '导出运行日志', defaultPath: `claude-guard-log-${stamp}.txt`,
    filters: [{ name: '文本文件', extensions: ['txt', 'log'] }]
  })
  if (r.canceled || !r.filePath) return { canceled: true }
  logger.exportAll(r.filePath)
  logger.info('logs:exported', r.filePath)
  return { canceled: false, path: r.filePath }
})

/* ---------------- 防封保护 ---------------- */
handle('protect:browsers', async () => protect.findBrowsers())
handle('protect:launch', async (opts) => protect.launchProtected(opts || {}))
handle('shell:open-external', async (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return true })

app.whenReady().then(() => {
  app.setName('Claude 防封助手')
  logger.info('app:start', { version: app.getVersion(), platform: process.platform, arch: process.arch })
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
else app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus() } })

app.on('window-all-closed', () => { if (!IS_MAC) app.quit() })