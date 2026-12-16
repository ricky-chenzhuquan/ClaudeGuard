'use strict'
const fs = require('fs')
const path = require('path')

/** 域名/痕迹匹配规则：Claude 及 Anthropic 相关站点 */
const DOMAINS = [
  'claude.ai',
  'claude.com',
  'claudeusercontent.com',
  'anthropic.com',
  'claude.gg',
  'clau.de'
]

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

const URL_RES = DOMAINS.map((d) => new RegExp('(^|[^a-z0-9.-])' + escapeRe(d) + '(?![a-z0-9.-])', 'i'))

/** host_key / hostname 精确匹配（含子域） */
function hostMatches(host) {
  if (!host) return false
  const h = String(host).toLowerCase().replace(/^\.+/, '')
  return DOMAINS.some((d) => h === d || h.endsWith('.' + d))
}

/** 任意字符串（URL、leveldb key、目录名）里是否出现目标域名 */
function textMatches(text) {
  if (!text) return false
  return URL_RES.some((re) => re.test(text))
}

/** 从 local storage 的 origin（如 https://claude.ai）判断 */
function originMatches(origin) {
  try {
    const u = new URL(origin)
    return hostMatches(u.hostname)
  } catch {
    return hostMatches(origin)
  }
}

/** 生成 SQL LIKE 条件（用于 sql.js 参数化查询） */
function sqlLikePatterns() {
  const out = []
  for (const d of DOMAINS) { out.push(d); out.push('%' + d) }
  return out
}

module.exports = { DOMAINS, hostMatches, textMatches, originMatches, sqlLikePatterns }