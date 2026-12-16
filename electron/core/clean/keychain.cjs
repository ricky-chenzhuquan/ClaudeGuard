'use strict'
/**
 * 钥匙串 / 凭据管理器中的 Claude 凭证
 *  - macOS：login 钥匙串中的 generic password（Claude Code-credentials 等）
 *  - Windows：凭据管理器（cmdkey）
 * 注意：凭据属于敏感数据，不做备份（无法安全回滚），删除后需重新登录。
 */
const { IS_MAC, IS_WIN, execFileP, execShellP } = require('../util.cjs')
const logger = require('../logger.cjs')

// 已知的 Claude 相关钥匙串服务名（精确 + 模糊匹配）
const KNOWN_SERVICES_MAC = [
  'Claude Code-credentials',
  'Claude Code Safe Storage',
  'Claude Safe Storage',
  'claude.ai',
  'Claude',
  'Anthropic'
]
const FUZZY_RE = /(claude|anthropic)/i

/** 列出钥匙串里疑似 Claude 的条目（只读属性，不读取明文密码） */
async function listKeychainItems() {
  const items = []
  if (IS_MAC) {
    const r = await execFileP('security', ['dump-keychain'], { timeout: 12000 })
    // dump-keychain 每个条目以 keychain: 行开头，按块解析（仅读属性，不读明文密码）
    const blocks = r.stdout.split(/\n(?=keychain:)/)
    for (const block of blocks) {
      const svceM = /"svce"<blob>=(".*"|<NULL>)/.exec(block)
      const acctM = /"acct"<blob>=(".*"|<NULL>)/.exec(block)
      if (!svceM) continue
      const svce = svceM[1] === '<NULL>' ? '' : svceM[1].slice(1, -1)
      const acct = acctM && acctM[1] !== '<NULL>' ? acctM[1].slice(1, -1) : ''
      if (!svce) continue
      if (KNOWN_SERVICES_MAC.includes(svce) || FUZZY_RE.test(svce)) {
        items.push({ service: svce, account: acct, kind: 'generic-password' })
      }
    }
    // 去重
    const seen = new Set()
    return items.filter((i) => { const k = i.service + '|' + i.account; return seen.has(k) ? false : seen.add(k) })
  }
  if (IS_WIN) {
    const r = await execFileP('cmdkey', ['/list'], { timeout: 10000 })
    for (const line of r.stdout.split('\n')) {
      const m = /Target:\s*(.+)/i.exec(line)
      if (!m) continue
      const target = m[1].trim()
      if (!FUZZY_RE.test(target)) continue
      items.push({ service: target, account: '', kind: 'windows-credential' })
    }
    return items
  }
  return items
}

async function deleteKeychainItems(items) {
  const results = []
  for (const it of items) {
    if (IS_MAC) {
      let deleted = 0
      for (let i = 0; i < 5; i++) {
        const r = await execFileP('security', ['delete-generic-password', '-s', it.service], { timeout: 8000 })
        if (r.code === 0) deleted++
        else break
      }
      results.push({ service: it.service, ok: deleted > 0, detail: deleted > 0 ? `已从钥匙串移除（${deleted} 条）` : '未找到或删除失败' })
    } else if (IS_WIN) {
      const r = await execShellP(`cmdkey /delete:"${it.service.replace(/"/g, '')}"`, { timeout: 8000 })
      results.push({ service: it.service, ok: r.code === 0, detail: r.code === 0 ? '已从凭据管理器移除' : (r.stdout || r.stderr || '删除失败').trim() })
    }
  }
  logger.info('clean:keychain', { items: results.map((r) => ({ s: r.service, ok: r.ok })) })
  return results
}

module.exports = { listKeychainItems, deleteKeychainItems }