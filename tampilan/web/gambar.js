// Draws the pictures Blood sends (`v.image`). js/host.js gets this instead of js/render.js (see the
// import map in index.html); boxes, lines and text are still drawn by js/render.js.
//
// Blood gives everything a band, and inside a band the order is boxes, pictures, lines, text. What
// lies below the last pictures is copied to our own canvas `#gambar` behind the toolkit's two; what
// lies above stays on those. Pictures inside menus and dialogs (the overlay layer) are not drawn.
import { load as muat, renderer as pelukis, decodeHalf } from './js/render.js'
import { STRIDE, QUAD, STROKE, CLIP, QUAD_OVERLAY, QUAD_CLIP_INDEX } from './js/abi.js'

const sumber = new Map()
/** Gives picture `id` its pixels: anything `drawImage` takes. */
export function daftarkan(id, gambar) { sumber.set(id, gambar) }
/** What the last frame did, for the tests. */
export const info = { gambar: 0, hilang: 0, lapis: 0 }

export const load = path => muat(path === 'surface.wasm' ? 'tampilan.wasm' : path)

export async function renderer(back, fail, overlay = null) {
  const hasil = await pelukis(back, fail, overlay)
  const kanvas = document.createElement('canvas')
  kanvas.id = 'gambar'
  kanvas.setAttribute('aria-hidden', 'true')
  // js/render.js may have put a new canvas in the place of `back`.
  const surface = document.getElementById('surface')
  surface.insertBefore(kanvas, document.getElementById('back'))
  const ctx = kanvas.getContext('2d')
  const [, lukis, tutup] = hasil
  let terisi = false

  const draw = (frame, w, h, scale, targets = null) => {
    // When the window shrinks in the frame that closes a menu, js/render.js clears the old
    // overlay canvas and never draws on the new one, and Chrome keeps showing the closed menu.
    document.getElementById('overlay').style.visibility = adaAtas(frame) ? '' : 'hidden'
    const semua = bacaGambar(frame)
    info.gambar = semua.length
    info.hilang = 0
    info.lapis = 0
    if (terisi) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, kanvas.width, kanvas.height); terisi = false }
    if (!semua.length || !(w > 0 && h > 0)) return lukis(frame, w, h, scale, targets)
    const lebar = Math.round(w * scale), tinggi = Math.round(h * scale)
    if (kanvas.width !== lebar || kanvas.height !== tinggi) { kanvas.width = lebar; kanvas.height = tinggi }
    const benda = bacaBenda(frame)
    const salin = id => ctx.drawImage(document.getElementById(id), 0, 0)
    let sebelum = { lo: -1, hi: -1 }
    for (const k of kelompok(semua, benda)) {
      const bawah = saring(frame, benda, b => b > sebelum.hi && b <= k.hi, b => b >= sebelum.lo && b < k.lo, false)
      if (bawah) {
        lukis(bawah, w, h, scale, targets)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        salin('back')
        salin('labels')
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      lukisGambar(ctx, k.gambar)
      sebelum = k
      info.lapis++
    }
    terisi = true
    return lukis(saring(frame, benda, b => b > sebelum.hi, b => b >= sebelum.lo, true), w, h, scale, targets)
  }
  return [hasil[0], draw, () => { kanvas.remove(); tutup() }]
}

// Reading ---------------------------------------------------------------------------------------

const pita = flags => (flags >>> 8) & 255
const lihat = (view, count, stride) => new DataView(view.buffer, view.byteOffset, count * stride)
const empat = (d, at) => [d.getFloat32(at, true), d.getFloat32(at + 4, true), d.getFloat32(at + 8, true), d.getFloat32(at + 12, true)]
const NOL = r => r.every(v => v === 0)

/** The clip of one item: `rect` null for none, `false` for an item that must not show. */
function potongan(frame, d, at, flags) {
  if (!(flags & QUAD_CLIP_INDEX)) return { rect: empat(d, at), radii: null }
  return dariTabel(frame, flags >>> 16)
}
function dariTabel(frame, slot) {
  if (slot >= frame.clipCount) return null
  const t = lihat(frame.clips, frame.clipCount, STRIDE.clip), p = slot * STRIDE.clip
  const radii = empat(t, p + CLIP.radii).map(r => r > 0 ? r : 0)
  return { rect: empat(t, p + CLIP.rect), radii: NOL(radii) ? null : radii }
}

/** The part of `r` inside `clip` as [left, top, right, bottom], or null when nothing is left. */
function tampak(r, clip) {
  let [x, y, w, h] = r, kanan = x + w, bawah = y + h
  if (clip && !NOL(clip)) {
    x = Math.max(x, clip[0]); y = Math.max(y, clip[1])
    kanan = Math.min(kanan, clip[0] + clip[2]); bawah = Math.min(bawah, clip[1] + clip[3])
  }
  return kanan > x && bawah > y ? [x, y, kanan, bawah] : null
}

// ImageInst in pkg/ui/gpu/abi.blood: rect 0, clip 16, uv 32, tint 48, image 56, flags 60.
function bacaGambar(frame) {
  const hasil = []
  if (!frame.imageCount) return hasil
  const d = lihat(frame.images, frame.imageCount, STRIDE.image)
  for (let p = 0; p < frame.imageCount * STRIDE.image; p += STRIDE.image) {
    const flags = d.getUint32(p + 60, true)
    if (flags & QUAD_OVERLAY) continue
    const clip = potongan(frame, d, p + 16, flags)
    const rect = empat(d, p)
    const kotak = clip && tampak(rect, clip.rect)
    if (!kotak) continue
    const alpha = Math.min(1, Math.max(0, decodeHalf(d.getUint16(p + 54, true)) || 0))
    hasil.push({ id: d.getUint32(p + 56, true), rect, uv: empat(d, p + 32), alpha, clip, kotak, pita: pita(flags) })
  }
  return hasil
}

