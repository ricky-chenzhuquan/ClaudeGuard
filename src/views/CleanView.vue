<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">痕迹清理</h2>
        <div class="page-desc">所有清理操作均先自动备份，可在「备份与日志」中一键恢复；清理浏览器前请先完全退出对应浏览器</div>
      </div>
      <div class="page-actions">
        <el-button :loading="state.loading.detect" @click="refresh"><el-icon><Refresh /></el-icon><span>重新扫描</span></el-button>
      </div>
    </div>

    <div v-if="!state.detect" class="cg-card empty-tip">正在扫描本机痕迹…</div>

    <template v-else>
      <!-- 浏览器痕迹 -->
      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Monitor /></el-icon>浏览器痕迹</div>
          <div class="card-head-right">
            <el-tag type="info" effect="plain" size="small">共 {{ totalBrowserHits }} 处命中</el-tag>
          </div>
        </div>

        <div v-if="!blocks.length" class="empty-tip">未检测到已安装的 Chrome / Edge / Brave / Arc / Chromium / Safari</div>

        <div v-for="grp in groupedBlocks" :key="grp.browser.id" class="browser-group">
          <div class="browser-head">
            <span class="browser-name">{{ grp.browser.name }}</span>
            <el-tag v-if="grp.browser.running" type="danger" effect="light" size="small">运行中 · 清理前请先完全退出</el-tag>
            <el-tag v-else type="success" effect="plain" size="small">已退出</el-tag>
            <span class="muted" style="margin-left:6px">{{ grp.browser.totalHits }} 处命中</span>
          </div>

          <div v-for="blk in grp.blocks" :key="blk.key" class="profile-box">
            <div class="profile-head">
              <span class="profile-name">{{ blk.profile.name }}</span>
              <span class="muted mono" style="font-size:11.5px">{{ blk.profile.dir }}</span>
              <el-button
                class="profile-btn" size="small" type="primary" plain
                :disabled="grp.browser.running || !hasChecked(blk)"
                :loading="cleaningKey === blk.key"
                @click="cleanProfile(blk, grp.browser)">清理所选</el-button>
            </div>
            <el-alert v-if="blk.profile.permissionError" type="warning" :closable="false" show-icon style="margin-bottom:10px"
              title="Safari 数据受系统保护（无完全磁盘访问权限），Cookie 等文件暂时无法读取 / 清理"
              description="请到 系统设置 → 隐私与安全性 → 完全磁盘访问权限 中授权本应用（或运行本工具的终端），然后重新扫描。" />
            <div class="clean-items">
              <div v-for="it in blk.items" :key="it.key" class="clean-item">
                <el-checkbox v-model="selections[blk.key][it.key]" :disabled="it.disabled">{{ it.label }}</el-checkbox>
                <span class="hint">{{ it.hint }}</span>
                <el-tag v-if="it.deep" size="small" type="warning" effect="plain" style="margin-left:6px">深度</el-tag>
              </div>
            </div>
            <div v-if="blk.profile.safari && blk.profile.items && blk.profile.items.websiteData && blk.profile.items.websiteData.entries.length" class="muted" style="font-size:12px">
              站点数据：{{ blk.profile.items.websiteData.entries.map((e) => `${e.name}(${fmtBytes(e.size)})`).join('、') }}
            </div>
            <div v-else-if="!blk.profile.safari && blk.profile.items && blk.profile.items.localStorage && blk.profile.items.localStorage.origins && blk.profile.items.localStorage.origins.length" class="muted" style="font-size:12px">
              命中来源：{{ blk.profile.items.localStorage.origins.slice(0, 5).map((o) => `${o.origin}（${o.count}）`).join('、') }}
            </div>
            <div v-if="blk.profile.items && blk.profile.items.cookies && blk.profile.items.cookies.hosts && blk.profile.items.cookies.hosts.length" class="muted" style="font-size:12px">
              Cookie 域名：{{ blk.profile.items.cookies.hosts.map((o) => `${o.host}（${o.count}）`).join('、') }}
            </div>
          </div>
        </div>

        <div class="muted" style="font-size:12px;line-height:1.8">
          清理范围说明：Cookies 按域名精确删除（claude.ai / claude.com / anthropic.com / claudeusercontent.com 等）；Local Storage 采用 LevelDB 墓碑精确移除对应来源；Session Storage 含 Claude 数据时整库清除；IndexedDB 按站点目录移除；历史记录仅删除 Claude 相关 URL；Service Worker 为深度清理项（清空该资料全部站点缓存，默认不勾选）。
        </div>
      </div>

      <!-- Claude Code / 桌面端残留 -->
      <div class="cg-card">
        <div class="card-head">
          <div class="card-title"><el-icon><Terminal /></el-icon>Claude Code / 桌面端残留</div>
          <div class="card-head-right">
            <el-tag v-if="claude.running" type="danger" effect="light" size="small">相关进程运行中</el-tag>
            <el-button size="small" type="primary" plain :loading="cleaningClaude" :disabled="!selectedClaudeIds.length" @click="cleanClaude">
              清理选中项（{{ selectedClaudeIds.length }}）
            </el-button>
          </div>
        </div>
        <el-table ref="claudeTable" :data="claude.items || []" size="small" @selection-change="onClaudeSelect" row-key="id">
          <el-table-column type="selection" width="42" reserve-selection />
          <el-table-column label="残留项" min-width="190">
            <template #default="{ row }">
              <div style="font-weight:600">{{ row.name }}</div>
              <div class="muted mono" style="font-size:11.5px">{{ row.pathHint }}</div>
            </template>
          </el-table-column>
          <el-table-column label="说明" min-width="230">
            <template #default="{ row }"><span class="muted">{{ row.desc }}</span></template>
          </el-table-column>
          <el-table-column label="大小" width="96">
            <template #default="{ row }">{{ row.exists ? row.sizeText : '-' }}</template>
          </el-table-column>
          <el-table-column label="风险" width="80" align="center">
            <template #default="{ row }">
              <el-tag size="small" :type="row.risk === 'safe' ? 'success' : 'warning'" effect="plain">{{ row.risk === 'safe' ? '安全' : '谨慎' }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <div class="muted" style="margin-top:8px;font-size:12px">默认勾选「安全」项：Claude Code 数据与配置、运行缓存、Claude 桌面端数据与缓存；可执行文件、IDE 扩展等「谨慎」项请按需勾选（清理后需重新安装）。清理 = 移动到备份目录，可恢复。</div>
      </div>

      <div class="grid-2">
        <!-- 钥匙串凭据 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Key /></el-icon>钥匙串 / 凭据管理器</div>
            <div class="card-head-right">
              <el-button size="small" :disabled="!state.keychain.length" :loading="cleaningKeychain" @click="cleanKeychain">清除 Claude 凭据</el-button>
            </div>
          </div>
          <div v-if="!state.keychain.length" class="muted">未发现 Claude / Anthropic 相关凭据</div>
          <div v-for="(k, i) in state.keychain" :key="i" class="cred-row">
            <el-icon><Key /></el-icon>
            <span style="font-weight:600">{{ k.service }}</span>
            <span class="muted" v-if="k.account">{{ k.account }}</span>
            <el-tag size="small" effect="plain" style="margin-left:auto">{{ k.kind === 'generic-password' ? 'macOS 钥匙串' : 'Windows 凭据管理器' }}</el-tag>
          </div>
          <div class="muted" style="margin-top:10px;font-size:12px">包含 Claude Code 登录凭证（如 Claude Code-credentials）与 Claude 桌面端加密密钥（Claude Safe Storage）。凭据属于敏感数据不做备份，删除后需要重新登录。</div>
        </div>

        <!-- DNS 缓存 -->
        <div class="cg-card">
          <div class="card-head">
            <div class="card-title"><el-icon><Guide /></el-icon>系统 DNS 缓存</div>
            <div class="card-head-right">
              <el-button size="small" :loading="flushingDns" @click="flushDns">刷新 DNS 缓存</el-button>
            </div>
          </div>
          <div class="muted" style="line-height:1.9">
            清除本机 DNS 解析缓存，避免旧解析结果在切换代理 / 节点后继续生效。<br />
            {{ state.info && state.info.os.platform === 'darwin' ? 'macOS 会弹出管理员授权窗口（刷新 mDNSResponder 系统缓存需要）。' : 'Windows 执行 ipconfig /flushdns，无需管理员权限。' }}
          </div>
          <div class="muted" style="margin-top:8px;font-size:12px">建议在关闭浏览器、切换节点后执行；如需清空浏览器自身 DNS 缓存，重启浏览器即可。</div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { state, call, runDetect, refreshBackups, refreshLogs, refreshKeychain, fmtBytes } from '../store.js'
import { testWebrtc } from '../utils/fingerprint.js'

const selections = reactive({})
const cleaningKey = ref('')
const cleaningClaude = ref(false)
const cleaningKeychain = ref(false)
const flushingDns = ref(false)
const claudeTable = ref(null)
const selectedClaudeIds = ref([])

function blockKey(b, p) { return `${b.id}::${p.id}` }

function buildItems(b, p) {
  const it = p.items || {}
  const arr = []
  if (b.safari) {
    const ck = it.cookies || {}
    arr.push({ key: 'cookies', label: 'Safari Cookies', hint: ck.count ? `${ck.count} 条（${(ck.domains || []).join(', ')}）` : (ck.error ? '无访问权限' : '无'), disabled: !(ck.count > 0), def: true })
    const wd = it.websiteData || {}
    arr.push({ key: 'websiteData', label: 'Safari 站点数据', hint: wd.entries && wd.entries.length ? `${wd.entries.length} 项 · ${fmtBytes(wd.bytes)}` : '无', disabled: !(wd.entries && wd.entries.length), def: true })
    const hi = it.history || {}
    arr.push({ key: 'history', label: 'Safari 历史记录', hint: hi.count ? `${hi.count} 条` : '无', disabled: !(hi.count > 0), def: true })
  } else {
    const ck = it.cookies || {}
    arr.push({ key: 'cookies', label: 'Cookies', hint: ck.count ? `${ck.count} 条` : '无', disabled: !(ck.count > 0), def: true })
    const ls = it.localStorage || {}
    arr.push({ key: 'localStorage', label: 'Local Storage', hint: ls.count ? `${ls.count} 项 · ${fmtBytes(ls.size)}` : '无', disabled: !(ls.count > 0), def: true })
    const ss = it.sessionStorage || {}
    arr.push({ key: 'sessionStorage', label: 'Session Storage', hint: ss.hasTarget ? '含 Claude 会话数据' : '无', disabled: !ss.hasTarget, def: true })
    const idb = it.indexedDB || {}
    arr.push({ key: 'indexedDB', label: 'IndexedDB', hint: idb.entries && idb.entries.length ? `${idb.entries.length} 个站点库 · ${fmtBytes(idb.bytes)}` : '无', disabled: !(idb.entries && idb.entries.length), def: true })
    const hi = it.history || {}
    arr.push({ key: 'history', label: '历史记录', hint: hi.count ? `${hi.count} 条` : '无', disabled: !(hi.count > 0), def: true })
    const sw = it.serviceWorker || {}
    arr.push({ key: 'serviceWorker', label: 'Service Worker 缓存', hint: sw.exists ? `深度 · ${fmtBytes(sw.size)}` : '无', disabled: !sw.exists, def: false, deep: true })
  }
  return arr
}

const blocks = computed(() => {
  const out = []
  for (const b of (state.detect && state.detect.browsers) || []) {
    for (const p of b.profiles || []) {
      if (!p.items) continue
      out.push({ key: blockKey(b, p), browser: b, profile: p, items: buildItems(b, p) })
    }
  }
  return out
})
const groupedBlocks = computed(() => {
  const map = new Map()
  for (const blk of blocks.value) {
    if (!map.has(blk.browser.id)) map.set(blk.browser.id, { browser: blk.browser, blocks: [] })
    map.get(blk.browser.id).blocks.push(blk)
  }
  return [...map.values()]
})
const totalBrowserHits = computed(() => ((state.detect && state.detect.browsers) || []).reduce((s, b) => s + (b.totalHits || 0), 0))
const claude = computed(() => (state.detect && state.detect.claude) || { items: [] })

watch(blocks, (bs) => {
  for (const blk of bs) {
    if (!selections[blk.key]) {
      const s = {}
      for (const it of blk.items) s[it.key] = it.def && !it.disabled
      selections[blk.key] = s
    } else {
      for (const it of blk.items) if (!(it.key in selections[blk.key])) selections[blk.key][it.key] = it.def && !it.disabled
      for (const it of blk.items) if (it.disabled) selections[blk.key][it.key] = false
    }
  }
}, { immediate: true })

function hasChecked(blk) {
  const s = selections[blk.key] || {}
  return blk.items.some((it) => !it.disabled && s[it.key])
}

function resultHtml(items, backupId) {
  const st = { done: ['成功', 'success'], skipped: ['跳过', 'info'], error: ['失败', 'danger'] }
  let html = '<div style="font-size:13px;line-height:1.8;max-height:340px;overflow:auto">'
  for (const r of items || []) {
    const [label, type] = st[r.status] || ['-', 'info']
    html += `<div style="display:flex;gap:8px;padding:5px 0;border-bottom:1px dashed #eee"><span style="flex-shrink:0;width:40px;color:${type === 'success' ? '#2e9e63' : type === 'danger' ? '#d64541' : '#8a919e'}">${label}</span><b style="flex-shrink:0">${r.name}</b><span style="color:#5c6470">${r.detail || ''}</span></div>`
  }
  if (backupId) html += `<div style="margin-top:8px;color:#8a919e">已自动备份：<span style="font-family:monospace">${backupId}</span>，可在「备份与日志」中一键恢复。</div>`
  else html += '<div style="margin-top:8px;color:#8a919e">本次没有实际改动，无需备份。</div>'
  html += '</div>'
  return html
}

async function refresh() {
  try {
    await runDetect()
    state.webrtc = await testWebrtc()
  } catch (e) { ElMessage.error(String(e.message || e)) }
}

async function cleanProfile(blk, browser) {
  if (browser.running) return ElMessage.warning(`请先完全退出 ${browser.name}（含后台进程）后再清理`)
  const s = selections[blk.key] || {}
  const options = {}
  const labels = []
  for (const it of blk.items) {
    if (!it.disabled && s[it.key]) { options[it.key] = true; labels.push(`${it.label}（${it.hint}）`) }
  }
  if (!Object.keys(options).length) return ElMessage.info('请至少勾选一项')
  try {
    await ElMessageBox.confirm(
      `<div style="font-size:13px;line-height:1.9">将清理 <b>${browser.name} · ${blk.profile.name}</b>：<br/>${labels.map((l) => '• ' + l).join('<br/>')}<br/><span style="color:#8a919e">清理前会自动备份，可在「备份与日志」中恢复。</span></div>`,
      '确认清理浏览器痕迹', { confirmButtonText: '开始清理', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true }
    )
  } catch { return }
  cleaningKey.value = blk.key
  try {
    const r = await call('cleanBrowser', { browserId: browser.id, profileId: blk.profile.id, options })
    if (r.busy) { ElMessage.warning(r.message); return }
    await ElMessageBox.alert(resultHtml(r.items, r.backupId), '清理结果', { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' }).catch(() => {})
    await refresh()
    await Promise.all([refreshBackups(), refreshLogs()])
  } catch (e) {
    ElMessage.error('清理失败：' + String(e.message || e))
  } finally { cleaningKey.value = '' }
}

/* ---- Claude 残留 ---- */
function onClaudeSelect(rows) { selectedClaudeIds.value = rows.map((r) => r.id) }
watch(() => state.detect && state.detect.claude && state.detect.claude.items, async (items) => {
  await nextTick()
  if (!claudeTable.value || !items) return
  claudeTable.value.clearSelection()
  for (const row of items) {
    if (row.exists && row.defaultChecked) claudeTable.value.toggleRowSelection(row, true)
  }
}, { immediate: true })

async function cleanClaude() {
  const ids = selectedClaudeIds.value
  if (!ids.length) return ElMessage.info('请先勾选要清理的项目')
  const names = ((state.detect.claude && state.detect.claude.items) || []).filter((i) => ids.includes(i.id))
  if (state.detect.claude.running) {
    try {
      await ElMessageBox.confirm('检测到 Claude 相关进程正在运行，清理可能不完整。建议先完全退出 Claude / Claude Code，是否继续？', '进程运行中', { confirmButtonText: '仍然继续', cancelButtonText: '取消', type: 'warning' })
    } catch { return }
  }
  try {
    await ElMessageBox.confirm(
      `<div style="font-size:13px;line-height:1.9">将清理以下 Claude 本地数据：<br/>${names.map((n) => `• ${n.name}（${n.pathHint}，${n.sizeText}）`).join('<br/>')}<br/><span style="color:#8a919e">文件将移动到备份目录，可在「备份与日志」中一键恢复。</span></div>`,
      '确认清理 Claude 残留', { confirmButtonText: '开始清理', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true }
    )
  } catch { return }
  cleaningClaude.value = true
  try {
    const r = await call('cleanClaudeItems', ids)
    await ElMessageBox.alert(resultHtml(r.items, r.backupId), '清理结果', { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' }).catch(() => {})
    await refresh()
    await Promise.all([refreshBackups(), refreshLogs()])
  } catch (e) { ElMessage.error('清理失败：' + String(e.message || e)) }
  finally { cleaningClaude.value = false }
}

/* ---- 钥匙串 ---- */
async function cleanKeychain() {
  const names = state.keychain.map((k) => k.service).join('、')
  try {
    await ElMessageBox.confirm(`将从钥匙串 / 凭据管理器中永久删除：<b>${names}</b>。<br/><span style="color:#d64541">凭据不做备份，删除后需要重新登录 Claude。</span>`, '确认清除 Claude 凭据', { confirmButtonText: '确认删除', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true })
  } catch { return }
  cleaningKeychain.value = true
  try {
    const r = await call('cleanKeychain')
    const ok = (r.items || []).filter((i) => i.ok).length
    ElMessage.success(ok ? `已移除 ${ok} 条 Claude 凭据` : '未删除任何凭据（可能已不存在）')
    await Promise.all([refreshKeychain(), refreshLogs()])
    await runDetect()
    await refreshKeychain()
  } catch (e) { ElMessage.error('删除失败：' + String(e.message || e)) }
  finally { cleaningKeychain.value = false }
}

/* ---- DNS ---- */
async function flushDns() {
  flushingDns.value = true
  try {
    const r = await call('flushDns')
    if (r.ok) ElMessage.success(r.message || 'DNS 缓存已刷新')
    else ElMessage.warning(r.message || '刷新失败')
    await refreshLogs()
  } catch (e) { ElMessage.error('刷新失败：' + String(e.message || e)) }
  finally { flushingDns.value = false }
}
</script>

<style scoped>
.browser-group { margin-bottom: 18px; }
.browser-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.browser-name { font-size: 15px; font-weight: 700; }
.profile-btn { margin-left: auto; }
.cred-row { display: flex; align-items: center; gap: 8px; padding: 9px 10px; background: #f8f9fb; border-radius: 8px; margin-bottom: 6px; font-size: 13px; }
.cred-row .el-icon { color: var(--el-color-primary); }
</style>