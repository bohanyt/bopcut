// What a HEIC/HEIF photo (an iPhone's, and many Android phones') says about its picture that FFmpeg does not carry
// over: its size, how it is turned, and its color profile. Read from the file's `meta` box (ISO/IEC 23008-12).

export type HeifPhoto = {
	/** The item that is the photo: the others are its tiles, thumbnail and depth. */
	id: number;
	/** Before it is turned. */
	width: number;
	height: number;
	/** How the stored picture is turned and mirrored to be seen, in this order. */
	changes: ("left" | "half" | "right" | "flip" | "mirror")[];
	/** An ICC profile (a phone's is usually Display P3). */
	profile: Uint8Array | null;
};

type Box = { type: string; from: number; to: number };

/** The boxes between two places of the file. Throws when one is damaged. */
function boxes(view: DataView, from: number, to: number): Box[] {
	const found: Box[] = [];
	for (let at = from; at + 8 <= to;) {
		let size = view.getUint32(at), head = 8;
		const type = String.fromCharCode(view.getUint8(at + 4), view.getUint8(at + 5), view.getUint8(at + 6), view.getUint8(at + 7));
		if (size === 1) {
			size = Number(view.getBigUint64(at + 8));
			head = 16;
		} else if (size === 0) size = to - at;
		if (size < head || at + size > to) throw new RangeError("A box is damaged");
		found.push({ type, from: at + head, to: at + size });
		at += size;
	}
	return found;
}

/** Where the `meta` box's content is in a file that starts with `head`, or null when it is not in there whole. */
export function metaRange(head: Uint8Array): { from: number; to: number } | null {
	const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
	for (let at = 0; at + 8 <= head.length;) {
		const size = view.getUint32(at);
		if (String.fromCharCode(...head.subarray(at + 4, at + 8)) === "meta") return size >= 12 && at + size <= head.length ? { from: at + 8, to: at + size } : null;
		// A larger box (64-bit size, or to the end) is the pictures' data: no photo has its `meta` behind a start this long.
		if (size < 8) return null;
		at += size;
	}
	return null;
}

/** The photo a HEIF file shows, from its first bytes; null when they do not describe one. */
export function readHeif(head: Uint8Array): HeifPhoto | null {
	try {
		const meta = metaRange(head);
		if (!meta) return null;
		const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
		const inMeta = boxes(view, meta.from + 4, meta.to);
		const primary = inMeta.find(({ type }) => type === "pitm"), described = inMeta.find(({ type }) => type === "iprp");
		if (!primary || !described) return null;
		const id = view.getUint8(primary.from) === 0 ? view.getUint16(primary.from + 4) : view.getUint32(primary.from + 4);
		const parts = boxes(view, described.from, described.to);
		const kept = parts.find(({ type }) => type === "ipco");
		if (!kept) return null;
		const properties = boxes(view, kept.from, kept.to);
		const propertiesOfItem = (item: number) => parts.filter(({ type }) => type === "ipma").flatMap((box) => propertiesOf(view, box, item)).flatMap((index) => properties[index - 1] ?? []);
		const iccOf = ({ type, from, to }: Box) => (type === "colr" && /^(prof|rICC)$/.test(String.fromCharCode(...head.subarray(from, from + 4))) ? head.slice(from + 4, to) : null);

		let size: { width: number; height: number } | null = null;
		const changes: HeifPhoto["changes"] = [];
		let profile: Uint8Array | null = null;
		for (const property of propertiesOfItem(id)) {
			const { type, from } = property;
			if (type === "ispe") size = { width: view.getUint32(from + 4), height: view.getUint32(from + 8) };
			else if (type === "irot") {
				const turn = ([null, "left", "half", "right"] as const)[view.getUint8(from) & 3];
				if (turn) changes.push(turn);
			} else if (type === "imir") changes.push(view.getUint8(from) & 1 ? "mirror" : "flip");
			else profile = iccOf(property) ?? profile;
		}
		// Some say it of the tiles only.
		const references = inMeta.find(({ type }) => type === "iref"), tile = !profile && references ? firstTile(view, references, id) : null;
		if (tile !== null) for (const property of propertiesOfItem(tile)) profile = iccOf(property) ?? profile;
		return size && size.width > 0 && size.height > 0 ? { id, ...size, changes, profile } : null;
	} catch (error) {
		if (error instanceof RangeError) return null;
		throw error;
	}
}

