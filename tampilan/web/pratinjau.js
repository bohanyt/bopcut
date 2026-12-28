// The video preview: a plain HTML box on the place `View.surface` got in the Blood layout. It shows
// the video or the made-up picture under the playhead, and is the clock while playing.
import { kirim, padaGambar } from './jembatan.js'
import { ambil } from './berkas.js'

const SLOT = 1
/** A playing video may run this far off the timeline before it is put back. */
const BOLEH_MELESET = 0.25

export function pasangPratinjau(surface) {
  const kotak = document.createElement('div')
  kotak.id = 'pratinjau'
  kotak.style.cssText = 'position:absolute;overflow:hidden;background:#000;pointer-events:none;display:none'
  // The host gives every canvas inside the surface the size of the window. It can't see into a shadow root.
  const dalam = kotak.attachShadow({ mode: 'open' })
  const kanvas = document.createElement('canvas')
  const pas = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;'
  kanvas.style.cssText = pas
  dalam.append(kanvas)
  // Above the timeline's own canvases, below its menus.
  document.getElementById('labels').after(kotak)

  let sekarang = null, tampil = '', jam = 0, dasar = null, tempat = '', ukuran = [0, 0]

  function letakkan(slot) {
    if (!slot?.visible) { kotak.style.display = 'none'; tempat = ''; return }
    const [x, y, w, h] = slot.rect, [cx, cy, cw, ch] = slot.clip
    ukuran = [w, h]
    const baru = `${slot.rect}/${slot.clip}`
    if (baru === tempat) return
    tempat = baru
    const potong = cw > 0 && ch > 0
      ? `inset(${Math.max(0, cy - y)}px ${Math.max(0, x + w - cx - cw)}px ${Math.max(0, y + h - cy - ch)}px ${Math.max(0, cx - x)}px)` : 'none'
    Object.assign(kotak.style, { display: '', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, clipPath: potong })
  }

  function gantiVideo(video) {
    const lama = dalam.querySelector('video')
    if (lama === video) return
    if (lama) { lama.pause(); lama.remove() }
    if (video) { video.style.cssText = pas; dalam.append(video) }
  }

  function setel(video, detik, main) {
    if (main) {
      if (video.paused) {
        // Without a click on the page first, a browser only plays silently.
        video.play().catch(e => { if (e.name === 'NotAllowedError') { video.muted = true; video.play().catch(() => {}) } })
      }
      if (!video.seeking && Math.abs(video.currentTime - detik) > BOLEH_MELESET) video.currentTime = detik
      return
    }
    if (!video.paused) video.pause()
    // While a jump is under way the next one waits, else dragging fast would never show a picture.
    if (video.seeking) { video.onseeked = () => { video.onseeked = null; tunjukkan(sekarang) }; return }
    if (Math.abs(video.currentTime - detik) > 0.01) video.currentTime = detik
  }

  function tunjukkan(l) {
    const media = l && l.media ? ambil(l.media) : null
    kotak.dataset.media = media ? l.media : 0
    gantiVideo(media?.video ?? null)
    kanvas.style.display = media?.lukis ? '' : 'none'
    if (media?.video) setel(media.video, l.sumber / 1000, l.main)
    if (!media?.lukis) { tampil = ''; return }
    const skala = Math.min(devicePixelRatio || 1, 3)
    // From Blood, not from the page: asking the page would make it lay itself out in every frame.
    const w = Math.round(ukuran[0] * skala), h = Math.round(ukuran[1] * skala)
    const baru = `${l.media}/${l.sumber}/${w}/${h}`
    if (baru === tampil || !w || !h) return
    if (kanvas.width !== w || kanvas.height !== h) { kanvas.width = w; kanvas.height = h }
    media.lukis(kanvas.getContext('2d'), w, h, l.sumber)
    tampil = baru
  }

  function detak(kini) {
    jam = 0
    if (!sekarang?.main) return
    // Someone else moved the playhead: go on from there.
    if (!dasar || sekarang.kepala !== dasar.terakhir) dasar = { kini, at: sekarang.kepala, terakhir: sekarang.kepala }
    const at = Math.round(dasar.at + Math.max(0, kini - dasar.kini))
    dasar.terakhir = at
    jam = requestAnimationFrame(detak)
    kirim({ kind: 'playedTo', at, width: surface.clientWidth })
  }

  padaGambar(({ surfaces, laporan }) => {
    sekarang = laporan
    letakkan(surfaces.find(s => s.slotId === SLOT))
    tunjukkan(laporan)
    if (!laporan?.main) dasar = null
    else if (!jam) jam = requestAnimationFrame(detak)
  })
}
