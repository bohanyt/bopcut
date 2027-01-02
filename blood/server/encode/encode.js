// Encodes the pictures of a page as H.264 with the encoder of this computer's graphics card, through an FFmpeg that is
// here already. Nothing is written to the disk: the coded pictures go back to the page, which makes the file.
// The contract between the two is in web/encode/README.md.
//
//   const encodes = new Encodes({ card: cardHere });               // which encoder works here: "h264_nvenc", … or null
//   const upgrade = encodesHandler(encodes, { may: (request) => … });
//   server.on("upgrade", (request, socket) => upgrade(request, socket) || …);
//   await encodes.close();
//
// An FFmpeg lives no longer than the connection of its page: closed, crashed or stopped, the page takes it along.

import { spawn } from "node:child_process";
import { listen } from "./socket.js";

/**
 * What each encoder takes besides the size of the file. No picture leans on a later one, so they come back in the order
 * they went in. A picture that needs fewer bits than there are gets no more than it needs (the "qmin").
 */
const CARDS = {
	h264_nvenc: (most) => ["-preset", "p5", "-tune", "hq", "-rc", "vbr", "-maxrate", most, "-bufsize", most, "-qmin", "10", "-rc-lookahead", "20"],
	h264_qsv: (most) => ["-preset", "slow", "-maxrate", most, "-bufsize", most],
	h264_amf: (most) => ["-usage", "transcoding", "-quality", "quality", "-rc", "vbr_peak", "-maxrate", most, "-bufsize", most],
};
/** The encoders of these cards take no picture outside of this, in pixels on a side. */
const [LEAST, MOST] = [160, 4096];
/** So many seconds lie between two pictures that can be shown without those before them, as in the files of the browser. */
const KEY_EVERY = 2;
/** An encoder that failed, or none at all, is asked for again after so many milliseconds. */
const AGAIN = 10 * 60 * 1000;
/** An FFmpeg that takes nothing and gives nothing for so many milliseconds while it has pictures hangs, as with a driver that does. */
const QUIET = 30000;
/** So each picture says what its numbers are, whatever the encoder says: as the page's own encoder writes them. */
const COLOURS = "video_full_range_flag=0:colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1";
/** What `aud=insert` puts before each picture, after three zeros or two. */
const BEGINS = Buffer.from([0, 0, 1, 9]);
const START = Buffer.from([0, 0, 1]);

/** A page sends the next picture when one of its three was taken in. One that sends so many more at once does not listen. */
const TOO_MANY = 8;

