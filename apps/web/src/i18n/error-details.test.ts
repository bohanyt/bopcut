import { expect, test } from "bun:test";
import { normalizeSectionRequest } from "@/retrieval/time";
import { frameTookTooLong } from "@/services/renderer/render-queue";
import { getDraftRejectionDescription, localizeErrorDetail } from "./error-details";
import { createTranslator } from "./translate";
import { GIF_SERVER_UNREACHABLE } from "@/export/gif";
import { GIF_DISK_FILLED, GIF_NO_SPACE, GIF_UPLOAD_STALLED } from "@/export/gif-export-server";

const t = createTranslator("id");

test("localizes retrieval validation at the display boundary", () => {
	const request = normalizeSectionRequest({ url: "bad link" }, 60);
	if (request.ok) throw new Error("Invalid link was accepted");
	expect(request.error).toBe("url must be an http(s) link");
	expect(localizeErrorDetail(request.error, t)).toBe("Gunakan tautan HTTP atau HTTPS.");
});

test("an FFmpeg without an encoder, or one that cannot start, is said in Indonesian (#1607)", () => {
	expect(localizeErrorDetail("FFmpeg on this computer has no VP9 (libvpx-vp9) encoder. Install an FFmpeg build that includes it, then import again.", t))
		.toBe("FFmpeg di komputer ini tidak punya encoder VP9 (libvpx-vp9). Instal versi FFmpeg yang menyertakannya, lalu impor lagi.");
	expect(localizeErrorDetail("FFmpeg could not start on this computer (exit code 3221225781). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy.", t))
		.toBe("FFmpeg tidak bisa berjalan di komputer ini (kode keluar 3221225781). Instal ulang FFmpeg, atau atur BOPENCUT_FFMPEG ke salinan yang berfungsi.");
	expect(localizeErrorDetail("FFprobe could not start on this computer (exit code 1). Reinstall FFmpeg, or set BOPENCUT_FFPROBE to a working copy.", t))
		.toBe("FFprobe tidak bisa berjalan di komputer ini (kode keluar 1). Instal ulang FFmpeg, atau atur BOPENCUT_FFPROBE ke salinan yang berfungsi.");
});

test("preserves interpolation values and unknown diagnostics", () => {
	expect(localizeErrorDetail("section is 80 s; the limit is 60 s (whole videos are not fetched)", t))
		.toBe("Bagian ini berdurasi 80 dtk. Batasnya 60 dtk. Video utuh tidak diunduh.");
	expect(localizeErrorDetail("nothing was downloaded: the link has no video, is a live stream that is still running, or is longer than 30:00", t))
		.toBe("Tidak ada yang terunduh: tautannya tidak berisi video, siarannya masih berlangsung, atau videonya lebih dari 30:00.");
	expect(localizeErrorDetail("the live stream has not reached 9:30 yet; it can give 8:20 to 9:20 now", t))
		.toBe("Siaran langsungnya belum sampai 9:30. Sekarang yang bisa diambil 8:20 sampai 9:20.");
	expect(localizeErrorDetail("the live stream no longer goes back to 1:08:10.5; it can give 2:08:20 to 3:08:20 now, and the rest once its replay is available", t))
		.toBe("Siaran langsungnya sudah tidak bisa mundur ke 1:08:10.5. Sekarang yang bisa diambil 2:08:20 sampai 3:08:20, sisanya setelah rekamannya tersedia.");
	expect(localizeErrorDetail("Storage failed (500): EBUSY", t)).toBe("Penyimpanan gagal (HTTP 500): EBUSY");
	expect(localizeErrorDetail('Storage failed (400): {"error":"Error: Invalid id"}', t)).toBe("Penyimpanan gagal (HTTP 400): Error: Invalid id");
	// A full disk is said in words, for a save and for an import.
	for (const [status, error] of [[400, "Error: ENOSPC: no space left on device, write"], [507, "The disk with the projects folder is full (0 MB free): /data. Free some space, then import the file again."]])
		expect(localizeErrorDetail(`Storage failed (${status}): ${JSON.stringify({ error })}`, t)).toBe(t("storage.diskFull"));
	expect(localizeErrorDetail("EIO", t)).toBe("EIO");
	// Said under a refused import's name (#1434).
	expect(localizeErrorDetail("The file does not have a finite audio duration", t)).toBe("Durasi audio dalam file ini tidak valid");
});

