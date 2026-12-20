[Read in English](README.en.md)

<p align="center"><img src="apps/web/public/open-graph/default.jpg" alt="bopcut" width="600"></p>

# bopcut — satu timeline untuk kamu dan agen AI-mu

**bopcut** adalah editor video di browser, mirip CapCut, yang kamu pakai **bareng agen AI**. Agen menyusun draf videonya, kamu mengedit seperti biasa, lalu agen merapikan bagian yang kamu tunjuk. Semuanya terjadi di satu timeline yang sama.

Gratis, jalan di komputermu sendiri, dan tidak perlu akun.

> bopcut adalah fork dari **OpenCut (classic)** buatan tim [OpenCut](https://github.com/opencut-app/opencut-classic), lisensi MIT (lihat [`LICENSE`](LICENSE)). Editor dasarnya sepenuhnya karya mereka. README asli OpenCut: [`docs/opencut-original-readme.md`](docs/opencut-original-readme.md).

## Cara kerjanya

1. **Kamu kasih bahan.** Link, artikel, dokumen, atau folder footage. Naskah boleh ada, boleh tidak.
2. **Agen menyusun draf.** Agen bertanya dulu video seperti apa yang kamu mau, lalu menaruh suara, footage, caption, dan grafis di timeline.
3. **Kamu mengedit.** Geser, potong, dan tata seperti di editor video biasa.
4. **Agen merapikan.** Tunjuk bagian yang kurang pas, dan agen memperbaiki bagian itu saja.

Dua hal selalu berlaku: setiap perubahan agen bisa di-Undo, dan editanmu tidak ditimpa agen.

## Lihat sendiri

**Gambar langsung dari Google.** Cari dari panel Assets, lalu Google Images terbuka di tab baru. Seret gambarnya dari sana ke timeline. Rekaman ini hanya memperlihatkan tab editor.

<p align="center"><img src="docs/readme/web-image-drop.gif" alt="Gambar yang dicari di Google masuk ke Assets dan timeline" width="760"></p>

**Sound effect tinggal sebut.** Ketik namanya di panel Sounds. Hasilnya datang dari folder-mu sendiri, Myinstants, dan Openverse, dan satu klik menaruhnya di timeline.

<p align="center"><img src="docs/readme/sound-search.gif" alt="Mencari sound effect dengan namanya lalu menaruhnya di timeline" width="760"></p>

**Model 3D.** Model GLB atau glTF duduk di timeline seperti klip biasa dan bergerak dengan keyframe. Di sini agen menambahkannya sebagai satu langkah Undo.

<p align="center"><img src="docs/readme/3d-model.gif" alt="Model 3D yang ditambahkan draf agen, berputar di pratinjau" width="760"></p>

**Ngedit lewat chat.** Sambungkan aplikasi chat lewat MCP, bilang maumu, dan perubahannya masuk ke timeline-mu. Rekaman ini memperlihatkan editor saat aplikasi yang tersambung menambahkan judul, ikon, dan suara.

<p align="center"><img src="docs/readme/mcp-chat.gif" alt="Aplikasi yang tersambung menambahkan judul, ikon, dan suara ke timeline" width="760"></p>

## Yang bisa dilakukan

**Ngedit bareng agen**
- Agen menyusun draf dari bahanmu, dan perubahannya muncul di editor dalam beberapa detik sebagai satu langkah Undo.
- Bagian klip yang sudah kamu edit dipertahankan saat agen menulis ulang. Kalau mau agen mengubahnya lagi, izinkan dari menu klip.
- Kalau agen bekerja saat proyeknya kamu tutup, satu baris memberitahumu begitu kamu membukanya lagi: putar perubahannya, atau lihat satu per satu klipnya.
- **Riwayat versi** di menu proyek: timeline disimpan sebelum setiap draf agen dan saat kamu mengekspor, dan kamu bisa menyimpan versimu sendiri. Memulihkan satu versi adalah satu langkah Undo. Filenya kecil karena media tidak ikut disalin.
- Beri catatan pada rentang waktu, pada satu klip, atau pada kotak yang kamu gambar di pratinjau. Agen membaca, membalas, dan menandainya selesai.
- Kalau agen ragu dengan sebuah suntingan, ia menandainya **Perlu dicek**. Putar dari sedikit sebelumnya, lalu **Terima** atau **Tolak** di daftar catatan. Selama belum kamu jawab, tidak ada agen yang mengubah klip itu. Begitu kamu Tolak, suntingan itu langsung dibatalkan dan suntingan lain di draf yang sama tetap ada; satu Undo mengembalikannya. Kalau editor tidak bisa memisahkannya dengan aman, alasannya disebutkan dan agen yang membatalkannya nanti; sebelum itu, **Tetap terima** membatalkan penolakanmu.
- Agen bisa melihat frame videonya, jadi ia memeriksa hasil kerjanya sendiri sebelum melapor.
- Agen juga bisa membuang jeda kosong, mencari momen di rekaman panjang, dan memeriksa file hasil export.
- Editanmu pada hasil kerja agen dicatat, lalu diringkas menjadi usulan aturan selera untuk video berikutnya.
- **Pack** bisa dibagikan ke kreator lain: satu folder berisi skill untuk agen, preset teks, template, font, dan sound. Taruh di `workspace/packs/`, isinya langsung bisa dipakai. Isi pack tidak pernah dijalankan sebagai kode. [Formatnya](AGENT.md#packs-shared-skills-presets-fonts-and-sounds) ada di AGENT.md.
- Tiap proyek punya tujuan, supaya agen tahu apa yang didahulukan. **Editing**: footage yang sudah ada, dipotong cepat jadi video siap tayang. **Creating**: video yang berangkat dari naskah, dengan visual yang dibuat agen lalu kamu edit. **Generating**: video yang dibuat model generasi dari naskah. Pilihannya sudah terlihat di daftar dengan tanda segera hadir, karena alatnya belum dibuat.

**Bahan tinggal sebut**
- **Potongan video dari link:** cukup link dan waktu mulai/selesai, misalnya 20 detik dari live 3 jam. Yang diunduh hanya bagian itu. Pakai tombol link di panel Assets (bisa beberapa rentang sekaligus, dengan judul dan thumbnail videonya, lalu langsung ditaruh berurutan di timeline), atau minta agen. Agen juga bisa mencari video YouTube lewat kata kunci untuk menemukan link-nya.
- **Pilih bagian dari rekaman panjang:** klik dua kali video atau audio di Media (atau **Pilih bagian** di menu klik kanannya) untuk memutarnya di area preview. Tandai **In** dan **Out** (tombol I dan O, seperti di timeline), lalu **Tambah bagian**: hanya bagian itu yang masuk ke timeline. Tombol + pada rekaman 5 menit ke atas membuka langkah ini dulu; **Tambah semua** tetap menambah seluruh file.
- **Cari momen:** klik kanan rekaman yang sudah punya kata (**Ambil kata**) di Media, lalu pilih **Cari momen**: yang diucapkan tampil baris demi baris di samping gambarnya. Cari kata (ejaan lain dan yang hampir sama juga ketemu), klik satu baris untuk mendengarnya, Shift+klik baris lain untuk mengambil semua di antaranya, lalu tekan Enter: bagian itu masuk ke akhir trek Utama tanpa memotong kata. Bagian hening yang panjang juga kelihatan, karena banyak momen tidak ada katanya. **Minta AI kamu mencari momen** menyalin prompt untuk aplikasi AI kamu: yang ditemukannya masuk ke **Momen**, lalu kamu putar, tambahkan, atau tolak satu per satu. Barisnya juga ditandai di teksnya. Shift+Enter menyimpan satu bagian di situ untuk nanti.
- **Lihat model 3D dari semua sisi:** klik dua kali model 3D di Media (atau tekan Enter, atau **Lihat model 3D** di menu klik kanannya) untuk melihatnya besar di area preview. Seret untuk memutar, Shift + seret untuk menggeser, scroll untuk zoom, atau biarkan berputar sendiri, dan putar animasi dari file-nya. **Tambahkan ke timeline** menambahkannya seperti yang kamu lihat: sisi yang sama, dengan animasi yang sama. Kalau proyekmu punya model, Media juga punya filter **3D**.
- **Sound effect:** sebut namanya. Dicari di folder SFX-mu, di Myinstants, dan di Openverse, tanpa akun. Dari Openverse hanya muncul suara yang lisensinya boleh untuk video monetisasi, lengkap dengan lisensinya. Kreditnya ikut tersimpan di Media, dan begitu ekspor selesai, panel Ekspor menampilkan baris kredit yang tinggal ditempel ke deskripsi video. Pakai tab Library di panel Sounds, atau minta agen.
- **Lagu:** sebut judulnya. Diambil dari folder musikmu, dicari online, atau dari Openverse (dengan lisensi dan kreditnya), dan kerasnya langsung disamakan. Musik bisa otomatis mengecil saat ada suara bicara.
- **Gambar:** seret langsung dari Google Images atau halaman web mana pun ke timeline, atau tempel link-nya. Agen juga bisa mencari gambar berlisensi bebas di Wikimedia Commons atau gambar utama artikel Wikipedia, tanpa akun, lengkap dengan lisensi dan nama pembuatnya untuk kredit.
- **Suara:** rekam langsung di timeline (Shift+R) dan pilih take terbaik.
- **Pilih footage:** minta agen mencarikan footage untuk satu baris naskah atau satu momen. Agen mencari di folder kamu sendiri (lewat nama file dan folder) atau mengambil potongan dan gambar, lalu menampilkan beberapa kandidat di tab **Kandidat**, masing-masing dengan alasan kenapa cocok. **Pilih** menaruh satu di timeline pada momen itu; pilihan berikutnya menukarnya di tempat yang sama dan tampilan yang sudah kamu atur tetap. **Tolak** yang tidak cocok, dan agen membacanya sebelum mengusulkan lagi. [Detail](docs/agent/media.md#footage-candidates)

**Tampilan dan gerak**
- **Caption bergaya:** timing per kata, outline dua lapis, glow atau bayangan, warna dan ukuran untuk kata penting, dan sorotan kata yang sedang diucapkan. Ruang kerja baru langsung punya enam gaya awal (Bold, Outline, Box, Keyword, Pop, Title) yang bisa diubah atau dihapus. Gaya bisa disimpan sebagai preset: muncul sebagai tombol sekali-tap di bawah teks, sebagai kartu di tab Teks yang menambah teks dengan gaya itu, dan sebagai tile **Gaya caption** di panel Captions untuk caption yang dibuat atau diimpor. Caption yang dibuat dari suara ikut klipnya: kalau klip digeser, dipotong, di-split atau dihapus, caption-nya ikut, dan hanya kata yang masih terdengar yang tersisa.
- **Template:** desain siap pakai di **Teks > Template**: nama dengan perannya, tempat dan tanggal, judul pembuka, bab, kutipan, satu angka besar, ajakan mengikuti akun, dan layar penutup. Tambahkan, klik dua kali teksnya di gambar untuk mengetik, geser ke tempatnya, pilih warnanya. Teks yang panjang pindah baris lalu mengecil, jadi tidak keluar dari gambar, dan animasi awal serta akhirnya tetap sama panjang saat klipnya dipanjangkan atau dipendekkan. Desain buatanmu sendiri juga bisa: klik kanan klip-klipnya, **Simpan sebagai template…**, lalu pilih tulisan, gambar (misalnya logo), dan warna yang bisa diganti; templatenya bisa dipakai di semua proyek, juga yang bentuk gambarnya lain, dan filenya bisa diunduh untuk dibagikan atau ditambahkan di komputer lain. [Detail](docs/agent/compounds.md#templates)
- **Transisi antar klip:** flash, dip ke hitam, crossfade, blur, geser (kiri, kanan, atas, bawah), whip, zoom masuk dan keluar, dan putar. Pilih di potongannya: klik strip di atas blok transisi, atau tombol ⇄ yang muncul di potongan tanpa transisi saat kursor ada di trek. Tiap jenis tampil sebagai kotak kecil yang memutar perpindahannya saat disorot; panjangnya diatur dengan slider, dan satu tombol memasang transisi yang sama di semua potongan trek itu (satu langkah Undo). Transisi yang dipilih langsung diputar sekali (dengan suara) dari setengah detik sebelum sampai setengah detik sesudahnya, lalu playhead kembali ke tempatnya; jeda atau pindahkan playhead untuk menghentikannya di situ. Gaya Premiere Pro dan After Effects tidak memutarnya.
- **Animasi masuk dan keluar** per klip, misalnya fade, pop, mesin tik, teks per huruf atau per kata, huruf acak, dan tulis tangan. **Selama tampil**, klip bisa mengambang, berayun, atau berdenyut, tanpa keyframe.
- **Properti yang bergerak sendiri.** Klik gelombang kecil di sebelah nama properti supaya properti itu **Ayun** ke dua sisi atau **Goyang**. Kalau sudah punya keyframe, bisa juga **Ulang** terus, atau sampai seperti **Pegas**. Bisa juga **Ikuti** klip lain: klik klipnya, lalu atur seberapa besar dan seberapa telat, supaya judul ikut bergerak dengan gambar atau roda berputar saat mobilnya jalan. Posisi, ukuran, putaran, opasitas, volume, efek, dan mask semuanya bisa. Atur seberapa jauh dan secepat apa, lihat seluruh gerakannya sebagai kurva kecil di sana dan di lajur keyframe klipnya, lalu **Jadikan keyframe** kalau gerakannya mau diubah sendiri. Pilih beberapa klip supaya semuanya dapat gerakan itu sekaligus, masing-masing dengan goyangannya sendiri, atau supaya semuanya mengikuti satu klip bergantian, dari kiri ke kanan atau sebaliknya. [Detail](docs/agent/drafts.md#draft-reliability)
- **Speed ramp.** Klip bisa berubah mulus dari kecepatan normal ke cepat, ke slow motion, lalu kembali. Klik kanan dan pilih **Edit > Perlambat di sini** untuk memperlambat momen di playhead, atau pilih ramp siap pakai di tab **Kecepatan** lalu geser titik-titiknya di kurva. Suaranya ikut, nadanya bisa dipertahankan, atau dibisukan selama ramp. Titiknya tetap di gambar yang sama saat klip dipotong atau dipindah.
- **Geser titik potong, isi klip, atau klipnya** (roll, slip, slide). Rapikan potongan tanpa mengubah panjang video: seret titik potong di antara dua klip, atau pilih alat untuk menampilkan bagian lain rekaman di tempat yang sama, atau menggeser klip sementara klip di sebelahnya mengisi ruangnya. Frame yang bertemu di potongan terlihat selama digeser, dan suara, caption, serta transisinya ikut.
- **Samakan lewat suara.** Dua kamera, atau kamera dan mik terpisah, yang merekam momen yang sama: pilih klipnya, klik kanan, lalu **Samakan lewat suara**. Suaranya dibandingkan di komputermu, lalu semua rekaman pindah ke tempat yang pas sebagai satu langkah Undo. Yang belum pasti dibiarkan di tempatnya, dengan alasannya.
- **Multicam.** Pilih rekaman satu momen dari beberapa kamera dan mik, di timeline atau di panel Media, klik kanan, lalu **Buat klip multicam**: semuanya disamakan lewat suaranya dan jadi satu klip. Gambar tiap kamera ikut jalan di dekat preview: klik, atau tekan **1** sampai **9**, di tempat kameranya berganti. Suaranya jalan terus di bawahnya. [Detail](docs/agent/compounds.md#multicam-clips)
- **Camera shake**, dari goyang tangan halus sampai hentakan.
- **Motion blur:** nyalakan di tab Transform supaya klip yang bergerak cepat meninggalkan jejak halus seperti di kamera, misalnya judul yang melesat masuk. **Sudut shutter** mengatur panjang jejaknya untuk seluruh proyek. [Detail](docs/agent/visuals.md#motion-blur)
- **Mask:** tampilkan hanya sebagian klip, dalam bentuk kotak, elips, hati, bintang, garis belah, tulisan, atau bentuk yang kamu gambar sendiri. Bisa untuk video, gambar, teks, stiker, dan klip gabungan. Geser dan ubah ukurannya langsung di preview, lalu beri keyframe supaya judul muncul tersapu dari kiri atau foto terbuka pelan-pelan. Satu klip bisa punya beberapa mask: tambahkan bentuk lain, lubangi tengahnya, atau ambil irisannya saja.
- **Green screen:** buang latar hijau, biru, atau warna lain dari klip video atau gambar. Pilih klipnya lalu klik **+** di efek Green screen: warna latarnya dicari sendiri dari klip itu. Kalau kurang pas, klik **Ambil warna** dan klik latarnya di preview. **Tampilkan mask** memperlihatkan bagian mana yang dibuang.
- **Garis tepi:** beri garis di sekeliling orang yang sudah dipotong dari latarnya, seperti di thumbnail, atau di sekeliling teks, gambar, stiker, dan model 3D. Warna, lebar, dan kelembutannya bisa diatur dan diberi keyframe.
- **LUT dan kurva:** pasang LUT `.cube` (dari kamera, DaVinci Resolve, Premiere, atau yang kamu unduh) di satu klip atau di layer efek di atas banyak klip, dengan kekuatan yang bisa diatur. Kurva mengubah terang gelapnya gambar, atau merah, hijau, dan birunya sendiri-sendiri, lewat titik yang kamu geser di grafik.
- **Bahan motion graphic:** ikon, garis dan panah yang "digambar", bentuk yang berubah jadi bentuk lain (lingkaran jadi bintang), grup objek, model 3D (GLB/glTF, VRM, FBX, OBJ, COLLADA, STL, PLY), animasi Lottie (JSON atau `.lottie`) yang digambar ulang tiap frame sesuai ukuran tampilnya, jadi tetap tajam saat diperbesar, dan efek hit ala anime (ledakan hantaman, garis kecepatan, kilauan, sabetan, kepulan asap, cincin debu, cipratan) serta coretan tangan (lingkaran, panah, garis bawah, kotak, kurung) yang menggambar sendiri, semuanya digambar dengan kode.
- **Teks 3D:** nyalakan **Teks 3D** di tab Teks, atau pakai kartu Teks 3D, dan judulnya jadi huruf tebal yang bisa diputar, dengan cahaya di sisinya. Pilih tampilan siap pakai (polos, emas, krom, toon), pakai font apa pun termasuk font kamu sendiri, dan gerakkan tiap kata atau huruf dengan keyframe. Kata-katanya tetap bisa diedit. [Detail](docs/agent/models.md#3d-text)
- **Adegan 3D:** pilih model 3D, video, gambar, dan teks, klik kanan, lalu **Edit > Gabungkan ke adegan 3D**: semuanya berbagi satu ruang dengan satu kamera, lampu, dan bayangan, dan tampilannya tetap sama sampai ada yang kamu geser. Geser, putar, dan skala klipnya langsung di preview (model yang berdiri di lantai bergeser di lantai), dan lihat sekeliling dengan tampilan bebas tanpa mengubah kamera. Tambah kamera untuk ganti sudut pandang, atau pilih pencahayaan siap pakai (tiga titik, matahari terbenam, neon, malam). [Detail](docs/agent/models.md#3d-scenes)
- **Tangan yang memegang benda:** pilih tangan karakter 3D di bagian **Bagian** pada tab 3D, lalu pilih benda yang dipegangnya. Cukup gerakkan bendanya: lengannya mengikuti sendiri di setiap frame, bisa dua tangan sekaligus, dan bisa dilepas lalu dipegang lagi dengan keyframe. [Detail](docs/agent/models.md#3d-models)
- **Tempelkan klip ke klip lain:** klik kanan klip, pilih **Tempelkan ke…**, lalu pilih klip lain atau **pengendali** baru, klip tak terlihat yang tugasnya hanya menggerakkan klip lain. Sejak itu semuanya bergeser, berputar, dan membesar bersama, dan satu set keyframe menggerakkan semuanya: kartu dengan gambar dan teksnya, atau satu tata letak penuh. **Lepas** membiarkan klip di tempat kamu melihatnya. [Detail](docs/agent/drafts.md)
- **Ikuti titik di video:** pilih teks, stiker, gambar, atau bentuk, pilih **Ikuti titik** (atau **Tempelkan ke… > Titik di video…**), lalu klik wajah, tangan, atau benda di video. Klipnya menempel di situ sepanjang videonya berjalan, dan kalau mau, ikut membesar dan berputar bersama bendanya. Kalau titiknya tertutup, klip menunggu, timeline menandai bagian itu, dan **Pilih titik lagi** melanjutkannya dari sana. [Detail](docs/agent/visuals.md#following-a-point)

**Editor**
- Proyek dan media disimpan di folder di komputermu, bukan di browser. Jadi bisa dibuka dari browser mana pun di laptop yang sama.
- **Compound clip:** banyak layer menjadi satu klip. Klik dua kali untuk mengedit isinya.
- **Beberapa versi dalam satu proyek:** video 16:9 dan Short 9:16 dari media yang sama. Buka menu frame di sebelah nama proyek (misalnya **16:9 ▾**), pilih **Duplikat jadi scene baru**, lalu pilih rasio aspeknya di menu yang sama. Menu itu juga memuat daftar scene (ganti, ubah nama, hapus), frame rate, background, dan mode proyek. Agar pembicara tetap di tengah frame, pilih **Ikuti wajah…** di menu klip lalu klik hidungnya. Klip landscape yang baru masuk ke frame vertikal (atau frame yang diganti jadi vertikal) memunculkan bar di bawah preview: **Penuhi frame**, **Game + facecam**, atau **Biarkan ada bar**, sekali per rekaman. Scene lain tetap seperti semula. Agen juga bisa membuat, mengedit, dan mengexport tiap versi.
- **Celah di trek Utama rapat sendiri:** di proyek Editing baru, menghapus atau memotong klip di trek Utama langsung menarik klip sesudahnya, lengkap dengan caption dan audionya. Tombol ripple di timeline mematikannya. Di gaya Premiere Pro dan After Effects, celahnya dibiarkan seperti di sana.
- **Alat cepat:** bagian atas Properti menampilkan alat sekali klik yang cocok dengan klip yang dipilih: **Rapatkan jeda**, **Ikuti wajah…**, **Jernihkan suara** dan **Buat caption…** untuk suara orang bicara, **Kecilkan musik saat ada yang bicara** dan **Fade** untuk musik, **Gaya** dan **Animasi** untuk teks, **Ikuti titik** untuk apa pun di atas video. Tombol panah berpindah di antaranya.
- **Cek sebelum ekspor:** panel Ekspor langsung memeriksa timeline: media yang hilang, celah di trek Utama, kata yang terpotong di potongan, editan AI yang belum kamu jawab, dan teks yang keluar frame atau (di frame vertikal) ketutup tombol aplikasi. Tiap temuan punya **Ke sana**, dan tidak ada yang menahan ekspor. Setelah selesai, panel menampilkan **Video kamu sudah jadi** dengan **Putar**, **Ekspor lagi**, dan **Buat klip lain**: timeline kosong di proyek yang sama, jadi rekaman dan kata-katanya sudah ada. **Cek videonya** memeriksa seluruh video jadi: gambar hitam dan suara yang hilang, juga dengan **Ke sana**.
- **Buat sampul:** klik kanan preview (atau tekan **⋯** di bawahnya), lalu pilih **Buat sampul**. Scene baru terbuka, isinya frame bersih di playhead dan dua baris teks besar yang tinggal diganti, seukuran frame videomu atau 16:9. Kalau server punya [alat potong subjek](docs/agent/visuals.md#subject-cutout), orangnya dipotong dan diberi garis tepi putih di depan latar yang kabur. Ekspor lalu menyimpannya sebagai PNG.
- **Simpan scene jadi gambar:** ekspor di scene yang isinya gambar, teks, dan grafik (sampul, kartu judul, kutipan) menawarkan **Simpan PNG** dan **Salin gambar**, seukuran frame penuh. Centang **Latar transparan** kalau gambarnya mau ditaruh di atas gambar lain. Videonya tinggal sekali tekan lagi.
- Kalau proyek yang sama dibuka di dua tempat, hanya satu yang mengedit, supaya tidak saling menimpa.
- Kualitas preview bisa diturunkan (Penuh / ½ / ¼) supaya ringan. Export selalu resolusi penuh.
- GIF yang di-drop otomatis menjadi video, dan foto HEIC dari iPhone menjadi JPEG.
- **Rekaman dengan beberapa track audio** (OBS bisa memisahkan mikrofon, game, dan call): klik kanan file di Assets, lalu pilih **Track audio**. Klip-klipnya diputar, diexport, dan digambar waveform-nya dari track itu.
- Tersedia dalam bahasa Indonesia dan Inggris (tombol **EN / ID** di header).

Cara agen memakai semua ini dijelaskan di [AGENT.md](AGENT.md).

## Mulai

### Windows: satu baris atau klik dua kali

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

Semuanya unduhan sekitar 300 MB, sudah termasuk editornya, dan memakan sekitar 400 MB ruang disk. Jangan klik di dalam jendelanya selama ia bekerja: di Windows 10, klik menjedanya sampai kamu menekan Enter. Setelah itu cukup klik dua kali shortcut **bopcut**. Jendela yang terbuka adalah bopcut itu sendiri: biarkan terbuka selama mengedit, dan tutup untuk berhenti. bopcut memperbarui dirinya sendiri setiap dijalankan.

Proyekmu disimpan di `bopcut\workspace`.

Untuk mencopot bopcut, buka **Settings > Apps** di Windows, cari bopcut, lalu pilih **Uninstall**. Ini jalan tanpa internet. Atau tempel baris ini di PowerShell, atau unduh [uninstall-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/uninstall-bopcut.cmd) lalu klik dua kali:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
```

Pencopot ini:
- menghentikan bopcut yang masih berjalan;
- menghapus folder `bopcut`, alat hasil unduhan di `%LOCALAPPDATA%\bopcut`, shortcut-nya, barisnya di Settings > Apps, berkas sementaranya, dan cache unduhan Bun kalau Bun diunduh oleh bopcut;
- menunjukkan dulu apa saja yang akan dihapus dan dihentikan, berapa besarnya dan berapa proyekmu, lalu menunggu jawabanmu. Proyekmu disimpan kecuali kamu memilih ikut dihapus: dipindah ke `Documents\bopcut-workspace` (ke folder penggunamu kalau Documents disalin OneDrive ke awan, atau ke sebelah folder `bopcut` kalau Documents ada di drive lain).

Data bopcut di browser (alamat `127.0.0.1:3000`) tidak ikut terhapus. Hapus sendiri dari pengaturan situs di browser.

### Cara manual (Windows, macOS, Linux)

Yang dibutuhkan:
- [Bun](https://bun.sh).
- `ffmpeg` di PATH (opsional): untuk mengubah GIF menjadi video, membuka foto HEIC (versi 7.1 ke atas), dan membuat geser playhead lebih mulus.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) (opsional): untuk mengambil potongan video dan lagu dari link. [Pengaturannya](docs/agent/media.md#media-from-links-sections-not-whole-videos) ada di panduan agen.

Tidak perlu akun, database, atau Docker.

Langkahnya:

1. Ambil kodenya dengan `git clone https://github.com/bohanyt/bopcut`, lalu masuk ke foldernya.
2. Salin `apps/web/.env.example` menjadi `apps/web/.env.local`.
3. Jalankan `bun --no-env-file script/start-local.mjs`. Di Windows bisa juga `script\start-local.cmd`.
4. Buka `http://127.0.0.1:3000`.

Peluncuran pertama lebih lama, karena dependensi dipasang dan editor dibangun dulu.

### Mengedit dengan agen

Jalankan bopcut, buka agen coding-mu di folder repo ini, lalu minta:

> baca `AGENTS.md`, lalu bantu aku membuat video dari sumber-sumber ini.

Berikan link, artikel, dokumen, atau folder footage. Agen merangkum isinya, bertanya video apa yang ingin dibuat, lalu menyusun draf, memeriksa hasilnya, dan mengekspor videonya.

## Masih percobaan

- **Layout untuk HP:** editor bisa dibuka di browser HP, tetapi masih kasar. Selama ada klip yang dipilih, toolbar timeline berganti jadi deretan alat klip: Bagi, Hapus, Kecepatan, alat cepat, lalu Undo.
- **Sinkron langsung antar tab:** dengan `BOPENCUT_LIVE_SYNC=1`, tiap tab melihat perubahan tab lain. [Detail](docs/agent/notes.md#live-sync-between-tabs-experimental)

## Detail teknis

### Pembaruan otomatis

Peluncur (`start-local`) memperbarui editor sendiri:
- Saat dijalankan, peluncur memeriksa versi baru di `origin/main`. Ini hanya terjadi kalau port editor kosong dan checkout bersih.
- Versi baru diunduh atau dibangun lalu dijalankan dulu, baru checkout diperbarui. Kalau pembaruan gagal, yang dijalankan adalah versi saat ini.
- Salinan dari pemasang Windows mengunduh editor yang sudah jadi (sekitar 35 MB). Setiap versi `main` yang lolos pemeriksaan [diterbitkan](https://github.com/bohanyt/bopcut/releases/tag/editor-builds) untuk Windows, macOS (Apple silicon), dan Linux. Di salinan yang kamu buat sendiri, `git config bopcut.prebuilt true` menyalakannya dan `false` mematikannya. Salinan yang punya perubahan sendiri, atau nilai `NEXT_PUBLIC_` sendiri di `.env.local`, tetap membangun editornya sendiri.
- Matikan dengan `--no-update` atau `BOPENCUT_AUTO_UPDATE=0`.
- Server editor jalan dengan Node 20.9 atau lebih baru kalau ada di PATH, karena di Windows Bun tidak bisa memuat halamannya. Tanpa Node, atau kalau server gagal jalan dengan Node, Bun yang menjalankannya. `BOPENCUT_SERVER_RUNTIME=bun` tetap memakai Bun; isi di environment shell, bukan di file `.env`.
- Pilih port lain dengan `--port=3100`.
- Tambahkan `--open` supaya editor langsung terbuka di browser begitu jalan. Di Windows, `script\bopcut.cmd` melakukan ini, dan itulah yang dijalankan shortcut-nya.
- Peluncur menjalankan satu editor per checkout, dan menyimpan build saat ini serta build sebelumnya yang berhasil dijalankan.
- Salinan yang membangun editornya sendiri butuh sekitar 1,7 GB di `.git/bopencut-local` (sekitar 1,4 GB dependensi dan 110 MB build), dan beberapa menit untuk peluncuran pertama.
- Hasil pembaruan dicatat di `.bopencut-updates.jsonl` di samping folder data.
- Kalau pembaruan mengubah migrasi proyek, peluncur memberi peringatan: proyek yang sudah dimigrasikan mungkin butuh editor versi baru di komputer lain.

Untuk mengembangkan bopcut tanpa pembaruan otomatis:

```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```

### Di mana data disimpan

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

### Layanan opsional

- **Timing per kata untuk rekaman suara.** Kalau ada key layanan speech-to-text (tempel di tab Accounts di halaman awal, atau `GROQ_API_KEY` di server), tiap take yang direkam mendapat timing per kata di latar belakang. Tepi klip lalu menempel ke tepi kata, dan potongan di tengah kata diberi peringatan. Audio take dikirim ke layanan itu; key tetap di server. Nama, istilah game dan slang ditulis sekali di **Glosarium** panel Captions (`bu di -> Budi`), lalu dipakai sebagai petunjuk ejaan dan untuk membetulkan kata yang salah dengar di kata dan caption baru. Tanda `*` di depan (`*gokil`) membuat kata itu disorot di caption yang dibuat atau diimpor di sini. **Betulkan caption di timeline** menerapkan perbaikan dan kata yang disorot ke teks yang sudah ada sekaligus (satu Undo). Dengan key itu, **Buat caption** di panel Captions memakai layanan yang sama (bisa bahasa Indonesia), dan tiap kata caption memakai waktunya sendiri. Kalau semua klip yang terdengar sudah punya kata, caption dibuat dari kata itu tanpa transkripsi ulang. Tanpa key pun, rekaman dari panel **Naskah** langsung dapat caption dari teks naskahnya, dengan waktu tiap kata yang ditebak dari suaranya. [Detail](docs/agent/audio.md#words-for-recorded-takes)
- **Narasi dengan alat suaramu sendiri.** Arahkan `BOPENCUT_TTS` ke perintah text-to-speech apa pun. Tiap kalimat disimpan sebagai WAV beserta timing per kata, dan teks di timeline bisa dibacakan lewat menu **Bacakan**. Tidak ada mesin suara bawaan. [Detail](docs/agent/cli.md#agent-cli)
- **Ganti suara, editannya ikut.** Edit dulu dengan suara sementara, lalu rekam suara aslinya belakangan. Klik kanan rekaman barumu di timeline dan pilih **Suara > Jadikan suara baru**, atau minta agenmu. Rekaman itu menempati tempat suara lama, dan klip, keyframe, caption, sound effect, dan catatan pindah ke kata yang sama di suara baru, dalam satu Undo. Bagian yang diucapkan beda muncul di atas timeline, supaya kamu cukup mengecek bagian itu. Kedua suara perlu timing per kata; take yang dibaca dari panel **Naskah** tidak butuh layanan speech-to-text, karena kata-katanya sudah ada di naskah. Begitu semua barisnya direkam, editor menawarkannya sendiri: **Ikuti rekaman**. [Detail](docs/agent/audio.md#a-new-voice-for-a-finished-edit)
- **Pisahkan suara dari musik atau game.** Arahkan `BOPENCUT_SEPARATE` ke alat pemisah suara yang kamu pasang sendiri. Sebuah rekaman, atau sebagian rentangnya, dipisah jadi file suara dan file latar yang pas sejajar dengan aslinya. Di editor, klik kanan klip lalu **AI > Pisahkan suara**: kedua bagian masuk Media dan track baru di bawah klip, klipnya dibisukan, dan satu Undo membatalkannya. Tidak ada model bawaan. [Detail](docs/agent/audio.md#voice-isolation)
- **Kurangi noise.** Klik kanan klip lalu **Suara > Kurangi noise**: FFmpeg membuang desis dan dengung yang tetap, tanpa perlu memasang apa pun. Arahkan `BOPENCUT_DENOISE_AI` ke model suara yang kamu pasang sendiri, misalnya DeepFilterNet, maka **AI (suara)** juga membuang noise yang berubah-ubah, seperti klik keyboard atau suara lalu lintas. [Detail](docs/agent/audio.md#noise-reduction)
- **Potong orang dari latarnya.** Arahkan `BOPENCUT_CUTOUT` ke alat pemotong latar (matting) yang kamu pasang sendiri. Sebuah video, atau sebagian rentangnya, jadi WebM berlatar transparan yang pas sejajar dengan aslinya, dan gambar jadi PNG transparan. Taruh di track atas klip asli, dan teks di antara keduanya tampil di belakang orangnya. Di editor, klik kanan klip video atau gambar lalu **AI > Potong subjek**: potongannya masuk Media dan track baru tepat di atas klip, dan satu Undo membatalkannya. Tidak ada model bawaan. [Detail](docs/agent/visuals.md#subject-cutout)
- **Perbesar resolusi.** Arahkan `BOPENCUT_UPSCALE` ke alat upscale yang kamu pasang sendiri. Video beresolusi rendah, sebagian rentangnya, atau gambar jadi 2 atau 4 kali lebih besar, sehingga rekaman lama, meme, atau screenshot tetap tajam di ekspor 1080p atau 4K. Di editor, klik kanan klip video atau gambar lalu **AI > Perbesar resolusi**: klipnya memutar file baru dengan timing, transform, dan keyframe yang sama, dan satu Undo mengembalikan yang asli. Tidak ada model bawaan. [Detail](docs/agent/visuals.md#upscaling)
- **Hapus logo, timestamp, atau orang lewat.** FFmpeg menghapus area persegi yang diam (logo, timestamp, atau tanda saluran di rekamanmu sendiri) dari video, sebagian rentangnya, atau gambar. Area itu bisa diisi dari piksel di sekitarnya (delogo), di-blur, atau dibuat kotak-kotak (pixelate). Orang yang lewat di depan kamera yang diam diganti dengan latar di belakangnya, yang dibaca dari saat lain di rekaman yang sama. Tidak perlu memasang apa pun. Di editor, klik kanan klipnya lalu **Gambar > Hapus logo, teks, atau orang lewat…** dan seret kotak di atasnya; hasilnya langsung kelihatan di situ. Agen memakai perintah `remove-area` atau MCP. [Detail](docs/agent/visuals.md#removing-a-logo-or-timestamp)
- **Model 3D dari gambar.** Arahkan `BOPENCUT_IMAGE_TO_3D` ke alat gambar-ke-3D yang kamu pasang sendiri. Satu gambar (karakter, properti, logo) atau satu frame video jadi model GLB yang dicek seperti model yang diimpor. Di editor, klik kanan klip gambar lalu **AI > Buat model 3D**: klipnya jadi klip 3D di tempat dan waktu yang sama, siap diputar dan diberi keyframe, dan satu Undo mengembalikan gambarnya. Tidak ada model bawaan. [Detail](docs/agent/models.md#3d-models-from-a-picture)
- **Pasang tulang di model 3D.** Arahkan `BOPENCUT_AUTO_RIG` ke alat rigging otomatis yang kamu pasang sendiri, misalnya UniRig. Model 3D tanpa tulang (karakter dari gambar, hasil scan) jadi model bertulang. Di editor, klik kanan klip 3D lalu **AI > Pasang tulang**: lengan, kaki, dan kepalanya bisa kamu atur posenya dan beri keyframe, dan satu Undo mengembalikan model sebelumnya. Tidak ada model bawaan. [Detail](docs/agent/models.md#a-skeleton-for-a-3d-model)
- **Buka di Blender.** Kalau Blender ada di komputer yang sama, klik kanan klip 3D lalu **File > Buka di Blender**. Ubah modelnya di sana, tekan Ctrl+S, dan klipnya langsung memakai model yang baru dengan posisi, waktu, dan keyframe yang sama. Satu Undo mengembalikannya. [Detail](docs/agent/models.md#editing-a-model-in-blender)
- **Kirim adegan dari Blender.** Pasang add-on [`send_to_bopcut.py`](blender/send_to_bopcut.py) di Blender, buka proyek di bopcut, lalu tekan **Send to bopcut**. Semuanya datang sebagai satu adegan 3D di playhead: tiap objek klip sendiri, dengan kamera Blender dan gerakannya. [Detail](docs/agent/models.md#sending-a-scene-from-blender)
- **Aplikasi MCP.** Server editor menjawab MCP di `/api/mcp` untuk aplikasi di komputer yang sama. [Detail](docs/agent/mcp.md#mcp-server)
- **Geser playhead lebih mulus.** Di menu aplikasi editor (⚙, kanan atas) ada **Penggeseran playhead mulus (salinan ringan)**: FFmpeg menyiapkan salinan lokal 540p untuk menggeser playhead; video transparan mendapat salinan yang tetap transparan kalau **Izinkan pengodean perangkat lunak** menyala. Pratinjau saat dijeda, pemutaran, dan export tetap memakai media asli. Kalau berhenti, tombol **Coba lagi** muncul tepat di bawahnya. Tembolok salinan bisa dihapus dari menu yang sama (*Pengode dan salinan*).

### Nama lama

Dulu namanya **bopencut**. Nama setting `BOPENCUT_*` dan beberapa nama folder internal masih memakai nama itu, dan alamat repositori lama tetap diteruskan ke sini.

## Dokumen

- [GOAL.md](GOAL.md): tujuan, alur kerja, dan tahapan.
- [AGENTS.md](AGENTS.md): titik masuk untuk agen (cara kerja di bopcut, dan aturan kalau mengubah kodenya).
- [AGENT.md](AGENT.md): panduan agen. Indeksnya menunjuk ke rincian per topik di `docs/agent/` (CLI, MCP, format draf, catatan, frame). Selera ada di AGENT.md sendiri.
- [docs/glossary-id.md](docs/glossary-id.md): glosarium istilah UI bahasa Indonesia.
- [CONTRIBUTING](.github/CONTRIBUTING.md) dan [SECURITY](.github/SECURITY.md): aturan kontribusi dan cara melaporkan celah keamanan.
- [bopcut.artiberarti.com](https://bopcut.artiberarti.com/): kirim masukan (yang bikin bingung, rusak, atau kurang), boleh dengan screenshot. Di editor, ikon masukan di kanan atas (tooltipnya *Kirim masukan*) membuka form yang sama langsung di editor, dan bisa melampirkan gambar preview. Form itu juga punya tautan untuk melaporkan masalah di GitHub.

## Lisensi

MIT, sama seperti OpenCut. Lihat [`LICENSE`](LICENSE).
