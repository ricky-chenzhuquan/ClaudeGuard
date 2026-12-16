<template>
  <div class="app-shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-logo"><el-icon :size="20"><Lock /></el-icon></div>
        <div>
          <div class="brand-name">Claude 防封助手</div>
          <div class="brand-sub">环境检测 · 痕迹清理 · 防封保护</div>
        </div>
      </div>
      <nav class="nav">
        <div v-for="n in navs" :key="n.key" class="nav-item" :class="{ active: state.page === n.key }" @click="state.page = n.key">
          <el-icon><component :is="n.icon" /></el-icon>
          <span>{{ n.label }}</span>
          <span v-if="n.badge !== undefined && n.badge !== null" class="nav-badge" :class="{ danger: n.danger }">{{ n.badge }}</span>
        </div>
      </nav>
      <div class="sidebar-foot">
        <div class="os">{{ osText }}</div>
        <div>v{{ state.info ? state.info.version : '1.0.0' }} · 仅供参考，不保证避免封号</div>
      </div>
    </aside>
    <main class="content">
      <div class="page">
        <Overview v-if="state.page === 'overview'" />
        <DetectView v-else-if="state.page === 'detect'" />
        <CleanView v-else-if="state.page === 'clean'" />
        <ProtectView v-else-if="state.page === 'protect'" />
        <BackupView v-else-if="state.page === 'backup'" />
      </div>
    </main>
  </div>
</template>

<script setup>
import { computed, onMounted } from 'vue'
import { state, runDetect, loadAppInfo, scopeCounts } from './store.js'
import { testWebrtc } from './utils/fingerprint.js'
import Overview from './views/Overview.vue'
import DetectView from './views/DetectView.vue'
import CleanView from './views/CleanView.vue'
import ProtectView from './views/ProtectView.vue'
import BackupView from './views/BackupView.vue'

const counts = computed(() => scopeCounts())
const navs = computed(() => {
  const c = counts.value
  const totalHits = (c.browserHits || 0) + (c.claudeCount || 0)
  return [
    { key: 'overview', label: '总览', icon: 'House' },
    { key: 'detect', label: '环境检测', icon: 'Aim' },
    { key: 'clean', label: '痕迹清理', icon: 'Brush', badge: totalHits || null, danger: totalHits > 0 },
    { key: 'protect', label: '防封保护', icon: 'Lock' },
    { key: 'backup', label: '备份与日志', icon: 'FolderOpened', badge: state.backups.length || null }
  ]
})
const osText = computed(() => {
  const os = state.info && state.info.os
  if (!os) return '正在读取系统信息…'
  return `${os.platformName} · ${os.archLabel}`
})

onMounted(async () => {
  try { await loadAppInfo() } catch {}
  try { await runDetect() } catch (e) { state.detectError = String(e.message || e) }
  // 自动做一次 WebRTC 检测（与 Chrome 相同 Chromium 网络栈）
  try { state.webrtc = await testWebrtc() } catch {}
})
</script>