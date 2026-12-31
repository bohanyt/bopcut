// Looks through a finished file: black or frozen picture, silence, a wrong length, another first or last picture. What
// looks odd is drawn or mixed once more from the timeline: what is black, still or silent there too was meant so.
//
// It is light: of the picture it reads the sizes of all packets, and decodes only the frames that stand alone, those
// around stretches where next to nothing changes, and a few more. The sound is decoded once from end to end.

import { ALL_FORMATS, AudioSampleSink, BlobSource, EncodedPacketSink, Input, VideoSampleSink } from "mediabunny";
import { openInput } from "./files.js";

/** Pictures are compared this small. */
const [WIDE, HIGH] = [64, 36];
const CELLS = WIDE * HIGH;
/** Of 255: a cell under this is black. So many cells may be lighter in a black picture. */
const DARK = 20;
const LIT = 4;
/** Seconds: a black stretch, a still one and a silent one that are shorter are nothing to speak of. */
const BLACK = 0.15;
const STILL = 1;
const SILENT = 0.3;
/** A sound under this is silence; what the timeline has must be louder than that to be missed. Of full level. */
const QUIET = 0.0012;
const HEARD = 0.01;
/** The sound is judged in pieces of this many seconds. */
const PIECE = 0.05;
/** At most so many stretches are looked at again, the longest first, and so many moments spread over the film. */
const STRETCHES = 60;
/** With `whole`, so many pictures at most are looked at one after the other, no closer than this; and stretches that were meant black or silent are told from this length on. Seconds. */
const [EACH, CLOSE] = [4000, 0.25];
const MEANT = { dark: 0.5, quiet: 1 };
const SPREAD = 24;

const wait = () => globalThis.scheduler?.yield?.() ?? new Promise((done) => setTimeout(done));
const clock = (seconds) => {
	const tenths = Math.round(Math.max(0, seconds) * 10);
	return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
};

let pen = null;
/** Pens for 128 by 72 points, 256 by 144 and so on. */
const halves = [];
/**
 * A picture as 64 by 36 cells, three numbers each. It is halved again and again: made that small in one go, a graphics
 * card skips points in the frame of a video that it does not skip in a canvas, and thin letters were another picture.
 */
function small(image) {
	pen ??= new OffscreenCanvas(WIDE, HIGH).getContext("2d", { alpha: false, willReadFrequently: true });
	const [width, height] = [image.displayWidth ?? image.width, image.displayHeight ?? image.height];
	let from = image;
	for (let i = Math.ceil(Math.log2(Math.max(width / WIDE, height / HIGH))) - 2; i >= 0; i--) {
		const half = (halves[i] ??= new OffscreenCanvas(WIDE << (i + 1), HIGH << (i + 1)).getContext("2d", { alpha: false }));
		half.drawImage(from, 0, 0, half.canvas.width, half.canvas.height);
		from = half.canvas;
	}
	pen.drawImage(from, 0, 0, WIDE, HIGH);
	const { data } = pen.getImageData(0, 0, WIDE, HIGH);
	const out = new Uint8Array(CELLS * 3);
	for (let i = 0; i < CELLS; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = data[i * 4 + k];
	return out;
}
function isBlack(picture) {
	let lit = 0;
	for (let i = 0; i < CELLS; i++) if (Math.max(picture[i * 3], picture[i * 3 + 1], picture[i * 3 + 2]) >= DARK) lit++;
	return lit <= LIT;
}
/** How many cells are further apart than `far`, and the mean distance of all. */
function apart(a, b, far) {
	let [many, sum] = [0, 0];
	for (let i = 0; i < CELLS; i++) {
		let most = 0;
		for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(a[i * 3 + k] - b[i * 3 + k]));
		sum += most;
		if (most > far) many++;
	}
	return { many, mean: sum / CELLS };
}
const isSame = (a, b) => apart(a, b, 8).many === 0;
const moved = (a, b) => apart(a, b, 40).many >= 3;
/** Files change a picture a little everywhere, and its edges more. */
function isOther(a, b) {
	const { many, mean } = apart(a, b, 60);
	return mean > 14 || many > CELLS * 0.05;
}

