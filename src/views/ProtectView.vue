<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">防封保护</h2>
        <div class="page-desc">隔离资料启动浏览器，屏蔽定位与 WebRTC 泄露，语言 / 时区自动适配出口 IP</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Lock /></el-icon>受保护浏览器窗口</div>
        </div>
        <div class="form-row">
          <span class="form-label">浏览器</span>
          <el-radio-group v-model="form.browserId" size="default">
            <el-radio-button v-for="b in state.protectBrowsers" :key="b.id" :value="b.id">{{ b.name }}</el-radio-button>
          </el-radio-group>
          <span v-if="!state.protectBrowsers.length" class="muted">未找到 Chrome / Edge / Brave，请先安装</span>
        </div>
        <div class="form-row">
          <span class="form-label">打开地址</span>
          <el-input v-model="form.url" placeholder="https://claude.ai/" style="max-width: 340px" />
        </div>
        <div class="flag-list">
          <div class="flag-item">
            <el-switch v-model="form.webrtc" />
            <div><b>屏蔽 WebRTC 泄露</b><div class="muted">禁用非代理 UDP（disable_non_proxied_udp），STUN 无法绕过代理拿到真实 IP</div></div>
          </div>
          <div class="flag-item">
            <el-switch v-model="form.geolocation" />
            <div><b>屏蔽定位 / 权限弹窗</b><div class="muted">自动拒绝定位、通知、摄像头等权限请求（--deny-permission-prompts）</div></div>
          </div>
          <div class="flag-item">
            <el-switch v-model="form.lang" />
            <div><b>固定英文语言</b><div class="muted">强制 en-US，Accept-Language 与出口地区一致</div></div>
          </div>
          <div class="flag-item">
            <el-switch v-model="form.timezone" />
            <div>
              <b>时区自动适配出口 IP</b>
              <div class="muted">
                目标时区：<span class="mono">{{ targetTz || '未知（需先完成 IP 检测）' }}</span>
                <span v-if="isWin" style="color:#d98a1f"> · Windows 不支持进程级时区覆盖，请保证系统时区与出口地区一致</span>
              </div>
            </div>
          </div>
        </div>
        <div class="launch-row">
          <el-button type="primary" size="large" :loading="launching" :disabled="!state.protectBrowsers.length" @click="launch">
            <el-icon><Promotion /></el-icon><span>启动受保护窗口</span>
          </el-button>
          <span class="muted">使用独立资料目录，与日常浏览器完全隔离，不共享 Cookie 与指纹</span>
        </div>

        <template v-if="lastLaunch">
          <el-alert :type="lastLaunch.ok ? 'success' : 'error'" :closable="false" show-icon style="margin-top:14px" :title="lastLaunch.message" />
          <template v-if="lastLaunch.ok">
            <div class="muted" style="margin:10px 0 6px">实际启动参数：</div>
            <div class="args-box mono">{{ (lastLaunch.args || []).join(' ') }}</div>
            <div v-if="lastLaunch.timezone && !lastLaunch.timezoneApplied" class="muted" style="margin-top:6px;color:#d98a1f">当前系统不支持进程级时区覆盖，时区参数未生效</div>
          </template>
        </template>
      </div>

      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><CircleCheck /></el-icon>当前环境防护检查</div>
          <div class="card-head-right">
            <el-button text type="primary" size="small" @click="state.page = 'detect'">查看详情<el-icon><ArrowRight /></el-icon></el-button>
          </div>
        </div>
        <div v-if="!state.detect" class="empty-tip">正在检测…</div>
        <template v-else>
          <div v-for="row in checks" :key="row.label" class="check-row">
            <el-icon :size="16" :color="row.status === 'ok' ? '#2e9e63' : row.status === 'risk' ? '#d64541' : '#e6a23c'">
              <component :is="row.status === 'ok' ? 'CircleCheckFilled' : 'WarningFilled'" />
            </el-icon>
            <div class="check-body">
              <div class="check-label">{{ row.label }}</div>
              <div class="muted">{{ row.text }}</div>
            </div>
            <el-tag size="small" :type="row.status === 'ok' ? 'success' : row.status === 'risk' ? 'danger' : 'warning'" effect="light">{{ row.status === 'ok' ? '通过' : row.status === 'risk' ? '风险' : '注意' }}</el-tag>
          </div>
        </template>
      </div>
    </div>

    <div class="cg-card">
      <div class="card-head">
        <div class="card-title"><el-icon><Reading /></el-icon>使用习惯建议</div>
      </div>
      <div class="tips-grid">
        <div v-for="(t, i) in tips" :key="i" class="tip-item">
          <el-icon color="#c96442"><Select /></el-icon>
          <span>{{ t }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { state, call, webrtcVerdict, refreshLogs } from '../store.js'

const launching = ref(false)
const lastLaunch = ref(null)
const isWin = computed(() => !!(state.info && state.info.os && state.info.os.platform === 'win32'))
const form = reactive({ browserId: '', url: 'https://claude.ai/', webrtc: true, geolocation: true, lang: true, timezone: true })

watch(() => state.protectBrowsers, (list) => {
  if (list && list.length && !list.some((b) => b.id === form.browserId)) form.browserId = list[0].id
}, { immediate: true })

const targetTz = computed(() => {
  const d = state.detect
  if (!d) return ''
  if (d.consistency && d.consistency.suggestedTimezone) return d.consistency.suggestedTimezone
  return d.ip && d.ip.ok ? d.ip.info.timezone : ''
})

const checks = computed(() => {
  const d = state.detect
  if (!d) return []
  const rows = []
  const ip = d.ip
  rows.push(ip && ip.ok
    ? { label: '出口 IP 纯净度', status: ip.level === 'good' ? 'ok' : ip.level === 'warn' ? 'warn' : 'risk', text: `${ip.info.ip} · ${ip.info.country || ''} ${ip.info.city || ''} · 纯净度 ${ip.score}${ip.isDatacenter ? ' · 机房 IP' : ''}` }
    : { label: '出口 IP 纯净度', status: 'warn', text: '未能获取出口 IP' })
  const c = d.consistency
  if (c) rows.push({ label: '时区 / 语言一致性', status: c.status === 'ok' ? 'ok' : c.status === 'risk' ? 'risk' : 'warn', text: (c.notes && c.notes[0]) || '' })
  const dns = d.system && d.system.dns
  rows.push({ label: 'DNS 泄露', status: dns ? (dns.status === 'ok' ? 'ok' : dns.status === 'warn' ? 'warn' : 'warn') : 'warn', text: dns ? dns.summary : '' })
  const wv = webrtcVerdict()
  rows.push({ label: 'WebRTC 泄露', status: wv.status === 'ok' ? 'ok' : wv.status === 'risk' ? 'risk' : 'warn', text: wv.text })
  const proxy = d.system && d.system.proxy
  rows.push({ label: '代理状态', status: proxy && proxy.enabled ? 'ok' : 'warn', text: proxy ? (proxy.enabled ? proxy.mode : '未检测到代理（直连时 IP 即为真实出口）') : '' })
  const residue = (d.claude && d.claude.items || []).filter((i) => i.exists).length
  rows.push({ label: '本地残留痕迹', status: residue ? 'warn' : 'ok', text: residue ? `还有 ${residue} 处 Claude 本地残留未清理` : 'Claude 本地残留已清理干净' })
  return rows
})

const tips = [
  '一号一环境：同一出口 IP 不要频繁切换或同时登录多个 Claude 账号',
  '出口地区与账号注册地区、时区、语言保持一致，长期固定，不要频繁变动',
  '优先使用受支持地区的住宅宽带 / 原生移动网络，避免机房 IP 与免费公共代理',
  '代理请开启 TUN 模式或全局代理并启用 Fake-IP / 代理侧 DNS，避免 DNS 与 WebRTC 泄露',
  '保持正常使用节奏：避免脚本化高频请求、异常并发与秒级批量操作',
  '不在第三方站点、共享账号或来路不明的镜像站登录 Claude，防止 Cookie 被复用',
  '定期清理本地残留与浏览器痕迹，更换节点后刷新 DNS 缓存并重启浏览器',
  '账号开启两步验证，登录后如出现异常验证请暂停操作并检查环境一致性'
]

async function launch() {
  if (!form.browserId && state.protectBrowsers.length) form.browserId = state.protectBrowsers[0].id
  if (!form.browserId) return ElMessage.warning('未找到可用浏览器')
  launching.value = true
  try {
    const r = await call('launchProtected', {
      browserId: form.browserId, url: form.url || 'https://claude.ai/', timezone: form.timezone ? targetTz.value : '',
      flags: { webrtc: form.webrtc, geolocation: form.geolocation, lang: form.lang, timezone: form.timezone }
    })
    lastLaunch.value = r
    if (r.ok) ElMessage.success(r.message)
    else ElMessage.error(r.message || '启动失败')
    await refreshLogs()
  } catch (e) { ElMessage.error('启动失败：' + String(e.message || e)) }
  finally { launching.value = false }
}
</script>

<style scoped>
.form-row { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.form-label { width: 70px; color: var(--cg-text-3); font-size: 13px; flex-shrink: 0; }
.flag-list { display: flex; flex-direction: column; gap: 10px; margin: 14px 0 16px; }
.flag-item { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; background: #f8f9fb; border-radius: 10px; font-size: 13px; }
.flag-item .el-switch { margin-top: 2px; flex-shrink: 0; }
.flag-item b { display: block; margin-bottom: 2px; }
.launch-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.args-box { background: #1f2329; color: #d5dae3; padding: 10px 12px; border-radius: 8px; font-size: 11.5px; line-height: 1.7; word-break: break-all; }
.check-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 0; border-bottom: 1px dashed #eef0f3; }
.check-row:last-child { border-bottom: none; }
.check-body { flex: 1; min-width: 0; }
.check-label { font-weight: 600; font-size: 13.5px; margin-bottom: 2px; }
.tips-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; }
.tip-item { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--cg-text-2); line-height: 1.7; }
.tip-item .el-icon { margin-top: 3px; flex-shrink: 0; }
</style>