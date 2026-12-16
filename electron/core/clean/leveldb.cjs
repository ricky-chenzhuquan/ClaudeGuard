'use strict'
/**
 * 纯 JS 的 LevelDB 读取 / 墓碑（tombstone）写入实现，
 * 用于从 Chrome 系浏览器的 Local Storage / Session Storage 中按来源精确移除指定站点的数据，
 * 不依赖任何原生模块，Windows / macOS（Intel & Apple Silicon）通用。
 *
 * 做法：
 *   1. 解析目录下所有 .ldb(SSTable) 与 .log(WAL)，合并得到全部 key 及最大序号；
 *   2. 为新序号生成一批 kTypeDeletion 记录，写成新的 .log 文件；
 *   3. 浏览器下次打开时回放日志，墓碑会遮蔽并最终压缩掉旧数据，其他站点数据完全不受影响。
 */
const fs = require('fs')
const path = require('path')

const BLOCK_SIZE = 32768
const TABLE_MAGIC = Buffer.from([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]) // 0xdb4775248b80fb57 LE
const TAG_TYPE_VALUE = 1
const TAG_TYPE_DELETION = 0

/* ---------------- CRC32C ---------------- */
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0x82f63b78 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}
function crc32c(buf, start = 0, end = buf.length) {
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0
  return (c ^ 0xffffffff) >>> 0
}
function maskCrc(c) { return (((c >>> 15) | (c << 17)) + 0xa282ead8) >>> 0 }

/* ---------------- varint ---------------- */
function readVarint32(buf, pos) {
  let result = 0, shift = 0, b
  do {
    if (pos >= buf.length) return null
    b = buf[pos++]
    result |= (b & 0x7f) << shift
    shift += 7
  } while (b & 0x80)
  return { value: result >>> 0, pos }
}
function readVarint64(buf, pos) {
  let result = 0n, shift = 0n, b
  do {
    if (pos >= buf.length) return null
    b = buf[pos++]
    result |= BigInt(b & 0x7f) << shift
    shift += 7n
  } while (b & 0x80)
  return { value: Number(result), pos }
}
function writeVarint32(n, out) {
  n = n >>> 0
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7 }
  out.push(n)
}

/* ---------------- Snappy 解压 ---------------- */
function snappyUncompress(src) {
  let pos = 0
  const r = readVarint32(src, pos)
  if (!r) throw new Error('snappy: bad preamble')
  pos = r.pos
  const outLen = r.value
  const out = Buffer.allocUnsafe(outLen)
  let op = 0
  while (pos < src.length && op < outLen) {
    const tag = src[pos++]
    const type = tag & 3
    if (type === 0) {
      const l = tag >>> 2
      let len
      if (l < 60) len = l + 1
      else {
        const extra = l - 59 // 1~4 字节的小端长度
        let v = 0
        for (let i = 0; i < extra; i++) v |= src[pos + i] << (8 * i)
        pos += extra
        len = v + 1
      }
      out.set(src.subarray(pos, pos + len), op)
      pos += len; op += len
    } else {
      let len, offset
      if (type === 1) {
        len = 4 + ((tag >>> 2) & 7)
        offset = ((tag >>> 5) << 8) | src[pos++]
      } else if (type === 2) {
        len = (tag >>> 2) + 1
        offset = src.readUInt16LE(pos); pos += 2
      } else {
        len = (tag >>> 2) + 1
        offset = src.readUInt32LE(pos); pos += 4
      }
      if (offset <= 0 || offset > op) throw new Error('snappy: bad offset')
      for (let i = 0; i < len; i++) { out[op] = out[op - offset]; op++ }
    }
  }
  if (op !== outLen) throw new Error('snappy: length mismatch')
  return out
}

/* ---------------- SSTable ---------------- */
function readBlock(buf, offset, size) {
  if (offset + size + 5 > buf.length) throw new Error('block out of range')
  const raw = buf.subarray(offset, offset + size)
  const compression = buf[offset + size]
  let data
  if (compression === 0) data = raw
  else if (compression === 1) data = snappyUncompress(raw)
  else throw new Error('unsupported block compression ' + compression)
  return data
}

function iterateBlock(data, cb) {
  if (data.length < 4) return
  const numRestarts = data.readUInt32LE(data.length - 4)
  const restartsOffset = data.length - 4 * (numRestarts + 1)
  if (restartsOffset < 0) return
  let pos = 0
  let lastKey = Buffer.alloc(0)
  while (pos < restartsOffset) {
    const a = readVarint32(data, pos); if (!a) break
    const shared = a.value; pos = a.pos
    const b = readVarint32(data, pos); if (!b) break
    const nonShared = b.value; pos = b.pos
    const c = readVarint32(data, pos); if (!c) break
    const valueLen = c.value; pos = c.pos
    if (shared > lastKey.length || pos + nonShared + valueLen > restartsOffset) break
    const key = Buffer.concat([lastKey.subarray(0, shared), data.subarray(pos, pos + nonShared)])
    pos += nonShared
    const value = data.subarray(pos, pos + valueLen)
    pos += valueLen
    lastKey = key
    cb(key, value)
  }
}

