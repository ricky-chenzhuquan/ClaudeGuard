<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">环境检测</h2>
        <div class="page-desc">IP 纯净度 · 系统代理 · DNS · 时区语言 · WebRTC 泄露 · 浏览器指纹 · Claude Code 残留</div>
      </div>
      <div class="page-actions">
        <el-button :loading="state.loading.detect" @click="recheck"><el-icon><Refresh /></el-icon><span>重新检测</span></el-button>
      </div>
    </div>

    <div v-if="!state.detect" class="cg-card empty-tip">正在检测，请稍候…</div>

    <template v-else>
      <div class="grid-2">
        <!-- IP 纯净度 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Location /></el-icon>出口 IP 纯净度</div>
            <div class="card-head-right">
              <el-tag v-if="ip.ok" :type="ipTag" effect="light">{{ ipLevelText }}</el-tag>
            </div>
          </div>
          <template v-if="ip.ok">
            <div class="ip-main">
              <div>
                <div class="ip-addr mono">{{ ip.info.ip }}</div>
                <div class="muted" style="margin-top:4px">{{ ip.info.country }} {{ ip.info.region }} {{ ip.info.city }}</div>
                <div class="muted" style="margin-top:2px">ISP：{{ ip.info.isp || '-' }}</div>
                <div class="muted" style="margin-top:2px">ASN：{{ ip.info.asn || '-' }} {{ ip.info.asnName || '' }}</div>
                <div class="muted" style="margin-top:2px">数据源：{{ ip.info.source }}</div>
              </div>
              <el-progress type="circle" :percentage="ip.score" :width="92" :stroke-width="8" :color="scoreColor(ip.score)">
                <template #default="{ percentage }">
                  <div class="score-num">{{ percentage }}</div>
                  <div class="score-label">纯净度</div>
                </template>
              </el-progress>
            </div>
            <div class="tag-row" style="margin-top:12px">
              <el-tag v-for="(f, i) in ip.flags" :key="i" :type="f.type === 'danger' ? 'danger' : f.type === 'success' ? 'success' : 'warning'" size="small" effect="light">{{ f.text }}</el-tag>
            </div>
            <ul class="advice-list">
              <li v-for="(a, i) in ip.advice" :key="i">{{ a }}</li>
            </ul>
          </template>
          <template v-else>
            <el-alert type="warning" :closable="false" :title="ip.error || '获取出口 IP 失败'" show-icon>
              <template #default>
                <div class="muted">{{ (ip.errors || []).join('；') }}</div>
              </template>
            </el-alert>
          </template>
        </div>

        <!-- 时区 / 语言一致性 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Clock /></el-icon>时区 / 语言一致性</div>
            <div class="card-head-right">
              <el-tag :type="consTag" effect="light">{{ consText }}</el-tag>
            </div>
          </div>
          <div class="kv">
            <span class="k">出口 IP 地区</span>
            <span class="v">{{ ip.ok ? `${ip.info.country || '-'}（${ip.info.countryCode || '-'}） · ${ip.info.timezone || '-'}` : '未知' }}</span>
            <span class="k">系统时区</span>
            <span class="v">{{ sys.locale ? sys.locale.timezone : '-' }}（UTC{{ offsetText(sys.locale) }}）</span>
            <span class="k">系统语言</span>
            <span class="v">{{ sys.locale ? sys.locale.locales.join(' / ') : '-' }}（地区：{{ (sys.locale && sys.locale.region) || '-' }}）</span>
            <span class="k">建议时区</span>
            <span class="v">{{ c.suggestedTimezone || '-' }}</span>
          </div>
          <ul class="advice-list">
            <li v-for="(n, i) in (c.notes || [])" :key="i">{{ n }}</li>
          </ul>
          <div class="muted" style="margin-top:10px">提示：可在「防封保护」中用受保护窗口按建议时区 / 英文语言启动浏览器。</div>
        </div>

        <!-- 系统代理 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Connection /></el-icon>系统代理 &amp; TUN</div>
            <div class="card-head-right">
              <el-tag :type="proxy.enabled ? 'success' : 'warning'" effect="light">{{ proxy.enabled ? '已启用' : '未检测到' }}</el-tag>
            </div>
          </div>
          <div class="mode-banner">
            <el-icon><Promotion /></el-icon><span>{{ proxy.mode || '未检测到代理' }}</span>
          </div>
          <el-table v-if="proxy.summary && proxy.summary.length" :data="proxy.summary" size="small" style="margin-top:10px" :show-header="false">
            <el-table-column prop="type" width="100" />
            <el-table-column prop="name" width="110" />
            <el-table-column prop="value" show-overflow-tooltip />
          </el-table>
          <div v-else class="muted" style="margin-top:8px">未读取到系统代理 / 环境变量代理配置{{ proxy.apps && proxy.apps.length ? '；代理客户端正在运行，若出口 IP 与预期不符，请在客户端中开启「系统代理」或「TUN 模式」' : '' }}</div>
          <div class="kv" style="margin-top:12px">
            <span class="k">TUN 模式</span>
            <span class="v">
              <el-tag size="small" :type="proxy.tun && proxy.tun.enabled ? 'success' : (proxy.tun && proxy.tun.enabled === false ? 'info' : 'warning')" effect="plain">
                {{ proxy.tun && proxy.tun.enabled === true ? '是' : proxy.tun && proxy.tun.enabled === false ? '否' : '未知' }}
              </el-tag>
              <span class="muted" style="margin-left:8px">{{ proxy.tun ? proxy.tun.detail : '' }}</span>
            </span>
            <span class="k">代理进程</span>
            <span class="v">
              <template v-if="proxy.apps && proxy.apps.length">
                <el-tag v-for="(a, i) in proxy.apps.slice(0, 4)" :key="i" size="small" style="margin:0 6px 4px 0" effect="plain">{{ shortProc(a) }}</el-tag>
              </template>
              <span v-else class="muted">未发现常见代理客户端进程</span>
            </span>
          </div>
          <div class="muted" style="margin-top:8px">说明：出口 IP 检测与浏览器一致，走系统代理配置；若仅环境变量代理生效，浏览器可能并未走代理。</div>
        </div>

        <!-- DNS -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Guide /></el-icon>DNS 泄露检查</div>
            <div class="card-head-right">
              <el-tag :type="sys.dns && sys.dns.status === 'ok' ? 'success' : sys.dns && sys.dns.status === 'warn' ? 'warning' : 'info'" effect="light">{{ sys.dns && sys.dns.status === 'ok' ? '安全' : sys.dns && sys.dns.status === 'warn' ? '可能泄露' : '未知' }}</el-tag>
            </div>
          </div>
          <div class="muted" style="margin-bottom:8px">{{ sys.dns ? sys.dns.summary : '-' }}</div>
          <div v-for="d in (sys.dns ? sys.dns.servers : [])" :key="d.ip" class="dns-row">
            <span class="mono dns-ip">{{ d.ip }}</span>
            <el-tag size="small" :type="d.risk === 'ok' ? 'success' : 'warning'" effect="plain">{{ d.label }}</el-tag>
            <span class="muted dns-note">{{ d.note }}</span>
          </div>
          <div v-if="!sys.dns || !sys.dns.servers.length" class="muted">未读取到 DNS 服务器地址</div>
          <div v-if="sys.hosts && sys.hosts.length" style="margin-top:10px">
            <div class="muted" style="margin-bottom:4px">/etc/hosts 中的 Claude 相关记录：</div>
            <div v-for="(h, i) in sys.hosts" :key="i" class="mono" style="font-size:12px">{{ h }}</div>
          </div>
        </div>

        <!-- WebRTC -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Share /></el-icon>WebRTC 泄露检测</div>
            <div class="card-head-right">
              <el-tag :type="wvTag" effect="light">{{ wvText }}</el-tag>
              <el-button size="small" :loading="state.loading.webrtc" @click="recheckWebrtc">开始检测</el-button>
            </div>
          </div>
          <el-alert :type="wv.status === 'ok' ? 'success' : wv.status === 'warn' ? 'warning' : wv.status === 'risk' ? 'error' : 'info'" :closable="false" show-icon :title="wv.text" />
          <template v-if="state.webrtc && state.webrtc.candidates.length">
            <div class="muted" style="margin:12px 0 6px">ICE 候选地址（本机通过 STUN 服务器实际收集）：</div>
            <el-table :data="state.webrtc.candidates" size="small">
              <el-table-column prop="address" label="地址" min-width="150">
                <template #default="{ row }"><span class="mono">{{ row.address }}</span></template>
              </el-table-column>
              <el-table-column prop="type" label="类型" width="90">
                <template #default="{ row }">
                  <el-tag size="small" :type="row.type === 'srflx' ? 'warning' : 'info'" effect="plain">{{ row.type }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="protocol" label="协议" width="80" />
            </el-table>
          </template>
          <div v-else-if="state.webrtc" class="muted" style="margin-top:10px">
            {{ state.webrtc.timedOut ? '检测超时，未收集到候选地址（通常意味着 WebRTC 的 UDP 流量不可达或被拦截，不会泄露）' : '未收集到任何 ICE 候选地址' }}
          </div>
          <div class="muted" style="margin-top:10px">判定逻辑：STUN（srflx）返回的公网地址与当前出口 IP 不一致，说明 WebRTC 绕过了代理，会暴露真实 IP。</div>
        </div>

        <!-- 浏览器指纹 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Fingerprint /></el-icon>浏览器环境指纹</div>
            <div class="card-head-right">
              <el-button size="small" :loading="fpLoading" @click="recheckFp">重新采集</el-button>
            </div>
          </div>
          <template v-if="state.fp">
            <div class="fp-grid">
              <div class="fp-item"><span class="fk">指纹哈希</span><span class="fv mono">{{ state.fp.combinedHash }}</span></div>
              <div class="fp-item"><span class="fk">时区</span><span class="fv">{{ state.fp.timezone }}（{{ state.fp.utcOffset }}）</span></div>
              <div class="fp-item"><span class="fk">语言</span><span class="fv">{{ state.fp.languages }}</span></div>
              <div class="fp-item"><span class="fk">平台</span><span class="fv">{{ state.fp.platform }}</span></div>
              <div class="fp-item"><span class="fk">屏幕</span><span class="fv">{{ state.fp.screen }}</span></div>
              <div class="fp-item"><span class="fk">CPU / 内存</span><span class="fv">{{ state.fp.cores }} 核 · {{ state.fp.memory }}</span></div>
              <div class="fp-item"><span class="fk">WebGL 渲染器</span><span class="fv">{{ state.fp.webglRenderer }}</span></div>
              <div class="fp-item"><span class="fk">Canvas 哈希</span><span class="fv mono">{{ state.fp.canvasHash }}</span></div>
              <div class="fp-item"><span class="fk">Audio 哈希</span><span class="fv mono">{{ state.fp.audioHash }}</span></div>
              <div class="fp-item"><span class="fk">已装字体</span><span class="fv">{{ state.fp.fonts.join('、') || '-' }}</span></div>
            </div>
            <div class="fp-ua mono">{{ state.fp.userAgent }}</div>
            <div class="muted" style="margin-top:8px">建议：固定一套时区 + 语言 + 出口地区组合长期使用，不要频繁变动；浏览器指纹由系统、字体、显卡驱动决定，跨设备登录时变化过大容易触发验证。</div>
          </template>
          <div v-else class="empty-tip">正在采集…</div>
        </div>
      </div>

      <!-- Claude Code 残留 -->
      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Terminal /></el-icon>Claude Code / 桌面端残留</div>
          <div class="card-head-right">
            <el-tag v-if="claude.running" type="danger" effect="dark" size="small">相关进程运行中</el-tag>
            <el-tag type="info" effect="plain" size="small">共 {{ claude.totalSizeText }}</el-tag>
            <el-button text type="primary" size="small" @click="state.page = 'clean'">去清理<el-icon><ArrowRight /></el-icon></el-button>
          </div>
        </div>
        <el-table :data="claude.items || []" size="small">
          <el-table-column label="残留项" min-width="190">
            <template #default="{ row }">
              <div style="font-weight:600">{{ row.name }}</div>
              <div class="muted mono" style="font-size:11.5px">{{ row.pathHint }}</div>
            </template>
          </el-table-column>
          <el-table-column label="说明" min-width="200">
            <template #default="{ row }">
              <span class="muted">{{ row.desc }}</span>
              <div v-if="row.id === 'claude-code-data' && row.breakdown && row.breakdown.length" class="muted" style="font-size:11.5px;margin-top:2px">
                子项：{{ row.breakdown.slice(0, 4).map((b) => `${b.name}(${fmtBytes(b.size)})`).join('、') }}{{ row.breakdown.length > 4 ? ' 等' : '' }}
              </div>
            </template>
          </el-table-column>
          <el-table-column label="大小" width="100">
            <template #default="{ row }">{{ row.exists ? row.sizeText : '-' }}</template>
          </el-table-column>
          <el-table-column label="状态" width="86" align="center">
            <template #default="{ row }">
              <el-tag size="small" :type="row.exists ? 'warning' : 'success'" effect="light">{{ row.exists ? '存在' : '无' }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="claude.extras" class="extras">
          <div class="extra-row">
            <span class="k">npm 全局包</span>
            <span class="v">{{ claude.extras.npmGlobal ? `@anthropic-ai/claude-code ${claude.extras.npmGlobal.version}` : '未安装' }}</span>
          </div>
          <div class="extra-row">
            <span class="k">相关进程</span>
            <span class="v">{{ claude.extras.processes && claude.extras.processes.length ? claude.extras.processes.join('；') : '无' }}</span>
          </div>
          <div class="extra-row">
            <span class="k">环境变量</span>
            <span class="v">{{ claude.extras.envVars && claude.extras.envVars.length ? claude.extras.envVars.join('、') + '（存在于系统/终端环境中，建议在 shell 配置中移除）' : '未发现 ANTHROPIC_* 环境变量' }}</span>
          </div>
          <div class="extra-row">
            <span class="k">Shell 历史</span>
            <span class="v">{{ claude.extras.shell && claude.extras.shell.length ? claude.extras.shell.map((s) => `${s.file}（${s.lines} 行）`).join('；') : '未在历史记录中发现 claude 命令' }}</span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { state, webrtcVerdict, runDetect, fmtBytes } from '../store.js'
import { testWebrtc, collectFingerprint } from '../utils/fingerprint.js'

const fpLoading = ref(false)
const ip = computed(() => (state.detect && state.detect.ip) || { ok: false, errors: [] })
const sys = computed(() => (state.detect && state.detect.system) || {})
const c = computed(() => (state.detect && state.detect.consistency) || {})
const proxy = computed(() => sys.value.proxy || {})
const claude = computed(() => (state.detect && state.detect.claude) || { items: [] })

const ipTag = computed(() => ip.value.level === 'good' ? 'success' : ip.value.level === 'warn' ? 'warning' : 'danger')
const ipLevelText = computed(() => ip.value.level === 'good' ? '纯净' : ip.value.level === 'warn' ? '一般' : '高风险')
const consTag = computed(() => c.value.status === 'ok' ? 'success' : c.value.status === 'warn' ? 'warning' : c.value.status === 'risk' ? 'danger' : 'info')
const consText = computed(() => c.value.status === 'ok' ? '一致' : c.value.status === 'warn' ? '部分不一致' : c.value.status === 'risk' ? '不一致' : '未知')

const wv = computed(() => webrtcVerdict())
const wvTag = computed(() => wv.value.status === 'ok' ? 'success' : wv.value.status === 'warn' ? 'warning' : wv.value.status === 'risk' ? 'danger' : 'info')
const wvText = computed(() => wv.value.status === 'ok' ? '安全' : wv.value.status === 'warn' ? '注意' : wv.value.status === 'risk' ? '泄露' : '未检测')

function scoreColor(s) { return s >= 80 ? '#2e9e63' : s >= 55 ? '#e6a23c' : '#d64541' }
function offsetText(l) {
  if (!l) return ''
  const h = l.offsetHours
  return (h >= 0 ? '+' : '') + h
}
function shortProc(p) {
  const m = /([^/\\]+)$/.exec(p)
  return m ? m[1] : p
}

async function recheck() {
  try {
    state.webrtc = null
    await runDetect()
    state.webrtc = await testWebrtc()
    ElMessage.success('检测完成')
  } catch (e) { ElMessage.error(String(e.message || e)) }
}
async function recheckWebrtc() {
  state.loading.webrtc = true
  try { state.webrtc = await testWebrtc() } catch (e) { ElMessage.error(String(e.message || e)) }
  finally { state.loading.webrtc = false }
}
async function recheckFp() {
  fpLoading.value = true
  try { state.fp = await collectFingerprint() } catch (e) { ElMessage.error(String(e.message || e)) }
  finally { fpLoading.value = false }
}
onMounted(async () => {
  if (!state.fp) {
    try { state.fp = await collectFingerprint() } catch {}
  }
})
</script>

<style scoped>
.ip-main { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.ip-addr { font-size: 22px; font-weight: 700; letter-spacing: .3px; }
.score-num { font-size: 20px; font-weight: 700; line-height: 1.1; }
.score-label { font-size: 11px; color: var(--cg-text-3); margin-top: 2px; }
.mode-banner { display: flex; align-items: center; gap: 8px; background: #f7f8fa; border-radius: 10px; padding: 10px 12px; font-size: 13px; font-weight: 600; color: var(--cg-text); }
.mode-banner .el-icon { color: var(--el-color-primary); }
.dns-row { display: flex; align-items: flex-start; gap: 8px; padding: 7px 0; border-bottom: 1px dashed #eef0f3; font-size: 13px; flex-wrap: wrap; }
.dns-row:last-child { border-bottom: none; }
.dns-ip { font-weight: 600; min-width: 110px; }
.dns-note { flex-basis: 100%; padding-left: 2px; }
.fp-ua { margin-top: 10px; font-size: 11.5px; color: var(--cg-text-3); background: #f7f8fa; padding: 8px 10px; border-radius: 8px; word-break: break-all; line-height: 1.6; }
.extras { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
.extra-row { display: flex; gap: 10px; font-size: 13px; }
.extra-row .k { width: 86px; flex-shrink: 0; color: var(--cg-text-3); }
.extra-row .v { color: var(--cg-text-2); word-break: break-all; }
</style>