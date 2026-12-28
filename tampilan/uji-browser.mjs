// Checks the built page in headless Chrome:  node uji-browser.mjs [folder, default web]
// Saves pictures in uji-browser/. Ends with 1 when a check failed. Everything it uses is made here.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const sini = path.dirname(fileURLToPath(import.meta.url))
const akar = path.resolve(process.argv[2] ?? path.join(sini, 'web'))
const hasil = path.join(sini, 'uji-browser')
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core')

if (!fs.existsSync(path.join(akar, 'tampilan.wasm'))) { console.log(`no tampilan.wasm in ${akar}`); process.exit(1) }
fs.mkdirSync(hasil, { recursive: true })
const JENIS = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.wgsl': 'text/plain' }
const server = http.createServer((q, r) => {
  const f = path.join(akar, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]))
  if (!f.startsWith(akar) || !fs.existsSync(f)) { if (!q.url.includes('favicon')) console.log('404', q.url); r.writeHead(404).end(); return }
  r.writeHead(200, { 'content-type': JENIS[path.extname(f)] ?? 'application/octet-stream' })
  fs.createReadStream(f).pipe(r)
})
await new Promise((ok, gagal) => server.once('error', gagal).listen(3118, '127.0.0.1', ok))

const mulai = Date.now()
let browser, gagal = 0
const batas = setTimeout(() => { console.log('FAIL took more than 90 s'); browser?.close().finally(() => process.exit(1)) }, 90000)
const galat = []