/** The first of the tiles a picture is made of; null when it is one whole. */
function firstTile(view: DataView, { from, to }: Box, id: number): number | null {
	const wide = view.getUint8(from) > 0, read = (at: number) => (wide ? view.getUint32(at) : view.getUint16(at));
	const bytes = wide ? 4 : 2;
	const made = boxes(view, from + 4, to).find((box) => box.type === "dimg" && read(box.from) === id);
	return made && view.getUint16(made.from + bytes) > 0 ? read(made.from + bytes + 2) : null;
}

/** The numbers (from 1) of an item's properties, as an `ipma` box lists them. */
function propertiesOf(view: DataView, { from }: Box, id: number): number[] {
	const version = view.getUint8(from), wide = (view.getUint8(from + 3) & 1) === 1;
	let at = from + 8;
	for (let entry = view.getUint32(from + 4); entry > 0; entry--) {
		const item = version < 1 ? view.getUint16(at) : view.getUint32(at);
		at += version < 1 ? 2 : 4;
		const count = view.getUint8(at++);
		if (item === id) return Array.from({ length: count }, (_, index) => (wide ? view.getUint16(at + index * 2) & 0x7fff : view.getUint8(at + index) & 0x7f));
		at += count * (wide ? 2 : 1);
	}
	return [];
}

/** The size the photo is seen at. */
export const seenSize = ({ width, height, changes }: HeifPhoto): { width: number; height: number } =>
	(changes.filter((change) => change === "left" || change === "right").length % 2 ? { width: height, height: width } : { width, height });

const SOI = 0xd8, SOS = 0xda;
/** The most of a profile one JPEG segment holds. */
const PROFILE_PIECE = 65_519;

/** A JPEG's size, and the file with the photo's color profile and without FFmpeg's notes (an orientation there would turn it twice). */
export function finishJpeg(jpeg: Uint8Array, profile: Uint8Array | null): { width: number; height: number; bytes: Uint8Array } | null {
	if (jpeg[0] !== 0xff || jpeg[1] !== SOI) return null;
	const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
	const pieces: Uint8Array[] = [jpeg.subarray(0, 2)];
	let size: { width: number; height: number } | null = null;
	const withProfile = () => {
		if (!profile) return;
		const count = Math.ceil(profile.length / PROFILE_PIECE);
		for (let index = 0; count <= 255 && index < count; index++) {
			const piece = profile.subarray(index * PROFILE_PIECE, (index + 1) * PROFILE_PIECE);
			const segment = new Uint8Array(18 + piece.length);
			segment.set([0xff, 0xe2, (piece.length + 16) >> 8, (piece.length + 16) & 255]);
			segment.set(new TextEncoder().encode("ICC_PROFILE\0"), 4);
			segment.set([index + 1, count], 16);
			segment.set(piece, 18);
			pieces.push(segment);
		}
	};
	let placed = false;
	for (let at = 2; at + 4 <= jpeg.length;) {
		const marker = jpeg[at + 1], length = view.getUint16(at + 2) + 2;
		if (jpeg[at] !== 0xff) return null;
		const isApp = marker >= 0xe0 && marker <= 0xef;
		// After the JFIF header, which comes first.
		if (!placed && marker !== 0xe0) {
			withProfile();
			placed = true;
		}
		if (marker === SOS) {
			pieces.push(jpeg.subarray(at));
			const bytes = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0));
			let end = 0;
			for (const piece of pieces) {
				bytes.set(piece, end);
				end += piece.length;
			}
			return size && { ...size, bytes };
		}
		// A frame header, not a Huffman or arithmetic table (C4, C8, CC).
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
		if (!isApp || marker === 0xe0) pieces.push(jpeg.subarray(at, at + length));
		at += length;
	}
	return null;
}
