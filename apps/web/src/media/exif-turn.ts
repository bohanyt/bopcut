// How a photo is turned when it is seen: phones save the sensor's picture and note the turn beside it (EXIF
// orientation, 1 to 8). A browser applies it; a canvas on the server does so for some files and not for others.

/** The tag that says it, in the first folder of the photo's TIFF notes. */
const ORIENTATION = 0x0112;
const MAX_ENTRIES = 512;
const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

/** Where the orientation is noted, and what it is. */
function orientationIn(notes: Uint8Array): { at: number; little: boolean; value: number } | null {
	const little = ascii(notes, 0, 2) === "II";
	if ((!little && ascii(notes, 0, 2) !== "MM") || notes.length < 14) return null;
	const view = new DataView(notes.buffer, notes.byteOffset, notes.byteLength);
	const folder = view.getUint32(4, little);
	if (folder + 2 > notes.length) return null;
	const count = Math.min(MAX_ENTRIES, view.getUint16(folder, little));
	for (let entry = folder + 2, left = count; left > 0 && entry + 12 <= notes.length; entry += 12, left--) {
		if (view.getUint16(entry, little) !== ORIENTATION) continue;
		const value = view.getUint16(entry + 8, little);
		return value >= 1 && value <= 8 ? { at: entry + 8, little, value } : null;
	}
	return null;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
/** The checksum a PNG keeps behind each of its parts, over the part's name and content. */
export const pngChecksum = (bytes: Uint8Array) => { let sum = 0xffffffff; for (const byte of bytes) sum = CRC[(sum ^ byte) & 255] ^ (sum >>> 8); return ~sum >>> 0; };

/** The part of a JPEG, PNG or WebP that holds its EXIF notes, from their TIFF header on; `sealed` is what a PNG has a checksum of. */
function exifNotes(bytes: Uint8Array): { notes: Uint8Array; sealed?: Uint8Array } | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes[0] === 0xff && bytes[1] === 0xd8) {
		for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
			const end = at + 2 + view.getUint16(at + 2);
			if (bytes[at + 1] === 0xe1 && ascii(bytes, at + 4, 4) === "Exif") return { notes: bytes.subarray(at + 10, end) };
			at = end;
		}
		return null;
	}
	const png = ascii(bytes, 1, 3) === "PNG";
	if (!png && ascii(bytes, 8, 4) !== "WEBP") return null;
	for (let at = png ? 8 : 12; at + 8 <= bytes.length;) {
		const length = png ? view.getUint32(at) : view.getUint32(at + 4, true), name = ascii(bytes, png ? at + 4 : at, 4);
		if (name === "eXIf" || name === "EXIF") {
			const notes = bytes.subarray(at + 8, at + 8 + length);
			return { notes: ascii(notes, 0, 4) === "Exif" ? notes.subarray(6) : notes, ...(png && { sealed: bytes.subarray(at + 4, at + 8 + length) }) };
		}
		at += png ? length + 12 : 8 + length + (length % 2);
	}
	return null;
}

/**
 * The photo's EXIF orientation (1 is as saved, 6 a phone held upright; 1 when it says none), and the photo without
 * it, so that whoever draws it does not turn it a second time.
 */
export function takeOrientation(bytes: Uint8Array): { orientation: number; bytes: Uint8Array } {
	const none = { orientation: 1, bytes };
	try {
		const found = bytes.length > 16 ? exifNotes(bytes) : null, noted = found && orientationIn(found.notes);
		if (!found || !noted || noted.value === 1) return none;
		const plain = new Uint8Array(bytes), view = new DataView(plain.buffer), { notes, sealed } = found;
		view.setUint16(notes.byteOffset - bytes.byteOffset + noted.at, 1, noted.little);
		if (sealed) {
			const from = sealed.byteOffset - bytes.byteOffset, to = from + sealed.length;
			view.setUint32(to, pngChecksum(plain.subarray(from, to)));
		}
		return { orientation: noted.value, bytes: plain };
	} catch {
		return none;
	}
}

/** The canvas transform that draws a saved picture of this size as it is seen, and the size it is seen at. */
export function uprightTransform({ orientation, width, height }: { orientation: number; width: number; height: number }): {
	width: number; height: number; matrix: [number, number, number, number, number, number];
} {
	const matrix: Record<number, [number, number, number, number, number, number]> = {
		2: [-1, 0, 0, 1, width, 0], 3: [-1, 0, 0, -1, width, height], 4: [1, 0, 0, -1, 0, height],
		5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, height, 0], 7: [0, -1, -1, 0, height, width], 8: [0, -1, 1, 0, 0, width],
	};
	const turned = orientation >= 5;
	return { width: turned ? height : width, height: turned ? width : height, matrix: matrix[orientation] ?? [1, 0, 0, 1, 0, 0] };
}
