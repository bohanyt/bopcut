// A photo as a phone writes it (`.heic`, `.heif`) as a JPEG: browsers can't show the first. The picture lies in the file
// as pieces of one video codec, each a frame of its own, with a list of how they stand beside each other and which way
// up they are. The list is read here, so that every FFmpeg does that has the codec: older ones hand out single pieces.

import { spawn } from "node:child_process";
import { copyFile, readFile, stat, writeFile } from "node:fs/promises";
import { Refusal } from "./refusal.js";

/** The largest file that is read, in bytes, and how long one picture is waited for, in milliseconds. */
const [MOST, LONGEST] = [256 * 1048576, 120000];
const CODEC = new Set(["hvc1", "hev1"]);
const MATRIX = { 1: "bt709", 5: "bt601", 6: "bt601", 9: "bt2020" };

const bad = (why) => new Refusal("call", why);
const OTHER = "It is packed in a way that can't be read here. Save it as JPEG or PNG and bring that in.";

/** The boxes that lie between two places: `{ name, at, end }`, `at` where the inside of each begins. */
function* boxes(bytes, from, to) {
	for (let at = from; at + 8 <= to; ) {
		let [size, head] = [bytes.readUInt32BE(at), 8];
		if (size === 1) [size, head] = [Number(bytes.readBigUInt64BE(at + 8)), 16];
		if (size === 0) size = to - at;
		if (size < head || at + size > to) throw bad("It ends before its last piece.");
		yield { name: bytes.toString("latin1", at + 4, at + 8), at: at + head, end: at + size };
		at += size;
	}
}

const inside = (bytes, { at, end }, name, skip = 0) => [...boxes(bytes, at + skip, end)].find((one) => one.name === name);

/** Reads whole numbers of any width, one after the other. */
function reader(bytes, at) {
	return (width) => {
		const value = width === 0 ? 0 : width === 8 ? Number(bytes.readBigUInt64BE(at)) : bytes.readUIntBE(at, width);
		at += width;
		return value;
	};
}

/** What a file says of its pictures: which one is shown, and of each its kind, its data and what holds for it. */
function listOf(bytes) {
	const meta = [...boxes(bytes, 0, bytes.length)].find((one) => one.name === "meta");
	if (!meta) throw bad(OTHER);
	const part = (name) => inside(bytes, meta, name, 4) ?? null;
	const [pitm, iinf, iloc, iprp, iref, idat] = ["pitm", "iinf", "iloc", "iprp", "iref", "idat"].map(part);
	if (!pitm || !iinf || !iloc || !iprp) throw bad(OTHER);
	const items = new Map();
	const item = (id) => items.get(id) ?? items.set(id, { kind: "", data: null, holds: [], of: [] }).get(id);
	const idWide = (box, since) => (bytes[box.at] < since ? 2 : 4);

	for (const infe of boxes(bytes, iinf.at + (bytes[iinf.at] ? 8 : 6), iinf.end)) {
		if (infe.name !== "infe" || bytes[infe.at] < 2) continue;
		const wide = idWide(infe, 3);
		item(bytes.readUIntBE(infe.at + 4, wide)).kind = bytes.toString("latin1", infe.at + 6 + wide, infe.at + 10 + wide);
	}

	const version = bytes[iloc.at];
	let next = reader(bytes, iloc.at + 4);
	const [first, second] = [next(1), next(1)];
	const [offsets, lengths, bases, indexes] = [first >> 4, first & 15, second >> 4, version ? second & 15 : 0];
	for (let left = next(version < 2 ? 2 : 4); left > 0; left -= 1) {
		const one = item(next(version < 2 ? 2 : 4));
		const way = version ? next(2) & 15 : 0;
		next(2);
		const base = next(bases);
		const pieces = [];
		for (let more = next(2); more > 0; more -= 1) {
			next(indexes);
			const from = base + next(offsets) + (way === 1 ? (idat?.at ?? Infinity) : 0);
			const long = next(lengths);
			if (from + long > bytes.length) throw bad("It ends before its last piece.");
			pieces.push(bytes.subarray(from, long ? from + long : undefined));
		}
		if (way < 2) one.data = Buffer.concat(pieces);
	}

	const holds = [...boxes(bytes, inside(bytes, iprp, "ipco")?.at ?? iprp.end, inside(bytes, iprp, "ipco")?.end ?? iprp.end)];
	for (const ipma of boxes(bytes, iprp.at, iprp.end)) {
		if (ipma.name !== "ipma") continue;
		next = reader(bytes, ipma.at + 4);
		const wide = bytes[ipma.at + 3] & 1 ? 2 : 1;
		for (let left = next(4); left > 0; left -= 1) {
			const one = item(next(idWide(ipma, 1)));
			for (let more = next(1); more > 0; more -= 1) {
				const which = holds[(next(wide) & (wide === 2 ? 0x7fff : 0x7f)) - 1];
				if (which) one.holds.push(which);
			}
		}
	}

	if (iref)
		for (const ref of boxes(bytes, iref.at + 4, iref.end)) {
			if (ref.name !== "dimg") continue;
			next = reader(bytes, ref.at);
			const wide = idWide(iref, 1);
			const one = item(next(wide));
			for (let left = next(2); left > 0; left -= 1) one.of.push(next(wide));
		}
	return { items, shown: items.get(bytes.readUIntBE(pitm.at + 4, idWide(pitm, 1))) };
}

