// A small QuickTime file for tests: a movie header with its creation time, a video track, and a timecode track
// whose first sample (the start frame) sits in the media data where the index points.
const text = new TextEncoder();
const u8 = (value: number) => Uint8Array.of(value);
const u16 = (value: number) => { const bytes = new Uint8Array(2); new DataView(bytes.buffer).setUint16(0, value); return bytes; };
const u32 = (value: number) => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value >>> 0); return bytes; };
const u64 = (value: number) => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, BigInt(value)); return bytes; };
const concat = (...parts: Uint8Array[]) => {
	const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
};
const box = (type: string, ...parts: Uint8Array[]) => {
	const body = concat(...parts);
	return concat(u32(8 + body.length), text.encode(type), body);
};
/** A box with a 64-bit size, as a recorder writes a media box past 4 GB. */
const largeBox = (type: string, ...parts: Uint8Array[]) => {
	const body = concat(...parts);
	return concat(u32(1), text.encode(type), u64(16 + body.length), body);
};

export function quickTime({ frame, createdAt = null, nominal = 30, dropFrame = false, counter = false, indexFirst = false, co64 = false, largeMedia = false, largeIndex = false, openIndex = false, headerVersion = 0, timecodeTrack = true }: {
	/** The first frame's number, counted from 00:00:00:00. */
	frame: number;
	/** The movie header's creation time (ms since 1970); null leaves it unset (0). */
	createdAt?: number | null;
	nominal?: number;
	dropFrame?: boolean;
	/** The timecode track counts something else than frames of the day. */
	counter?: boolean;
	/** The index before the media data, as a file made for streaming has it. */
	indexFirst?: boolean;
	co64?: boolean;
	largeMedia?: boolean;
	/** The index and the timecode track in boxes with 64-bit sizes. */
	largeIndex?: boolean;
	/** The index (last in the file) with size 0: it runs to the end of the file. */
	openIndex?: boolean;
	headerVersion?: 0 | 1;
	timecodeTrack?: boolean;
}): Uint8Array<ArrayBuffer> {
	const seconds = createdAt === null ? 0 : Math.round(createdAt / 1000) + 2_082_844_800;
	const header = headerVersion === 1
		? box("mvhd", u8(1), new Uint8Array(3), u64(seconds), u64(seconds), u32(600), u64(0), new Uint8Array(80))
		: box("mvhd", u32(0), u32(seconds), u32(seconds), u32(600), u32(0), new Uint8Array(80));
	const handler = (subtype: string) => box("hdlr", u32(0), text.encode("mhlr"), text.encode(subtype), new Uint8Array(12), u8(0));
	const video = box("trak", box("mdia", handler("vide"), box("minf", box("stbl", box("stsd", u32(0), u32(0))))));
	const flags = (dropFrame ? 0x1 : 0) | 0x2 | (counter ? 0x8 : 0);
	const big = largeIndex ? largeBox : box;
	const index = (offset: number) => big("moov", header, video, ...(timecodeTrack ? [big("trak", box("mdia", handler("tmcd"), box("minf", box("stbl",
		box("stsd", u32(0), u32(1), box("tmcd", new Uint8Array(6), u16(1), u32(0), u32(flags), u32(30_000), u32(1001), u8(nominal), u8(0))),
		co64 ? box("co64", u32(0), u32(1), u64(offset)) : box("stco", u32(0), u32(1), u32(offset)),
	))))] : []));
	const kind = box("ftyp", text.encode("qt  "), u32(0x200), text.encode("qt  "));
	// The picture's data, never read here.
	const picture = new Uint8Array(100);
	const mediaHeader = largeMedia ? 16 : 8;
	// The index's size does not depend on the offset it holds.
	const sampleAt = kind.length + (indexFirst ? index(0).length : 0) + mediaHeader + picture.length;
	const media = (largeMedia ? largeBox : box)("mdat", picture, u32(frame));
	if (indexFirst) return concat(kind, index(sampleAt), media);
	const last = index(sampleAt);
	return concat(kind, media, openIndex ? concat(u32(0), last.subarray(4)) : last);
}