/** 解析单个 .ldb 文件，返回 [{key(Buffer), value(Buffer), seq, type}] */
function parseLdbFile(buf) {
  const entries = []
  if (buf.length < 48) return entries
  const footer = buf.subarray(buf.length - 48)
  if (!footer.subarray(40, 48).equals(TABLE_MAGIC)) return entries
  let p = readVarint64(footer, 0)           // metaindex offset
  if (!p) return entries
  p = readVarint64(footer, p.pos)           // metaindex size
  if (!p) return entries
  p = readVarint64(footer, p.pos)           // index offset
  if (!p) return entries
  const indexOffset = p.value
  p = readVarint64(footer, p.pos)           // index size
  if (!p) return entries
  const indexSize = p.value
  const indexData = readBlock(buf, indexOffset, indexSize)
  iterateBlock(indexData, (_key, handleBuf) => {
    const h1 = readVarint64(handleBuf, 0); if (!h1) return
    const h2 = readVarint64(handleBuf, h1.pos); if (!h2) return
    try {
      const dataBlock = readBlock(buf, h1.value, h2.value)
      iterateBlock(dataBlock, (internalKey, value) => {
        if (internalKey.length < 8) return
        const tag = internalKey.readBigUInt64LE(internalKey.length - 8)
        const type = Number(tag & 0xffn)
        const seq = Number(tag >> 8n)
        entries.push({ key: Buffer.from(internalKey.subarray(0, internalKey.length - 8)), value: Buffer.from(value), seq, type })
      })
    } catch (e) { /* 跳过损坏/不支持压缩的块 */ }
  })
  return entries
}

/* ---------------- WAL(.log) ---------------- */
function parseLogRecord(buf) {
  // 校验 crc（type + payload）
  if (buf.length < 7) return null
  const expectCrc = buf.readUInt32LE(0)
  const len = buf.readUInt16LE(4)
  const type = buf[6]
  if (len !== buf.length - 7) return null
  const actual = maskCrc(crc32c(buf.subarray(6, buf.length)))
  if (actual !== expectCrc) return null
  return { type, payload: buf.subarray(7) }
}

function parseWriteBatch(rec) {
  if (rec.length < 12) return null
  const seq = Number(rec.readBigUInt64LE(0))
  const count = rec.readUInt32LE(8)
  const entries = []
  let pos = 12
  for (let i = 0; i < count; i++) {
    if (pos >= rec.length) break
    const tag = rec[pos]; pos++
    const kl = readVarint32(rec, pos); if (!kl) break
    pos = kl.pos
    if (pos + kl.value > rec.length) break
    const key = Buffer.from(rec.subarray(pos, pos + kl.value)); pos += kl.value
    let value = Buffer.alloc(0)
    if (tag === TAG_TYPE_VALUE) {
      const vl = readVarint32(rec, pos); if (!vl) break
      pos = vl.pos
      if (pos + vl.value > rec.length) break
      value = Buffer.from(rec.subarray(pos, pos + vl.value)); pos += vl.value
    }
    entries.push({ key, value, seq: seq + i, type: tag === TAG_TYPE_VALUE ? TAG_TYPE_VALUE : TAG_TYPE_DELETION })
  }
  return entries
}

function parseLogFile(buf) {
  const entries = []
  let pos = 0
  let pendingParts = null
  while (pos < buf.length) {
    const blockEnd = Math.min(buf.length, (Math.floor(pos / BLOCK_SIZE) + 1) * BLOCK_SIZE)
    if (blockEnd - pos < 7) { pos = blockEnd; pendingParts = null; continue }
    const len = buf.readUInt16LE(pos + 4)
    const type = buf[pos + 6]
    if (type === 0 && len === 0) { pos = blockEnd; pendingParts = null; continue }
    const recStart = pos + 7
    const recEnd = recStart + len
    if (recEnd > blockEnd) { pos = blockEnd; pendingParts = null; continue }
    const payload = buf.subarray(recStart, recEnd)
    if (type === 1) { const b = parseWriteBatch(payload); if (b) entries.push(...b); pendingParts = null }
    else if (type === 2) pendingParts = [payload]
    else if (type === 3) { if (pendingParts) pendingParts.push(payload) }
    else if (type === 4) { if (pendingParts) { pendingParts.push(payload); const full = Buffer.concat(pendingParts); const b = parseWriteBatch(full); if (b) entries.push(...b); pendingParts = null } }
    pos = recEnd
  }
  return entries
}