test("localizes snapshot and draft errors without dropping what the user can do next", () => {
	expect(localizeErrorDetail("Project is empty", t)).toBe(t("export.empty"));
	expect(localizeErrorDetail("Clipboard image copy is not supported in this browser", t))
		.toBe(t("preview.clipboardUnavailable"));
	expect(localizeErrorDetail("Some selected elements were not found in the scene", t))
		.toBe(t("timeline.compoundSelectionMissing"));
	expect(localizeErrorDetail("These clips cannot be grouped without changing the layer order. Include the overlapping clips or select fewer clips.", t))
		.toBe(t("timeline.compoundLayerConflict"));
	// A snapshot frame that drew too long (see frameDeadline).
	expect(localizeErrorDetail(frameTookTooLong(60_000), t)).toBe(t("render.frameTookTooLong", { seconds: 60 }));
	expect(localizeErrorDetail("The 9000 × 1080 canvas exceeds this graphics device’s limit of 8192 pixels per side. Reduce the canvas size in Project Settings.", t))
		.toBe(t("settings.canvasOverLimit", { width: 9000, height: 1080, max: 8192 }));
});

test("a draft for a scene the project no longer has says so, without the agent's tool name", () => {
	const shown = localizeErrorDetail("no scene 3f2a in this project (list_mixes lists them); nothing was applied", t);
	expect(shown).toBe("Scene untuk draf ini tidak ada di proyek ini (mungkin sudah dihapus). Draf gagal diterapkan. Minta agen mengirim ulang draf untuk scene yang ada.");
	expect(localizeErrorDetail("no scene 3f2a in this project (list_mixes lists them); nothing was applied", createTranslator("en")))
		.toBe("The scene this draft is for is not in this project (it may have been deleted). The draft was not applied. Ask the agent to send it again for a scene that exists.");
	// Answers to the agent (exports, frames) are not draft refusals and stay as they are.
	expect(localizeErrorDetail("no scene 3f2a in this project (list_mixes lists them)", t)).toBe("no scene 3f2a in this project (list_mixes lists them)");
});

test("a bundle asset that could not be imported is shown with its translated reason", () => {
	expect(localizeErrorDetail("Failed to save asset: hunt-media/clip.mp4: H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM.", t))
		.toBe("Gagal mengimpor hunt-media/clip.mp4: H.264 tidak bisa didekode di browser ini. Buka editor di Chrome, Edge, atau Safari, atau ubah file ke VP9 WebM.");
	expect(localizeErrorDetail("Failed to save asset: notes.txt: The file type is not supported", t)).toBe("Gagal mengimpor notes.txt: Jenis file tidak didukung.");
	expect(localizeErrorDetail("Failed to save asset: a.mp4: EIO", t)).toBe("Gagal mengimpor a.mp4: EIO");
});

test("keeps a stale atomic draft reason, recovery instructions, result file and cleanup warning together", () => {
	const error = "an op of this atomic draft failed; nothing was applied";
	expect(getDraftRejectionDescription({ error, stale: true, cleanupFailed: true }, t)).toBe([
		t("agentToast.atomicFailed"),
		t("agentToast.retryDraft"),
		t("agentToast.draftDetails"),
		t("agentToast.cleanupFailed"),
	].join(" "));
	expect(getDraftRejectionDescription({ error, stale: false, cleanupFailed: false }, t))
		.toBe([t("agentToast.atomicFailed"), t("agentToast.draftDetails")].join(" "));
});

