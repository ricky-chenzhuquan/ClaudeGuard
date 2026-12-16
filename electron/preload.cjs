'use strict'
const { contextBridge, ipcRenderer } = require('electron')

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('api', {
  appInfo: invoke('app:info'),
  detectAll: invoke('detect:all'),
  detectIp: invoke('detect:ip'),
  detectSystem: invoke('detect:system'),
  detectBrowsers: invoke('detect:browsers'),
  detectClaude: invoke('detect:claude'),
  cleanBrowser: invoke('clean:browser'),
  cleanClaudeItems: invoke('clean:claude-items'),
  cleanKeychain: invoke('clean:keychain'),
  listKeychain: invoke('keychain:list'),
  flushDns: invoke('dns:flush'),
  listBackups: invoke('backup:list'),
  restoreBackup: invoke('backup:restore'),
  deleteBackup: invoke('backup:delete'),
  openBackupDir: invoke('backup:open'),
  listLogs: invoke('logs:list'),
  exportLogs: invoke('logs:export'),
  protectBrowsers: invoke('protect:browsers'),
  launchProtected: invoke('protect:launch'),
  openExternal: invoke('shell:open-external')
})