/* ---------------- 目录级 API ---------------- */
function fileNumber(name) {
  const m = /^(\d+)\.(ldb|sst|log)$/.exec(name)
  return m ? parseInt(m[1], 10) : -1
}

/**
 * 读取整个 LevelDB 目录，返回 { entries: [{key, value, seq, type}], maxSeq, maxFileNo, warnings }
 * 同一个 user key 取序号最大的版本。
 */
function scanDir(dir) {
  const warnings = []
  const map = new Map()
  let maxSeq = 0
  let maxFileNo = 0
  let files = []
  try { files = fs.readdirSync(dir) } catch (e) { return { entries: [], maxSeq: 0, maxFileNo: 0, warnings: ['无法读取目录: ' + e.message] } }
  for (const name of files) {
    const no = fileNumber(name)
    if (no < 0) continue
    if (no > maxFileNo) maxFileNo = no
    const fp = path.join(dir, name)
    let buf
    try { buf = fs.readFileSync(fp) } catch (e) { warnings.push(name + ': ' + e.message); continue }
    let entries = []
    try {
      if (/\.(ldb|sst)$/.test(name)) entries = parseLdbFile(buf)
      else if (/\.log$/.test(name)) entries = parseLogFile(buf)
    } catch (e) { warnings.push(name + ': ' + e.message); continue }
    for (const e of entries) {
      if (e.seq > maxSeq) maxSeq = e.seq
      const k = e.key.toString('latin1')
      const prev = map.get(k)
      if (!prev || prev.seq < e.seq) map.set(k, e)
    }
  }
  return { entries: Array.from(map.values()), maxSeq, maxFileNo, warnings }
}

/** 构造 WriteBatch（全部为删除墓碑） */
function buildBatch(seq, keys) {
  const buf = Buffer.alloc(12)
  buf.writeBigUInt64LE(BigInt(seq), 0)
  buf.writeUInt32LE(keys.length, 8)
  const parts = [buf]
  for (const key of keys) {
    const tmp = []
    tmp.push(TAG_TYPE_DELETION)
    writeVarint32(key.length, tmp)
    parts.push(Buffer.from(tmp), key)
  }
  return Buffer.concat(parts)
}

/** 把记录按 leveldb log 格式切块写入 buf（含 32KB 分块 + CRC 校验） */
function encodeLogRecords(records) {
  const out = []
  let blockPos = 0
  for (const data of records) {
    let remaining = data
    let begin = true
    while (remaining.length > 0 || begin) {
      const avail = BLOCK_SIZE - blockPos
      if (avail < 7) {
        out.push(Buffer.alloc(avail)) // 块尾补零
        blockPos = 0
        continue
      }
      const fragLen = Math.min(remaining.length, avail - 7)
      const end = fragLen === remaining.length
      const type = begin && end ? 1 : begin ? 2 : end ? 4 : 3
      const frag = remaining.subarray(0, fragLen)
      const header = Buffer.alloc(7)
      const crcInput = Buffer.concat([Buffer.from([type]), frag])
      header.writeUInt32LE(maskCrc(crc32c(crcInput)), 0)
      header.writeUInt16LE(fragLen, 4)
      header[6] = type
      out.push(header, frag)
      blockPos += 7 + fragLen
      remaining = remaining.subarray(fragLen)
      begin = false
    }
  }
  return Buffer.concat(out)
}

/**
 * 写入墓碑：返回 { logFile, count }
 */
function writeTombstones(dir, keys, scan) {
  if (!keys.length) return { logFile: null, count: 0 }
  const newNo = scan.maxFileNo + 1
  const seq = scan.maxSeq + 1
  const batch = buildBatch(seq, keys)
  const logBuf = encodeLogRecords([batch])
  const logFile = path.join(dir, String(newNo).padStart(6, '0') + '.log')
  fs.writeFileSync(logFile, logBuf)
  return { logFile, count: keys.length }
}

/** 从 Local Storage 的 raw key 解析 origin：`_https://claude.ai\0key` 或 `META:https://claude.ai` */
function localStorageOrigin(keyBuf) {
  const s = keyBuf.toString('latin1')
  if (s.startsWith('META:')) return s.slice(5)
  if (s.startsWith('_')) {
    const idx = s.indexOf('\x00')
    return idx > 1 ? s.slice(1, idx) : null
  }
  return null
}

module.exports = { scanDir, writeTombstones, localStorageOrigin, crc32c, maskCrc, snappyUncompress, parseLdbFile, parseLogFile }