/** Whether any box or line belongs to a menu or dialog. */
function adaAtas(frame) {
  const cari = (view, count, stride, at) => {
    if (!count) return false
    const d = lihat(view, count, stride)
    for (let p = 0; p < count * stride; p += stride) if (d.getUint32(p + at, true) & QUAD_OVERLAY) return true
    return false
  }
  return cari(frame.quads, frame.count, STRIDE.quad, QUAD.flags) || cari(frame.strokes, frame.strokeCount, STRIDE.stroke, STROKE.meta + 8)
}

/** The band and visible box of every box, line and text, to know what covers what. */
function bacaBenda(frame) {
  const kotak = [], garis = []
  if (frame.count) {
    const d = lihat(frame.quads, frame.count, STRIDE.quad)
    for (let p = 0; p < frame.count * STRIDE.quad; p += STRIDE.quad) {
      const flags = d.getUint32(p + QUAD.flags, true), clip = potongan(frame, d, p + QUAD.clip, flags)
      kotak.push({ atas: !!(flags & QUAD_OVERLAY), pita: pita(flags), kotak: clip && tampak(empat(d, p), clip.rect) })
    }
  }
  if (frame.strokeCount) {
    const d = lihat(frame.strokes, frame.strokeCount, STRIDE.stroke)
    for (let p = 0; p < frame.strokeCount * STRIDE.stroke; p += STRIDE.stroke) {
      const flags = d.getUint32(p + STROKE.meta + 8, true)
      // Where a line runs is not worked out: it counts as touching everything.
      garis.push({ atas: !!(flags & QUAD_OVERLAY), pita: pita(flags), kotak: [-Infinity, -Infinity, Infinity, Infinity] })
    }
  }
  const teks = frame.runs.map(r => ({ atas: r.overlay, pita: r.band, kotak: tampak([r.x, r.y, r.w, r.h], r.bounds) }))
  return { kotak, garis, teks }
}

// Order -----------------------------------------------------------------------------------------

const kena = (a, b) => !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/**
 * Pictures that can be drawn in one go, lowest first: bands `lo` to `hi`. Every group costs a
 * full redraw, so bands are joined unless something in between really lies over or under.
 */
function kelompok(semua, { kotak, garis, teks }) {
  const atas = [...garis, ...teks].filter(t => !t.atas)
  const pitaGambar = [...new Set(semua.map(g => g.pita))].sort((a, b) => a - b)
  const hasil = []
  for (const b of pitaGambar) {
    const punya = semua.filter(g => g.pita === b), k = hasil.at(-1)
    const tulisan = k ? atas.filter(t => t.pita >= k.lo && t.pita < b) : []
    const terhalang = !k
      || kotak.some(q => !q.atas && q.pita > k.lo && q.pita <= b
        && (k.gambar.some(g => g.pita < q.pita && kena(g.kotak, q.kotak)) || tulisan.some(t => t.pita < q.pita && kena(t.kotak, q.kotak))))
      || tulisan.some(t => punya.some(g => kena(g.kotak, t.kotak)))
    if (terhalang) hasil.push({ lo: b, hi: b, gambar: punya })
    else { k.hi = b; k.gambar.push(...punya) }
  }
  return hasil
}

/** The frame with only the boxes, and the lines and texts, of some bands. Null when it is empty. */
function saring(frame, benda, bolehKotak, bolehLain, denganAtas) {
  const pilih = (boleh, list) => list.map(x => x.atas ? denganAtas : boleh(x.pita))
  const ambil = (view, stride, mau) => {
    const n = mau.filter(Boolean).length
    if (n === mau.length) return [view, n]
    const out = new Uint8Array(n * stride)
    let ke = 0
    mau.forEach((ya, i) => { if (ya) { out.set(view.subarray(i * stride, (i + 1) * stride), ke); ke += stride } })
    return [out, n]
  }
  const [quads, count] = ambil(frame.quads, STRIDE.quad, pilih(bolehKotak, benda.kotak))
  const [strokes, strokeCount] = ambil(frame.strokes, STRIDE.stroke, pilih(bolehLain, benda.garis))
  const teks = pilih(bolehLain, benda.teks)
  const runs = frame.runs.filter((_, i) => teks[i])
  if (!denganAtas && !count && !strokeCount && !runs.length) return null
  return { ...frame, quads, count, strokes, strokeCount, runs }
}

// Drawing ---------------------------------------------------------------------------------------

function lukisGambar(ctx, list) {
  let kunci = null
  const lepas = () => { if (kunci !== null) ctx.restore() }
  for (const g of list) {
    const isi = sumber.get(g.id)
    if (!isi) { info.hilang++; continue }
    const { rect, radii } = g.clip
    // Neighbours mostly share one clip, and setting one is what costs time.
    const baru = NOL(rect) ? '' : `${rect}/${radii}`
    if (baru !== kunci) {
      lepas()
      ctx.save()
      kunci = baru
      if (baru) {
        ctx.beginPath()
        if (radii) ctx.roundRect(...rect, radii); else ctx.rect(...rect)
        ctx.clip()
      }
    }
    const [u0, v0, u1, v1] = g.uv, W = isi.width, H = isi.height
    ctx.globalAlpha = g.alpha
    ctx.drawImage(isi, u0 * W, v0 * H, (u1 - u0) * W, (v1 - v0) * H, ...g.rect)
  }
  lepas()
}
