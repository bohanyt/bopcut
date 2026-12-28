// Measures the way of a thing through a video, for an answer with "needs":["path"] (place/README.md, "A point that has
// to be measured"): from the moment it was pointed at to the end, and then back to the beginning.
import { EncodedPacketSink, VideoSampleSink } from "mediabunny";
import { openInput } from "./sources/files.js";
import { Follower } from "./way.js";
import { say } from "./words.js";

/** The box is about so many pixels large in the pictures it is searched in, which are at least so high. */
const BOX = 40;
const LEAST_HIGH = 144;
/** A point without a box: a square of so much of the shorter side of the picture. */
const AROUND = 0.1;
/** Backwards, so many seconds are decoded at a time, and their pictures kept. */
const PART = 1.5;
/** A video begins a frame this much before the time its file says. */
const SOON = 0.001;
const CACHE = 32e6;

/**
 * The rows of "path": `[second, x, y, size, turn]`, or `[second]` where it isn't seen. `told(share)` hears how far it
 * is; it stops when `signal` says so. Seconds are those of the file, and places shares of its upright picture.
 */
export async function wayOf(url, { from, to, at, x, y, width: wide, height: high }, { told, signal }) {
	const input = openInput(url, { cache: CACHE, changed() {} });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw Error(say("It has no picture.", "Tidak ada gambarnya."));
		if (typeof VideoDecoder !== "function" || !(await track.canDecode())) throw Error(say("This browser can't read the frames of this video.", "Browser ini tidak bisa membaca frame video ini."));
		const [fullWide, fullHigh] = [track.displayWidth, track.displayHeight];
		const around = AROUND * Math.min(fullWide, fullHigh);
		const box = [wide ? wide * fullWide : around, high ? high * fullHigh : around];
		const scale = Math.min(1, Math.max(LEAST_HIGH / fullHigh, BOX / Math.max(...box)));
		const [width, height] = [Math.round(fullWide * scale), Math.round(fullHigh * scale)];
		const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
		ink.imageSmoothingQuality = "medium";
		/** The frame in grey. */
		const grey = (sample) => {
			sample.draw(ink, 0, 0, width, height);
			sample.close();
			const { data } = ink.getImageData(0, 0, width, height);
			const out = new Uint8Array(width * height);
			for (let i = 0, k = 0; i < out.length; i++, k += 4) out[i] = (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) >> 8;
			return { data: out, width, height };
		};

		const sink = new VideoSampleSink(track);
		const start = await sink.getSample(at + SOON);
		if (!start) throw Error(say("There is no frame at this moment.", "Tidak ada frame di saat ini."));
		const middle = start.timestamp;
		const follower = newFollower(grey(start), [x * width, y * height, box[0] * scale, box[1] * scale]);
		const rows = [[middle, x, y, 1, 0]];
		const measure = (time, picture) => {
			signal.throwIfAborted();
			const seen = follower.next(picture);
			const share = (value, all) => round(value / all, 5);
			const isIn = seen && seen.x >= 0 && seen.y >= 0 && seen.x <= width && seen.y <= height;
			rows.push(isIn ? [time, share(seen.x, width), share(seen.y, height), round(seen.size, 4), round(seen.turn, 2)] : [time]);
			told(Math.min(1, (time >= middle ? time - middle : to - time) / Math.max(0.01, to - from)));
		};

		for await (const sample of sink.samples(middle, to + SOON)) {
			const time = sample.timestamp;
			if (time <= middle) sample.close();
			else measure(time, grey(sample));
		}
		follower.again();
		const keys = new EncodedPacketSink(track);
		for (let end = middle; end > from + SOON; ) {
			// A part begins with a whole frame, if that is not far: what is before it would be decoded twice.
			const wanted = Math.max(from, end - PART);
			const key = (await keys.getKeyPacket(end - SOON))?.timestamp ?? wanted;
			const begin = key > from && key < end - SOON && end - key < 2 * PART ? key : wanted;
			const part = [];
			for await (const sample of sink.samples(begin, end)) {
				signal.throwIfAborted();
				const time = sample.timestamp;
				if (time >= end - SOON) sample.close();
				else part.push([time, grey(sample)]);
			}
			for (const [time, picture] of part.reverse()) measure(time, picture);
			end = part.length ? Math.min(begin, part.at(-1)[0]) : begin;
		}
		return rows.sort((a, b) => a[0] - b[0]).map(([time, ...rest]) => [round(Math.max(0, time), 6), ...rest]);
	} finally {
		input.dispose();
	}
}

function newFollower(picture, box) {
	try {
		return new Follower(picture, box);
	} catch (error) {
		if (!error.flat) throw error;
		throw Error(say("Nothing stands out there. Click a spot with an edge or a pattern.", "Tidak ada yang menonjol di situ. Klik titik yang ada tepi atau polanya."));
	}
}

const round = (value, places) => Number(value.toFixed(places));
