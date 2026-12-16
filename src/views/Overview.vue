<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">总览</h2>
        <div class="page-desc">Claude 环境风险自查 &amp; 痕迹清理工具 · 全部操作仅在本机执行，清理前自动备份</div>
      </div>
      <div class="page-actions">
        <el-button :loading="state.loading.detect" @click="doCheck"><el-icon><Refresh /></el-icon><span>一键体检</span></el-button>
        <el-button type="primary" :loading="cleaning" :disabled="!state.detect" @click="doCleanAll"><el-icon><Brush /></el-icon><span>一键清理</span></el-button>
      </div>
    </div>

    <el-alert type="warning" :closable="false" show-icon class="disclaimer" title="重要免责提示">
      <template #default>
        本工具仅做本地环境检测、痕迹清理，不保证 100% 避免账号封禁，账号封禁受平台策略、网络、使用行为多重因素影响，工具无法规避平台本身风控规则。仅供学习研究使用，请遵守平台用户协议。
      </template>
    </el-alert>

    <el-alert v-if="state.detectError" type="error" :closable="false" show-icon style="margin-bottom:16px" title="检测失败" :description="state.detectError" />

    <div class="hero">
      <div class="hero-deco"></div>
      <h1>Claude 环境风险自查 &amp; 痕迹清理工具 ✨</h1>
      <p>很多封号根源来自本地残留痕迹、指纹、时区 DNS 泄露。先体检定位风险，再精细化清理，最后用防泄露窗口保护登录环境。</p>
      <div class="hero-tags">
        <span class="hero-tag">🔍 环境检测：IP 纯净度 · 系统代理 · WebRTC 泄露 · 浏览器指纹 · Claude Code 残留</span>
        <span class="hero-tag">🧹 精细化清理：浏览器域名存储 · Safari Cookie · 钥匙串 · DNS 缓存</span>
        <span class="hero-tag">🛡 防封保护：屏蔽定位 / WebRTC，时区语言自动适配</span>
        <span class="hero-tag">💾 自动备份，误清理一键恢复，运行日志可导出</span>
      </div>
    </div>

    <div class="stat-grid">
      <div class="stat-card">
        <div class="stat-label">环境风险评分</div>
        <div class="stat-value" :class="risk.level">{{ state.detect ? risk.score : '--' }}</div>
        <div class="stat-sub">{{ state.detect ? risk.label : '点击「一键体检」开始检测' }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">浏览器残留痕迹</div>
        <div class="stat-value" :class="counts.browserHits ? 'warn' : 'good'">{{ state.detect ? counts.browserHits : '--' }}</div>
        <div class="stat-sub">Cookie / 本地存储 / IndexedDB / 历史记录</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Claude 本地残留</div>
        <div class="stat-value" :class="counts.claudeCount ? 'warn' : 'good'">{{ state.detect ? counts.claudeCount : '--' }} 处</div>
        <div class="stat-sub">共 {{ fmtBytes(counts.claudeSize) }} · Claude Code / 桌面端 / IDE 扩展</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">可恢复备份</div>
        <div class="stat-value">{{ state.backups.length }}</div>
        <div class="stat-sub">最近体检：{{ state.lastDetectAt ? fmtTime(state.lastDetectAt).slice(5) : '尚未检测' }}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Aim /></el-icon>检测摘要</div>
          <div class="card-head-right">
            <el-button text type="primary" size="small" @click="state.page = 'detect'">查看详情<el-icon><ArrowRight /></el-icon></el-button>
          </div>
        </div>
        <div v-if="!state.detect" class="empty-tip">正在检测，请稍候…</div>
        <div v-else class="summary-list">
          <div v-for="row in summary" :key="row.label" class="summary-row">
            <span class="s-label">{{ row.label }}</span>
            <span class="s-text">{{ row.text }}</span>
            <el-tag :type="tagType(row.status)" size="small" effect="light">{{ tagText(row.status) }}</el-tag>
          </div>
        </div>
      </div>

      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Warning /></el-icon>风险与建议</div>
        </div>
        <div v-if="!state.detect" class="empty-tip">正在检测，请稍候…</div>
        <template v-else>
          <div v-if="!risk.parts.length" class="all-good">
            <el-icon :size="20" color="#2e9e63"><CircleCheckFilled /></el-icon>
            <span>当前未发现明显环境风险，保持出口稳定、定期清理残留即可。</span>
          </div>
          <div v-for="p in risk.parts" :key="p.label" class="risk-row">
            <el-tag :type="p.type === 'risk' ? 'danger' : 'warning'" size="small" effect="dark">-{{ p.pen }}</el-tag>
            <span>{{ p.label }}</span>
          </div>
          <ul class="advice-list" v-if="advices.length">
            <li v-for="(a, i) in advices" :key="i">{{ a }}</li>
          </ul>
          <div class="quick-actions">
            <el-button v-if="counts.browserHits || counts.claudeCount" type="primary" plain size="small" @click="state.page = 'clean'">去清理痕迹</el-button>
            <el-button v-if="webrtcRisk" type="warning" plain size="small" @click="state.page = 'protect'">启动防泄露窗口</el-button>
            <el-button v-if="dnsRisk" plain size="small" @click="state.page = 'detect'">查看 DNS 配置</el-button>
          </div>
        </template>
      </div>
    </div>

    <div class="cg-card tip-card">
      <div class="card-title"><el-icon><InfoFilled /></el-icon>推荐使用流程</div>
      <div class="flow">
        <div class="flow-step"><span class="num">1</span><b>一键体检</b><span>定位 IP、代理、DNS、时区、WebRTC、指纹与本地残留问题</span></div>
        <div class="flow-arrow"><el-icon><Right /></el-icon></div>
        <div class="flow-step"><span class="num">2</span><b>退出浏览器并清理</b><span>一键清理或按需精细化勾选，清理前自动备份</span></div>
        <div class="flow-arrow"><el-icon><Right /></el-icon></div>
        <div class="flow-step"><span class="num">3</span><b>防封保护登录</b><span>用受保护窗口重新登录，时区语言自动跟随出口 IP</span></div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { state, computeRisk, webrtcVerdict, scopeCounts, fmtBytes, fmtTime, runDetect, refreshBackups, refreshLogs, collectOneClickPlan, oneClickClean } from '../store.js'
import { testWebrtc } from '../utils/fingerprint.js'

const cleaning = ref(false)
const risk = computed(() => computeRisk())
const counts = computed(() => scopeCounts())

const summary = computed(() => {
  const d = state.detect
  if (!d) return []
  const ip = d.ip
  const sys = d.system || {}
  const wv = webrtcVerdict()
  const claudeExists = (d.claude && d.claude.items || []).filter((i) => i.exists)
  const rows = []
  rows.push(ip && ip.ok
    ? { label: '出口 IP', status: ip.level === 'good' ? 'ok' : ip.level === 'warn' ? 'warn' : 'risk', text: `${ip.info.ip} · ${ip.info.country || ''}${ip.info.city ? ' ' + ip.info.city : ''} · 纯净度 ${ip.score}` }
    : { label: '出口 IP', status: 'warn', text: ip && ip.error ? ip.error : '获取失败' })
  rows.push(sys.proxy
    ? { label: '系统代理', status: sys.proxy.enabled ? 'ok' : 'warn', text: sys.proxy.enabled ? sys.proxy.mode : '未检测到代理，直连环境下 IP 纯净度决定风险' }
    : { label: '系统代理', status: 'unknown', text: '-' })
  rows.push(sys.dns
    ? { label: 'DNS 配置', status: sys.dns.status === 'ok' ? 'ok' : sys.dns.status === 'warn' ? 'warn' : 'unknown', text: sys.dns.summary }
    : { label: 'DNS 配置', status: 'unknown', text: '-' })
  rows.push(d.consistency
    ? { label: '时区 / 语言', status: d.consistency.status === 'ok' ? 'ok' : d.consistency.status === 'warn' ? 'warn' : d.consistency.status === 'risk' ? 'risk' : 'unknown', text: d.consistency.notes ? d.consistency.notes[0] : '-' }
    : { label: '时区 / 语言', status: 'unknown', text: '-' })
  rows.push({ label: 'WebRTC', status: wv.status === 'ok' ? 'ok' : wv.status === 'warn' ? 'warn' : wv.status === 'risk' ? 'risk' : 'unknown', text: wv.text })
  rows.push(claudeExists.length
    ? { label: 'Claude 残留', status: d.claude && d.claude.running ? 'risk' : 'warn', text: `${claudeExists.length} 处残留 · ${d.claude.totalSizeText}${d.claude.running ? ' · 相关进程正在运行' : ''}` }
    : { label: 'Claude 残留', status: 'ok', text: '未发现本地残留' })
  return rows
})

const advices = computed(() => {
  const d = state.detect
  if (!d) return []
  const list = []
  if (d.ip && d.ip.ok && d.ip.advice) list.push(...d.ip.advice)
  if (d.consistency && d.consistency.status !== 'ok' && d.consistency.notes) list.push(...d.consistency.notes)
  if (d.system && d.system.dns && d.system.dns.status === 'warn') list.push('代理模式下请开启 TUN / Fake-IP，或让 DNS 走代理侧解析，避免使用运营商或路由器下发的 DNS')
  const wv = webrtcVerdict()
  if (wv.leak) list.push('WebRTC 可绕过代理暴露真实 IP：请使用「防封保护」中的受保护窗口，或关闭浏览器的 WebRTC')
  if (d.claude && d.claude.items.some((i) => i.exists)) list.push('检测到 Claude 本地残留，建议退出相关程序后执行痕迹清理')
  return [...new Set(list)].slice(0, 6)
})
const webrtcRisk = computed(() => { const w = webrtcVerdict(); return w.leak || !state.webrtc })
const dnsRisk = computed(() => state.detect && state.detect.system && state.detect.system.dns && state.detect.system.dns.status === 'warn')

function tagType(s) { return s === 'ok' ? 'success' : s === 'warn' ? 'warning' : s === 'risk' ? 'danger' : 'info' }
function tagText(s) { return s === 'ok' ? '通过' : s === 'warn' ? '注意' : s === 'risk' ? '风险' : '未知' }

async function doCheck() {
  try {
    state.webrtc = null
    await runDetect()
    state.webrtc = await testWebrtc()
    ElMessage.success('体检完成')
  } catch (e) { ElMessage.error(String(e.message || e)) }
}

async function doCleanAll() {
  const { plan, claudeIds } = collectOneClickPlan()
  if (!plan.length && !claudeIds.length) return ElMessage.info('没有可清理的 Claude 相关痕迹')
  const running = plan.filter((p) => p.running)
  const html = `
    <div style="font-size:13px;line-height:1.9;max-height:320px;overflow:auto">
      <div style="color:#8a919e;margin-bottom:6px">即将清理以下内容（清理前会自动备份，可在「备份与日志」中一键恢复）：</div>
      ${plan.map((p) => `<div>• <b>${p.scope}</b>：${p.labels.join('、')}${p.running ? ' <span style="color:#d64541">（浏览器运行中，可能被跳过）</span>' : ''}</div>`).join('')}
      ${claudeIds.length ? `<div>• <b>Claude 本地残留</b>：${claudeIds.length} 类文件 / 目录（Claude Code 数据与配置、桌面端数据、缓存等）</div>` : ''}
      ${running.length ? '<div style="color:#d64541;margin-top:8px">提示：列为「运行中」的浏览器请先完全退出，否则该部分会被跳过。</div>' : ''}
    </div>`
  try {
    await ElMessageBox.confirm(html, '确认一键清理', { confirmButtonText: '开始清理', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true })
  } catch { return }
  cleaning.value = true
  try {
    const results = await oneClickClean()
    const done = results.flatMap((r) => r.items || []).filter((i) => i.status === 'done').length
    const skippedBusy = results.filter((r) => r.busy).map((r) => r.scope)
    const backupId = (results.find((r) => r.backupId) || {}).backupId || ''
    let html2 = `<div style="font-size:13px;line-height:1.9">共完成 <b>${done}</b> 项清理。`
    if (skippedBusy.length) html2 += `<div style="color:#d64541;margin-top:6px">以下浏览器正在运行，已跳过：${skippedBusy.join('、')}。请完全退出后重试。</div>`
    if (backupId) html2 += `<div style="margin-top:6px">已自动备份：<span class="mono">${backupId}</span>，可随时在「备份与日志」中一键恢复。</div>`
    html2 += '</div>'
    ElMessageBox.alert(html2, '清理完成', { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' }).catch(() => {})
    await refreshBackups(); await refreshLogs()
  } catch (e) {
    ElMessage.error('清理失败：' + String(e.message || e))
  } finally { cleaning.value = false }
}
</script>

<style scoped>
.disclaimer { margin-bottom: 16px; }
.summary-list { display: flex; flex-direction: column; gap: 4px; }
.summary-row { display: flex; align-items: center; gap: 10px; padding: 9px 4px; border-bottom: 1px dashed #eef0f3; font-size: 13px; }
.summary-row:last-child { border-bottom: none; }
.s-label { width: 84px; flex-shrink: 0; color: var(--cg-text-3); }
.s-text { flex: 1; min-width: 0; color: var(--cg-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.all-good { display: flex; align-items: center; gap: 8px; font-size: 13.5px; color: #2e7d4f; padding: 8px 0 4px; }
.risk-row { display: flex; align-items: center; gap: 10px; font-size: 13px; padding: 6px 0; }
.quick-actions { margin-top: 12px; display: flex; gap: 8px; }
.tip-card .flow { display: flex; align-items: stretch; gap: 10px; margin-top: 4px; }
.flow-step { flex: 1; background: #f8f9fb; border-radius: 10px; padding: 12px; font-size: 12.5px; color: var(--cg-text-2); line-height: 1.7; display: flex; flex-direction: column; gap: 4px; }
.flow-step .num { width: 22px; height: 22px; border-radius: 50%; background: var(--el-color-primary); color: #fff; font-size: 12px; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.flow-step b { font-size: 13.5px; color: var(--cg-text); }
.flow-arrow { display: flex; align-items: center; color: #c4c9d2; }
</style>