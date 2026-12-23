// Cuts the Chinese font down to the characters in common use, so that a window opens without unpacking all of it.
//
//   node tools/fonts/subset.cjs
//
// Reads SourceHanSansSC-VF.ttf.woff2 and writes NovaHanSC.woff2 beside it: the 6763 characters of GB 2312, every
// character the source code uses, and all of the font that is not Han or Hangul. Glyph numbers stay the same, what is
// left out is only emptied, so the layout tables need no change. The licence keeps the name "Source" for the original.
const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const zlib = require('node:zlib')

const src = join(__dirname, '../../src')
const fonts = join(src, 'renderer/src/assets/fonts')
const NAME = 'Nova Han SC'
const TAGS =
  'cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'
    .split(' ')
    .map((t) => t.replace('_', ' '))

/** Reads a buffer from front to back. */
class Reader {
  constructor(data, at = 0) {
    this.data = data
    this.at = at
  }
  u8() {
    return this.data[this.at++]
  }
  u16() {
    this.at += 2
    return this.data.readUInt16BE(this.at - 2)
  }
  /** WOFF2 "UIntBase128". */
  base128() {
    for (let n = 0; ; ) {
      const byte = this.u8()
      n = n * 128 + (byte & 127)
      if (byte < 128) return n
    }
  }
  /** WOFF2 "255UInt16". */
  short() {
    const code = this.u8()
    if (code === 253) return this.u16()
    if (code === 255) return this.u8() + 253
    if (code === 254) return this.u8() + 506
    return code
  }
}
const u16 = (...list) => Buffer.from(list.flatMap((n) => [(n >> 8) & 255, n & 255]))
const u32 = (...list) => Buffer.concat(list.map((n) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])))
const base128 = (n) => {
  const out = [n % 128]
  while ((n = Math.floor(n / 128))) out.unshift((n % 128) | 128)
  return Buffer.from(out)
}

// ---- unpack ----
const file = readFileSync(join(fonts, 'SourceHanSansSC-VF.ttf.woff2'))
const head = new Reader(file, 48)
const tables = Array.from({ length: file.readUInt16BE(12) }, () => {
  const flags = head.u8()
  const known = flags & 63
  const tag = known === 63 ? file.toString('latin1', head.at, (head.at += 4)) : TAGS[known]
  const size = head.base128()
  const changed = tag === 'glyf' || tag === 'loca' ? flags >> 6 === 0 : flags >> 6 !== 0
  return { tag, flags, known, size, packed: changed ? head.base128() : undefined }
})
const all = zlib.brotliDecompressSync(file.subarray(head.at, head.at + file.readUInt32BE(20)))
let from = 0
for (const t of tables) t.data = all.subarray(from, (from += t.packed ?? t.size))
const table = (tag) => tables.find((t) => t.tag === tag)

// ---- characters ----
const glyphOf = new Map()
{
  const { data } = table('cmap')
  for (let i = 0; i < data.readUInt16BE(2); i++) {
    const at = data.readUInt32BE(8 + i * 8)
    if (data.readUInt16BE(at) !== 12) continue
    for (let g = 0; g < data.readUInt32BE(at + 12); g++) {
      const [first, last, glyph] = [0, 4, 8].map((n) => data.readUInt32BE(at + 16 + g * 12 + n))
      for (let c = first; c <= last; c++) glyphOf.set(c, glyph + c - first)
    }
  }
}
const wanted = new Set()
const gb = new TextDecoder('gb2312')
for (let row = 0xb0; row <= 0xf7; row++) for (let cell = 0xa1; cell <= 0xfe; cell++) wanted.add(gb.decode(Uint8Array.of(row, cell)).codePointAt(0))
for (const entry of readdirSync(src, { recursive: true, withFileTypes: true }))
  if (/\.(tsx?|html)$/.test(entry.name)) for (const char of readFileSync(join(entry.parentPath, entry.name), 'utf8')) wanted.add(char.codePointAt(0))
const cjk = (c) => (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7ff) || (c >= 0xf900 && c <= 0xfaff) || c >= 0x20000
const chars = [...glyphOf.keys()].filter((c) => wanted.has(c) || !cjk(c)).sort((a, b) => a - b)

// ---- glyphs ----
const glyf = table('glyf').data
const count = glyf.readUInt16BE(4)
const sizes = Array.from({ length: 7 }, (_, i) => glyf.readUInt32BE(8 + i * 4))
const starts = sizes.map((_, i) => 36 + sizes.slice(0, i).reduce((a, b) => a + b, 0))
const [contours, points, flags, glyphs, composites, boxes, code] = starts.map((at) => new Reader(glyf, at))
const bitmap = glyf.subarray(boxes.at, (boxes.at += 4 * ((count + 31) >> 5)))
const streams = [contours, points, flags, glyphs, composites, boxes, code]
/** For every glyph, the piece of each stream it takes up, and the glyphs it is put together from. */
const pieces = Array.from({ length: count }, (_, id) => {
  const before = streams.map((s) => s.at)
  const parts = []
  const n = contours.u16()
  let hinted = n > 0 && n !== 0xffff
  if (hinted) {
    let total = 0
    for (let i = 0; i < n; i++) total += points.short()
    for (let i = 0; i < total; i++) {
      const kind = flags.u8() & 127
      glyphs.at += kind < 84 ? 1 : kind < 120 ? 2 : kind < 124 ? 3 : 4
    }
  } else if (n) {
    for (let more = true; more; ) {
      const f = composites.u16()
      parts.push(composites.u16())
      composites.at += (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 0x40 ? 4 : f & 0x80 ? 8 : 0)
      if (f & 0x100) hinted = true
      more = !!(f & 0x20)
    }
  }
  if (hinted) code.at += glyphs.short()
  if (bitmap[id >> 3] & (0x80 >> (id & 7))) boxes.at += 8
  return { parts, cut: streams.map((s, i) => glyf.subarray(before[i], s.at)) }
})
streams.forEach((s, i) => {
  if (s.at !== starts[i] + sizes[i]) throw new Error(`stream ${i} ends at ${s.at}, not at ${starts[i] + sizes[i]}`)
})
const keep = new Set([0])
const add = (id) => {
  if (keep.has(id)) return
  keep.add(id)
  pieces[id].parts.forEach(add)
}
for (const c of chars) add(glyphOf.get(c))