/** One picture as the codec's own stream: what it needs to be read, and its data, each part behind a mark. */
function streamOf(bytes, { data, holds }) {
	const about = holds.find((one) => one.name === "hvcC");
	if (!about || !data) throw bad(OTHER);
	const MARK = Buffer.from([0, 0, 0, 1]);
	const out = [];
	const next = reader(bytes, about.at + 21);
	const wide = (next(1) & 3) + 1;
	let at = about.at + 23;
	for (let kinds = next(1); kinds > 0; kinds -= 1) {
		let left = bytes.readUInt16BE(at + 1);
		at += 3;
		for (; left > 0; left -= 1) {
			const long = bytes.readUInt16BE(at);
			out.push(MARK, bytes.subarray(at + 2, at + 2 + long));
			at += 2 + long;
		}
	}
	for (at = 0; at + wide <= data.length; ) {
		const long = data.readUIntBE(at, wide);
		at += wide;
		if (at + long > data.length) throw bad("It ends before its last piece.");
		out.push(MARK, data.subarray(at, at + long));
		at += long;
	}
	return Buffer.concat(out);
}

/**
 * What FFmpeg needs to make a picture of a photo: `{ stream, filter, width, height, profile }`. `width` and `height`
 * are those of the finished picture; `profile` says what its colours mean, when the photo has one.
 */