/** The picture of a file: `{ frames, seconds, first, sizes: [{ at, size, isKey }], width, height, at(times) }`. */
async function videoOf(track) {
	const sizes = [];
	for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) sizes.push({ at: packet.timestamp, size: packet.byteLength, isKey: packet.type === "key", long: packet.duration });
	sizes.sort((a, b) => a.at - b.at);
	const last = sizes.at(-1);
	const sink = new VideoSampleSink(track);
	return {
		sizes,
		frames: sizes.length,
		seconds: last ? last.at + last.long : 0,
		width: track.codedWidth,
		height: track.codedHeight,
		/** The small pictures of rising times, one after the other; null where the file has none. */
		async *at(times) {
			// A hair later than asked: files round the times of their frames.
			for await (const sample of sink.samplesAtTimestamps(times.map((time) => time + 0.0005))) {
				if (!sample) yield null;
				else {
					const frame = sample.toVideoFrame();
					sample.close();
					try {
						yield small(frame);
					} finally {
						frame.close();
					}
				}
			}
		},
	};
}

/** The same of a GIF. */
async function gifOf(blob) {
	const decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: "image/gif" });
	await decoder.tracks.ready;
	await decoder.completed;
	const { frameCount } = decoder.tracks.selectedTrack;
	const sizes = [];
	const pictures = [];
	let at = 0;
	for (let i = 0; i < frameCount; i++) {
		const { image } = await decoder.decode({ frameIndex: i });
		const long = (image.duration ?? 0) / 1e6;
		pictures.push(small(image));
		sizes.push({ at, size: Infinity, isKey: true, long });
		image.close();
		at += long;
	}
	decoder.close();
	return {
		sizes,
		frames: null,
		seconds: at,
		width: 0,
		height: 0,
		async *at(times) {
			for (const time of times) {
				let i = sizes.length - 1;
				// A GIF counts in hundredths of a second.
				while (i > 0 && sizes[i].at > time + 0.0055) i--;
				yield pictures[i] ?? null;
			}
		},
	};
}

/** Stretches of `list` where `is(one, before)` holds, each as `[first, last]`. */
function stretches(list, is) {
	const out = [];
	let first = -1;
	for (let i = 0; i <= list.length; i++) {
		const holds = i < list.length && is(list[i], list[i - 1]);
		if (holds && first < 0) first = i;
		if (!holds && first >= 0) {
			out.push([first, i - 1]);
			first = -1;
		}
	}
	return out;
}

/**
 * `file` is a Blob, the handle of a file, bytes, or an address. `drawn(second)` answers the picture of the timeline that
 * the file should show then, `mixed(from, to)` its sound as AudioBuffers, `isHeard(from, to)` whether there is any; all
 * count from the start of the exported part, which begins at `from` of the timeline. Answers `{ ok, found, lines, … }`.
 * `whole`: a person asked for it. It goes through the film from end to end, and tells of black and silence that the
 * timeline has too, as `dark` and `quiet`.
 */
