[Read in English](README.en.md)

<h1><picture><source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logos/bopcut/lockup-dark.svg"><img src="apps/web/public/logos/bopcut/lockup.svg" alt="bopcut" height="72"></picture></h1>

**Editor video gratis yang jalan di komputermu sendiri, dan AI bisa ikut mengedit di timeline yang sama.**

Cara pakainya seperti editor yang sudah kamu kenal: masukkan video, potong, tambah teks dan musik, lalu ekspor. Kalau mau dibantu, sambungkan AI dan bilang apa yang mau diubah. Editannya muncul di timeline-mu, dan sekali Undo semuanya kembali.

Tanpa AI pun bisa dipakai. Tidak perlu akun, tidak ada watermark, dan videomu tetap di komputermu.

<p align="center"><img src="docs/readme/hero.gif" alt="Video tegak dengan caption diputar di editor, klip, teks, dan musiknya ada di timeline" width="760"></p>

## Pasang

Di Windows 10 atau 11:

1. Unduh [**install-bopcut.cmd**](https://github.com/bohanyt/bopcut/releases/download/installer-windows/install-bopcut.cmd), lalu klik dua kali. Windows memperingatkan soal file dari internet: pilih **More info**, lalu **Run anyway**.
2. Tunggu beberapa menit selama ia mengunduh sekitar 300 MB. Setelah terpasang, ukurannya sekitar 400 MB.
3. bopcut terbuka di browser. Lain kali cukup klik dua kali shortcut **bopcut** di desktop.

Biarkan jendela kecil bopcut terbuka selama kamu mengedit. Jendela itulah programnya; kalau ditutup, bopcut berhenti.

Lebih suka menempel satu baris di PowerShell? Hasilnya sama:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
```

Di macOS atau Linux, [pasang dengan cara manual](docs/setup-id.md#cara-manual-windows-macos-linux). Langkahnya empat.

**Mau mencopotnya?** Buka **Settings > Apps** di Windows, cari bopcut, lalu pilih **Uninstall**. Kamu diberi tahu apa saja yang dihapus dan berapa besarnya, dan proyekmu tetap disimpan kecuali kamu minta ikut dihapus. [Selengkapnya soal memasang dan mencopot](docs/setup-id.md)

## Video pertamamu

1. Tekan **Proyek baru**, lalu seret video dari komputermu ke timeline.
2. Tekan **Spasi** untuk memutar. Di tempat yang mau dipotong, tekan **S**. Klik bagian yang tidak dipakai, lalu tekan **Delete**.
3. Klik klipnya, lalu tekan **Buat caption…** di bagian atas panel kanan. Kata-katanya muncul pas diucapkan.
4. Tambah judul dari **Teks > Template**, atau musik dari **Suara**.
5. Tekan **Ekspor**. Sebelum mulai, bopcut memberi tahu kalau ada kata yang terpotong, celah kosong, atau teks yang keluar dari gambar.

## Apa bedanya dengan yang lain

### Kamu tidak perlu belajar editor baru

Pindah editor biasanya berarti belajar lagi dari nol: tombolnya di mana, namanya apa, pintasannya apa. Di sini sebaliknya: bopcut yang menyesuaikan diri denganmu.

Klik ikon gerigi di kanan atas, buka **Gaya editor**, lalu pilih yang dulu biasa kamu pakai: **Premiere Pro, After Effects, Filmora, atau CapCut**. Letak panel, istilah, dan tombol pintasnya ikut berubah, jadi tanganmu sudah tahu harus ke mana. Baru pertama kali mengedit? Biarkan di gaya **bopcut**.

### AI bekerja di timeline-mu, bukan menggantikanmu

<p align="center"><img src="docs/readme/ai.gif" alt="Kamu minta caption dan potongan yang lebih halus, perubahannya muncul di timeline, dan sekali Undo semuanya kembali" width="760"></p>

Banyak alat AI memberimu video jadi: suka atau tidak, ya itu hasilnya. Di sini AI menaruh klip, caption, dan transisi biasa di timeline, dan semuanya bisa kamu ubah.

- Setiap perubahan dari AI cukup **sekali Undo**.
- Yang **kamu** ubah sendiri tetap punyamu. AI tidak bisa menimpanya kecuali kamu izinkan.
- Tunjuk satu momen atau gambar kotak di layar, lalu tulis catatan, misalnya "judul ini kebesaran". AI membaca, memperbaiki, dan membalasnya.
- Kalau AI ragu dengan editannya, ia bertanya dulu: **Terima** atau **Tolak**.

### Cari momen dari omongannya

<p align="center"><img src="docs/readme/moments.gif" alt="Mencari satu kata di rekaman panjang, lalu memasukkan bagian itu saja ke timeline" width="760"></p>

Punya rekaman satu atau tiga jam? Cari kata yang diucapkan, dengarkan, lalu masukkan beberapa detik itu saja ke timeline. Dari link juga begitu: yang diunduh cuma bagian yang kamu minta, bukan seluruh siarannya.

### 3D di timeline biasa

<p align="center"><img src="docs/readme/text3d.gif" alt="Judul biasa berubah jadi huruf 3D emas yang berputar" width="760"></p>

Ubah judul jadi huruf 3D dengan satu tombol, atau masukkan model 3D lalu atur kamera, cahaya, dan gerakannya. Semuanya klip biasa seperti yang lain.

### Hal-hal kecil yang membantu

- **Ekspor yang berhenti bisa dilanjutkan.** Kalau laptopmu mati di tengah jalan, ekspor berikutnya meneruskan dari situ, tidak mengulang dari awal. Selama ekspor, program lain juga tetap kebagian tenaga.
- **Kreditnya dicatatkan.** Suara dan gambar dari koleksi gratis ingat siapa pembuatnya, dan baris untuk deskripsi videomu siap disalin setelah ekspor.
- **Proyekmu cuma folder biasa** di disk. Salin foldernya, dan kamu punya cadangan.
- Editornya berbahasa **Indonesia dan Inggris**.

[Lihat semua yang bisa dilakukan](docs/features-id.md): green screen, mask, speed ramp, multicam, mengikuti gerakan, warna, mengurangi noise, dan lainnya.

## Sambungkan AI-mu

Aplikasi apa pun yang bisa MCP bisa ikut: agen di terminal, editor kode dengan AI, atau aplikasi chat di komputermu. bopcut tidak membawa AI sendiri dan tidak menjualnya; kamu pakai yang sudah kamu punya.

1. Jalankan bopcut.
2. Tambahkan di aplikasi AI-mu sebagai server MCP dengan alamat ini: `http://127.0.0.1:3000/api/mcp`
3. Buka proyekmu di bopcut, lalu bilang maumu apa. Misalnya: *"Buang jeda kosong di proyek bopcut yang sedang kubuka, lalu tambahkan caption."*

**Persiapan** di halaman depan menunjukkan apakah AI-mu sudah tersambung. Kalau agenmu bekerja di dalam folder, kamu juga bisa membuka folder bopcut dan bilang: *baca `AGENTS.md`, lalu bantu aku bikin video dari file-file ini.* [Selengkapnya untuk agen](AGENT.md)

## Perlu kamu tahu

- bopcut masih muda dan berubah hampir setiap hari. Ia memperbarui diri saat dijalankan.
- Pakai di Chrome atau Edge di komputer. Di HP bisa dibuka juga, tetapi masih kasar.
- Ini alat untuk mengedit. Untuk membuat musik atau model 3D dari nol, pakai program khususnya, lalu bawa hasilnya ke sini.
- Ada yang membingungkan, rusak, atau kurang? [Kasih tahu kami](https://bopcut.artiberarti.com/), atau pakai ikon masukan di kanan atas editor.

## Untuk developer

- [GOAL.md](GOAL.md): arah proyek ini, dan apa yang dibuat lebih dulu.
- [AGENTS.md](AGENTS.md) dan [AGENT.md](AGENT.md): aturan mengubah kode, dan panduan untuk agen yang mengedit video.
- [Memasang dan mengatur](docs/setup-id.md): pembaruan, tempat data, pengaturan, dan alat tambahan seperti Blender atau suara buatanmu sendiri.
- [CONTRIBUTING](.github/CONTRIBUTING.md), [SECURITY](.github/SECURITY.md), dan [glosarium istilah Indonesia](docs/glossary-id.md).

## Terima kasih

bopcut dibangun di atas **OpenCut (classic)** buatan tim [OpenCut](https://github.com/opencut-app/opencut-classic). Editor dasarnya karya mereka; README aslinya disimpan [di sini](docs/opencut-original-readme.md). Seperti OpenCut, bopcut gratis dengan lisensi MIT: lihat [LICENSE](LICENSE).

Gambar Bumi di malam hari pada rekaman di atas berasal dari NASA.
