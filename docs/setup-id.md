[Read in English](setup.md) · [Kembali ke README](../README.md)

# Memasang, memperbarui, dan mengatur

## Windows: satu baris atau klik dua kali

Buka **PowerShell** (cari di menu Start), tempel baris ini, lalu tekan Enter:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
```

Atau unduh [install-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/install-bopcut.cmd) lalu klik dua kali. Windows menampilkan "Windows protected your PC" untuk skrip hasil unduhan: pilih **More info**, lalu **Run anyway**.

Dengan cara mana pun, pemasang ini:
- mengunduh Git, Bun, dan Node.js miliknya sendiri kalau komputermu belum punya (Node.js juga kalau versinya di bawah 20.9), ditambah ffmpeg dan yt-dlp yang hanya dipakai sebagian fitur. Tidak ada yang dipasang ke Windows, dan tidak ada izin administrator yang diminta.
- mengunduh bopcut ke folder `bopcut` di folder penggunamu.
- menaruh shortcut **bopcut** di desktop dan di menu Start.
- menjalankan bopcut dan membukanya di browser.

Semuanya unduhan sekitar 300 MB, sudah termasuk editornya, dan memakan sekitar 400 MB ruang disk. Sebelum mulai ia memeriksa ruang kosong (paling banyak sekitar 1,3 GB selama bekerja), mencocokkan setiap alat yang diunduh dengan checksum dari pembuatnya, dan berhenti dengan pesan kalau koneksi macet semenit, bukan menggantung. Jangan klik di dalam jendelanya selama ia bekerja: di Windows 10, klik menjedanya sampai kamu menekan Enter. Setelah itu cukup klik dua kali shortcut **bopcut**. bopcut terbuka di browser dan memperbarui dirinya sendiri setiap dijalankan.

### Ikon di dekat jam

Selama bopcut jalan, ikonnya ada di kanan bawah, di dekat jam. Windows 11 sering menaruh ikon baru di balik panah **^**; seret keluar supaya selalu kelihatan (di pengaturan Windows namanya Windows PowerShell).
- **Klik** untuk membuka bopcut lagi di browser. Klik dua kali shortcut-nya juga bisa.
- **Klik kanan** untuk **Buka bopcut**, **Lihat log**, dan **Hentikan bopcut**.
- Menutup tab browser tidak menghentikan bopcut, jadi AI bisa terus bekerja. Keluar dari akun Windows atau mematikan komputer menghentikannya.
- Ada notifikasi kalau bopcut butuh waktu lebih lama untuk mulai, dan kalau gagal: klik untuk melihat sebabnya.

Ikonnya adalah skrip pendek yang bisa kamu baca, [`tray.ps1`](../script/tray.ps1). Kalau komputermu tidak mengizinkan skrip seperti itu, bopcut membuka jendela: biarkan terbuka selama mengedit, dan tutup untuk berhenti. Mau jendela itu untuk melihat apa kata bopcut? Jalankan `script\bopcut.cmd --console`.

Peluncuran pertama berhenti dengan error, misalnya "Editor build failed"? Jalankan pemasangnya sekali lagi: ia mengambil versi terbaru yang sudah jadi, dan pengaturanmu dipertahankan.

Proyekmu disimpan di `bopcut\workspace`.

Untuk mencopot bopcut, buka **Settings > Apps** di Windows, cari bopcut, lalu pilih **Uninstall**. Ini jalan tanpa internet. Atau tempel baris ini di PowerShell, atau unduh [uninstall-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/uninstall-bopcut.cmd) lalu klik dua kali:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
```

Pencopot ini:
- menghentikan bopcut yang masih berjalan, beserta ikonnya;
- menghapus folder `bopcut`, alat hasil unduhan di `%LOCALAPPDATA%\bopcut`, shortcut-nya, barisnya di Settings > Apps, berkas sementaranya, dan cache unduhan Bun kalau Bun diunduh oleh bopcut;
- menunjukkan dulu apa saja yang akan dihapus dan dihentikan, berapa besarnya dan berapa proyekmu, lalu menunggu jawabanmu. Proyekmu disimpan kecuali kamu memilih ikut dihapus: dipindah ke `Documents\bopcut-workspace` (ke folder penggunamu kalau Documents disalin OneDrive ke awan, atau ke sebelah folder `bopcut` kalau Documents ada di drive lain).

