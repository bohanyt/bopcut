// The pictures of a file, upright and one by one, and the mask written as a film beside them. For the worker: the reader
// of media files comes from the page (`mediabunny`).
import { partsOf } from "../sources/parts.js";

const CACHE = 24 * 1024 * 1024;
/** A picture that begins so little after a moment counts as begun: as in the player. */
const SOON = 0.001;
/** A mask is no larger than this on its longer side. */
const LARGEST = 1920;
/** Bits a second for a mask of 1920 by 1080, and a picture that needs no other one so often, in seconds. */
const BITS = 3e6;
const KEY_EVERY = 1;

/** Draws the part `view` of a picture as large as the canvas. Outside of the picture it is black. */
function drawn(ink, view, width, height, put) {
	ink.fillStyle = "#000";
	ink.fillRect(0, 0, width, height);
	ink.imageSmoothingQuality = "high";
	const [x, y] = [width / view.width, height / view.height];
	put(-view.left * x, -view.top * y, x, y);
}

/** How large the mask of a picture is: even numbers, as every maker of films takes them. */
export function sizeOf({ width, height }) {
	const less = Math.min(1, LARGEST / Math.max(width, height));
	const even = (n) => Math.max(2, 2 * Math.floor((n * less) / 2 + 0.25));
	return { width: even(width), height: even(height) };
}

export class Film {
	/** Opens the video at `address`. */
	static async open(media, address) {
		const { ALL_FORMATS, Input, UrlSource, VideoSampleSink } = media;
		const { fetchFn, isGone } = partsOf(() => {});
		const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(address, { maxCacheSize: CACHE, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) }) });
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw Error("This file has no picture.");
		if (typeof VideoDecoder !== "function" || !(await track.canDecode())) throw Error(`This browser cannot read the frames of this video${track.codec ? ` (${track.codec})` : ""}.`);
		const film = new Film();
		Object.assign(film, { input, track, width: track.displayWidth, height: track.displayHeight, first: await track.getFirstTimestamp(), end: await track.computeDuration(), sink: new VideoSampleSink(track), isStill: false });
		return film;
	}

	#frame(sample) {
		const { width, height } = this;
		return {
			time: Math.max(0, sample.timestamp),
			seconds: sample.duration,
			draw: (ink, view, w, h) => drawn(ink, view, w, h, (x, y, sx, sy) => sample.draw(ink, x, y, width * sx, height * sy)),
			close: () => sample.close(),
		};
	}

	/** About how many pictures a second it has. */
	async rate() {
		return (await this.track.computePacketStats(100)).averagePacketRate || 30;
	}

	/** The picture that shows at a second of the file. */
	async at(time) {
		const sample = await this.sink.getSample(Math.min(Math.max(time + SOON, this.first), this.end));
		if (!sample) throw Error("The file has no picture at that time.");
		return this.#frame(sample);
	}

	/** Every picture that shows from `from` to `to`. Who gets one closes it. */
	async *frames(from, to) {
		for await (const sample of this.sink.samples(Math.max(from + SOON, this.first), to + SOON)) {
			if (sample.timestamp >= to - SOON && sample.timestamp > from) return sample.close();
			yield this.#frame(sample);
		}
	}

	close() {
		this.input.dispose();
	}
}

/** A picture as a film of one. */
export class Still {
	static async open(address) {
		const answer = await fetch(address);
		if (!answer.ok) throw Error(`This file could not be read: the server answers ${answer.status}.`);
		const still = new Still();
		still.image = await createImageBitmap(await answer.blob());
		Object.assign(still, { width: still.image.width, height: still.image.height, first: 0, end: 0, isStill: true });
		return still;
	}

	async at() {
		const { image, width, height } = this;
		return { time: 0, seconds: 0, draw: (ink, view, w, h) => drawn(ink, view, w, h, (x, y, sx, sy) => ink.drawImage(image, x, y, width * sx, height * sy)), close() {} };
	}

	async *frames() {
		yield await this.at();
	}

	close() {
		this.image.close();
	}
}

/** A film of masks, written picture by picture. */
export class MaskFilm {
	static async begin(media, { width, height }) {
		const { BufferTarget, canEncodeVideo, Output, VideoSampleSource, WebMOutputFormat } = media;
		const bitrate = Math.round(Math.max(5e5, (BITS * width * height) / (1920 * 1080)));
		if (typeof VideoEncoder !== "function" || !(await canEncodeVideo("vp9", { width, height, bitrate }))) throw Error("This browser cannot write the mask as a video (VP9).");
		const film = new MaskFilm();
		film.media = media;
		film.target = new BufferTarget();
		film.output = new Output({ format: new WebMOutputFormat(), target: film.target });
		film.source = new VideoSampleSource({ codec: "vp9", bitrate, keyFrameInterval: KEY_EVERY, latencyMode: "quality" });
		film.output.addVideoTrack(film.source);
		await film.output.start();
		return film;
	}

	/** The next picture, at a second of the mask. */
	async add(canvas, time, seconds) {
		const sample = new this.media.VideoSample(canvas, { timestamp: time, duration: seconds });
		try {
			await this.source.add(sample);
		} finally {
			sample.close();
		}
	}

	async done() {
		await this.output.finalize();
		return new Blob([this.target.buffer], { type: "video/webm" });
	}

	async stop() {
		await this.output.cancel();
	}
}