/** One check. It fails on a thrown error or on `false`; a text is shown behind the name. */
async function uji(nama, fn) {
  let ok = true, kata = ''
  try { const r = await fn(); if (r === false) ok = false; else if (typeof r === 'string') kata = r } catch (e) { ok = false; kata = String(e.message ?? e).split('\n')[0] }
  if (!ok) gagal++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${nama}${kata ? `  (${kata})` : ''}`)
}
const harus = (a, b, apa) => { if (a !== b) throw Error(`${apa}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`) }

try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required'] })
  const p = await browser.newPage({ viewport: { width: 1100, height: 720 } })
  const mata = await browser.newPage()
  // Without a graphics card (a build machine): the toolkit then draws with Canvas 2D.
  if (process.env.NO_GPU) await p.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }))
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') { console.log('console', m.type(), m.text().slice(0, 200)); if (m.type() === 'error' && !m.text().includes('404')) galat.push(m.text()) } })
  p.on('pageerror', e => { galat.push(String(e)); console.log('pageerror', String(e).slice(0, 300)) })
  await p.bringToFront()

  // Tools ---------------------------------------------------------------------------------------
  const jeda = (ms = 150) => p.waitForTimeout(ms)
  const lap = () => p.evaluate(() => tampilan.laporan())
  const tunggu = (fn, arg, apa, ms = 8000) => p.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw Error(`waited too long for ${apa}`) })
  const tombol = async (nama, di = '#surface') => {
    const b = await p.evaluate(([n, di]) => {
      const el = [...document.querySelectorAll(`${di} button`)].find(b => b.ariaLabel === n)
      return el && !el.disabled ? el.getBoundingClientRect().toJSON() : null
    }, [nama, di])
    if (!b) throw Error(`no button "${nama}"`)
    return b
  }
  const tekan = async (nama, di) => { const b = await tombol(nama, di); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await jeda() }
  const teks = () => p.evaluate(() => tampilan.tulisan().map(r => r.text))
  /** Takes a picture and answers a function that reads its pixels. */
  const foto = async nama => {
    const png = await p.screenshot({ path: path.join(hasil, `${nama}.png`) })
    await mata.evaluate(async isi => {
      const b = await createImageBitmap(await (await fetch(`data:image/png;base64,${isi}`)).blob())
      const c = new OffscreenCanvas(b.width, b.height).getContext('2d')
      c.drawImage(b, 0, 0)
      window.foto = c.getImageData(0, 0, b.width, b.height)
    }, png.toString('base64'))
    return (x, y) => mata.evaluate(([x, y]) => [...foto.data.slice((y * foto.width + x) * 4, (y * foto.width + x) * 4 + 3)], [Math.round(x), Math.round(y)])
  }
  const mirip = (a, b, apa, beda = 8) => { if (a.some((v, i) => Math.abs(v - b[i]) > beda)) throw Error(`${apa}: rgb ${a}, expected ${b}`) }

  // The layout in layar.blood: 72 points of names, 282 above the tracks, clips 4 below a track's top.
  const SAMPING = 72, ATAS = 310, FILM = 28
  const ZOOM = [10, 20, 40, 80, 160, 320]
  let zoom = 2
  const xDari = (ms, gulir) => SAMPING + (ms - gulir) * ZOOM[zoom] / 1000
  /** The colour the film strip of `klip` must have at `x`, from the small picture that belongs there. */
  const warnaFilm = async (klip, x) => {
    const { gulir } = await lap(), k = Math.floor((x - xDari(klip.at, gulir)) / 64)
    const ms = klip.offset + Math.round((k + 0.5) * 64 * 1000 / ZOOM[zoom])
    return p.evaluate(([id, ms]) => {
      const m = tampilan.ambil(id), i = Math.min(m.info.count - 1, Math.floor(ms * m.info.count / m.info.len))
      return [...m.gambar[i].getContext('2d').getImageData(4, 14, 1, 1).data.slice(0, 3)]
    }, [klip.media, ms])
  }
  const warnaPutar = () => p.evaluate(() => {
    const l = tampilan.laporan(), c = document.createElement('canvas')
    c.width = 160; c.height = 90
    tampilan.ambil(l.media).lukis(c.getContext('2d'), 160, 90, l.sumber)
    return [...c.getContext('2d').getImageData(4, 4, 1, 1).data.slice(0, 3)]
  })
  const LANTAI = [0x1b, 0x1d, 0x22], KLIP2 = { at: 3000, offset: 2000, media: 2 }
  const jatuhkan = (x, y, isi) => p.evaluate(async ([x, y, isi]) => {
    const dt = new DataTransfer()
    dt.items.add(isi.rekaman ? window.rekaman : new File([isi.data], isi.nama, { type: isi.jenis }))
    const s = document.getElementById('surface')
    for (const nama of ['dragover', 'drop']) s.dispatchEvent(new DragEvent(nama, { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }))
  }, [x, y, isi])
  /** Texts that are really wider than the box they are drawn in. */
  const kelebaran = () => p.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d')
    return tampilan.tulisan().filter(r => {
      c.font = `${r.weight} ${r.size}px ${r.face === 4 || r.face === 6 ? 'ui-monospace,SFMono-Regular,Menlo,monospace' : 'system-ui,sans-serif'}`
      return c.measureText(r.text).width > r.w + 0.5
    }).map(r => `${r.text} (${c.measureText(r.text).width.toFixed(1)} in ${r.w})`)
  })
  const semuaMuat = async () => { const x = await kelebaran(); if (x.length) throw Error(x.slice(0, 4).join(', ')); return `${(await teks()).length} texts` }

  // Start ---------------------------------------------------------------------------------------
  await p.goto('http://127.0.0.1:3118/')
  await p.waitForFunction(() => window.tampilan?.semuaMedia().length === 4 && tampilan.info.gambar > 0, null, { timeout: 20000 }).catch(() => {})
  await jeda(400)
  await uji('the page starts', async () => {
    const [status, error] = await p.evaluate(() => ['status', 'error'].map(i => document.getElementById(i).textContent))
    if (error) throw Error(error)
    harus((await lap())?.klip, 10, 'clips')
    return status
  })

  // 1. Pictures ---------------------------------------------------------------------------------
  let titik = await foto('1-awal')
  await uji('film strips are drawn, none missing', async () => {
    const i = await p.evaluate(() => ({ ...tampilan.info }))
    if (!i.gambar || i.hilang) throw Error(JSON.stringify(i))
    return `${i.gambar} pictures in ${i.lapis} layer`
  })
  await uji('a clip shows the pictures of its own file', async () => {
    for (const x of [200, 262, 330]) mirip(await titik(x, ATAS + FILM), await warnaFilm(KLIP2, x), `pixel ${x}`)
  })
  await uji('pictures stop at the edge of the clip', async () => {
    mirip(await titik(355, ATAS + FILM), await warnaFilm(KLIP2, 355), 'inside')
    mirip(await titik(366, ATAS + FILM), LANTAI, 'outside')
  })
  await uji('the playhead lies over the pictures', async () => {
    await p.mouse.click(280, ATAS - 14)
    await jeda()
    const lihat = await foto('1-playhead')
    mirip(await lihat(281, ATAS + FILM), [0xff, 0x4d, 0x5e], 'playhead', 40)
    mirip(await lihat(290, ATAS + FILM), await warnaFilm(KLIP2, 290), 'beside it')
  })
  await uji('pictures scroll with the clip', async () => {
    await p.mouse.move(600, ATAS + FILM)
    await p.mouse.wheel(0, 200)
    await jeda(250)
    harus((await lap()).gulir, 5000, 'scroll')
    titik = await foto('1-gulir')
    for (const x of [90, 140]) mirip(await titik(x, ATAS + FILM), await warnaFilm(KLIP2, x), `pixel ${x}`)
  })
  await uji('pictures zoom with the clip', async () => {
    await tekan('Zoom in')
    zoom = 3
    const l = await lap()
    titik = await foto('1-zoom')
    const x = Math.max(xDari(KLIP2.at, l.gulir), SAMPING) + 90
    mirip(await titik(x, ATAS + FILM), await warnaFilm(KLIP2, x), `pixel ${x}`)
    await tekan('Zoom out')
    zoom = 2
    await p.mouse.move(600, ATAS + FILM)
    await p.mouse.wheel(0, -20000)
    await jeda(250)
    harus((await lap()).gulir, 0, 'scroll')
  })

  // 2. Preview ----------------------------------------------------------------------------------
  const kotak = () => p.evaluate(() => { const r = document.getElementById('pratinjau').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => Math.round(v)) })
  await uji('the preview sits where Blood puts it, also after a resize', async () => {
    harus(String(await kotak()), '340,0,420,236', 'box')
    await p.setViewportSize({ width: 900, height: 720 })
    await jeda(300)
    harus(String(await kotak()), '240,0,420,236', 'box at 900')
    await p.setViewportSize({ width: 1100, height: 720 })
    await jeda(300)
  })
  await uji('the preview follows the playhead while it is dragged', async () => {
    await p.mouse.move(SAMPING + 160, ATAS - 14)
    await p.mouse.down()
    await jeda()
    let l = await lap()
    harus(`${l.media} ${l.sumber}`, '2 3000', 'file and time')
    const satu = await (await foto('2-putar-a'))(350, 10)
    mirip(satu, await warnaPutar(), 'first picture')
    await p.mouse.move(SAMPING + 280, ATAS - 14, { steps: 4 })
    await jeda()
    l = await lap()
    harus(`${l.media} ${l.sumber}`, '2 6000', 'file and time')
    const dua = await (await foto('2-putar-b'))(350, 10)
    mirip(dua, await warnaPutar(), 'second picture')
    if (String(satu) === String(dua)) throw Error('the picture did not change')
    await p.mouse.move(SAMPING + 304, ATAS - 14)
    await jeda()
    mirip(await (await foto('2-celah'))(350, 10), [0, 0, 0], 'gap')
    await p.mouse.up()
  })
  await uji('Space plays and pauses', async () => {
    await p.mouse.click(SAMPING + 140, ATAS - 14)
    await jeda()
    const awal = (await lap()).kepala, t0 = Date.now()
    await p.keyboard.press('Space')
    await jeda(800)
    const jalan = await lap(), lama = Date.now() - t0
    await p.keyboard.press('Space')
    await jeda()
    const berhenti = await lap()
    await jeda(250)
    harus(jalan.main, true, 'playing')
    harus(berhenti.main, false, 'playing after the second Space')
    harus((await lap()).kepala, berhenti.kepala, 'playhead after pausing')
    const maju = jalan.kepala - awal
    if (maju < lama * 0.6 || maju > lama * 1.2) throw Error(`moved ${maju} ms in ${lama} ms`)
    return `${maju} ms in ${lama} ms`
  })

  // 3. Menu and dropped files -------------------------------------------------------------------
  await uji('right-click opens our own menu, and Escape closes it', async () => {
    await p.evaluate(() => window.addEventListener('contextmenu', e => { window.dicegah = e.defaultPrevented }))
    await p.mouse.click(230, ATAS + FILM, { button: 'right' })
    await jeda()
    harus(await p.evaluate(() => window.dicegah), true, 'browser menu held back')
    await tombol('Rename', '#access-overlay')
    const warna = await (await foto('3-menu'))(320, ATAS + FILM + 2)
    mirip(warna, [0x2a, 0x2d, 0x34], 'menu', 20)
    await p.keyboard.press('Escape')
    await jeda()
    harus(await p.evaluate(() => document.querySelectorAll('#access-overlay button').length), 0, 'menu rows')
  })
  await uji('every control has a name', async () => {
    const semua = di => p.evaluate(di => [...document.querySelectorAll(`${di} button, ${di} input`)].map(b => b.ariaLabel), di)
    const biasa = await semua('#access')
    await p.mouse.click(230, ATAS + FILM, { button: 'right' })
    await jeda()
    const menu = await semua('#access-overlay')
    await p.keyboard.press('Escape')
    await jeda()
    const kosong = [...biasa, ...menu].filter(n => !n).length
    if (kosong) throw Error(`${kosong} of ${biasa.length + menu.length} have none`)
    harus(String(menu), 'Split,Rename,Delete', 'menu')
  })
  await uji('the menu splits, deletes and renames; Ctrl+Z and Delete work', async () => {
    await p.mouse.click(SAMPING + 160, ATAS - 14)
    const menu = async pilih => { await p.mouse.click(240, ATAS + FILM, { button: 'right' }); await jeda(); await tekan(pilih, '#access-overlay') }
    await menu('Split')
    harus((await lap()).klip, 11, 'clips after Split')
    await p.keyboard.press('Control+z')
    await jeda()
    harus((await lap()).klip, 10, 'clips after Ctrl+Z')
    await p.keyboard.press('Control+Shift+z')
    await jeda()
    harus((await lap()).klip, 11, 'clips after Ctrl+Shift+Z')
    await menu('Delete')
    harus((await lap()).klip, 10, 'clips after Delete')
    await p.keyboard.press('Control+z')
    await jeda()
    await p.mouse.click(260, ATAS + FILM)
    await jeda()
    await p.keyboard.press('Delete')
    await jeda()
    harus((await lap()).klip, 10, 'clips after the Delete key')
    await p.keyboard.press('Control+z')
    await p.keyboard.press('Control+z')
    await jeda()
    harus((await lap()).klip, 10, 'clips after two times undo')
    await menu('Rename')
    harus(await p.evaluate(() => document.activeElement?.tagName), 'INPUT', 'focus')
    await p.keyboard.press('Control+a')
    await p.keyboard.type('Nama baru 你好')
    await jeda(250)
    await tombol('Nama baru 你好, 0:03.0 to 0:07.2')
    await p.keyboard.press('Escape')
  })
  await uji('a video made in the page can be dropped on the timeline', async () => {
    await p.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 320; c.height = 180
      const g = c.getContext('2d'), t0 = performance.now()
      const lukis = () => { g.fillStyle = performance.now() - t0 < 1000 ? '#00a000' : '#0000c0'; g.fillRect(0, 0, 320, 180) }
      lukis()
      const r = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), potong = []
      r.ondataavailable = e => potong.push(e.data)
      const usai = new Promise(ok => { r.onstop = ok })
      r.start()
      const detak = setInterval(lukis, 30)
      await new Promise(ok => setTimeout(ok, 2200))
      r.stop(); clearInterval(detak)
      await usai
      window.rekaman = new File(potong, 'rekaman yang namanya panjang sekali.webm', { type: 'video/webm' })
    })
    await jatuhkan(900, ATAS + FILM, { rekaman: true })
    const langsung = await teks()
    if (!langsung.some(t => t.startsWith('Opening')) && (await lap()).klip === 10) throw Error('nothing says that the file is being opened')
    await tunggu(() => tampilan.laporan().klip === 11, null, 'the new clip')
    await jeda(250)
    const m = await p.evaluate(() => tampilan.semuaMedia().at(-1).info)
    if (m.count < 2 || m.len < 1500 || m.len > 3500) throw Error(JSON.stringify(m))
    if (!(await teks()).some(t => t.startsWith('Opened'))) throw Error('nothing says that the file is open')
    return `${m.len} ms, ${m.count} pictures`
  })
  await uji('the dropped video plays in the preview', async () => {
    const b = await p.evaluate(() => [...document.querySelectorAll('#access button')].find(b => b.ariaLabel?.startsWith('rekaman'))?.getBoundingClientRect().toJSON())
    if (!b) throw Error('no clip with its name')
    await p.mouse.click(b.x + 16, ATAS - 14)
    await tunggu(() => { const v = document.getElementById('pratinjau').shadowRoot.querySelector('video'); return v && !v.seeking && Math.abs(v.currentTime - tampilan.laporan().sumber / 1000) < 0.1 }, null, 'the right moment')
    await jeda(250)
    const lihat = await foto('3-video')
    mirip(await lihat(b.x + 8, ATAS + FILM), [0, 160, 0], 'film strip', 40)
    mirip(await lihat(550, 100), [0, 160, 0], 'preview', 40)
    const waktu = () => p.evaluate(() => document.getElementById('pratinjau').shadowRoot.querySelector('video')?.currentTime ?? -1)
    const awal = await waktu()
    await p.keyboard.press('Space')
    await jeda(700)
    const nanti = await waktu(), l = await lap()
    await p.keyboard.press('Space')
    if (nanti - awal < 0.3) throw Error(`the video went from ${awal} to ${nanti} s`)
    if (Math.abs(nanti - l.sumber / 1000) > 0.35) throw Error(`video at ${nanti} s, timeline at ${l.sumber} ms`)
  })
  await uji('a file that can’t be opened says so', async () => {
    const klip = (await lap()).klip
    await jatuhkan(500, ATAS + FILM, { data: 'hello', nama: 'catatan.txt', jenis: 'text/plain' })
    await tunggu(() => tampilan.tulisan().some(r => r.text.startsWith('Can\'t open')), null, 'the message')
    await jatuhkan(500, ATAS + FILM, { data: 'not a video', nama: 'rusak.webm', jenis: 'video/webm' })
    await tunggu(() => tampilan.tulisan().some(r => r.text.startsWith('Can\'t open rusak')), null, 'the second message')
    harus((await lap()).klip, klip, 'clips')
  })
  await uji('no text is wider than its box', semuaMuat)

  // 4. Projects ---------------------------------------------------------------------------------
  await uji('a dropped project opens, and editing it can be undone', async () => {
    const data = JSON.stringify({ version: 1, tracks: [
      { name: 'Video', clips: [{ name: 'Satu', type: 'video', start: 0, length: 3000, trim: 500, source: 7000, media: 1 }, { name: 'Dua dengan nama yang panjang sekali', type: 'video', start: 4000, length: 2000, media: 3 }] },
      { name: 'Teks', clips: [{ name: '字幕', type: 'title', start: 1000, length: 1500 }] },
    ] })
    await jatuhkan(500, ATAS + FILM, { data, nama: 'coba.json', jenis: 'application/json' })
    await tunggu(() => tampilan.laporan().klip === 3, null, 'three clips')
    await jeda(250)
    harus(await p.evaluate(() => document.getElementById('surface').clientHeight), 506, 'height for two tracks')
    mirip(await (await foto('4-proyek'))(80, ATAS + FILM), await warnaFilm({ at: 0, offset: 500, media: 1 }, 80), 'film strip')
    await p.mouse.click(100, ATAS + FILM)
    await jeda()
    await p.keyboard.press('Delete')
    await jeda()
    harus((await lap()).klip, 2, 'clips after Delete')
    await p.keyboard.press('Control+z')
    await jeda()
    harus((await lap()).klip, 3, 'clips after undo')
    await jatuhkan(500, ATAS + FILM, { data: '{"version":9,"tracks":[]}', nama: 'rusak.json', jenis: 'application/json' })
    await jeda(250)
    harus((await lap()).klip, 3, 'clips after a broken project')
  })
  await uji('a project that changes the height closes an open menu completely', async () => {
    const proyek = trek => p.evaluate(trek => tampilan.bukaProyek(JSON.stringify({
      version: 1, tracks: trek.map((name, i) => ({ name, clips: i ? [] : [{ name: 'Klip', type: 'title', start: 0, length: 3000 }] })),
    })), trek)
    // Shrinking and growing: only shrinking showed the fault described in web/gambar.js.
    for (const [dari, ke, tinggi] of [['ABC', 'AB', 506], ['AB', 'ABCD', 634], ['ABCD', 'A', 442]]) {
      await proyek([...dari])
      await jeda(250)
      await p.mouse.click(100, ATAS + FILM, { button: 'right' })
      await jeda()
      mirip(await (await foto('4-menu'))(250, ATAS + FILM + 2), [0x2a, 0x2d, 0x34], 'menu', 20)
      await proyek([...ke])
      await jeda(250)
      harus(await p.evaluate(() => document.getElementById('surface').clientHeight), tinggi, `height from ${dari} to ${ke}`)
      mirip(await (await foto('4-menu-tutup'))(250, ATAS + FILM + 2), LANTAI, `where the menu was, ${dari} to ${ke}`)
    }
  })
  await uji('3,000 clips open', async () => {
    const ms = await p.evaluate(() => { const t = performance.now(); tampilan.muatBanyak(3000); return performance.now() - t })
    await jeda(400)
    harus((await lap()).klip, 3000, 'clips')
    await p.mouse.click(100, ATAS + FILM)
    await jeda()
    await p.keyboard.press('Delete')
    await jeda()
    harus((await lap()).klip, 2999, 'clips after Delete')
    await p.keyboard.press('Control+z')
    await jeda()
    harus((await lap()).klip, 3000, 'clips after undo')
    return `${ms.toFixed(0)} ms`
  })
  const ukur = async nama => {
    const r = await p.evaluate(async ([x, y]) => {
      const s = document.getElementById('surface'), kerja = [], jarak = []
      let lalu = 0
      for (let i = 0; i < 180; i++) {
        const t = await new Promise(requestAnimationFrame)
        if (i) jarak.push(t - lalu)
        lalu = t
        const a = performance.now()
        s.dispatchEvent(new WheelEvent('wheel', { deltaX: i < 90 ? 37 : -23, clientX: x, clientY: y, bubbles: true, cancelable: true }))
        kerja.push(performance.now() - a)
      }
      const rangkum = a => { a.sort((x, y) => x - y); return [a[a.length >> 1], a[Math.floor(a.length * 0.95)], a.at(-1)].map(v => v.toFixed(1)).join(' / ') }
      return { kerja: rangkum(kerja), jarak: rangkum(jarak), info: { ...tampilan.info }, gulir: tampilan.laporan().gulir }
    }, [600, ATAS + FILM])
    if (!r.gulir) throw Error('it did not scroll')
    if (r.info.hilang || !r.info.gambar) throw Error(JSON.stringify(r.info))
    return `${nama}: work ${r.kerja} ms, between frames ${r.jarak} ms (middle / 95% / worst), ${r.info.gambar} pictures in ${r.info.lapis} layer`
  }
  await uji('scrolling 3,000 clips', () => ukur('normal zoom'))
  await uji('scrolling 3,000 clips, all the way zoomed out', async () => {
    await tekan('Zoom out'); await tekan('Zoom out')
    zoom = 0
    const kata = await ukur('smallest zoom')
    titik = await foto('4-banyak')
    const { gulir } = await lap(), i = Math.ceil(gulir / 1600) + 20, x = Math.floor(xDari(i * 1600, gulir)) + 7
    mirip(await titik(x, ATAS + FILM), await warnaFilm({ at: i * 1600, offset: i % 5 * 500, media: i % 4 + 1 }, x), 'film strip after scrolling')
    return kata
  })
  await uji('still no text wider than its box', semuaMuat)
  await uji('no errors in the page', async () => { if (galat.length) throw Error(galat[0].slice(0, 200)) })
} catch (e) {
  gagal++
  console.log('FAIL the script stopped:', e)
} finally {
  clearTimeout(batas)
  await browser?.close()
  server.close()
}
console.log(`${gagal ? `${gagal} failed` : 'all passed'}, ${((Date.now() - mulai) / 1000).toFixed(0)} s, pictures in ${hasil}`)
process.exit(gagal ? 1 : 0)
