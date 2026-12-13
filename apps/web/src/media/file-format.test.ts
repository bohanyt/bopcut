import { expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { storageService } from "@/services/storage/service";
import { localizeErrorDetail } from "@/i18n/error-details";
import { createTranslator } from "@/i18n/translate";
import { UNFINISHED_RECORDING, missesMovieIndex, unreadableFormatReason } from "./file-format";
import { processMediaFile } from "./processing";

/** An MP4/QuickTime box: its 32-bit size, type and payload. `size` overrides the size field (0: to the end). */
function box(type: string, payload = 8, size?: number): Uint8Array {
	const bytes = new Uint8Array(8 + payload);
	new DataView(bytes.buffer).setUint32(0, size ?? bytes.length);
	bytes.set(Array.from(type, (c) => c.charCodeAt(0)), 4);
	return bytes;
}

/** An `mdat` with a 64-bit size field: `large` 0 is what a writer stopped before it finished leaves. */
function largeMdat(large: number, payload = 32): Uint8Array {
	const bytes = new Uint8Array(16 + payload);
	const view = new DataView(bytes.buffer);
	view.setUint32(0, 1);
	bytes.set([0x6d, 0x64, 0x61, 0x74], 4);
	view.setBigUint64(8, BigInt(large));
	return bytes;
}

const blob = (...parts: Uint8Array[]) => new Blob(parts as BlobPart[]);

/** The blob, counting the bytes each read asks for. */
function counted(file: Blob): { file: Blob; reads: number[] } {
	const reads: number[] = [];
	return {
		reads,
		file: {
			size: file.size,
			slice: (start: number, end: number) => {
				reads.push(end - start);
				return file.slice(start, end);
			},
		} as Blob,
	};
}

test("a recording without its index is told apart by walking its box headers, 16 bytes at a time (#1631)", async () => {
	// Stopped while recording: data, and no moov.
	const unfinished = counted(blob(box("ftyp", 12), box("wide", 0), box("mdat", 4096)));
	expect(await missesMovieIndex(unfinished.file)).toBe(true);
	expect(unfinished.reads.every((size) => size <= 16)).toBe(true);
	expect(unfinished.reads).toHaveLength(3);
	// A writer that never filled in the data size (32-bit 0, or a 64-bit 0).
	expect(await missesMovieIndex(blob(box("wide", 0), box("mdat", 64, 0)))).toBe(true);
	expect(await missesMovieIndex(blob(box("ftyp", 12), largeMdat(0)))).toBe(true);
	// A file cut short: the data box says it is longer than what is there.
	expect(await missesMovieIndex(blob(box("ftyp", 12), box("mdat", 64, 1_000_000)))).toBe(true);
	// Finished files: the index at the end or at the start.
	expect(await missesMovieIndex(blob(box("ftyp", 12), box("mdat", 4096), box("moov", 64)))).toBe(false);
	expect(await missesMovieIndex(blob(box("ftyp", 12), box("moov", 64), largeMdat(48)))).toBe(false);
	// Not an MP4 or MOV at all, or nothing to judge.
	expect(await missesMovieIndex(blob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0)))).toBe(false);
	expect(await missesMovieIndex(blob(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0)))).toBe(false);
	expect(await missesMovieIndex(blob())).toBe(false);
	// A box header that is not one (a size under 8, a type that is not text) stops the walk unjudged.
	expect(await missesMovieIndex(blob(box("ftyp", 12), box("mdat", 8, 4)))).toBe(false);
	expect(await missesMovieIndex(blob(box("ftyp", 12), Uint8Array.of(0, 0, 0, 16, 0xff, 0, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0)))).toBe(false);
	// A walk that does not reach the end in 64 boxes is not judged.
	expect(await missesMovieIndex(blob(box("ftyp", 12), ...Array.from({ length: 70 }, () => box("free", 0))))).toBe(false);
	expect(await unreadableFormatReason(blob(box("ftyp", 12), box("mdat", 64)))).toBe(UNFINISHED_RECORDING);
	// AVIF and HEIF pictures share the layout and have no moov by design: they are not recordings.
	const brand = (major: string, compatible: string) => {
		const ftyp = box("ftyp", 12);
		ftyp.set(Array.from(major + "\0\0\0\0" + compatible, (c) => c.charCodeAt(0)), 8);
		return ftyp;
	};
	expect(await unreadableFormatReason(blob(brand("avif", "mif1"), box("meta", 32), box("mdat", 64)))).toBeNull();
	expect(await unreadableFormatReason(blob(brand("avis", "msf1"), box("meta", 32), box("mdat", 64)))).toBeNull();
	expect(await unreadableFormatReason(blob(brand("qt  ", "qt  "), box("wide", 0), box("mdat", 64)))).toBe(UNFINISHED_RECORDING);
});

test("an unfinished recording says it did not finish instead of that it has no video, in both languages (#1631)", async () => {
	const errors = spyOn(toast, "error");
	const storage = spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" });
	const failures: string[] = [];
	try {
		const file = new File([blob(box("wide", 0), box("mdat", 4096, 0))], "camera (150).mov", { type: "video/quicktime" });
		expect(await processMediaFile({ file, signal: new AbortController().signal, onFailure: (why) => failures.push(why) })).toBeNull();
		expect(failures).toEqual([UNFINISHED_RECORDING]);
		expect(errors).toHaveBeenCalledWith("Couldn't process camera (150).mov", { description: UNFINISHED_RECORDING });
		expect(localizeErrorDetail(UNFINISHED_RECORDING, createTranslator("id"))).toStartWith("Rekaman ini tidak selesai");
	} finally {
		errors.mockRestore();
		storage.mockRestore();
	}
});
