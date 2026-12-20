// Formats the editor cannot read, told apart by their first bytes, so a refusal says what the file is
// and what to convert it to instead of a reason that misleads ("no video track", or none at all).

/** Brands of HEIC/HEIF photos: they share the MP4 box layout, but most browsers cannot decode them. */
export const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

export const HEIF_UNSUPPORTED = "HEIC/HEIF photos are not supported; use a JPEG or PNG of it";
export const VIDEO_CONTAINER_UNSUPPORTED = "This video's file format (AVI, FLV, WMV, MPG or MXF) is not supported; convert it to MP4";
export const UNFINISHED_RECORDING = "This recording did not finish: the file has no index at its end, so its length and tracks cannot be read. Import a finished recording, or repair a copy with a recovery tool.";

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The brands an MP4-style file lists in its `ftyp` box (major, then compatible), from its first bytes. */
const ftypBrands = (bytes: Uint8Array) => ascii(bytes, 4, 8) === "ftyp"
	? [ascii(bytes, 8, 12), ...Array.from({ length: 6 }, (_, i) => ascii(bytes, 16 + i * 4, 20 + i * 4))]
	: [];
/** Brands of still pictures in the MP4 box layout (HEIF, AVIF): they have no `moov` by design. */
const IMAGE_BRANDS = new Set([...HEIF_BRANDS, "avif", "avis", "miaf"]);

/** A HEIC/HEIF photo, or a video container the editor's reader does not open, by the file's first bytes. */
export function sniffUnreadableFormat(bytes: Uint8Array): "heif" | "video container" | null {
	if (ascii(bytes, 4, 8) === "ftyp") {
		const brands = ftypBrands(bytes);
		// An AVIF also lists the general image brand (mif1) the HEIF set holds; browsers decode AVIF.
		if (brands.some((brand) => brand === "avif" || brand === "avis")) return null;
		return brands.some((brand) => HEIF_BRANDS.has(brand)) ? "heif" : null;
	}
	if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "AVI ") return "video container";
	if (ascii(bytes, 0, 3) === "FLV") return "video container";
	// ASF (WMV, WMA): its header object's GUID.
	if ([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11].every((byte, i) => bytes[i] === byte)) return "video container";
	// An MPEG program stream (MPG, VOB): a pack header.
	if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0xba) return "video container";
	// MXF, of cameras for broadcast: a partition pack's key.
	if ([0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05, 0x01, 0x01, 0x0d, 0x01, 0x02].every((byte, i) => bytes[i] === byte)) return "video container";
	return null;
}

/** Boxes an MP4 or QuickTime file can start with. */
const FIRST_BOXES = new Set(["ftyp", "wide", "mdat", "free", "skip", "junk", "moov", "pnot", "uuid"]);
/** A walk this long without reaching the end gives up: the file is not judged. */
const MAX_BOXES = 64;

/**
 * Whether an MP4 or MOV file ends without its index (the `moov` box): a recording stopped before it was
 * finished, or a file cut short before its index. It keeps its data, but its tracks cannot be read.
 * Walks the top-level box headers to the end of the file, reading 16 bytes for each.
 */
export async function missesMovieIndex(file: Blob): Promise<boolean> {
	let offset = 0;
	for (let count = 0; count < MAX_BOXES; count++) {
		if (offset >= file.size) return count > 0;
		const head = await file.slice(offset, offset + 16).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
		if (!head || head.length < 8) return false;
		const type = ascii(head, 4, 8);
		if (type === "moov" || (count === 0 && !FIRST_BOXES.has(type)) || !/^[\x20-\x7e]{4}$/.test(type)) return false;
		const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
		let size = view.getUint32(0);
		if (size === 1) {
			if (head.length < 16) return false;
			// A writer stopped before it filled in the size leaves 0: the box runs to the end.
			size = Number(view.getBigUint64(8)) || file.size - offset;
		} else if (size === 0) size = file.size - offset;
		if (size < 8) return false;
		offset += size;
	}
	return false;
}

/** Whether a file is a video in a container the editor's reader does not open, but FFmpeg does. */
export async function isOtherVideoContainer(file: Blob): Promise<boolean> {
	const bytes = await file.slice(0, 16).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
	return bytes !== null && sniffUnreadableFormat(bytes) === "video container";
}

/** The reason to give for a file the editor could not read, when its format explains it; null otherwise. */
export async function unreadableFormatReason(file: Blob): Promise<string | null> {
	// A file that cannot be read now (moved, revoked) keeps the reason it already failed with.
	const bytes = await file.slice(0, 48).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
	if (!bytes) return null;
	const format = sniffUnreadableFormat(bytes);
	if (format === "heif") return HEIF_UNSUPPORTED;
	if (format === "video container") return VIDEO_CONTAINER_UNSUPPORTED;
	if (!ftypBrands(bytes).some((brand) => IMAGE_BRANDS.has(brand)) && await missesMovieIndex(file)) return UNFINISHED_RECORDING;
	return null;
}