export function readHeic(bytes) {
	const { items, shown } = listOf(bytes);
	if (!shown) throw bad(OTHER);
	const size = shown.holds.find((one) => one.name === "ispe");
	if (!size) throw bad(OTHER);
	let [width, height] = [bytes.readUInt32BE(size.at + 4), bytes.readUInt32BE(size.at + 8)];
	let [parts, across, down] = [[shown], 1, 1];
	if (shown.kind === "grid" && shown.data?.length >= 8) {
		[down, across] = [shown.data[2] + 1, shown.data[3] + 1];
		const next = reader(shown.data, 4);
		const wide = shown.data[1] & 1 ? 4 : 2;
		[width, height] = [next(wide), next(wide)];
		parts = shown.of.map((id) => items.get(id));
	}
	if (!width || !height || parts.length !== across * down || !parts.every((one) => CODEC.has(one?.kind))) throw bad(OTHER);

	const colours = [...shown.holds, ...parts[0].holds].filter((one) => one.name === "colr").map((one) => ({ way: bytes.toString("latin1", one.at, one.at + 4), at: one.at + 4, end: one.end }));
	const profile = colours.find(({ way }) => way === "prof" || way === "rICC");
	const told = colours.find(({ way }) => way === "nclx");
	const scale = ["out_color_matrix=bt601", "out_range=pc"];
	if (told) {
		const matrix = MATRIX[bytes.readUInt16BE(told.at + 4)];
		if (matrix) scale.push(`in_color_matrix=${matrix}`);
		scale.push(`in_range=${bytes[told.at + 6] & 128 ? "pc" : "tv"}`);
	}
	const filter = [`tile=${across}x${down}`, `crop=${width}:${height}:0:0:exact=1`, `scale=${scale.join(":")}`, "format=yuvj420p"];
	for (const { name, at } of shown.holds) {
		if (name === "irot" && bytes[at] & 3) {
			filter.push(["", "transpose=cclock", "hflip,vflip", "transpose=clock"][bytes[at] & 3]);
			if (bytes[at] & 1) [width, height] = [height, width];
		}
		if (name === "imir") filter.push(bytes[at] & 1 ? "hflip" : "vflip");
	}
	return { stream: Buffer.concat(parts.map((one) => streamOf(bytes, one))), filter: filter.join(","), width, height, profile: profile ? bytes.subarray(profile.at, profile.end) : null };
}

/** A JPEG that says what its colours mean: the profile, in pieces, behind the first mark. */
export function withProfile(jpeg, profile) {
	const PIECE = 65000;
	const many = Math.ceil(profile.length / PIECE);
	if (!many || many > 255) return jpeg;
	const at = jpeg.readUInt16BE(2) === 0xffe0 ? 4 + jpeg.readUInt16BE(4) : 2;
	const pieces = Array.from({ length: many }, (_, i) => {
		const part = profile.subarray(i * PIECE, (i + 1) * PIECE);
		const head = Buffer.from(`\xff\xe2\0\0ICC_PROFILE\0${String.fromCharCode(i + 1, many)}`, "latin1");
		head.writeUInt16BE(part.length + head.length - 2, 2);
		return Buffer.concat([head, part]);
	});
	return Buffer.concat([jpeg.subarray(0, at), ...pieces, jpeg.subarray(at)]);
}

function drawn(command, { stream, filter }, signal) {
	return new Promise((done, fail) => {
		const args = ["-v", "error", "-nostdin", "-xerror", "-err_detect", "explode", "-f", "hevc", "-i", "pipe:0", "-vf", filter, "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "2", "-f", "image2pipe", "pipe:1"];
		const child = spawn(command, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], signal: AbortSignal.any([AbortSignal.timeout(LONGEST), ...(signal ? [signal] : [])]) });
		const out = [];
		child.on("error", (error) => fail(error.code === "ENOENT" ? bad("The server can't read photos of this kind: FFmpeg is not installed.") : error.name === "AbortError" ? bad("It took too long to read.") : error));
		child.stdout.on("data", (some) => out.push(some));
		child.stdin.on("error", () => {});
		child.stdin.end(stream);
		child.on("close", (code) => (code === 0 && out.length ? done(Buffer.concat(out)) : fail(bad("It is damaged, or packed in a way that can't be read here."))));
	});
}

/** Writes the photo at `from` as a JPEG to `to`, as large as it is and the right way up. */
export async function heicPicture(from, to, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" } = {}) {
	if ((await stat(from)).size > MOST) throw bad(`It is larger than ${MOST / 1048576} MB.`);
	const bytes = await readFile(from);
	// Some programs only change the ending of the name.
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return copyFile(from, to);
	let photo;
	try {
		photo = readHeic(bytes);
	} catch (error) {
		throw error instanceof RangeError ? bad("It ends before its last piece.") : error;
	}
	const jpeg = await drawn(ffmpeg, photo, signal);
	await writeFile(to, photo.profile ? withProfile(jpeg, photo.profile) : jpeg);
}
