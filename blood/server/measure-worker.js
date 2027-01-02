// The thread of measure.js: FFmpeg reads the pictures of a file and makes them small, and the arithmetic of the page
// (`web/measure/jobs.js`) measures them.

import { spawn } from "node:child_process";
import { parentPort, workerData } from "node:worker_threads";
import { isWanted, measure, SOON } from "../web/measure/jobs.js";
import { smallSize } from "../web/measure/small.js";
import { ONLY_MEDIA } from "./only-media.js";
import { shownOf } from "./shown.js";

const { kind, path, wishes, ffmpeg, ffprobe } = workerData;
/** A picture before a moment is looked for from so many seconds before it: the first one may have begun earlier. */
const EARLIER = 0.5;
const reading = new Set();

parentPort.on("message", () => {
	for (const child of reading) child.kill();
	parentPort.close();
	process.exit();
});

let told = 0;
function tell(share) {
	const now = performance.now();
	if (now - told < 250) return;
	told = now;
	parentPort.postMessage({ share: Math.max(0, Math.min(1, share)) });
}

class Film {
	constructor(file) {
		Object.assign(this, file);
	}

	async *frames(from, to, { longest, isColour }, looks) {
		const wanted = isWanted(looks);
		let before = null;
		for await (const one of this.#read(from, longest, isColour)) {
			// Which one is seen at `from` is known when the next one is there.
			if (before && (one.time > from + SOON || before.time >= from - SOON) && wanted(before.time)) yield this.#small(before, isColour);
			before = one;
			if (one.time > to + SOON) return;
		}
		if (before && wanted(before.time)) yield this.#small(before, isColour);
	}

	/** Every picture from a key frame before `from` on: `{ time, bytes }`, light and the two colours one after the other. */
	async *#read(from, longest, isColour) {
		const [width, height] = smallSize(...this.shown, longest).map((side, i) => Math.min(side, this.coded[i]));
		this.small = [width, height];
		// FFmpeg says the time of each picture beside them, in millionths of a second of the file's own clock.
		const filter = [`scale=${width}:${height}:flags=area`, `format=${isColour ? "yuv444p16le" : "yuv420p16le,extractplanes=y"}`, "settb=1/1000000", "showinfo=checksum=0"].join();
		const seek = Math.max(0, from - EARLIER);
		const child = spawn(ffmpeg, ["-hide_banner", "-nostdin", "-nostats", "-seek_timestamp", "1", "-noaccurate_seek", "-ss", seek.toFixed(6), "-copyts", ...ONLY_MEDIA, "-i", path, "-map", "0:v:0", "-vf", filter, "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
		reading.add(child);
		const times = [];
		let line = "";
		let last = "";
		let heard = () => {};
		child.stderr.setEncoding("latin1").on("data", (part) => {
			const lines = (line + part).split("\n");
			line = lines.pop();
			for (const one of lines) {
				const pts = /showinfo.*\bn: *\d+ pts: *(-?\d+)/.exec(one)?.[1];
				if (pts) times.push(Number(pts) / 1e6);
				else if (one.trim() && !/showinfo/.test(one)) last = one.trim();
			}
			heard();
		});
		let isClosed = false;
		const closed = new Promise((done, fail) => {
			child.once("error", fail);
			child.once("close", (code) => {
				isClosed = true;
				heard();
				done(code);
			});
		});
		closed.catch(() => {});
		const size = width * height * 2 * (isColour ? 3 : 1);
		let count = 0;
		try {
			const parts = [];
			let have = 0;
			for await (const part of child.stdout) {
				parts.push(part);
				have += part.length;
				if (have < size) continue;
				const all = Buffer.concat(parts);
				let at = 0;
				for (; have - at >= size; at += size, count++) {
					while (times.length <= count && !isClosed) await new Promise((done) => (heard = done));
					if (times.length <= count) throw Error("FFmpeg doesn't say when the pictures are seen.");
					yield { time: times[count], bytes: all.subarray(at, at + size) };
				}
				parts.length = 0;
				have -= at;
				if (have) parts.push(all.subarray(at));
			}
			if ((await closed) && !count) throw Error(`FFmpeg can't read the pictures of this file: ${last.slice(0, 200)}`);
		} finally {
			reading.delete(child);
			child.stdout.destroy();
			child.kill();
		}
	}

	/** As `small.js` makes them of the frames of a page. */
	#small({ time, bytes }, isColour) {
		const [width, height] = this.small;
		const count = width * height;
		const plane = (which, less) => {
			const out = new Float32Array(count);
			for (let i = 0, at = which * count * 2; i < count; i++, at += 2) out[i] = (bytes[at] + bytes[at + 1] * 256) / 256 - less;
			return out;
		};
		return { time, picture: { width, height, data: plane(0, 0), ...(isColour && { u: plane(1, 128), v: plane(2, 128) }) } };
	}
}

try {
	parentPort.postMessage({ answer: await measure(kind, new Film(await shownOf(path, ffprobe)), wishes, tell) });
} catch (error) {
	parentPort.postMessage({ why: error.code === "ENOENT" ? "Nothing can be measured here: FFmpeg is not installed." : error.message });
}