/** What FFmpeg is called with. */
export function wordsFor(card, { width, height, fps, bitrate }) {
	return [
		...["-hide_banner", "-nostats", "-v", "error", "-f", "rawvideo", "-pix_fmt", "nv12", "-video_size", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0"],
		...["-an", "-c:v", card, "-profile:v", "high", "-b:v", String(bitrate), ...CARDS[card](String(Math.round(bitrate * 1.5)))],
		...["-bf", "0", "-g", String(Math.round(KEY_EVERY * fps)), "-bsf:v", `h264_metadata=aud=insert:${COLOURS}`, "-flush_packets", "1", "-f", "h264", "pipe:1"],
	];
}

/** Cuts a stream of H.264 into its pictures: `cut(part)` and `cut(null)` at the end call `each(bytes, isKey)`. */
export function cutter(each) {
	let rest = Buffer.alloc(0);
	let looked = 0;
	const give = (bytes) => {
		// What begins with no mark is no picture, and the mark itself is no part of one.
		if (![0, 1].includes(bytes.indexOf(BEGINS))) return;
		const from = bytes.indexOf(START, 4);
		if (from < 0) return;
		const picture = bytes.subarray(bytes[from - 1] === 0 && from > 5 ? from - 1 : from);
		let kind = 0;
		for (let at = picture.indexOf(START); at >= 0 && kind !== 1 && kind !== 5; at = picture.indexOf(START, at + 3)) kind = picture[at + 3] & 31;
		each(picture, kind === 5);
	};
	return (part) => {
		if (part) rest = rest.length ? Buffer.concat([rest, part]) : part;
		for (;;) {
			const next = rest.indexOf(BEGINS, Math.max(4, looked));
			if (next < 0) break;
			// A zero before it belongs to the mark.
			const end = rest[next - 1] === 0 ? next - 1 : next;
			give(rest.subarray(0, end));
			rest = rest.subarray(end);
			looked = 0;
		}
		looked = Math.max(0, rest.length - BEGINS.length + 1);
		if (!part && rest.length) give(rest);
	};
}

export class Encodes {
	#card = null;
	/** Why no card works here, in the words of FFmpeg. */
	#why = "";
	#failed = Number.NEGATIVE_INFINITY;
	#under = new Set();

	/** `card({ tell })` finds the encoder that works here, `ffmpeg` names the program, `most` goes on at the same time, `run` starts a program as `spawn` does. */
	constructor({ card, ffmpeg = () => process.env.BLOOD_FFMPEG || "ffmpeg", most = 2, run = spawn, again = AGAIN, quiet = QUIET }) {
		Object.assign(this, { card, ffmpeg, most, run, again, quiet });
	}

	/** How many FFmpegs run. */
	get count() {
		return this.#under.size;
	}

	async #found() {
		if (performance.now() - this.#failed < this.again) return null;
		this.#card ??= this.#look();
		const card = await this.#card;
		if (!CARDS[card]) this.#forget();
		return CARDS[card] ? card : null;
	}

	async #look() {
		const why = [];
		const card = await Promise.resolve(this.card({ tell: (one) => why.push(one) })).catch(() => null);
		this.#why = why.join("; ");
		return card;
	}

	#forget(why = this.#why) {
		this.#why = why;
		this.#card = null;
		this.#failed = performance.now();
	}

	/** Why pictures like these are not taken here, or the encoder that takes them: `{ why }` or `{ card }`. */
	async ask({ width, height, fps, bitrate }) {
		const isSide = (side) => Number.isInteger(side) && side % 2 === 0;
		if (!isSide(width) || !isSide(height) || !(fps >= 1 && fps <= 240) || !(Number.isInteger(bitrate) && bitrate >= 1000 && bitrate <= 1e9)) return { why: "These are no pictures of a film." };
		if (Math.min(width, height) < LEAST || Math.max(width, height) > MOST) return { why: `An encoder of a card takes no picture of ${width} by ${height}.` };
		if (this.count >= this.most) return { why: "Others are encoding already." };
		const card = await this.#found();
		return card ? { card } : { why: `No encoder of a graphics card works here${this.#why && ` (${this.#why})`}.` };
	}

	/**
	 * Starts to encode. `coded(bytes, isKey)` gets each picture, `took(count)` how many went into FFmpeg,
	 * and `over(why)` once, with null when every picture came back. Answers `{ put(part), end(), stop() }`.
	 */
	begin(card, how, { coded, took, over }) {
		const size = (how.width * how.height * 3) / 2;
		const child = this.run(this.ffmpeg(), wordsFor(card, how), { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
		this.#under.add(child);
		let put = 0;
		let taken = 0;
		let back = 0;
		let isEnded = false;
		let isStopped = false;
		let said = "";
		let failed = null;
		const cut = cutter((bytes, isKey) => {
			back++;
			coded(bytes, isKey);
		});
		child.stdin.on("error", () => {});
		child.stdout.on("data", cut);
		child.stderr.setEncoding("latin1").on("data", (part) => (said = (said + part).slice(0, 2000)));
		child.once("error", (error) => {
			failed = error;
			// It never ran, so nothing is closed either.
			if (child.pid === undefined) ends(null);
		});
		const ends = (code) => {
			if (!this.#under.delete(child)) return;
			if (isStopped) return over("It was stopped.");
			cut(null);
			const pictures = put / size;
			if (isEnded && code === 0 && back === pictures) return over(null);
			const why = failed ? `FFmpeg ${child.pid === undefined ? "did not start" : "failed"} (${failed.code ?? failed.message}).` : `${card} ended after ${back} of ${Math.floor(pictures)} pictures (${code}): ${said.trim().split("\n")[0].slice(0, 200)}`;
			// One that gave nothing at all would do the same the next time.
			if (!back) this.#forget(why);
			over(why);
		};
		child.once("close", ends);
		// A page in the background hears its own clock once a minute: it would wait long for an encoder that hangs.
		let looked = performance.now();
		let still = 0;
		let seen = -1;
		const watch = setInterval(() => {
			if (!this.#under.has(child)) return clearInterval(watch);
			const now = performance.now();
			// What the computer sleeps through does not count.
			still = (isEnded || put >= (taken + 1) * size) && taken + back === seen ? still + Math.min(now - looked, 2000) : 0;
			[looked, seen] = [now, taken + back];
			if (still <= this.quiet) return;
			clearInterval(watch);
			child.kill("SIGKILL");
			// One that the driver holds may not end at once. Nobody waits for it.
			failed = Error("it answers no more");
			ends(null);
		}, Math.min(1000, this.quiet));
		watch.unref?.();
		return {
			put(part) {
				if (isEnded || child.stdin.destroyed) return;
				if (child.stdin.writableLength > TOO_MANY * size) return this.stop();
				// A piece may hold the end of one picture and the beginning of the next.
				for (let from = 0; from < part.length; ) {
					const to = Math.min(part.length, from + size - (put % size));
					put += to - from;
					const count = put / size;
					child.stdin.write(part.subarray(from, to), Number.isInteger(count) ? (error) => error || took((taken = count)) : undefined);
					from = to;
				}
			},
			end() {
				isEnded = true;
				child.stdin.end();
			},
			stop() {
				isStopped = true;
				child.kill("SIGKILL");
			},
		};
	}

	/** Ends every FFmpeg. One that the driver holds is not waited for: the editor has to end. */
	async close() {
		await Promise.all([...this.#under].map((child) => new Promise((done) => (child.once("close", done), setTimeout(done, 5000).unref?.(), child.kill("SIGKILL")))));
	}
}

/**
 * Answers a function `(request, socket)` for the "upgrade" of a server: true when it was for this. `may` says who is
 * let in; `say` gets a line for the log when an encoder failed.
 */
export function encodesHandler(encodes, { prefix = "/encode", may, say = () => {} }) {
	return function upgrade(request, socket) {
		// Any site can have a browser ask for any address, also for one that `URL` throws at.
		const [pathname, asked = ""] = request.url.split("?");
		if (pathname !== prefix) return false;
		if (!may(request)) {
			socket.on("error", () => {});
			socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n", () => socket.destroy());
			return true;
		}
		const searchParams = new URLSearchParams(asked);
		const how = Object.fromEntries(["width", "height", "fps", "bitrate"].map((name) => [name, Number(searchParams.get(name))]));
		let work = null;
		let isOver = false;
		const way = listen(request, socket, {
			bytes: (part) => work?.put(part),
			text: (said) => said === "end" && work?.end(),
			over() {
				isOver = true;
				work?.stop();
			},
		});
		if (!way) return true;
		const tell = (what) => way.send(JSON.stringify(what));
		const refuse = (why) => {
			tell({ why });
			way.close();
		};
		const begin = async () => {
			const { why, card } = await encodes.ask(how);
			if (isOver) return;
			if (why) {
				say(`An export goes on without the graphics card's encoder: ${why}`);
				return refuse(why);
			}
			let count = 0;
			work = encodes.begin(card, how, {
				coded(bytes, isKey) {
					count++;
					way.send(Buffer.concat([Uint8Array.of(isKey ? 1 : 0), bytes]));
				},
				took: (pictures) => tell({ took: pictures }),
				over(why) {
					work = null;
					if (isOver) return;
					if (why) say(`An export goes on without the graphics card's encoder: ${why}`);
					tell(why ? { why } : { end: count });
					way.close();
				},
			});
			tell({ by: card });
		};
		begin().catch((error) => refuse(error.message));
		return true;
	};
}