Data bopcut di browser (alamat `127.0.0.1:3000`) tidak ikut terhapus. Hapus sendiri dari pengaturan situs di browser.

## Cara manual (Windows, macOS, Linux)

Yang dibutuhkan:
- [Bun](https://bun.sh).
- `ffmpeg` di PATH (opsional): untuk mengubah GIF menjadi video, membuka foto HEIC (versi 7.1 ke atas), dan membuat geser playhead lebih mulus.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) (opsional): untuk mengambil potongan video dan lagu dari link. [Pengaturannya](agent/media.md#media-from-links-sections-not-whole-videos) ada di panduan agen.

Tidak perlu akun, database, atau Docker.

Langkahnya:

1. Ambil kodenya dengan `git clone https://github.com/bohanyt/bopcut`, lalu masuk ke foldernya.
2. Salin `apps/web/.env.example` menjadi `apps/web/.env.local`.
3. Jalankan `bun --no-env-file script/start-local.mjs`. Di Windows bisa juga `script\start-local.cmd`.
4. Buka `http://127.0.0.1:3000`.

Peluncuran pertama lebih lama, karena dependensi dipasang dan editor dibangun dulu.

## Pembaruan otomatis

Peluncur (`start-local`) memperbarui editor sendiri:
- Saat dijalankan, peluncur memeriksa versi baru di `origin/main`. Ini hanya terjadi kalau port editor kosong dan checkout bersih.
- **Salinan yang mengunduh editornya** langsung membuka versi yang sudah ada. Versi baru diunduh selagi kamu mengedit, dan dipakai saat bopcut dijalankan lagi. Dengan `--update-now`, bopcut menunggu versi terbaru dulu.
- **Salinan yang membangun editornya sendiri** membangun versi baru dulu, baru membukanya.
- Versi baru dijalankan dulu, baru checkout diperbarui. Kalau tidak mau jalan, bopcut memakai versi saat ini, dan baru mencoba lagi dengan versi yang lebih baru.
- **Kembali setelah pembaruan yang bermasalah** dengan `--previous`. Ini membuka versi sebelum pembaruan terakhir, dengan semua proyekmu, dan bopcut tetap memakainya sampai ada versi yang lebih baru lagi. Pemasang Windows menambahkan shortcut untuk ini di Start menu: **bopcut (previous version)**. Proyek yang sudah disimpan dengan cara lebih baru bisa dibuka lagi setelah pembaruan berikutnya. `--update-now` memakai versi terbaru lagi.
- Salinan dari pemasang Windows mengunduh editor yang sudah jadi (sekitar 35 MB). Setiap versi `main` yang lolos pemeriksaan [diterbitkan](https://github.com/bohanyt/bopcut/releases/tag/editor-builds) untuk Windows, macOS (Apple silicon), dan Linux. Di salinan yang kamu buat sendiri, `git config bopcut.prebuilt true` menyalakannya dan `false` mematikannya. Salinan yang punya perubahan sendiri, atau nilai sendiri di `.env.local` untuk nama `NEXT_PUBLIC_` yang ada di `.env.example`, tetap membangun editornya sendiri, dan menyebutkannya saat dibuka.
- Matikan dengan `--no-update` atau `BOPENCUT_AUTO_UPDATE=0`.
- Server editor jalan dengan Node 20.9 atau lebih baru kalau ada di PATH, karena di Windows Bun tidak bisa memuat halamannya. Tanpa Node, atau kalau server gagal jalan dengan Node, Bun yang menjalankannya. `BOPENCUT_SERVER_RUNTIME=bun` tetap memakai Bun; isi di environment shell, bukan di file `.env`.
- Pilih port lain dengan `--port=3100`.
- Tambahkan `--open` supaya editor langsung terbuka di browser begitu jalan. Di Windows, `--tray` melakukan hal yang sama tanpa jendela: ada ikon di dekat jam, dan pesannya ditulis ke `.git\bopencut-local\bopcut.log`. Itulah yang dilakukan `script\bopcut.cmd` dan shortcut-nya; `--console` tetap memakai jendela.
- Peluncur menjalankan satu editor per checkout, dan menyimpan build saat ini serta build sebelumnya yang berhasil dijalankan.
- Salinan yang membangun editornya sendiri butuh sekitar 1,7 GB di `.git/bopencut-local` (sekitar 1,4 GB dependensi dan 110 MB build), dan beberapa menit untuk peluncuran pertama. Begitu salinan itu beralih mengunduh editornya, dependensi tadi dihapus sendiri, semenit setelah editor terbuka.
- Hasil pembaruan dicatat di `.bopencut-updates.jsonl` di samping folder data.
- Kalau pembaruan menyimpan proyek dengan cara yang lebih baru, peluncur memberi tahu sekali: perbarui juga bopcut di komputermu yang lain sebelum membuka proyek itu di sana.

Untuk mengembangkan bopcut tanpa pembaruan otomatis:

```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```

## Di mana data disimpan

| Apa | Lokasi default | Ganti dengan (`apps/web/.env.local`) |
|---|---|---|
| Proyek dan media | `<repo>/workspace/projects/` | `BOPENCUT_DATA` |
| Pilihan dari tab Akun di halaman utama | `<repo>/workspace/accounts.json` | `BOPENCUT_DATA` |
| Proyek yang diarsip (disembunyikan dari daftar; file-nya tetap) | `<repo>/workspace/archived-projects.json` | `BOPENCUT_DATA` |
| Folder kerja agen (sync, draf, frame, log editan) | `<repo>/workspace/` | `AGENT_WORKSPACE` |
| Akar aset yang boleh dibaca agen | = `AGENT_WORKSPACE` | `AGENT_FILES_ROOT` |

- `BOPENCUT_DATA` menunjuk ke folder induk `projects/`.
- `workspace/` tidak masuk Git. Kalau memakai folder lain, pastikan folder itu juga tidak dikomit.
- Ruang disk dibatasi untuk file yang bisa dibuat ulang oleh bopcut. Salinan ringan untuk menggeser playhead mendapat 8 GB (`BOPENCUT_PROXY_LIMIT_BYTES`). Gambar untuk agen mendapat 2 GB (`BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES`): tangkapan frame, gambar rentang dan gambar review. File paling lama dihapus duluan, dan salinan yang dipakai proyek yang sedang dibuka paling akhir. Proyek, media dan hasil export tidak pernah dihapus.
- Proyek lama yang masih tersimpan di browser, beserta medianya, disalin otomatis ke folder saat halaman utama memuat daftar proyek. Aslinya tidak dihapus.

## Layanan opsional

- **Timing per kata untuk rekaman suara.** Kalau ada key layanan speech-to-text (milik Groq, OpenRouter, atau Google; tempel di tab Persiapan di halaman awal, atau `GROQ_API_KEY` di server), tiap take yang direkam mendapat timing per kata di latar belakang. Tepi klip lalu menempel ke tepi kata, dan potongan di tengah kata diberi peringatan. Audio take dikirim ke layanan itu; key tetap di server. Nama, istilah game dan slang ditulis sekali di **Glosarium** panel Captions (`bu di -> Budi`), lalu dipakai sebagai petunjuk ejaan dan untuk membetulkan kata yang salah dengar di kata dan caption baru. Tanda `*` di depan (`*gokil`) membuat kata itu disorot di caption yang dibuat atau diimpor di sini. **Betulkan caption di timeline** menerapkan perbaikan dan kata yang disorot ke teks yang sudah ada sekaligus (satu Undo). Dengan key itu, **Buat caption** di panel Captions memakai layanan yang sama (bisa bahasa Indonesia), dan tiap kata caption memakai waktunya sendiri. Kalau semua klip yang terdengar sudah punya kata, caption dibuat dari kata itu tanpa transkripsi ulang. Tanpa key pun, rekaman dari panel **Naskah** langsung dapat caption dari teks naskahnya, dengan waktu tiap kata yang ditebak dari suaranya. [Detail](agent/audio.md#words-for-recorded-takes)
- **Narasi dari teks.** Tempel key Google atau OpenRouter di tab Persiapan (key yang sama dengan untuk caption; Google punya yang gratis). Lalu ketik di tab **Narasi** panel suara, pilih suaranya dan tulis gaya bicaranya, atau klik kanan teks di timeline dan pilih **Bacakan**. Bisa bahasa Indonesia, dan tiap suara sudah punya timing per kata. Teksnya dikirim ke layanan itu; dengan key gratis, Google boleh memakainya untuk memperbaiki produknya. Kalau mau memakai alat suaramu sendiri, arahkan `BOPENCUT_TTS` ke perintahnya. [Detail](agent/cli.md#agent-cli)
- **Ganti suara, editannya ikut.** Edit dulu dengan suara sementara, lalu rekam suara aslinya belakangan. Klik kanan rekaman barumu di timeline dan pilih **Suara > Jadikan suara baru**, atau minta agenmu. Rekaman itu menempati tempat suara lama, dan klip, keyframe, caption, sound effect, dan catatan pindah ke kata yang sama di suara baru, dalam satu Undo. Bagian yang diucapkan beda muncul di atas timeline, supaya kamu cukup mengecek bagian itu. Kedua suara perlu timing per kata; take yang dibaca dari panel **Naskah** tidak butuh layanan speech-to-text, karena kata-katanya sudah ada di naskah. Begitu semua barisnya direkam, editor menawarkannya sendiri: **Ikuti rekaman**. [Detail](agent/audio.md#a-new-voice-for-a-finished-edit)
- **Pisahkan suara dari musik atau game.** Tanpa memasang apa pun ini sudah jalan kalau rekamannya punya caption, tapi sebagian musik masih terdengar di bawah suaranya. Untuk hasil yang lebih bersih, arahkan `BOPENCUT_SEPARATE` ke alat pemisah suara yang kamu pasang sendiri. Sebuah rekaman, atau sebagian rentangnya, dipisah jadi file suara dan file latar yang pas sejajar dengan aslinya. Di editor, klik kanan klip lalu **AI > Pisahkan suara**: kedua bagian masuk Media dan track baru di bawah klip, klipnya dibisukan, dan satu Undo membatalkannya. Tidak ada model bawaan. [Detail](agent/audio.md#voice-isolation)
- **Kurangi noise.** Klik kanan klip lalu **Suara > Kurangi noise**: FFmpeg membuang desis dan dengung yang tetap, tanpa perlu memasang apa pun. Arahkan `BOPENCUT_DENOISE_AI` ke model suara yang kamu pasang sendiri, misalnya DeepFilterNet, maka **AI (suara)** juga membuang noise yang berubah-ubah, seperti klik keyboard atau suara lalu lintas. [Detail](agent/audio.md#noise-reduction)
- **Potong orang dari latarnya.** Arahkan `BOPENCUT_CUTOUT` ke alat pemotong latar (matting) yang kamu pasang sendiri. Sebuah video, atau sebagian rentangnya, jadi WebM berlatar transparan yang pas sejajar dengan aslinya, dan gambar jadi PNG transparan. Taruh di track atas klip asli, dan teks di antara keduanya tampil di belakang orangnya. Di editor, klik kanan klip video atau gambar lalu **AI > Potong subjek**: potongannya masuk Media dan track baru tepat di atas klip, dan satu Undo membatalkannya. Tidak ada model bawaan. [Detail](agent/visuals.md#subject-cutout)
- **Perbesar resolusi.** Arahkan `BOPENCUT_UPSCALE` ke alat upscale yang kamu pasang sendiri. Video beresolusi rendah, sebagian rentangnya, atau gambar jadi 2 atau 4 kali lebih besar, sehingga rekaman lama, meme, atau screenshot tetap tajam di ekspor 1080p atau 4K. Di editor, klik kanan klip video atau gambar lalu **AI > Perbesar resolusi**: klipnya memutar file baru dengan timing, transform, dan keyframe yang sama, dan satu Undo mengembalikan yang asli. Tidak ada model bawaan. [Detail](agent/visuals.md#upscaling)
- **Hapus logo, timestamp, atau orang lewat.** FFmpeg menghapus area persegi (logo, timestamp, atau tanda saluran di rekamanmu sendiri) dari video, sebagian rentangnya, atau gambar. Area itu bisa diisi dari piksel di sekitarnya (delogo), di-blur, atau dibuat kotak-kotak (pixelate). Yang bergerak, misalnya logo yang bergeser, wajah, atau pelat nomor, diikuti. Orang yang lewat di depan kamera yang diam diganti dengan latar di belakangnya, yang dibaca dari saat lain di rekaman yang sama. Tidak perlu memasang apa pun. Di editor, klik kanan klipnya lalu **Gambar > Hapus logo, teks, atau orang lewat…** dan seret kotak di atasnya; hasilnya langsung kelihatan di situ. Agen memakai perintah `remove-area` atau MCP. [Detail](agent/visuals.md#removing-a-logo-or-timestamp)
- **Model 3D dari gambar.** Arahkan `BOPENCUT_IMAGE_TO_3D` ke alat gambar-ke-3D yang kamu pasang sendiri. Satu gambar (karakter, properti, logo) atau satu frame video jadi model GLB yang dicek seperti model yang diimpor. Di editor, klik kanan klip gambar lalu **AI > Buat model 3D**: klipnya jadi klip 3D di tempat dan waktu yang sama, siap diputar dan diberi keyframe, dan satu Undo mengembalikan gambarnya. Tidak ada model bawaan. [Detail](agent/models.md#3d-models-from-a-picture)
- **Pasang tulang di model 3D.** Arahkan `BOPENCUT_AUTO_RIG` ke alat rigging otomatis yang kamu pasang sendiri, misalnya UniRig. Model 3D tanpa tulang (karakter dari gambar, hasil scan) jadi model bertulang. Di editor, klik kanan klip 3D lalu **AI > Pasang tulang**: lengan, kaki, dan kepalanya bisa kamu atur posenya dan beri keyframe, dan satu Undo mengembalikan model sebelumnya. Tidak ada model bawaan. [Detail](agent/models.md#a-skeleton-for-a-3d-model)
- **Buka di Blender.** Kalau Blender ada di komputer yang sama, klik kanan klip 3D lalu **File > Buka di Blender**. Ubah modelnya di sana, tekan Ctrl+S, dan klipnya langsung memakai model yang baru dengan posisi, waktu, dan keyframe yang sama. Satu Undo mengembalikannya. [Detail](agent/models.md#editing-a-model-in-blender)
- **Kirim adegan dari Blender.** Pasang add-on [`send_to_bopcut.py`](../blender/send_to_bopcut.py) di Blender, buka proyek di bopcut, lalu tekan **Send to bopcut**. Semuanya datang sebagai satu adegan 3D di playhead: tiap objek klip sendiri, dengan kamera Blender dan gerakannya. [Detail](agent/models.md#sending-a-scene-from-blender)
- **Agen yang bekerja di folder.** Buka folder bopcut di agenmu dan minta agen itu membaca `AGENTS.md`. Perintahnya juga jalan di salinan dari pemasang Windows, tanpa memasang apa pun lagi. [Detail](../AGENT.md#running)
- **Aplikasi MCP.** Server editor menjawab MCP di `/api/mcp` untuk aplikasi di komputer yang sama. [Detail](agent/mcp.md#mcp-server)
- **Geser playhead lebih mulus.** Di menu aplikasi editor (⚙, kanan atas) ada **Penggeseran playhead mulus (salinan ringan)**: FFmpeg menyiapkan salinan lokal 540p untuk menggeser playhead; video transparan mendapat salinan yang tetap transparan kalau **Izinkan pengodean perangkat lunak** menyala. Pratinjau saat dijeda, pemutaran, dan export tetap memakai media asli. Kalau berhenti, tombol **Coba lagi** muncul tepat di bawahnya. Tembolok salinan bisa dihapus dari menu yang sama (*Pengode dan salinan*).

## Nama lama

Dulu namanya **bopencut**. Nama setting `BOPENCUT_*` dan beberapa nama folder internal masih memakai nama itu, dan alamat repositori lama tetap diteruskan ke sini.
