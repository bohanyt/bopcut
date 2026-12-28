// Starts the toolkit's own host (js/host.js, unchanged) with our wrappers around two of its files,
// and adds what it does not have: the preview, dropped files, right-click and more shortcuts.
import { bangunkan, kirim, laporan, padaGambar, siap, sisip, ukurHuruf } from './jembatan.js'
import { info } from './gambar.js'
import { ambil, buatan, buka, semuaMedia } from './berkas.js'
import { pasangPratinjau } from './pratinjau.js'
import { EV } from './js/abi.js'

const surface = document.getElementById('surface')
pasangPratinjau(surface)
await import('./js/host.js')
await new Promise(ok => padaGambar(ok))

// The sample timeline in aplikasi/garis.blood plays files 1 to 4.
for (const [nama, len, warna] of [['opening.webm', 7000, 210], ['stream.webm', 8200, 20], ['boss.webm', 6500, 280], ['reaction.webm', 9000, 120]]) {
  kirim({ kind: 'media', media: buatan(nama, len, warna) })
}

const titik = e => {
  const r = surface.getBoundingClientRect()
  return [e.clientX - r.left, e.clientY - r.top]
}

// Keys the host drops. In the name field the browser's own undo and delete work.
const CMD = 1, SHIFT = 2, DELETE = 63272
window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.altKey || !siap()) return
  const ctrl = e.ctrlKey || e.metaKey, huruf = e.key.toLowerCase()
  if (ctrl && (huruf === 'z' || huruf === 'y')) sisip(EV.key, huruf === 'y' || e.shiftKey ? CMD | SHIFT : CMD, 122, 0)
  else if (!ctrl && e.key === 'Delete') { if (!e.repeat) sisip(EV.key, 0, DELETE, 0) }
  else return
  e.preventDefault()
}, true)

// The host passes on only the left button. The menu itself is drawn by Blood.
const KANAN = 1 << 16
surface.addEventListener('contextmenu', e => {
  if (e.target instanceof HTMLInputElement || !siap()) return
  e.preventDefault()
  const [x, y] = titik(e).map(v => Math.round(v * 16))
  sisip(EV.down, KANAN, x, y)
  sisip(EV.up, KANAN, x, y)
})

// Dropped files. Blood hears of the drop at once, and gets the file when it is ready.
let tiket = 0
window.addEventListener('dragover', e => {
  e.preventDefault()
  e.dataTransfer.dropEffect = surface.contains(e.target) ? 'copy' : 'none'
})
window.addEventListener('drop', e => {
  e.preventDefault()
  if (!surface.contains(e.target) || !siap()) return
  const [x, y] = titik(e)
  for (const file of e.dataTransfer.files) terima(file, x, y)
})

async function terima(file, x, y) {
  if (/\.json$/i.test(file.name)) return bukaProyek(await file.text())
  const ticket = ++tiket
  ukurHuruf(file.name)
  kirim({ kind: 'dropped', ticket, name: file.name, x, y })
  try {
    kirim({ kind: 'opened', ticket, media: await buka(file) })
  } catch (err) {
    kirim({ kind: 'failed', ticket, why: err.message })
  }
}

function bukaProyek(text) {
  ukurHuruf(text)
  // One more track needs a taller window. Blood checks the file; this only looks at the count.
  let trek = 0
  try { trek = JSON.parse(text).tracks.length } catch {}
  if (trek >= 1 && trek <= 4) surface.style.height = `${378 + 64 * trek}px`
  return kirim({ kind: 'project', text })
}

/** A project with `n` clips on three tracks, for the stress test. */
function muatBanyak(n = 3000) {
  const per = Math.ceil(n / 3)
  const trek = (name, type) => ({
    name,
    clips: Array.from({ length: per }, (_, i) => ({
      name: `${name} ${i + 1}`, type, start: i * 1600, length: 1500, trim: i % 5 * 500, source: 6500, media: type === 'video' ? i % 4 + 1 : 0,
    })),
  })
  return bukaProyek(JSON.stringify({ version: 1, tracks: [trek('Video', 'video'), trek('Titles', 'title'), trek('Audio', 'audio')] }))
}

// For the console and uji-browser.mjs. `tulisan` is every text on the screen, with its box.
let runs = []
padaGambar(g => { runs = g.runs })
window.tampilan = { kirim, laporan, info, ambil, semuaMedia, bukaProyek, muatBanyak, tulisan: () => runs }
bangunkan()
