// Turns files into something the timeline can use: a name, a length and a row of small pictures.
// Also makes the made-up videos of the sample project.
import { daftarkan } from './gambar.js'

const KECIL = [128, 72], PALING_BANYAK = 12
const semua = new Map()
let mediaBaru = 1, gambarBaru = 1

/** `{ info, lukis?, video? }` of an opened file. `info` is what Blood gets. */
export const ambil = id => semua.get(id)
export const semuaMedia = () => [...semua.values()]

function simpan(name, len, gambar, cara) {
  const info = { id: mediaBaru++, name, len: Math.max(1, Math.round(len)), first: gambarBaru, count: gambar.length }
  gambarBaru += gambar.length
  gambar.forEach((g, i) => daftarkan(info.first + i, g))
  semua.set(info.id, { info, gambar, ...cara })
  return info
}

function kecil(lukis) {
  const c = document.createElement('canvas')
  ;[c.width, c.height] = KECIL
  lukis(c.getContext('2d'), ...KECIL)
  return c
}

/** Fills the whole box and cuts what sticks out. */
function penuhi(ctx, w, h, isi, iw, ih) {
  const s = Math.max(w / iw, h / ih)
  ctx.drawImage(isi, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s)
}

/** A made-up video: the colour drifts and a bar runs over the picture. */
export function buatan(name, len, warna) {
  const lukis = (ctx, w, h, ms) => {
    ctx.fillStyle = `hsl(${warna + 60 * ms / len} 65% 45%)`
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#fff'
    ctx.fillRect(w * 0.9 * ms / len, h * 0.4, w * 0.1, h * 0.2)
  }
  const n = 8
  const gambar = Array.from({ length: n }, (_, i) => kecil((ctx, w, h) => lukis(ctx, w, h, (i + 0.5) * len / n)))
  return simpan(name, len, gambar, { lukis })
}

const tunggu = (target, nama, ms = 4000) => new Promise((ok, gagal) => {
  const selesai = (fn, v) => { clearTimeout(t); target.removeEventListener(nama, ya); target.removeEventListener('error', tidak); fn(v) }
  const ya = () => selesai(ok), tidak = () => selesai(gagal, Error('the browser can’t play it'))
  const t = setTimeout(() => selesai(gagal, Error('it took too long to open')), ms)
  target.addEventListener(nama, ya)
  target.addEventListener('error', tidak)
})

async function lompat(video, detik) {
  const sampai = tunggu(video, 'seeked')
  video.currentTime = detik
  await sampai
}

/** Opens a dropped picture, video or sound, or throws an Error whose text the user may read. */
export async function buka(file) {
  if (file.type.startsWith('image/')) {
    let isi
    try { isi = await createImageBitmap(file) } catch { throw Error('the browser can’t read it') }
    const lukis = (ctx, w, h) => penuhi(ctx, w, h, isi, isi.width, isi.height)
    return simpan(file.name, 3000, [kecil(lukis)], { lukis })
  }
  if (!/^(video|audio)\//.test(file.type)) throw Error('this kind of file is not supported')
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  try {
    video.playsInline = true
    video.preload = 'auto'
    const ada = tunggu(video, 'loadeddata')
    video.src = url
    await ada
    // A recording made in a browser does not say how long it is until you go past its end.
    if (!Number.isFinite(video.duration)) await lompat(video, 1e9)
    const len = Number.isFinite(video.duration) ? video.duration : video.currentTime
    if (!(len > 0)) throw Error('it has no length')
    const gambar = []
    const n = video.videoWidth ? Math.min(PALING_BANYAK, Math.max(1, Math.round(len))) : 0
    for (let i = 0; i < n; i++) {
      await lompat(video, (i + 0.5) * len / n)
      gambar.push(kecil((ctx, w, h) => penuhi(ctx, w, h, video, video.videoWidth, video.videoHeight)))
    }
    return simpan(file.name, len * 1000, gambar, { video })
  } catch (e) {
    video.removeAttribute('src')
    URL.revokeObjectURL(url)
    throw e
  }
}