test("localizes why a GIF stayed a still picture, and a request the editor's server refused (#1606)", () => {
	expect(localizeErrorDetail("GIFs larger than 256 MB are not converted", t)).toBe("GIF lebih besar dari 256 MB tidak diubah.");
	expect(localizeErrorDetail("The GIF has too many pixels to convert (8000x8000, 900 frames)", t)).toBe("Piksel GIF ini terlalu banyak untuk diubah (8000x8000, 900 frame).");
	expect(localizeErrorDetail("The GIF would become a video larger than 512 MB", t)).toBe("GIF ini akan menjadi video lebih besar dari 512 MB.");
	expect(localizeErrorDetail("The GIF was not converted within 10 minutes", t)).toBe("GIF tidak selesai diubah dalam 10 menit.");
	expect(localizeErrorDetail("The upload stopped before it finished. Check the connection, then import the file again.", t)).toBe("Pengunggahan berhenti sebelum selesai. Periksa koneksi, lalu impor file ini lagi.");
	expect(localizeErrorDetail("The GIF could not be converted: ffmpeg failed: x", t)).toBe("GIF gagal diubah: ffmpeg failed: x");
	// A full disk on the editor's server (#1609).
	expect(localizeErrorDetail("Not enough free disk space to convert this file: 7048 MB needed, 3000 MB free. Free some space, then import again.", t))
		.toBe("Ruang disk tidak cukup untuk mengubah file ini: perlu 7048 MB, tersisa 3000 MB. Kosongkan ruang disk, lalu impor lagi.");
	expect(localizeErrorDetail("The disk filled up while the file was converted (12 MB free). Free some space, then import again.", t))
		.toBe("Disk penuh saat file ini diubah (tersisa 12 MB). Kosongkan ruang disk, lalu impor lagi.");
	expect(localizeErrorDetail("The disk filled up while the file was converted. Free some space, then import again.", t))
		.toBe("Disk penuh saat file ini diubah. Kosongkan ruang disk, lalu impor lagi.");
	expect(localizeErrorDetail("The file is not a GIF", t)).toBe("File ini bukan GIF.");
	expect(localizeErrorDetail("The GIF has no frames to convert", t)).toBe("GIF ini tidak punya frame untuk diubah.");
	expect(localizeErrorDetail("The GIF is missing frame timing", t)).toBe("GIF ini tidak punya waktu frame.");
	expect(localizeErrorDetail("This server only answers to requests addressed to this machine (localhost).", t))
		.toBe("Server ini hanya menjawab permintaan ke komputer ini (localhost). Buka editor di komputer yang menjalankan bopcut.");
	expect(localizeErrorDetail("Requests from other sites are refused.", t)).toBe("Permintaan dari situs lain ditolak.");
});

test("a GIF export the editor's server could not make is said in Indonesian, with what to change (#1710)", () => {
	expect(localizeErrorDetail(GIF_SERVER_UNREACHABLE, t)).toBe("Server editor tidak bisa dihubungi untuk membuat GIF. Pastikan server berjalan, lalu ekspor lagi.");
	expect(localizeErrorDetail(GIF_NO_SPACE, t)).toBe("Ruang disk tidak cukup untuk membuat GIF. Kosongkan ruang disk, lalu ekspor lagi.");
	expect(localizeErrorDetail(GIF_DISK_FILLED, t)).toBe("Disk penuh saat GIF dibuat. Kosongkan ruang disk, lalu ekspor lagi.");
	expect(localizeErrorDetail("Videos larger than 1024 MB are not made into a GIF", t))
		.toBe("Video lebih besar dari 1024 MB tidak dibuat menjadi GIF. Pilih ukuran lebih kecil atau timeline lebih pendek.");
	expect(localizeErrorDetail("The GIF would be larger than 256 MB. Choose a smaller width, a lower frame rate or a shorter timeline.", t))
		.toBe("GIF akan lebih besar dari 256 MB. Pilih ukuran lebih kecil, frame rate lebih rendah, atau timeline lebih pendek.");
	expect(localizeErrorDetail("The GIF was not made within 10 minutes", t)).toBe("GIF tidak selesai dibuat dalam 10 menit.");
	expect(localizeErrorDetail("The GIF could not be made: ffmpeg failed: Invalid data", t)).toBe("GIF gagal dibuat: ffmpeg failed: Invalid data");
	expect(localizeErrorDetail("The GIF could not be made (500)", t)).toBe("GIF gagal dibuat: HTTP 500");
	expect(localizeErrorDetail(GIF_UPLOAD_STALLED, t)).toBe("Video berhenti terkirim ke server editor sebelum GIF dibuat. Ekspor lagi.");
});

test("localizes why a video was not converted on the editor's server (#1605)", () => {
	expect(localizeErrorDetail("The video could not be converted: ffmpeg failed: Invalid data found", t))
		.toBe("Video gagal diubah: ffmpeg failed: Invalid data found");
	expect(localizeErrorDetail("The video was not converted within 180 minutes", t)).toBe("Video tidak selesai diubah dalam 180 menit.");
	expect(localizeErrorDetail("Videos larger than 16384 MB are not converted", t)).toBe("Video lebih besar dari 16384 MB tidak diubah.");
	expect(localizeErrorDetail("The converted video would be larger than 16384 MB", t)).toBe("Hasil ubahan video akan lebih besar dari 16384 MB.");
	expect(localizeErrorDetail("The file has no video to convert", t)).toBe("File ini tidak punya video untuk diubah.");
	expect(localizeErrorDetail("Converting this video needs FFmpeg, which was not found. Install it, restart the editor, then import the file again.", t))
		.toBe("Video ini perlu FFmpeg untuk diubah, tetapi FFmpeg tidak ditemukan. Instal FFmpeg, mulai ulang editor, lalu impor file ini lagi.");
	expect(localizeErrorDetail("Failed to save asset: takes/cam.mov: The video could not be converted: ffprobe failed: x", t))
		.toBe(t("agentImport.assetFailed", { path: "takes/cam.mov", detail: "Video gagal diubah: ffprobe failed: x" }));
});