export async function lookThrough({ file, as = "mp4", from = 0, seconds, fps, drawn, mixed = null, isHeard = () => false, whole = false, signal = null, progress = null }) {
	const began = performance.now();
	const found = [];
	const stop = () => {
		if (signal?.aborted) throw signal.reason;
	};
	stop();
	const say = (kind, start, end, text) => found.push({ kind, from: from + start, to: from + end, text });
	const place = (start, end) => (end - start < 0.2 ? `At ${clock(from + start)}` : `From ${clock(from + start)} to ${clock(from + end)}`);
	const isFar = typeof file === "string";
	const blob = isFar ? null : file?.getFile ? await file.getFile() : file instanceof Blob ? file : new Blob([file]);
	const share = (part) => progress?.(Math.min(1, part));
	let decoded = 0;
	let again = 0;

	const input = as === "gif" ? null : isFar ? openInput(file, { cache: 16 * 1024 * 1024, changed: () => {} }) : new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
	try {
		let picture = null;
		let sound = null;
		try {
			if (!input) picture = await gifOf(blob ?? (await (await fetch(file, { signal })).blob()));
			else {
				const track = as === "wav" ? null : await input.getPrimaryVideoTrack();
				if (track) picture = await videoOf(track);
				sound = await input.getPrimaryAudioTrack();
			}
		} catch (e) {
			say("damaged", 0, seconds, `The file cannot be read again: ${e?.message ?? e}.`);
			return answer();
		}
		stop();
		if (!sound && !picture?.sizes.length) {
			say("damaged", 0, seconds, "Nothing in the file can be read.");
			return answer();
		}
		if (as !== "wav" && !picture?.sizes.length) say("no-picture", 0, seconds, "The file has no picture.");
		if (picture?.sizes.length) {
			await look(picture);
			if (sound || mixed) share(0.7);
		}
		await listen(sound, picture);
		return answer();
	} finally {
		input?.dispose();
	}

	function answer() {
		found.sort((a, b) => a.from - b.from);
		share(1);
		return { ok: !found.length, found, lines: found.map((one) => one.text), seconds, decoded, again, ms: performance.now() - began };
	}

	async function look(video) {
		const frame = 1 / fps;
		const total = Math.max(1, Math.round(seconds * fps));
		const wanted = total * frame;
		if (video.frames !== null ? video.frames !== total : Math.abs(video.seconds - wanted) > Math.max(frame, 0.02)) {
			const less = wanted - video.seconds;
			const how = video.frames !== null ? `The video has ${video.frames} pictures, the timeline ${total}` : `The GIF is ${video.seconds.toFixed(2)} s long, the timeline ${wanted.toFixed(2)}`;
			say(less > 0 ? "short" : "long", Math.min(video.seconds, wanted), Math.max(video.seconds, wanted), `${how}: ${less > 0 ? `its last ${less.toFixed(2)} s are missing` : `it goes on for ${(-less).toFixed(2)} s after the end`}.`);
		}
		const end = Math.min(wanted, video.seconds);
		const lastAt = Math.max(0, (Math.min(total, Math.round(end * fps)) - 1) * frame);

		// 1. Where to look: the frames that stand alone, and stretches whose packets hold next to nothing.
		const { sizes } = video;
		const little = 40 + video.width * video.height * 0.0004;
		const times = new Set([0, lastAt]);
		for (const one of sizes) if (one.isKey && one.at <= lastAt + 1e-6) times.add(Math.max(0, one.at));
		if (whole) for (let at = 0; at < lastAt; at += Math.max(CLOSE, lastAt / EACH)) times.add(Math.round(at * fps) / fps);
		const quiet = stretches(sizes, (one) => one.size < little)
			.map(([a, b]) => [Math.max(0, a - 1), b])
			.filter(([a, b]) => sizes[b].at - sizes[a].at >= BLACK)
			.sort((x, y) => sizes[y[1]].at - sizes[y[0]].at - (sizes[x[1]].at - sizes[x[0]].at))
			.slice(0, 4 * STRETCHES);
		for (const [a, b] of quiet) for (const i of [a, a + 1, (a + b) >> 1, b]) times.add(Math.min(lastAt, Math.max(0, sizes[i].at)));
		const looks = [];
		const see = async (list, done) => {
			const rising = [...list].sort((a, b) => a - b);
			let i = 0;
			let last = performance.now();
			try {
				for await (const picture of video.at(rising)) {
					stop();
					if (picture) looks.push({ at: rising[i], picture, isBlack: isBlack(picture) });
					decoded++;
					i++;
					done?.(i / rising.length);
					if (performance.now() - last > 12) {
						await wait();
						last = performance.now();
					}
				}
			} catch (e) {
				stop();
				say("damaged", rising[i], rising[i], `${place(rising[i], rising[i])} the file is damaged: ${e?.message ?? e}.`);
			}
			looks.sort((a, b) => a.at - b.at);
		};
		await see(times, (part) => share(0.4 * part));
		// Two that look alike may have others between them.
		const amid = new Set();
		for (let i = 1; i < looks.length; i++)
			if (looks[i].isBlack ? looks[i - 1].isBlack : isSame(looks[i].picture, looks[i - 1].picture)) {
				const others = sizes.filter((one) => one.size >= little && one.at > looks[i - 1].at + 1e-6 && one.at < looks[i].at - 1e-6);
				if (others.length) for (const one of [others[0], others[others.length >> 1]]) amid.add(one.at);
			}
		if (amid.size) await see(amid);
		// 2. The ends of what is black, to a tenth of a second.
		const between = new Set();
		for (let i = 1; i < looks.length; i++)
			if (looks[i].isBlack !== looks[i - 1].isBlack) for (let at = looks[i - 1].at + 0.1; at < looks[i].at - 0.03 && at < looks[i - 1].at + 12; at += 0.1) between.add(Math.round(at * fps) / fps);
		if (between.size) await see(between);
		share(0.45);
		if (!looks.length) return;

		// 3. What the timeline has there.
		const known = new Map();
		const should = async (at) => {
			stop();
			const key = Math.min(total - 1, Math.max(0, Math.round(at * fps)));
			let made = known.get(key);
			if (!made) {
				known.set(key, (made = small(await drawn(key / fps))));
				again++;
				await wait();
			}
			return made;
		};
		/** Whether what the file itself shows at a time is so. */
		const own = async (at, is) => {
			for await (const picture of video.at([at])) {
				decoded++;
				return !!picture && is(picture);
			}
			return false;
		};
		/** The part of a stretch where the timeline has something else, or null: looked at in steps, its ends halved to a frame or so. */
		const odd = async (start, end, isOdd) => {
			const steps = Math.max(2, Math.min(16, Math.ceil((end - start) / 0.4)));
			const points = Array.from({ length: steps + 1 }, (_, i) => start + ((Math.max(0, end - start - frame) * i) / steps));
			const marks = [];
			for (const at of points) marks.push(await isOdd(at));
			const [first, last] = [marks.indexOf(true), marks.lastIndexOf(true)];
			if (first < 0) return null;
			const halved = async (even, odd) => {
				for (let i = 0; i < 8 && Math.abs(odd - even) > frame; i++) {
					const middle = (even + odd) / 2;
					if (await isOdd(middle)) odd = middle;
					else even = middle;
				}
				return odd;
			};
			return [first ? await halved(points[first - 1], points[first]) : start, last < steps ? (await halved(points[last + 1], points[last])) + frame : end];
		};
		const longest = (list) => list.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, STRETCHES);
		const until = (i) => looks[i + 1]?.at ?? end;

		const black = longest(stretches(looks, (one) => one.isBlack).map(([a, b]) => [looks[a].at, until(b)]).filter(([a, b]) => b - a >= BLACK));
		let done = 0;
		for (const [a, b] of black) {
			const there = await odd(a, b, async (at) => !isBlack(await should(at)) && (await own(at, isBlack)));
			if (there && there[1] - there[0] >= BLACK / 2) say("black", ...there, `${place(...there)} the video is black, and the timeline has a picture there.`);
			else if (whole && b - a >= MEANT.dark) say("dark", a, b, `${place(a, b)} the video is black, as the timeline is.`);
			share(0.45 + (0.1 * ++done) / black.length);
		}
		const still = longest(
			stretches(looks, (one, before) => !!before && !one.isBlack && isSame(one.picture, before.picture))
				.map(([a, b]) => [looks[a - 1].at, until(b)])
				.filter(([a, b]) => b - a >= STILL),
		);
		done = 0;
		for (const [a, b] of still) {
			const first = await should(a);
			const stands = looks.find((one) => one.at >= a - 1e-6).picture;
			const there = await odd(a, b, async (at) => moved(first, await should(at)) && (await own(at, (picture) => isSame(stands, picture))));
			if (there && there[1] - there[0] >= STILL / 2) say("frozen", ...there, `${place(...there)} the picture stands still, and it moves in the timeline.`);
			share(0.55 + (0.1 * ++done) / still.length);
		}

		// 4. The first and the last picture, and some between them.
		const isKnown = (at) => found.some((one) => ["black", "frozen", "damaged"].includes(one.kind) && at >= one.from - from - frame && at <= one.to - from + frame);
		const compare = async (one) => !isKnown(one.at) && isOther(one.picture, await should(one.at));
		const ends = [looks[0], looks.findLast((one) => one.at <= lastAt + 1e-6)];
		if (await compare(ends[0])) say("first", 0, frame, "The first picture is not the one of the timeline.");
		if (ends[1] !== ends[0] && (await compare(ends[1]))) say("last", lastAt, end, "The last picture is not the one of the timeline.");
		const rest = looks.filter((one) => !ends.includes(one));
		const every = Math.max(1, rest.length / SPREAD);
		for (let i = 0; i < rest.length; i += every) {
			const one = rest[Math.floor(i)];
			if (await compare(one)) say("other", one.at, one.at + frame, `At ${clock(from + one.at)} the picture is not the one of the timeline.`);
		}
	}

	async function listen(track, video) {
		if (!mixed || as === "gif") return;
		if (!track) {
			const there = await missed(0, seconds);
			if (there) say("no-sound", 0, seconds, `The file has no sound, and the timeline has some from ${clock(from + there[0])} on.`);
			else if (whole) say("quiet", 0, seconds, "The file has no sound, as the timeline has none.");
			return;
		}
		const pieces = [];
		let [size, ends, one] = [0, 0, new Float32Array(0)];
		const { sampleRate: rate } = track;
		size = Math.round(PIECE * rate);
		let last = performance.now();
		try {
			for await (const sample of new AudioSampleSink(track).samples()) {
				const count = sample.numberOfFrames;
				const start = Math.round(sample.timestamp * rate);
				if (one.length < count) one = new Float32Array(count);
				for (let side = 0; side < sample.numberOfChannels; side++) {
					sample.copyTo(one, { planeIndex: side, format: "f32-planar" });
					for (let i = Math.max(0, -start); i < count; i++) {
						const piece = Math.floor((start + i) / size);
						const high = Math.abs(one[i]);
						if (!(pieces[piece] >= high)) pieces[piece] = high;
					}
				}
				ends = Math.max(ends, (start + count) / rate);
				sample.close();
				if (performance.now() - last > 12) {
					stop();
					share((video ? 0.7 : 0) + ((video ? 0.2 : 0.7) * ends) / seconds);
					await wait();
					last = performance.now();
				}
			}
		} catch (e) {
			stop();
			say("damaged", ends, seconds, `The sound is damaged from ${clock(from + ends)} on: ${e?.message ?? e}.`);
			return;
		}
		const all = Array.from({ length: Math.ceil(seconds / PIECE - 1e-6) }, (_, i) => pieces[i] ?? 0);
		const silent = stretches(all, (high) => high < QUIET)
			.map(([a, b]) => [a * PIECE, Math.min(seconds, (b + 1) * PIECE)])
			.filter(([a, b]) => b - a >= SILENT)
			.sort((x, y) => y[1] - y[0] - (x[1] - x[0]))
			.slice(0, STRETCHES);
		let done = 0;
		for (const [a, b] of silent) {
			const there = await missed(a, b);
			if (there) say("silent", ...there, `${place(...there)} there is no sound, and the timeline has some there.`);
			else if (whole && b - a >= MEANT.quiet) say("quiet", a, b, `${place(a, b)} there is no sound, as on the timeline.`);
			share(0.9 + (0.1 * ++done) / silent.length);
		}
	}

	/** Where the timeline is heard between two seconds, as `[from, to]`, or null. Of a long stretch only some of it is mixed. */
	async function missed(start, end) {
		if (!isHeard(start, end)) return null;
		const parts = end - start <= 12 ? [[start, end]] : Array.from({ length: 6 }, (_, i) => [start + ((end - start - 2) * i) / 5, start + ((end - start - 2) * i) / 5 + 2]);
		let [first, last] = [Infinity, -Infinity];
		for (const [a, b] of parts) {
			let at = a;
			for await (const piece of mixed(a, b, { signal })) {
				const size = Math.round(PIECE * piece.sampleRate);
				for (let side = 0; side < piece.numberOfChannels; side++) {
					const data = piece.getChannelData(side);
					for (let i = 0; i < data.length; i++)
						if (Math.abs(data[i]) > HEARD) {
							const here = at + (Math.floor(i / size) * size) / piece.sampleRate;
							first = Math.min(first, here);
							last = Math.max(last, here + PIECE);
						}
				}
				at += piece.duration;
			}
		}
		// A click at the very edge is one that the file has just before or after.
		return last - first >= 2 * PIECE ? [first, Math.min(end, last)] : null;
	}
}
