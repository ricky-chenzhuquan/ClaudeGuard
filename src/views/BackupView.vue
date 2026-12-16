<template>
  <div>
    <div class="page-head">
      <div>
        <h2 class="page-title">备份与日志</h2>
        <div class="page-desc">每次清理前都会自动备份被改动或移除的文件，误清理可一键恢复；运行日志可导出排查</div>
      </div>
      <div class="page-actions">
        <el-button @click="openDir()"><el-icon><FolderOpened /></el-icon><span>打开备份目录</span></el-button>
        <el-button :loading="loading" @click="reload"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
      </div>
    </div>

    <div class="cg-card">
      <div class="card-head">
        <div class="card-title"><el-icon><Box /></el-icon>自动备份</div>
        <div class="card-head-right"><el-tag type="info" effect="plain" size="small">{{ state.backups.length }} 个备份</el-tag></div>
      </div>
      <el-table v-if="state.backups.length" :data="state.backups" size="small">
        <el-table-column type="expand">
          <template #default="{ row }">
            <div class="backup-items">
              <div v-for="it in row.items" :key="it.idx" class="backup-item">
                <el-tag size="small" :type="it.restored ? 'info' : 'success'" effect="plain">{{ it.restored ? '已恢复' : '可恢复' }}</el-tag>
                <span style="font-weight:600">{{ it.label }}</span>
                <span class="muted mono" style="font-size:11.5px">{{ it.originalPath }}</span>
                <span class="muted" style="margin-left:auto">{{ fmtBytes(it.size) }}</span>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }">{{ fmtTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="说明" min-width="180">
          <template #default="{ row }">{{ row.desc || '-' }}</template>
        </el-table-column>
        <el-table-column label="条目" width="70" align="center">
          <template #default="{ row }">{{ row.itemCount }}</template>
        </el-table-column>
        <el-table-column label="大小" width="100">
          <template #default="{ row }">{{ fmtBytes(row.size) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="190" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" plain :loading="busyId === row.id" @click="restore(row)">一键恢复</el-button>
            <el-button size="small" :loading="busyId === row.id" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="empty-tip">还没有备份记录。执行任意清理操作时会自动创建备份。</div>
      <div class="muted" style="margin-top:10px;font-size:12px">
        备份目录：<span class="mono">{{ state.info ? state.info.backupDir : '' }}</span>（最多保留最近 30 个备份，恢复成功后自动移除该备份以保护隐私；凭据类项目与 DNS 缓存不参与备份）
      </div>
    </div>

    <div class="cg-card">
      <div class="card-head">
        <div class="card-title"><el-icon><Document /></el-icon>运行日志</div>
        <div class="card-head-right">
          <el-button size="small" :loading="exporting" @click="exportLogs"><el-icon><Download /></el-icon><span>导出日志</span></el-button>
        </div>
      </div>
      <div v-if="state.logs.length" class="log-box">
        <div v-for="(l, i) in state.logs" :key="i" class="log-line" :class="l.level">
          <span class="ts">{{ fmtLogTs(l.ts) }}</span><span class="lv">{{ String(l.level || 'info').toUpperCase() }}</span><span>{{ l.action }}</span>
          <span v-if="l.detail"> · {{ typeof l.detail === 'string' ? l.detail : JSON.stringify(l.detail) }}</span>
        </div>
      </div>
      <div v-else class="empty-tip">暂无日志</div>
      <div class="muted" style="margin-top:10px;font-size:12px">日志目录：<span class="mono">{{ state.info ? state.info.logDir : '' }}</span> · 仅记录本机操作动作与结果，不记录任何 Cookie、密钥或密码内容</div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { state, call, refreshBackups, refreshLogs, runDetect, fmtBytes, fmtTime } from '../store.js'

const loading = ref(false)
const exporting = ref(false)
const busyId = ref('')

function fmtLogTs(ts) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

async function reload() {
  loading.value = true
  try { await Promise.all([refreshBackups(), refreshLogs()]) } finally { loading.value = false }
}

async function restore(row) {
  try {
    await ElMessageBox.confirm(
      `<div style="font-size:13px;line-height:1.9">将把备份 <b>${row.id}</b> 中的 <b>${row.itemCount}</b> 个条目恢复到原位置：<br/>${row.items.slice(0, 6).map((i) => `• ${i.label}`).join('<br/>')}${row.items.length > 6 ? '<br/>…' : ''}<br/><span style="color:#d64541">请先完全退出相关浏览器 / Claude 应用，恢复时目标位置若已重新生成会被替换。</span></div>`,
      '确认一键恢复', { confirmButtonText: '恢复', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true }
    )
  } catch { return }
  busyId.value = row.id
  try {
    const r = await call('restoreBackup', row.id)
    const ok = (r.results || []).filter((x) => x.ok).length
    const bad = (r.results || []).filter((x) => !x.ok)
    let html = `<div style="font-size:13px;line-height:1.9">已恢复 ${ok} / ${(r.results || []).length} 个条目。`
    if (bad.length) html += `<div style="color:#d64541;margin-top:6px">${bad.map((b) => `${b.label}：${b.message}`).join('<br/>')}</div>`
    if (r.removed) html += '<div style="color:#8a919e;margin-top:6px">备份已完整恢复并自动清理。</div>'
    html += '</div>'
    await ElMessageBox.alert(html, '恢复结果', { dangerouslyUseHTMLString: true, confirmButtonText: '知道了' }).catch(() => {})
    await reload()
    try { await runDetect() } catch {}
    await reload()
  } catch (e) { ElMessage.error('恢复失败：' + String(e.message || e)) }
  finally { busyId.value = '' }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确定删除备份 <b>${row.id}</b> 吗？删除后该备份中的文件将无法再恢复。`, '删除备份', { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning', dangerouslyUseHTMLString: true })
  } catch { return }
  busyId.value = row.id
  try {
    await call('deleteBackup', row.id)
    ElMessage.success('备份已删除')
    await reload()
  } catch (e) { ElMessage.error('删除失败：' + String(e.message || e)) }
  finally { busyId.value = '' }
}

async function openDir(id) {
  try { await call('openBackupDir', id) } catch (e) { ElMessage.error(String(e.message || e)) }
}

async function exportLogs() {
  exporting.value = true
  try {
    const r = await call('exportLogs')
    if (r.canceled) return
    ElMessage.success('日志已导出：' + r.path)
    await refreshLogs()
  } catch (e) { ElMessage.error('导出失败：' + String(e.message || e)) }
  finally { exporting.value = false }
}

onMounted(reload)
</script>

<style scoped>
.backup-items { padding: 4px 18px 8px; display: flex; flex-direction: column; gap: 6px; }
.backup-item { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
</style>