test("advice for a codec that can be transparent names VP9 WebM with alpha, in both languages (#1643)", () => {
	const detail = "SHQ7 cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none.";
	expect(localizeErrorDetail(detail, t)).toBe("SHQ7 tidak bisa didekode di browser ini. Ubah ke VP9 WebM dengan alpha agar latarnya tetap transparan, atau ke H.264 MP4 kalau tidak ada bagian transparan.");
	expect(localizeErrorDetail(`Failed to save asset: takes/cam.mov: ${detail}`, t))
		.toBe(t("agentImport.assetFailed", { path: "takes/cam.mov", detail: localizeErrorDetail(detail, t) }));
	// Other codecs keep the H.264 advice.
	expect(localizeErrorDetail("APCH cannot be decoded in this browser. Convert it to H.264 MP4.", t)).toBe("APCH tidak bisa didekode di browser ini. Ubah ke H.264 MP4.");
});

test("localizes why a LUT file was refused, and the draft error around it (#1809)", () => {
	expect(localizeErrorDetail("The file is not a LUT: it has no LUT_3D_SIZE or LUT_1D_SIZE before its colors", t)).toBe("File ini bukan LUT: jumlah langkah warnanya tidak disebutkan.");
	expect(localizeErrorDetail("The LUT is damaged: line 12 cannot be read", t)).toBe("LUT rusak: baris 12 tidak bisa dibaca.");
	expect(localizeErrorDetail("The LUT is damaged: it has 7 colors instead of 8", t)).toBe("LUT rusak: isinya 7 warna, seharusnya 8.");
	expect(localizeErrorDetail("A 3D LUT can have 2 to 65 steps per side, not 129", t)).toBe("LUT 3D bisa punya 2 sampai 65 langkah per sisi, bukan 129.");
	expect(localizeErrorDetail("Failed to save asset: luts/film.cube: The LUT is damaged: line 12 cannot be read", t))
		.toBe(t("agentImport.assetFailed", { path: "luts/film.cube", detail: "LUT rusak: baris 12 tidak bisa dibaca." }));
});

test("localizes what a speech-to-text service answered (#5)", () => {
	expect(localizeErrorDetail("The speech-to-text service on this computer does not answer at http://127.0.0.1:8000. Start it and try again.", t))
		.toBe("Program speech-to-text di komputer ini tidak menjawab di http://127.0.0.1:8000. Nyalakan dulu, lalu coba lagi.");
	expect(localizeErrorDetail("The speech-to-text service answered 401: Invalid API Key", t)).toBe("Layanan speech-to-text menolak dengan error 401: Invalid API Key");
	expect(localizeErrorDetail("The speech-to-text service answered 500", t)).toBe("Layanan speech-to-text menolak dengan error 500.");
	expect(localizeErrorDetail("The speech-to-text service sent no word timings.", t)).toBe(t("speech.noTimings"));
	expect(localizeErrorDetail("The speech-to-text service took too long to answer.", t)).toBe(t("speech.tookTooLong"));
	expect(localizeErrorDetail("The recording is too long to transcribe in one request (about an hour at most).", t)).toBe(t("speech.tooLong"));
});

test("localizes why a project file was not opened (#1990)", () => {
	expect(localizeErrorDetail("“Trip / day 1” is already here. Open it from the projects page, or delete it first to open this copy instead.", t))
		.toBe("“Trip / day 1” sudah ada di sini. Buka dari halaman proyek, atau hapus dulu untuk membuka salinan ini.");
	expect(localizeErrorDetail("The project file was cut off before its end: it was not saved or sent whole.", t)).toBe("File proyek terpotong sebelum selesai: tidak tersimpan atau terkirim utuh.");
	expect(localizeErrorDetail("media/m1.mp4 in the project file is damaged.", t)).toBe("media/m1.mp4 di dalam file proyek rusak.");
	expect(localizeErrorDetail("This is not a bopcut project file.", t)).toBe("Ini bukan file proyek bopcut.");
});
