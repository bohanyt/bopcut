// The bridge. js/host.js gets this instead of js/window.js (see the import map in index.html).
// It opens the same window and keeps hold of the wasm exports, so the page can
//   kirim(news)            send a message to the Blood app (`News` in aplikasi/jembatan.blood)
//   laporan()              read `Editor.report`
//   sisip(kind, mods, a, b) add an input event the host does not pass on
//   padaGambar(fn)         be told after every drawn frame
import { openWindow as bukaAsli } from './js/window.js'

let ex = null, pegangan = 0n, buffer = 0, asli = null
let jariTerakhir = 1, hanyaBangun = false
const antrean = [], pendengar = new Set()
const encoder = new TextEncoder()

export async function openWindow(bytes, width, height, reduced) {
  // js/window.js keeps its exports to itself. It calls `instantiate` before its first `await`, so
  // the swap below is over before any other code can run.
  const instantiate = WebAssembly.instantiate
  WebAssembly.instantiate = async (...args) => {
    const { module, instance } = await instantiate.apply(WebAssembly, args)
    ex = instance.exports
    const open_surface = (...a) => (pegangan = ex.open_surface(...a))
    return { module, instance: { exports: { ...ex, open_surface } } }
  }
  let membuka
  try { membuka = bukaAsli(bytes, width, height, reduced) } finally { WebAssembly.instantiate = instantiate }
  asli = await membuka
  buffer = ex.blood_alloc(32, 16) >>> 0
  ukurHuruf(HURUF_AWAL)
  return {
    get dead() { return asli.dead },
    edit: (...a) => asli.edit(...a),
    close() { const w = asli; asli = null; w.close() },
    step(now, kind = 0, mods = 0, a = 0, b = 0) {
      for (const e of antrean.splice(0)) asli.step(now, ...e)
      const frame = hanyaBangun ? asli.step(now) : asli.step(now, kind, mods, a, b)
      hanyaBangun = false
      // After the host has painted: the frame's byte views die with the next call into wasm.
      const { surfaces, runs } = frame
      queueMicrotask(() => {
        if (!asli || asli.dead) return
        ukurHuruf(runs.map(r => r.text).join(''))
        const l = laporan()
        for (const fn of pendengar) fn({ surfaces, runs, laporan: l })
      })
      return frame
    },
  }
}

export const siap = () => !!asli && !asli.dead
export function padaGambar(fn) { pendengar.add(fn) }

/** Sends one `News` and lets the host draw the result. False when Blood did not understand it. */
export function kirim(news) {
  const ok = titip(news)
  bangunkan()
  return ok
}

function titip(news) {
  if (!siap()) return false
  const data = encoder.encode(JSON.stringify(news))
  const ptr = ex.blood_alloc(data.length, 16) >>> 0
  if (!ptr) throw Error('No room in wasm memory')
  new Uint8Array(ex.memory.buffer, ptr, data.length).set(data)
  const ok = ex.tell_surface(pegangan, ptr, data.length) === 1
  ex.blood_free(ptr, data.length)
  return ok
}

export function laporan() {
  if (!siap() || !ex.report_surface(pegangan, buffer, 8)) return null
  const [main, kepala, media, sumber, klip, gulir, panjang, dipilih] = new Uint32Array(ex.memory.buffer, buffer, 8)
  return { main: main === 1, kepala, media, sumber, klip, gulir, panjang, dipilih }
}

export function sisip(kind, mods, a, b) {
  antrean.push([kind, mods, a, b])
  bangunkan()
}

/** The host has no "draw again", but a pointer move makes it take a step. The move itself is thrown away. */
export function bangunkan() {
  const surface = document.getElementById('surface')
  if (!siap() || !surface) return
  hanyaBangun = true
  surface.dispatchEvent(new PointerEvent('pointermove', { isPrimary: true, pointerId: jariTerakhir }))
  hanyaBangun = false
}
// During a drag the host only listens to the pointer that started it.
window.addEventListener('pointerdown', e => { if (e.isPrimary) jariTerakhir = e.pointerId }, true)

// Letter widths ---------------------------------------------------------------------------------

// The faces and sizes layar.blood uses, written as js/render.js writes them.
const SANS = 'system-ui,sans-serif', MONO = 'ui-monospace,SFMono-Regular,Menlo,monospace'
const FONT = [[0, 12, 400, SANS], [0, 13, 400, SANS], [1, 12, 500, SANS], [1, 13, 500, SANS], [6, 13, 400, MONO]]
const HURUF_AWAL = String.fromCodePoint(...Array.from({ length: 95 }, (_, i) => 32 + i), ...Array.from({ length: 96 }, (_, i) => 160 + i)) + '…'
const kenal = new Set()
const tinta = document.createElement('canvas').getContext('2d')

/** Measures the letters in `text` that Blood does not know yet, and tells it. */
export function ukurHuruf(text) {
  const baru = [...new Set(text)].filter(c => !kenal.has(c))
  if (!baru.length) return
  let ok = true
  for (const [face, size, tebal, keluarga] of FONT) {
    tinta.font = `${tebal} ${size}px ${keluarga}`
    ok = titip({ kind: 'letters', face, size, text: baru.join(''), widths: baru.map(c => tinta.measureText(c).width) }) && ok
  }
  for (const c of baru) kenal.add(c)
  if (!ok) console.warn('Blood did not take the letter widths')
  // The first call comes before the host has drawn anything, and needs no redraw.
  if (kenal.size > baru.length) setTimeout(bangunkan)
}
