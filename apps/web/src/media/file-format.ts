// Formats the editor cannot read, told apart by their first bytes, so a refusal says what the file is
// and what to convert it to instead of a reason that misleads ("no video track", or none at all).

/** Brands of HEIC/HEIF photos: they share the MP4 box layout, but most browsers cannot decode them. */
export const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

export const HEIF_UNSUPPORTED = "HEIC/HEIF photos are not supported; use a JPEG or PNG of it";
export const VIDEO_CONTAINER_UNSUPPORTED = "This video's file format (AVI, FLV, WMV or MPG) is not supported; convert it to MP4";

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** A HEIC/HEIF photo, or a video container the editor's reader does not open, by the file's first bytes. */
export function sniffUnreadableFormat(bytes: Uint8Array): "heif" | "video container" | null {
	if (ascii(bytes, 4, 8) === "ftyp") {
		const brands = [ascii(bytes, 8, 12), ...Array.from({ length: 6 }, (_, i) => ascii(bytes, 16 + i * 4, 20 + i * 4))];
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
	return null;
}

/** The reason to give for a file the editor could not read, when its format explains it; null otherwise. */
export async function unreadableFormatReason(file: Blob): Promise<string | null> {
	// A file that cannot be read now (moved, revoked) keeps the reason it already failed with.
	const bytes = await file.slice(0, 48).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
	if (!bytes) return null;
	const format = sniffUnreadableFormat(bytes);
	if (format === "heif") return HEIF_UNSUPPORTED;
	if (format === "video container") return VIDEO_CONTAINER_UNSUPPORTED;
	return null;
}
