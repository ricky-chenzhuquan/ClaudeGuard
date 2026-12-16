/** 浏览器环境指纹 & WebRTC 泄露探测（在渲染进程 / 与 Chrome 相同的 Chromium 网络栈中执行） */

function hashStr(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

function canvasFingerprint() {
  try {
    const c = document.createElement('canvas')
    c.width = 280; c.height = 80
    const ctx = c.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, 280, 80)
    g.addColorStop(0, '#f60'); g.addColorStop(1, '#0cf')
    ctx.fillStyle = g; ctx.fillRect(0, 0, 280, 80)
    ctx.font = '16px Arial'
    ctx.fillStyle = 'rgba(60, 20, 120, 0.7)'
    ctx.fillText('Claude Guard 指纹探测 🛡️ 2026', 8, 30)
    ctx.strokeStyle = 'rgba(0,120,255,.6)'
    ctx.beginPath(); ctx.arc(210, 50, 22, 0, Math.PI * 1.6); ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(100, 48, 40, 14)
    const url = c.toDataURL()
    let sum = 0
    for (let i = 0; i < url.length; i++) sum = (sum * 31 + url.charCodeAt(i)) >>> 0
    return { hash: hashStr(url), sum }
  } catch { return { hash: '-', sum: 0 } }
}

function webglInfo() {
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl') || c.getContext('experimental-webgl')
    if (!gl) return { vendor: '-', renderer: '-' }
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    }
  } catch { return { vendor: '-', renderer: '-' } }
}

async function audioFingerprint() {
  try {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext
    if (!AC) return '-'
    const ctx = new AC(1, 44100, 44100)
    const osc = ctx.createOscillator()
    osc.type = 'triangle'; osc.frequency.value = 10000
    const comp = ctx.createDynamicsCompressor()
    osc.connect(comp); comp.connect(ctx.destination)
    osc.start(0)
    const buf = await ctx.startRendering()
    const data = buf.getChannelData(0)
    let sum = 0
    for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i])
    return hashStr(String(sum))
  } catch { return '-' }
}

function detectFonts() {
  try {
    const base = ['monospace', 'sans-serif', 'serif']
    const test = ['PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'SimSun', 'Helvetica Neue', 'Arial', 'Times New Roman', 'Courier New', 'Segoe UI', 'Roboto', 'SF Pro Text', 'Menlo']
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')
    const baseWidths = {}
    for (const b of base) { ctx.font = `72px ${b}`; baseWidths[b] = ctx.measureText('mmmmmmmmmmlli').width }
    const found = []
    for (const f of test) {
      let ok = false
      for (const b of base) {
        ctx.font = `72px "${f}", ${b}`
        if (ctx.measureText('mmmmmmmmmmlli').width !== baseWidths[b]) { ok = true; break }
      }
      if (ok) found.push(f)
    }
    return found
  } catch { return [] }
}

export async function collectFingerprint() {
  const canvas = canvasFingerprint()
  const gl = webglInfo()
  const audio = await audioFingerprint()
  const nav = navigator
  const fp = {
    userAgent: nav.userAgent,
    platform: nav.platform || '-',
    languages: (nav.languages || [nav.language]).join(', '),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    utcOffset: `UTC${-new Date().getTimezoneOffset() / 60 >= 0 ? '+' : ''}${-new Date().getTimezoneOffset() / 60}`,
    screen: `${screen.width}×${screen.height} @${window.devicePixelRatio}x`,
    cores: nav.hardwareConcurrency || '-',
    memory: nav.deviceMemory ? nav.deviceMemory + ' GB' : '-',
    touch: (nav.maxTouchPoints || 0) > 0 ? '支持触控' : '无触控',
    webglVendor: String(gl.vendor || '-'),
    webglRenderer: String(gl.renderer || '-'),
    canvasHash: canvas.hash,
    audioHash: audio,
    fonts: detectFonts()
  }
  fp.combinedHash = hashStr([fp.userAgent, fp.platform, fp.languages, fp.timezone, fp.screen, fp.cores, fp.webglRenderer, fp.canvasHash, fp.audioHash].join('|'))
  return fp
}

/* ---------------- WebRTC 泄露 ---------------- */
function isPrivateIp(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|fe80:|f[cd]|::1)/i.test(ip)
}

export function testWebrtc(timeoutMs = 5500) {
  return new Promise((resolve) => {
    const result = { supported: typeof RTCPeerConnection !== 'undefined', candidates: [], host: [], srflx: [], relay: [], timedOut: false }
    if (!result.supported) return resolve(result)
    let pc
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      try { pc.close() } catch {}
      const dedupe = (arr) => [...new Set(arr)]
      result.host = dedupe(result.candidates.filter((c) => c.type === 'host').map((c) => c.address))
      result.srflx = dedupe(result.candidates.filter((c) => c.type === 'srflx').map((c) => c.address))
      result.relay = dedupe(result.candidates.filter((c) => c.type === 'relay').map((c) => c.address))
      resolve(result)
    }
    const timer = setTimeout(() => { result.timedOut = true; finish() }, timeoutMs)
    try {
      pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun.cloudflare.com:3478' }
        ]
      })
      pc.createDataChannel('cg-probe')
      pc.onicecandidate = (e) => {
        if (!e.candidate) { finish(); return }
        const cand = e.candidate
        let address = cand.address || ''
        let type = cand.type || ''
        let protocol = cand.protocol || ''
        const m = /candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/.exec(cand.candidate || '')
        if (m) { protocol = protocol || m[1]; address = address || m[2]; type = type || m[3] }
        if (!address) return
        if (!result.candidates.some((c) => c.address === address && c.type === type)) {
          result.candidates.push({ address, type, protocol })
        }
      }
      pc.createOffer().then((offer) => pc.setLocalDescription(offer)).catch(() => finish())
    } catch { finish() }
  })
}

export { isPrivateIp, hashStr }