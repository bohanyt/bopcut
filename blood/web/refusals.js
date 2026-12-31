// Why the server refuses something, for a person who reads Indonesian. Agents and the English page read the server's
// own words, so each of its lines stands here as it is written there, with {1}, {2} for what differs. A line that is
// missing stays English; server/tests/refusals.test.mjs finds one that was forgotten.
//
// Who has to look at the server's words (tool-in.js does) finds them in `error.english`.

/** What fills a place is looked up too: a reason inside a reason. */
const LINES = {
	// Files, folders and the disk
	"The disk is full.": "Disk penuh.",
	"The project's folder can't be written to.": "Folder proyek tidak bisa ditulisi.",
	"Another program holds the project's file.": "File proyek sedang dipakai program lain.",
	"The project's folder is gone.": "Folder proyek sudah tidak ada.",
	"The project could not be written: {1}": "Proyek tidak bisa disimpan: {1}",
	"{1} Your changes stay in this window and are written as soon as that works again.": "{1} Perubahanmu tetap ada di jendela ini dan disimpan begitu bisa lagi.",
	"Your changes stay in this window and are written as soon as that works again.": "Perubahanmu tetap ada di jendela ini dan disimpan begitu bisa lagi.",
	"{1} The project can't be loaded until that works again.": "{1} Proyek baru bisa dibuka setelah itu beres.",
	"Only the version of the editor that wrote this project changes it.": "Proyek ini hanya bisa diubah oleh versi editor yang menulisnya.",
	"The project is written again.": "Proyek tersimpan lagi.",
	"There is not enough room on the disk for this file.": "Disk tidak cukup untuk file ini.",
	"There is not enough room on the disk for this project.": "Disk tidak cukup untuk proyek ini.",
	"There is not enough room on the disk to fetch something.": "Disk tidak cukup untuk mengunduh sesuatu.",
	"the disk is nearly full": "disk hampir penuh",
	"No small copies can be made ({1}).": "Salinan kecil tidak bisa dibuat ({1}).",
	"The file is empty.": "File ini kosong.",
	"The file is not where it was.": "File ini sudah tidak di tempatnya.",
	"The file has changed since.": "File ini sudah berubah.",
	"The file can't be read now ({1}).": "File ini belum bisa dibaca ({1}).",
	"This file is not here.": "File ini tidak ada di sini.",
	"This did not work: {1}": "Tidak berhasil: {1}",
	"\"{1}\" can't be read as a video, a picture or a sound.": "\"{1}\" tidak terbaca sebagai video, gambar, atau suara.",
	"No picture could be taken out of \"{1}\" at {2} s.": "Tidak ada gambar yang bisa diambil dari \"{1}\" di detik {2}.",
	"\"{1}\" is larger than {2} MB. Save a smaller part of it.": "\"{1}\" lebih besar dari {2} MB. Simpan sebagian saja.",
	"\"{1}\" is larger than {2} MB.": "\"{1}\" lebih besar dari {2} MB.",
	"\"{1}\" can't be read as a 3D model.": "\"{1}\" tidak terbaca sebagai model 3D.",
	"\"{1}\" can't be read as a file of colors.": "\"{1}\" tidak terbaca sebagai file warna.",
	"\"{1}\" can't be read as a font: {2}.": "\"{1}\" tidak terbaca sebagai font: {2}.",
	"it can't be opened": "tidak bisa dibuka",
	"\"{1}\" is no video, picture, sound, 3D model, file of colors or font.": "\"{1}\" bukan video, gambar, suara, model 3D, file warna, atau font.",
	"\"{1}\" was not found as it was. It may be: {2}. Send the right one as \"path\".": "\"{1}\" yang sama persis tidak ketemu. Mungkin ini: {2}.",
	"Nothing is kept that tells \"{1}\" from another file of that name. Found: {2}. Send the right one as \"path\".": "Tidak bisa dipastikan mana \"{1}\" yang benar. Ketemu: {2}.",
	"\"{1}\" is not in the opened folders. The person can open the folder it is in, in the editor; or send \"path\".": "\"{1}\" tidak ada di folder yang terbuka. Buka folder tempat file itu.",
	"\"{1}\" is not in the opened folders, as far as was looked. The person can open the folder it is in, in the editor; or send \"path\".": "\"{1}\" belum ketemu di folder yang terbuka. Buka folder tempat file itu.",
	"\"{1}\" was not looked for: no folder is opened. The person can open the folder it is in, in the editor; or send \"path\".": "\"{1}\" belum dicari karena belum ada folder yang terbuka. Buka folder tempat file itu.",
	"There is no such file in this project.": "File ini tidak ada di proyek ini.",
	"There is no such font in the packs.": "Font ini tidak ada di paket.",
	"There is no {1} \"{2}\". {3}": "\"{2}\" tidak ada. {3}",
	"\"{1}\" lies outside the folders that are opened.": "\"{1}\" ada di luar folder yang terbuka.",
	"\"{1}\" has no small copy.": "\"{1}\" belum punya salinan kecil.",
	"There is no folder \"{1}\".": "Tidak ada folder \"{1}\".",
	"\"{1}\" is a whole disk. Open a folder in it.": "\"{1}\" itu satu disk penuh. Buka folder di dalamnya.",
	"The folder \"{1}\" is not opened.": "Folder \"{1}\" tidak terbuka.",
	"The folder \"{1}\" can't be read.": "Folder \"{1}\" tidak terbaca.",
	"\"{1}\" is not an opened folder, or below one.": "\"{1}\" bukan folder yang terbuka, atau isi folder itu.",
	"\"{1}\" is no name for a copy.": "\"{1}\" tidak bisa jadi nama salinan.",
	"Send the whole path of the folder.": "Tulis alamat lengkap foldernya.",
	"A window to choose a folder is open already.": "Jendela untuk memilih folder sudah terbuka.",
	"This computer has no window to choose a folder. Type its path instead.": "Komputer ini tidak punya jendela untuk memilih folder. Ketik alamatnya.",

	// Photos of a phone
	"It ends before its last piece.": "Filenya terpotong.",
	"It took too long to read.": "Terlalu lama dibaca.",
	"It is larger than {1} MB.": "Lebih besar dari {1} MB.",
	"It is damaged, or packed in a way that can't be read here.": "Filenya rusak, atau jenisnya tidak bisa dibaca di sini.",
	"It is packed in a way that can't be read here. Save it as JPEG or PNG and bring that in.": "Jenisnya tidak bisa dibaca di sini. Simpan sebagai JPEG atau PNG dulu, lalu masukkan lagi.",
	"The server can't read photos of this kind: FFmpeg is not installed.": "Foto jenis ini butuh FFmpeg, dan FFmpeg belum ada.",

	// Links and streams
	"The server can't fetch links: yt-dlp is not installed on this computer. The person can install it, or bring the file in from a folder.": "Untuk mengambil link perlu yt-dlp, dan yt-dlp belum ada di komputer ini.",
	"The server can't cut a stream: FFmpeg is not installed.": "Memotong siaran butuh FFmpeg, dan FFmpeg belum ada.",
	"There is a web page at this address, no picture. Drag the picture itself, or save it first.": "Alamat ini halaman web, bukan gambar. Tarik gambarnya langsung, atau simpan dulu.",
	"The site's answer can't be read.": "Jawaban situsnya tidak terbaca.",
	"This is the link of a list of videos. Send the link of one video.": "Ini link daftar video. Pakai link satu video.",
	"This stream has not begun yet.": "Siaran ini belum mulai.",
	"This stream can't be fetched: the site gives no list of its pieces.": "Siaran ini tidak bisa diambil: situsnya tidak memberi daftar potongannya.",
	"The site sent no video.": "Situsnya tidak mengirim video.",
	"The site sent no {1}.": "Yang dikirim situsnya jenis file lain.",
	"This part is larger than {1} MB. Send a shorter one.": "Bagian ini lebih besar dari {1} MB. Ambil yang lebih pendek.",
	"This link can't be fetched: the server stops.": "Link ini tidak jadi diambil: editornya ditutup.",
	"This link can't be fetched: {1}": "Link ini tidak bisa diambil: {1}",
	"{1} can't be started: {2}": "{1} tidak bisa dijalankan: {2}",
	"the site refused it": "situsnya menolak",
	"It is not fetched any further.": "Pengambilannya dihentikan.",
	"This is not being fetched.": "Ini tidak sedang diambil.",
	"The stream does not answer with a list of its pieces.": "Siarannya tidak memberi daftar potongannya.",
	"This stream is encrypted, and can't be fetched.": "Siaran ini terkunci, jadi tidak bisa diambil.",
	"The stream has no pieces that can be fetched now.": "Belum ada bagian siaran yang bisa diambil.",
	"This stream does not say when it began. Send \"last\" for its last seconds, {1} at most.": "Siaran ini tidak memberi tahu kapan mulainya. Ambil detik terakhirnya, paling banyak {1}.",
	"The stream can give {1} to {2} s now, not {3} to {4}. Send seconds in that range, or \"last\" for its last seconds.": "Yang bisa diambil dari siaran ini sekarang detik {1} sampai {2}, bukan {3} sampai {4}.",
	"A piece of these seconds is missing at the site. Send other seconds.": "Sebagian dari detik ini hilang di situsnya. Pilih detik lain.",
	"\"{1}\" is no public address: a link has to lead to the open internet.": "\"{1}\" bukan alamat umum: linknya harus ke internet.",
	"\"url\" is a link that begins with https:// or http://, without a password in it.": "Link harus mulai dengan https:// atau http://, tanpa kata sandi di dalamnya.",
	"{1} answered {2}.": "{1} menjawab {2}.",
	"{1} sent more than {2} MB.": "{1} mengirim lebih dari {2} MB.",
	"The link leads from one address to the next without an end.": "Link ini berputar-putar tanpa ujung.",

	// Sounds and songs
	'There is no sound {1} in the library. sound.find looks for one by its name, and tells the "source" and "ref" to send.': "Suara {1} tidak ada di perpustakaan. Cari dulu dengan namanya.",
	"This sound is not in the library any more. Look for it again.": "Suara ini sudah tidak ada di perpustakaan. Cari lagi.",
	"Its answer can't be read.": "Jawabannya tidak terbaca.",
	"Nothing here can search for songs.": "Di sini belum bisa mencari lagu.",
	"Nothing here can fetch songs.": "Di sini belum bisa mengambil lagu.",
	"This sound is not there any more.": "Suara ini sudah tidak ada.",
	"There is nothing to listen to here.": "Tidak ada yang bisa didengar di sini.",
	"This is a stream that still runs, and no song.": "Ini siaran yang masih jalan, bukan lagu.",
	"This is longer than {1} minutes. Choose another one.": "Lebih panjang dari {1} menit. Pilih yang lain.",
	"The licence of this sound ({1}) does not allow it in a video that is edited or earns money. Choose another one.": "Lisensi suara ini ({1}) tidak mengizinkannya dipakai di video yang diedit atau menghasilkan uang. Pilih yang lain.",
	"The licence of this picture ({1}) does not allow it in a video that is edited or earns money. Choose another one.": "Lisensi gambar ini ({1}) tidak mengizinkannya dipakai di video yang diedit atau menghasilkan uang. Pilih yang lain.",
	"This is no picture on Commons. Send \"ref\" as media.find answers it.": "Ini bukan gambar di Commons. Kirim \"ref\" seperti jawaban media.find.",
	"This leads to \"{1}\", where nothing is fetched from.": "Link ini mengarah ke \"{1}\", dan dari situ tidak ada yang diambil.",
	"\"limit\" is how many pictures are listed, from 1 to {1}.": "\"limit\" itu jumlah gambar di daftar, dari 1 sampai {1}.",
	"\"width\" is how wide the picture may be, from 1 to {1}. Left out it is 2560.": "\"width\" itu lebar gambarnya, dari 1 sampai {1}. Kalau dikosongkan, 2560.",
	"\"lang\" is the language of a Wikipedia, as \"lang\":\"id\". Left out it is \"en\".": "\"lang\" itu bahasa Wikipedia-nya, misalnya \"lang\":\"id\". Kalau dikosongkan, \"en\".",
	"{1} is busy. Try again in a while.": "{1} sibuk. Coba lagi nanti.",
	"There is nothing to hear in this file. Choose another one.": "File ini tidak ada suaranya. Pilih yang lain.",
	"The server can't set the loudness of a sound: FFmpeg is not installed.": "Mengatur keras suara butuh FFmpeg, dan FFmpeg belum ada.",
	"What the site sent is no sound that can be read. Choose another one.": "Yang dikirim situsnya bukan suara yang terbaca. Pilih yang lain.",
	"What the site sent is no sound.": "Yang dikirim situsnya bukan suara.",
	"This sound can't be heard now ({1}).": "Suara ini belum bisa didengar ({1}).",
	"\"{1}\" has no sound.": "\"{1}\" tidak ada suaranya.",
	"The sound of \"{1}\" can't be read.": "Suara \"{1}\" tidak terbaca.",
	"FFmpeg is not installed.": "FFmpeg belum ada.",
	"FFmpeg could not be started.": "FFmpeg tidak mau jalan.",

	// The voice that reads aloud, and the voice taken out of a sound
	"The key can't be read ({1}).": "Kuncinya tidak terbaca ({1}).",
	"This is no key of {1} or {2}. Theirs begin with {3} or {4}.": "Ini bukan kunci {1} atau {2}. Kunci mereka mulai dengan {3} atau {4}.",
	"There is no key yet.": "Belum ada kunci.",
	"Groq has no voice. Paste a key of Google or OpenRouter.": "Groq tidak punya suara. Tempel kunci Google atau OpenRouter.",
	"This is no WAV file.": "Ini bukan file WAV.",
	"At most {1} minutes are heard at once.": "Paling lama {1} menit sekali dengar.",
	"{1} told no times for the words.": "{1} tidak memberi waktu tiap kata.",
	"{1} did not answer within {2} minutes.": "{1} tidak menjawab dalam {2} menit.",
	"Nothing here can speak yet. A person opens \"Voice from text\" in the Sounds tab and pastes a key of {1} or {2}, or names a program with BLOOD_TTS. Go on without a voice.": "Belum ada yang bisa membacakan. Buka suara dari teks di tab Suara, lalu tempel kunci {1} atau {2}.",
	"At most {1} characters are spoken at once, and these are {2}. Send them in parts.": "Sekali baca paling banyak {1} huruf, dan ini {2}. Bagi teksnya.",
	"A text without words can't be read aloud.": "Teks tanpa kata tidak bisa dibacakan.",
	"The voice could not be kept in the project.": "Suaranya tidak bisa disimpan di proyek.",
	"It was stopped.": "Dihentikan.",
	"This is not being worked on.": "Ini tidak sedang dikerjakan.",
	"No voice came within {1} minutes. Try a shorter text.": "Suaranya tidak datang dalam {1} menit. Coba teks yang lebih pendek.",
	"The program that speaks failed: {1}": "Program pembaca teksnya gagal: {1}",
	"The program that speaks wrote no WAV file.": "Program pembaca teksnya tidak menulis file WAV.",
	"{1} sent no sound for this text. Try it again, or in other words.": "{1} tidak mengirim suara untuk teks ini. Coba lagi, atau pakai kata lain.",
	"{1} sent no sound{2}": "{1} tidak mengirim suara{2}",
	"No answer from {1}. Is this computer online?": "{1} tidak menjawab. Komputernya tersambung internet?",
	"{1} does not take this key{2}": "{1} tidak menerima kunci ini{2}",
	"There is no credit left at {1}{2}": "Saldo di {1} habis{2}",
	"{1} has had enough for now. Try again in a while{2}": "Batas pakai {1} sudah kena. Coba lagi nanti{2}",
	"{1} refused this ({2}){3}": "{1} menolak ini ({2}){3}",
	"The answer is too large.": "Jawabannya terlalu besar.",
	"The answer of {1} can't be read.": "Jawaban {1} tidak terbaca.",
	"This can't be done here: FFmpeg is not installed.": "Ini butuh FFmpeg, dan FFmpeg belum ada.",
	"The sound can't be read: {1}": "Suaranya tidak terbaca: {1}",
	"The program that separates a voice failed: {1}": "Program pemisah suaranya gagal: {1}",
	"The program that separates a voice wrote no {1}.": "Program pemisah suaranya tidak menulis hasilnya ({1}).",
	"The {1} that the program wrote is no sound.": "Hasil dari program pemisahnya bukan suara ({1}).",
	"The {1} is {2} s long and the sound {3} s, so it would not line up.": "Hasilnya {2} detik dan suaranya {3} detik, jadi tidak akan pas ({1}).",
	"Nobody speaks in what was heard of \"{1}\", so there is no voice to take apart.": "Tidak ada yang bicara di \"{1}\", jadi tidak ada suara untuk dipisah.",
	"\"{1}\" has no words yet, and they tell when nobody speaks. Make captions of it first, or send its words with media.words; then this again.": "\"{1}\" belum didengarkan, jadi belum tahu kapan tidak ada yang bicara. Buat takarirnya dulu, lalu ulangi.",
	"Only {1} s of \"{2}\" were listened to. Make captions of the rest first, or send a part inside of that.": "Dari \"{2}\" baru detik {1} yang didengarkan. Buat takarir sisanya dulu.",

	// Cutouts and models
	"No program that finds people is installed here. The setting BLOOD_CUTOUT names it.": "Program pencari orang belum ada di sini. Pengaturan BLOOD_CUTOUT menyebut namanya.",
	"The program took longer than {1} minutes.": "Programnya lebih lama dari {1} menit.",
	"The clip can't be handed to the program: {1}": "Klipnya tidak bisa diberikan ke programnya: {1}",
	"The program for cutouts failed: {1}": "Program pemotong latarnya gagal: {1}",
	"The program for cutouts wrote no matte.": "Program pemotong latarnya tidak menulis hasil.",
	"The matte is {1} s long and the video {2} s, so it would not line up.": "Hasil potongannya {1} detik dan videonya {2} detik, jadi tidak akan pas.",
	"The cutout can't be made now ({1}).": "Latarnya belum bisa dipotong ({1}).",
	"There is too little room on the disk: the {1} needs {2} MB.": "Disk tidak cukup: modelnya butuh {2} MB.",
	"This {1} can't be fetched yet.": "Model ini belum bisa diunduh.",
	"{1} of the {2} came damaged twice. Try again later.": "{1} dua kali datang rusak. Coba lagi nanti.",
	"The {1} can't be fetched: {2}. What came is kept.": "Modelnya tidak bisa diunduh: {2}. Yang sudah datang disimpan.",
	"there is no internet": "tidak ada internet",
	"The site has another {1} than this editor knows.": "{1} di situsnya beda dari yang dikenal editor ini.",
	"The {1} is not where it was: {2} answered {3}.": "Modelnya sudah tidak di tempatnya: {2} menjawab {3}.",
	"The address of the {1} leads nowhere.": "Alamat modelnya tidak menuju ke mana pun.",
	"The {1} can't be read.": "Modelnya tidak terbaca.",

	// Projects
	"There is no such project.": "Proyek ini tidak ada.",
	"This project was deleted.": "Proyek ini sudah dihapus.",
	"There is no project in this folder.": "Tidak ada proyek di folder ini.",
	"This project can't be opened.": "Proyek ini tidak bisa dibuka.",
	"There is a project in this folder already.": "Di folder ini sudah ada proyek.",
	"There is no project file to copy.": "Tidak ada file proyek untuk disalin.",
	"This project has no picture.": "Proyek ini belum punya gambar.",
	"This project belongs to the editor before this one. It is opened as a copy, and the folder it is in is not written to.": "Proyek ini dari editor yang lama. Yang dibuka salinannya, dan folder aslinya tidak diubah.",
	"This project's file is damaged, and its latest version can't be stored now: {1}": "File proyek ini rusak, dan versi terakhirnya belum bisa disimpan: {1}",
	"The project's file was damaged. This is the version of {1} (UTC). The damaged file is kept as {2}.": "File proyeknya rusak. Ini versi {1} (UTC). File yang rusak disimpan sebagai {2}.",
	"The step log of this project can't be played: {1}": "Catatan langkah proyek ini tidak bisa dijalankan: {1}",
	"This project was last changed in a newer version of the editor. That version opens it.": "Proyek ini terakhir diubah di versi editor yang lebih baru. Bukanya di versi itu.",
	"There is no earlier text of this project that this version opens.": "Tidak ada isi lama proyek ini yang bisa dibuka versi ini.",
	"A newer version of the editor changed this project: that one can take its loose files away.": "Proyek ini diubah versi editor yang lebih baru: file sisanya dibersihkan di versi itu.",
	"Only the version of the editor that wrote this project makes its picture.": "Gambar proyek ini dibuat versi editor yang menulisnya.",
	"This version is not here any more.": "Versi ini sudah tidak ada.",
	"{1} bytes at the end of the step log were not whole and were left out.": "{1} byte di akhir catatan langkah tidak utuh dan dilewati.",
	"The project's file was changed by another program.": "File proyeknya diubah program lain.",
	"The project's file was changed by another program. The {1} step{2} made here since its last save {3} kept in {4}.": "File proyeknya diubah program lain. {1} langkah sejak terakhir disimpan ada di {4}.",
	"This project is closing here: ask again.": "Proyek ini sedang ditutup. Coba lagi.",
	"The project is loaded again here: ask again.": "Proyek ini sedang dimuat ulang. Coba lagi.",
	"This window was away for too long to follow step by step.": "Jendela ini terlalu lama terputus, jadi proyeknya dimuat ulang.",
	"A file of this project is in use, so nothing was deleted ({1}). Close what plays it and try again.": "File proyek ini sedang dipakai, jadi tidak ada yang dihapus ({1}). Tutup pemutarnya, lalu coba lagi.",
	"The project can't be opened.": "Proyeknya tidak bisa dibuka.",
	"The server runs another version of the editor.": "Servernya menjalankan versi editor yang lain.",
	"The server refused this step.": "Server menolak langkah ini.",
	"The server refused this step while this window could not hear it.": "Server menolak langkah ini saat jendela ini terputus.",
	"The server is heard again. Nothing is lost.": "Server tersambung lagi. Tidak ada yang hilang.",
	"A change made before this page loaded again can't be done any more: {1}": "Perubahan sebelum halaman dimuat ulang tidak bisa dilakukan lagi: {1}",
	"The server failed: {1}": "Servernya gagal: {1}",
	"The editor failed: {1}": "Editornya gagal: {1}",

	// A project as one file
	"This project file can't be opened: {1}.": "File proyek ini tidak bisa dibuka: {1}.",
	"it is no project file, or it is damaged": "ini bukan file proyek, atau filenya rusak",
	"it holds something that is no file": "ada isinya yang bukan file",
	"a length in it makes no sense": "ada ukuran yang tidak masuk akal",
	"it ends too early: it was not copied or downloaded whole": "filenya terpotong: belum tersalin atau terunduh utuh",
	"it holds \"{1}\", which has no place in it": "di dalamnya ada \"{1}\" yang tidak seharusnya ada",
	"a part of it is too large": "ada bagiannya yang terlalu besar",
	"what it says of itself can't be read": "keterangannya tidak terbaca",
	"another program made it": "file ini dibuat program lain",
	"its list is missing": "daftar isinya tidak ada",
	"it is from a newer version of the editor": "ini dari versi editor yang lebih baru",
	"its list makes no sense": "daftar isinya tidak masuk akal",
	"its list and what is in it are not the same": "daftar dan isinya tidak sama",
	"\"{1}\" in it is not what its list says": "\"{1}\" di dalamnya tidak sesuai daftarnya",
	"its timeline can't be read": "timeline-nya tidak terbaca",
	"\"{1}\" in it is no video, picture, sound, 3D model, file of colors or font": "\"{1}\" di dalamnya bukan video, gambar, suara, model 3D, file warna, atau font",
	"\"{1}\" is too long a name.": "Nama \"{1}\" terlalu panjang.",
	"\"{1}\" changed while it was read. Try again.": "\"{1}\" berubah saat dibaca. Coba lagi.",
	"There is a project \"{1}\" here already, and it is not replaced.": "Proyek \"{1}\" sudah ada di sini, dan tidak ditimpa.",

	// Templates
	"This template is larger than {1} kB. Save fewer clips.": "Template ini lebih besar dari {1} kB. Simpan lebih sedikit klip.",
	"A template can't be kept as \"{1}\". Send another name.": "Template tidak bisa disimpan dengan nama \"{1}\". Pakai nama lain.",
	"A clip of this template plays \"{1}\", which is not among the files of the project. Leave that clip out, or bring the file in: media.list shows them.": "Ada klip di template ini yang memutar \"{1}\", dan file itu tidak ada di proyek. Lepas klipnya, atau masukkan filenya.",
	"This template plays {1} files, and {2} is the most. Save fewer clips.": "Template ini memakai {1} file, paling banyak {2}. Simpan lebih sedikit klip.",
	"The file \"{1}\" of this template is not where it was. media.found looks for it; or leave its clip out.": "File \"{1}\" di template ini sudah tidak di tempatnya. Cari filenya dulu, atau lepas klipnya.",
	"The files of this template are {1} MB together, and {2} is the most. Leave out the clips that play long videos.": "File di template ini {1} MB, paling banyak {2}. Lepas klip dari video yang panjang.",
	"\"{1}\", which this template plays, is gone from {2}. Save the template again where the file is.": "\"{1}\" yang dipakai template ini sudah tidak ada. Simpan lagi templatenya dari proyek yang punya filenya.",

	// Tools of others (app/tools.js)
	"What {1} sent is not the file it should be": "Yang dikirim {1} bukan file yang seharusnya",
	"{1} answered {2}": "{1} menjawab {2}",
	"There is no checksum for yt-dlp": "Tidak ada angka pemeriksa untuk yt-dlp",

	// Any line about one file
	"\"{1}\": {2}": "\"{1}\": {2}",
};

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let patterns = null;

/** The line in Indonesian, or null when nothing here knows it. */
export function indonesianOf(line) {
	if (Object.hasOwn(LINES, line)) return LINES[line];
	patterns ??= Object.entries(LINES)
		.filter(([english]) => english.includes("{1}"))
		// The longest first: a short line may say the beginning of a longer one.
		.sort(([a], [b]) => b.length - a.length)
		.map(([english, indonesian]) => [RegExp(`^${english.split(/\{\d\}/).map(escaped).join("(.*?)")}$`, "s"), indonesian]);
	for (const [pattern, indonesian] of patterns) {
		const found = pattern.exec(line);
		if (found) return indonesian.replace(/\{(\d)\}/g, (_, at) => indonesianOf(found[at]) ?? found[at]);
	}
	return null;
}

/** The server's line in the page's language. */
export const inWords = (line) => (document.documentElement.lang === "id" && typeof line === "string" ? (indonesianOf(line) ?? line) : line);

/** A failure with the server's reason. */
export const refusedFor = (why, more) => Object.assign(Error(inWords(why)), { english: why }, more);
