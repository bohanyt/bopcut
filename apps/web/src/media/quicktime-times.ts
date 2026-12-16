// The start timecode and the creation time a QuickTime or MP4 file keeps in its index (#1622): the first sample
// of its timecode track, and its movie header. mediabunny does not read them; a few small reads of the file do,
// in the browser, so nothing is sent anywhere and no FFmpeg is needed. Split recordings are ordered by them (see
// split-recording): a recorder's file numbers can disagree with its timecodes.

/** What the index says; null where it says nothing. */
export type QuickTimeTimes = {
	/** The first frame's timecode, "HH:MM:SS:FF" (";" before the frames for drop-frame). */
	timecode: string | null;
	/** When the movie was made (ms since 1970), from its header. */
	createdAt: number | null;
};

/** Seconds from QuickTime's epoch (1904-01-01) to 1970-01-01. */
const EPOCH_1904 = 2_082_844_800;
/** The index of an hour-long recording is a few MB: a larger one is not read. */
const MAX_INDEX_BYTES = 64 * 1024 * 1024;
/** Top-level boxes walked before giving up on finding the index. */
const MAX_TOP_BOXES = 1000;
/** Timecode flags (QuickTime 'tmcd' sample description). */
const DROP_FRAME = 0x1;
const COUNTER = 0x8;

type Box = { type: string; start: number; end: number };

/** A box type: four printable characters, or null when these bytes are not one. */
function boxType(view: DataView, at: number): string | null {
	let type = "";
	for (let i = 0; i < 4; i++) {
		const code = view.getUint8(at + i);
		if (code < 0x20 || code > 0x7e) return null;
		type += String.fromCharCode(code);
	}
	return type;
}

/** The size and header length of the box at `at` (`room` bytes left for it), or null when they do not read. */
function boxSize(view: DataView, at: number, room: number): { size: number; header: number } | null {
	const short = view.getUint32(at);
	if (short === 1) {
		if (view.byteLength < at + 16) return null;
		const size = Number(view.getBigUint64(at + 8));
		return size >= 16 && size <= room ? { size, header: 16 } : null;
	}
	if (short === 0) return { size: room, header: 8 };
	return short >= 8 && short <= room ? { size: short, header: 8 } : null;
}

/** The boxes inside `view` from `from` to `to`; stops at the first one that does not read. */
function* boxes(view: DataView, from = 0, to = view.byteLength): Generator<Box> {
	for (let at = from; at + 8 <= to;) {
		const type = boxType(view, at + 4);
		const sized = type && boxSize(view, at, to - at);
		if (!type || !sized) return;
		yield { type, start: at + sized.header, end: at + sized.size };
		at += sized.size;
	}
}

const child = (view: DataView, parent: Box | undefined, type: string) =>
	parent && [...boxes(view, parent.start, parent.end)].find((box) => box.type === type);

async function read(file: Blob, start: number, end: number): Promise<DataView> {
	return new DataView(await file.slice(start, end).arrayBuffer());
}

/** The movie box (the index), found by walking the top-level boxes with small reads; null in any other file. */
async function readIndex(file: Blob, signal?: AbortSignal): Promise<DataView | null> {
	for (let at = 0, count = 0; at + 8 <= file.size && count < MAX_TOP_BOXES; count++) {
		signal?.throwIfAborted();
		const head = await read(file, at, Math.min(at + 16, file.size));
		const type = boxType(head, 4);
		const sized = type && boxSize(head, 0, file.size - at);
		if (!type || !sized) return null;
		if (type === "moov") return sized.size - sized.header > MAX_INDEX_BYTES ? null : read(file, at + sized.header, at + sized.size);
		at += sized.size;
	}
	return null;
}

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * The label of frame `frame` counted from 00:00:00:00 at `nominal` frames a second (30 for 29.97). Drop-frame
 * labels skip the first numbers of each minute but every tenth (2 at 29.97, 4 at 59.94), as the clock does.
 */