const newBits = Buffer.alloc(bitmap.length)
for (const id of keep) newBits[id >> 3] |= bitmap[id >> 3] & (0x80 >> (id & 7))
const cuts = streams.map((_, i) => Buffer.concat(pieces.map((p, id) => (keep.has(id) ? p.cut[i] : i ? Buffer.alloc(0) : u16(0)))))
cuts[5] = Buffer.concat([newBits, cuts[5]])
const newGlyf = Buffer.concat([glyf.subarray(0, 8), u32(...cuts.map((c) => c.length)), ...cuts, glyf.subarray(36 + sizes.reduce((a, b) => a + b, 0))])

// ---- how the glyphs change with the weight ----
const gvar = table('gvar').data
const wide = gvar.readUInt16BE(14) & 1
const place = (i) => gvar.readUInt32BE(16) + (wide ? gvar.readUInt32BE(20 + i * 4) : gvar.readUInt16BE(20 + i * 2) * 2)
const shared = gvar.subarray(gvar.readUInt32BE(8), gvar.readUInt32BE(8) + gvar.readUInt16BE(6) * gvar.readUInt16BE(4) * 2)
const changes = Array.from({ length: count }, (_, id) => (keep.has(id) ? gvar.subarray(place(id), place(id + 1)) : Buffer.alloc(0)))
const offsets = [0]
for (const c of changes) offsets.push(offsets.at(-1) + c.length)
const start = 20 + offsets.length * 4
const newGvar = Buffer.concat([gvar.subarray(0, 8), u32(start), u16(count, 1), u32(start + shared.length), u32(...offsets), shared, ...changes])

// ---- characters and names ----
const groups = []
for (const c of chars) {
  const last = groups.at(-1)
  if (last && c === last[1] + 1 && glyphOf.get(c) === last[2] + c - last[0]) last[1] = c
  else groups.push([c, c, glyphOf.get(c)])
}
const newCmap = Buffer.concat([u16(0, 1, 3, 10), u32(12), u16(12, 0), u32(16 + groups.length * 12, 0, groups.length), ...groups.map((g) => u32(...g))])
const oldNames = table('name').data
const kept = new Map()
for (let i = 0; i < oldNames.readUInt16BE(2); i++) {
  const [platform, , lang, id, size, at] = Array.from({ length: 6 }, (_, k) => oldNames.readUInt16BE(6 + i * 12 + k * 2))
  if (platform === 3 && lang === 0x409 && [0, 13, 14].includes(id)) kept.set(id, oldNames.subarray(oldNames.readUInt16BE(4) + at).subarray(0, size))
}
const utf16 = (text) => Buffer.from(text, 'utf16le').swap16()
for (const [id, text] of [[1, NAME], [2, 'Regular'], [3, NAME + ' subset'], [4, NAME], [6, NAME.replaceAll(' ', '')]]) kept.set(id, utf16(text))
const names = [...kept].sort((a, b) => a[0] - b[0])
let at = 0
const newNames = Buffer.concat([
  u16(0, names.length, 6 + names.length * 12),
  ...names.map(([id, text]) => u16(3, 1, 0x409, id, text.length, (at += text.length) - text.length)),
  ...names.map(([, text]) => text),
])

// ---- pack ----
const replaced = { glyf: newGlyf, gvar: newGvar, cmap: newCmap, name: newNames }
const directory = []
let whole = 12 + tables.length * 16
for (const t of tables) {
  const data = (t.data = replaced[t.tag] ?? t.data)
  // The size of the plain outlines is only a hint for the reader; it is never below the packed size.
  const size = t.tag === 'glyf' ? Math.round((t.size * data.length) / t.packed) : t.packed === undefined ? data.length : t.size
  whole += (size + 3) & ~3
  directory.push(Buffer.from([t.flags]), t.known === 63 ? Buffer.from(t.tag, 'latin1') : Buffer.alloc(0), base128(size), t.packed === undefined ? Buffer.alloc(0) : base128(data.length))
}
const plain = Buffer.concat(tables.map((t) => t.data))
const { constants: z } = zlib
const packed = zlib.brotliCompressSync(plain, {
  params: { [z.BROTLI_PARAM_QUALITY]: 11, [z.BROTLI_PARAM_LGWIN]: 24, [z.BROTLI_PARAM_MODE]: z.BROTLI_MODE_FONT, [z.BROTLI_PARAM_SIZE_HINT]: plain.length },
})
const start48 = Buffer.concat([file.subarray(0, 48), ...directory])
const out = Buffer.concat([start48, packed, Buffer.alloc((4 - ((start48.length + packed.length) % 4)) % 4)])
out.writeUInt32BE(out.length, 8)
out.writeUInt32BE(whole, 16)
out.writeUInt32BE(packed.length, 20)
out.fill(0, 28, 48)
writeFileSync(join(fonts, 'NovaHanSC.woff2'), out)
console.log(`${chars.length} characters, ${keep.size} of ${count} glyphs, ${(out.length / 1e6).toFixed(2)} MB (was ${(file.length / 1e6).toFixed(2)} MB)`)
