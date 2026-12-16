'use strict'
/**
 * 端到端自测（在临时目录中进行，不触碰真实用户数据）：
 *   ./node_modules/.bin/electron scripts/e2e-test.cjs
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app } = require('electron')

const TMP = '/tmp/cg-e2e'
fs.rmSync(TMP, { recursive: true, force: true })
const TEST_HOME = path.join(TMP, 'home')
const TEST_PROFILE = path.join(TMP, 'chrome-profile', 'Default')
fs.mkdirSync(TEST_HOME, { recursive: true })
fs.mkdirSync(TEST_PROFILE, { recursive: true })
app.setPath('userData', path.join(TMP, 'userdata'))
process.env.HOME = TEST_HOME

const results = []
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra })
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''))
}
function sh(cmd) {
  return require('child_process').execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

app.whenReady().then(async () => {
  try {
    const ld = require('../electron/core/clean/leveldb.cjs')
    const sqlite = require('../electron/core/clean/sqlite.cjs')
    const storage = require('../electron/core/clean/storage.cjs')
    const backup = require('../electron/core/backup.cjs')
    const claude = require('../electron/core/detect/claudecode.cjs')
    const safari = require('../electron/core/clean/safari.cjs')

    const SRC_CHROME = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/Default')
    // 注意：此时 HOME 已被改写，用真实路径重新定位 Chrome 数据源
    const REAL_HOME = '/Users/mxjc'
    const srcChrome = path.join(REAL_HOME, 'Library/Application Support/Google/Chrome/Default')

    /* ---------- 准备测试用 Chrome profile（复制真实数据副本） ---------- */
    fs.copyFileSync(path.join(srcChrome, 'Cookies'), path.join(TEST_PROFILE, 'Cookies'))
    fs.copyFileSync(path.join(srcChrome, 'History'), path.join(TEST_PROFILE, 'History'))
    fs.cpSync(path.join(srcChrome, 'Local Storage/leveldb'), path.join(TEST_PROFILE, 'Local Storage/leveldb'), { recursive: true })
    fs.mkdirSync(path.join(TEST_PROFILE, 'IndexedDB/https_claude.ai_0.indexeddb.leveldb'), { recursive: true })
    fs.writeFileSync(path.join(TEST_PROFILE, 'IndexedDB/https_claude.ai_0.indexeddb.leveldb/000003.log'), Buffer.from('dummy-claude-data'.repeat(50)))
    fs.mkdirSync(path.join(TEST_PROFILE, 'IndexedDB/https_other.example_0.indexeddb.leveldb'), { recursive: true })
    fs.writeFileSync(path.join(TEST_PROFILE, 'IndexedDB/https_other.example_0.indexeddb.leveldb/000003.log'), 'keep-me')

    const beforeCookies = await sqlite.inspectCookies(path.join(TEST_PROFILE, 'Cookies'))
    const beforeHistory = await sqlite.inspectHistory(path.join(TEST_PROFILE, 'History'))
    const beforeLs = ld.scanDir(path.join(TEST_PROFILE, 'Local Storage/leveldb'))
    const beforeClaudeLs = beforeLs.entries.filter((e) => { const o = ld.localStorageOrigin(e.key); return e.type === 1 && o && require('../electron/core/detect/browsers.cjs').matchOrigin(o) }).length
    check('准备数据: Cookies 命中 > 0', beforeCookies.count > 0, beforeCookies.count)
    check('准备数据: History 命中 > 0', beforeHistory.count > 0, beforeHistory.count)
    check('准备数据: LocalStorage 命中 > 0', beforeClaudeLs > 0, beforeClaudeLs + ' / 总条目 ' + beforeLs.entries.length)

    /* ---------- 清理 ---------- */
    const r = await storage.cleanChromiumProfile({ id: 'chrome', name: 'Google Chrome' }, { id: 'Default', name: '默认资料', dir: TEST_PROFILE }, { cookies: true, localStorage: true, history: true, indexedDB: true, sessionStorage: true, serviceWorker: false })
    console.log('clean result:', JSON.stringify(r.items.map((i) => [i.name, i.status, i.detail]), null, 1))
    check('清理: 全部项目无 error', r.items.every((i) => i.status !== 'error'))
    check('清理: 生成备份 ID', !!r.backupId, r.backupId)
    check('清理: cookies 已清空', (await sqlite.inspectCookies(path.join(TEST_PROFILE, 'Cookies'))).count === 0)
    const totalCookiesAfter = sh(`sqlite3 "${path.join(TEST_PROFILE, 'Cookies')}" "select count(*) from cookies"`).trim()
    check('清理: 其他站点 Cookies 保留', Number(totalCookiesAfter) > 0, totalCookiesAfter)
    check('清理: history 已清空', (await sqlite.inspectHistory(path.join(TEST_PROFILE, 'History'))).count === 0)
    const afterLs = ld.scanDir(path.join(TEST_PROFILE, 'Local Storage/leveldb'))
    const afterClaudeLs = afterLs.entries.filter((e) => { const o = ld.localStorageOrigin(e.key); return e.type === 1 && o && require('../electron/core/detect/browsers.cjs').matchOrigin(o) }).length
    check('清理: LocalStorage 目标来源 live key = 0', afterClaudeLs === 0, afterClaudeLs)
    check('清理: LocalStorage 其他站点数据保留', afterLs.entries.filter((e) => e.type === 1).length > 100, afterLs.entries.length + ' entries')
    check('清理: IndexedDB claude 目录已移除', !fs.existsSync(path.join(TEST_PROFILE, 'IndexedDB/https_claude.ai_0.indexeddb.leveldb')))
    check('清理: IndexedDB 其他站点保留', fs.existsSync(path.join(TEST_PROFILE, 'IndexedDB/https_other.example_0.indexeddb.leveldb')))
    check('清理: 新墓碑日志文件已写入', fs.readdirSync(path.join(TEST_PROFILE, 'Local Storage/leveldb')).some((f) => /^0\d+\.log$/.test(f)))

    /* ---------- 备份与恢复 ---------- */
    const list = backup.listBackups()
    check('备份: 列表包含本次备份', list.length === 1 && list[0].id === r.backupId, list.map((b) => b.id))
    const rr = backup.restoreBackup(r.backupId)
    check('恢复: 全部成功', rr.ok && rr.removed, rr.results.map((x) => x.ok + ':' + x.message))
    const restoredCookies = await sqlite.inspectCookies(path.join(TEST_PROFILE, 'Cookies'))
    check('恢复: Cookies 命中恢复到原值', restoredCookies.count === beforeCookies.count, restoredCookies.count + ' vs ' + beforeCookies.count)
    const restoredLs = ld.scanDir(path.join(TEST_PROFILE, 'Local Storage/leveldb'))
    const restoredClaudeLs = restoredLs.entries.filter((e) => { const o = ld.localStorageOrigin(e.key); return e.type === 1 && o && require('../electron/core/detect/browsers.cjs').matchOrigin(o) }).length
    check('恢复: LocalStorage 命中恢复到原值', restoredClaudeLs === beforeClaudeLs, restoredClaudeLs + ' vs ' + beforeClaudeLs)
    check('恢复: IndexedDB claude 目录已还原', fs.existsSync(path.join(TEST_PROFILE, 'IndexedDB/https_claude.ai_0.indexeddb.leveldb')))
    check('恢复: 备份会话已清理', backup.listBackups().length === 0)

    /* ---------- Claude Code 残留（假 HOME） ---------- */
    fs.mkdirSync(path.join(TEST_HOME, '.claude/projects/demo'), { recursive: true })
    fs.writeFileSync(path.join(TEST_HOME, '.claude/projects/demo/s1.jsonl'), '{"type":"user"}\n'.repeat(20))
    fs.writeFileSync(path.join(TEST_HOME, '.claude/.credentials.json'), '{"token":"x"}')
    fs.writeFileSync(path.join(TEST_HOME, '.claude/settings.json'), '{}')
    fs.writeFileSync(path.join(TEST_HOME, '.claude.json'), '{"numStartups":3}')
    fs.writeFileSync(path.join(TEST_HOME, '.zshrc'), 'export ANTHROPIC_API_KEY=xxx\nalias c=claude\n')
    const scan = await claude.scanClaudeCode()
    const dataItem = scan.items.find((i) => i.id === 'claude-code-data')
    check('扫描: 识别 ~/.claude 数据目录', dataItem.exists && dataItem.sessions === 1 && dataItem.hasCredentials, { size: dataItem.sizeText, sessions: dataItem.sessions })
    check('扫描: 识别 ~/.claude.json', scan.items.find((i) => i.id === 'claude-code-config').exists)
    check('扫描: shell 历史/配置提示', scan.extras.shell.some((s) => s.file.endsWith('.zshrc')), scan.extras.shell)
    const cr = await claude.cleanClaudeItems(['claude-code-data', 'claude-code-config'])
    check('清理: Claude 本地数据已移除', !fs.existsSync(path.join(TEST_HOME, '.claude')) && !fs.existsSync(path.join(TEST_HOME, '.claude.json')))
    check('清理: Claude 残留清理有备份', !!cr.backupId)
    const crr = backup.restoreBackup(cr.backupId)
    check('恢复: Claude 本地数据已还原', crr.ok && fs.existsSync(path.join(TEST_HOME, '.claude/projects/demo/s1.jsonl')) && fs.existsSync(path.join(TEST_HOME, '.claude.json')))

    /* ---------- Safari binarycookies 过滤 ---------- */
    const fake = safari.buildBinaryCookies([
      { domain: '.claude.ai', name: 'sessionKey', cookiePath: '/', value: 'v1', flags: 0, expiry: 100, creation: 50 },
      { domain: '.example.com', name: 'sid', cookiePath: '/', value: 'v2', flags: 0, expiry: 100, creation: 50 },
      { domain: 'console.anthropic.com', name: 's', cookiePath: '/', value: 'v3', flags: 0, expiry: 100, creation: 50 }
    ])
    const parsed = safari.parseBinaryCookies(fake)
    const kept = parsed.filter((c) => !require('../electron/core/targets.cjs').hostMatches(c.domain))
    const rebuilt = safari.parseBinaryCookies(safari.buildBinaryCookies(kept))
    check('Safari: 过滤后仅保留非 Claude Cookie', parsed.length === 3 && kept.length === 1 && rebuilt.length === 1 && rebuilt[0].domain === '.example.com', rebuilt.map((c) => c.domain))
  } catch (e) {
    console.error('TEST ERROR', e)
    results.push({ name: 'exception', ok: false, extra: String(e.stack || e) })
  }
  const failed = results.filter((x) => !x.ok)
  console.log(`\n===== ${results.length - failed.length}/${results.length} passed =====`)
  app.exit(failed.length ? 1 : 0)
})