export function timecodeLabel(frame: number, nominal: number, dropFrame: boolean): string {
	let count = frame;
	if (dropFrame) {
		const drop = nominal / 15;
		const perMinute = nominal * 60 - drop;
		const perTenMinutes = perMinute * 10 + drop;
		const tens = Math.floor(count / perTenMinutes);
		const rest = count % perTenMinutes;
		count += drop * 9 * tens + (rest > drop ? drop * Math.floor((rest - drop) / perMinute) : 0);
	}
	const seconds = Math.floor(count / nominal);
	return `${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${dropFrame ? ";" : ":"}${pad(count % nominal)}`;
}

/** The movie header's creation time, or null when it is not set (0) or not a date a recorder could write. */
function creationTime(index: DataView): number | null {
	const header = [...boxes(index)].find((box) => box.type === "mvhd");
	if (!header || header.end - header.start < 12) return null;
	const version = index.getUint8(header.start);
	const seconds = version === 1 ? Number(index.getBigUint64(header.start + 4)) : index.getUint32(header.start + 4);
	const ms = (seconds - EPOCH_1904) * 1000;
	// Before 1990, or more than a day ahead: an unset or broken clock.
	return seconds > 0 && ms > Date.UTC(1990, 0, 1) && ms < Date.now() + 86_400_000 ? ms : null;
}

/** Where the timecode track's first sample is in the file, and how to read it; null when there is no timecode track. */
function timecodeTrack(index: DataView): { offset: number; nominal: number; flags: number } | null {
	for (const track of boxes(index)) {
		if (track.type !== "trak") continue;
		const media = child(index, track, "mdia");
		const handler = child(index, media, "hdlr");
		if (!handler || handler.end - handler.start < 12 || boxType(index, handler.start + 8) !== "tmcd") continue;
		const table = child(index, child(index, media, "minf"), "stbl");
		const description = child(index, table, "stsd");
		// The sample description: flags at 20, frames a second at 32 (after size, format, reserved and data reference).
		const entry = description && description.start + 8;
		if (!entry || entry + 34 > description.end || boxType(index, entry + 4) !== "tmcd") continue;
		const flags = index.getUint32(entry + 20);
		const nominal = index.getUint8(entry + 32);
		const offsets = child(index, table, "stco") ?? child(index, table, "co64");
		// Version and flags, the number of chunks, then the first chunk's offset (32 or 64 bits).
		if (!offsets || !nominal || offsets.end - offsets.start < (offsets.type === "co64" ? 16 : 12) || index.getUint32(offsets.start + 4) < 1) continue;
		const offset = offsets.type === "co64" ? Number(index.getBigUint64(offsets.start + 8)) : index.getUint32(offsets.start + 8);
		return { offset, nominal, flags };
	}
	return null;
}

/**
 * `file`'s start timecode and creation time from its index; nothing for a file that is not QuickTime or MP4, or has
 * neither. Rejects when the file cannot be read or `signal` stops it.
 */
export async function readQuickTimeTimes(file: Blob, signal?: AbortSignal): Promise<QuickTimeTimes> {
	signal?.throwIfAborted();
	const index = await readIndex(file, signal);
	if (!index) return { timecode: null, createdAt: null };
	const createdAt = creationTime(index);
	const track = timecodeTrack(index);
	const dropFrame = track !== null && (track.flags & DROP_FRAME) !== 0;
	// A counter counts something else than frames of the day; drop-frame exists only for 30 and 60 (29.97, 59.94).
	if (!track || track.flags & COUNTER || (dropFrame && track.nominal % 15 !== 0) || track.offset + 4 > file.size) return { timecode: null, createdAt };
	signal?.throwIfAborted();
	const frame = (await read(file, track.offset, track.offset + 4)).getInt32(0);
	// More than a day of frames is not a time of day: the index points somewhere else.
	return { timecode: frame >= 0 && frame < 86_400 * track.nominal ? timecodeLabel(frame, track.nominal, dropFrame) : null, createdAt };
}
