// The part of a live stream that can be fetched now. A stream in HLS is a list of short pieces that
// grows at its end and forgets its beginning: the pieces of the wanted seconds are fetched, and FFmpeg
// joins them and cuts at the exact moments. The stream itself is never recorded.

import { mkdir, writeFile } from "node:fs/promises";
import { Refusal } from "./refusal.js";

const cant = (why) => new Refusal("call", why);
/** `NAME=VALUE,NAME="VALUE"` of a line of the list. */
const fieldsOf = (line) => Object.fromEntries([...line.slice(line.indexOf(":") + 1).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map(([, name, value]) => [name, value.replace(/^"|"$/g, "")]));

/**
 * Reads a list of pieces: `pieces` as `{ url, from, to, at, start, long, gap }`, with `from` and `to` the bytes
 * of a piece that is part of a file, `at` the time of day in seconds where the list tells it, `start` in
 * seconds from the list's first piece, and `head` the piece that all of them need first. `lists` are
 * the lists of the sizes instead, when this is the list of those.
 */
export function readList(text, base) {
	if (!text.trimStart().startsWith("#EXTM3U")) throw cant("The stream does not answer with a list of its pieces.");
	const out = { pieces: [], lists: [], ended: false };
	let long = null;
	let head = null;
	let at = null;
	let size = null;
	let bytes = null;
	let gap = false;
	let start = 0;
	const ends = new Map();
	const range = (written, url) => {
		const [length, from] = written.split("@").map(Number);
		const first = from ?? ends.get(url) ?? 0;
		ends.set(url, first + length);
		return { from: first, to: first + length - 1 };
	};
	for (const line of text.split(/\r?\n/).map((one) => one.trim())) {
		if (line.startsWith("#EXTINF:")) long = Number.parseFloat(line.slice(8));
		else if (line.startsWith("#EXT-X-STREAM-INF")) size = fieldsOf(line);
		else if (line.startsWith("#EXT-X-KEY") && fieldsOf(line).METHOD !== "NONE") throw cant("This stream is encrypted, and can't be fetched.");
		else if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) at = Date.parse(line.slice(25)) / 1000;
		else if (line.startsWith("#EXT-X-BYTERANGE:")) bytes = line.slice(17);
		else if (line === "#EXT-X-GAP") gap = true;
		else if (line === "#EXT-X-ENDLIST") out.ended = true;
		else if (line.startsWith("#EXT-X-MAP")) {
			const { URI, BYTERANGE } = fieldsOf(line);
			const url = new URL(URI, base).href;
			head = { url, ...(BYTERANGE && range(BYTERANGE, url)) };
		} else if (line && !line.startsWith("#")) {
			const url = new URL(line, base).href;
			if (size) out.lists.push({ url, height: Number(size.RESOLUTION?.split("x")[1]) || 0, rate: Number(size.BANDWIDTH) || 0 });
			else if (long > 0) {
				out.pieces.push({ url, start, long, head, ...(at !== null && { at }), ...(gap && { gap }), ...(bytes && range(bytes, url)) });
				start += long;
				if (at !== null) at += long;
			}
			[size, long, bytes, gap] = [null, null, null, false];
		}
	}
	return out;
}

/** What can be fetched now, in seconds from the stream's start. `began` is the time of day of that, in seconds. */
export function windowOf({ pieces }, began) {
	const [first, last] = [pieces[0], pieces.at(-1)];
	if (!first) throw cant("The stream has no pieces that can be fetched now.");
	const start = first.at !== undefined && began ? Math.max(0, first.at - began) : null;
	const long = last.start + last.long;
	return { long, ...(start !== null && { start, end: start + long }) };
}

const round = (seconds) => Math.round(seconds * 10) / 10;

/**
 * The seconds a request means, counted from the list's first piece: `{ from, long, start }`, `start` from
 * the stream's start where that is known. `last`: the last so many seconds. `near`: as much of them as the site still has.
 */
export function wantedOf(list, { start, end, last, near }, began) {
	const window = windowOf(list, began);
	if (last !== undefined) {
		const long = Math.min(last, window.long);
		return { from: window.long - long, long, ...(window.end !== undefined && { start: round(window.end - long), end: round(window.end) }) };
	}
	if (window.start === undefined) throw cant(`This stream does not say when it began. Send "last" for its last seconds, ${Math.floor(window.long)} at most.`);
	const [from, to] = near ? [Math.max(start, window.start), Math.min(end, window.end)] : [start, end];
	if (to <= from || from < window.start - 0.05 || to > window.end + 0.05)
		throw cant(`The stream can give ${Math.ceil(window.start)} to ${Math.floor(window.end)} s now, not ${round(start)} to ${round(end)}. Send seconds in that range, or "last" for its last seconds.`);
	return { from: Math.max(0, from - window.start), long: to - from, start: near ? round(from) : from, end: near ? round(to) : to };
}

/**
 * Fetches the pieces of the wanted seconds into `folder` and writes a list of them for FFmpeg.
 * `get(url, headers)` answers the bytes of a link. Answers `{ list, skip }`: the file, and how many
 * seconds of it come before the wanted ones.
 */
export async function takePieces({ pieces }, { from, long }, folder, get, told = () => {}) {
	const wanted = pieces.filter((piece) => piece.start + piece.long > from + 0.001 && piece.start < from + long - 0.001);
	if (!wanted.length || wanted.some((piece) => piece.gap)) throw cant("A piece of these seconds is missing at the site. Send other seconds.");
	await mkdir(folder, { recursive: true });
	const names = new Map();
	const kept = async (piece) => {
		const key = `${piece.url} ${piece.from ?? ""}`;
		if (!names.has(key)) {
			const name = `${names.size}.${/\.(m4s|mp4|aac|cmf[av])(\?|$)/.exec(piece.url)?.[1] ?? "ts"}`;
			names.set(key, name);
			const bytes = await get(piece.url, piece.from === undefined ? {} : { range: `bytes=${piece.from}-${piece.to}` });
			// A site that does not know ranges sends the whole file.
			const part = piece.from !== undefined && bytes.length > piece.to - piece.from + 1 ? bytes.subarray(piece.from, piece.to + 1) : bytes;
			await writeFile(`${folder}/${name}`, part);
		}
		return names.get(key);
	};
	const lines = ["#EXTM3U", "#EXT-X-VERSION:7", `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...wanted.map((piece) => piece.long)))}`, "#EXT-X-PLAYLIST-TYPE:VOD"];
	let head = null;
	let done = 0;
	for (const piece of wanted) {
		if (piece.head && piece.head.url !== head) {
			lines.push(`#EXT-X-MAP:URI="${await kept(piece.head)}"`);
			head = piece.head.url;
		}
		lines.push(`#EXTINF:${piece.long},`, await kept(piece));
		done += 1;
		told(done / wanted.length);
	}
	const list = `${folder}/list.m3u8`;
	await writeFile(list, `${lines.join("\n")}\n#EXT-X-ENDLIST\n`);
	return { list, skip: Math.max(0, from - wanted[0].start) };
}
