// Writes a film as an MP4 or a WebM in the page: the pictures the player draws and the mix of the sounds, through the
// encoders of the browser (WebCodecs).
//
//   const made = await exportFilm({ width, height, fps, seconds, picture, mix, writable, signal, progress });
//
// `picture(seconds, index)` draws the frame of that moment and answers what holds it: a canvas, or a VideoFrame.
// `mix` is a `Mix` (sound.js), or nothing for a film without sound. The bytes go to `file`, the handle of a
// file the person chose, or to `writable`, a stream, as they are made; without either the film is kept in
// memory and comes back as `made.bytes`.
//
// An export that is stopped or fails leaves no file: the stream is given up, not closed, so the browser throws
// away what was written and a file that was there before stays as it was; the empty file a "save as" window
// made is taken away again; and nothing is handed back from memory. A page that is closed or crashes in the
// middle never closes the stream either.

import { AudioBufferSource, BufferTarget, EncodedPacket, EncodedVideoPacketSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, QUALITY_HIGH, StreamTarget, VideoSample, VideoSampleSource, WebMOutputFormat } from "mediabunny";
import { leadOf, withoutLead } from "./lead.js";
import { openTarget } from "./target.js";

/** The kinds of picture and sound each file is asked for, the one every player reads first. */
const FILES = {
	mp4: { name: "an MP4", format: (settings) => new Mp4OutputFormat(settings), pictures: ["avc", "hevc", "vp9", "av1"], sounds: ["aac", "opus"], type: "video/mp4" },
	webm: { name: "a WebM", format: () => new WebMOutputFormat(), pictures: ["vp9", "av1", "vp8"], sounds: ["opus"], type: "video/webm" },
};
/** A frame every so many seconds can be shown without the ones before it: moving about in the file stays quick. */
const KEY_EVERY = 2;
/** The mix may be this many seconds ahead of the pictures, so that neither waits in memory for the other. */
const SOUND_AHEAD = 30;
const NAMES = { avc: "H.264", hevc: "H.265", vp8: "VP8", vp9: "VP9", av1: "AV1", aac: "AAC", opus: "Opus" };

const stopped = (signal) => signal?.reason ?? new DOMException("The export was stopped.", "AbortError");

/**
 * What this browser can write for a film of this size: `{ picture, sound, notes }` with the names of the kinds,
 * or `picture: null` when it cannot make such a file at all. `notes` says in plain words what is not as usual.
 */
export async function exportKinds({ as = "mp4", width, height, rate = 48000 } = {}) {
	const notes = [];
	const { name, format: made, pictures, sounds } = FILES[as];
	const format = made();
	if (typeof VideoEncoder !== "function") return { picture: null, sound: null, notes: ["This browser cannot make a video file: it has no encoders for a page (WebCodecs)."] };
	const [w, h] = [width + (width % 2), height + (height % 2)];
	const picture = await getFirstEncodableVideoCodec(pictures.filter((kind) => format.getSupportedVideoCodecs().includes(kind)), { width: w, height: h });
	if (!picture) return { picture: null, sound: null, notes: [`This browser cannot make ${name} of ${w} by ${h} pixels.`] };
	if (picture !== pictures[0]) notes.push(`This browser cannot make ${NAMES[pictures[0]]} at this size, so the picture is ${NAMES[picture]}: some players do not read it.`);
	const sound = typeof AudioEncoder === "function" ? await getFirstEncodableAudioCodec(sounds.filter((kind) => format.getSupportedAudioCodecs().includes(kind)), { numberOfChannels: 2, sampleRate: rate }) : null;
	if (!sound) notes.push("This browser cannot pack sound into a file: the film would be silent.");
	else if (sound !== sounds[0]) notes.push(`This browser cannot make ${NAMES[sounds[0]]}, so the sound is ${NAMES[sound]}: some players and phones do not play it.`);
	return { picture, sound, notes };
}

/**
 * Makes the file. Answers `{ bytes, type, size, frames, seconds, picture, sound, times, notes }`: `bytes` is the file
 * when it was kept in memory, else null; `picture` and `sound` are the kinds that were written.
 *
 * `as` is "mp4" or "webm". `fps` is the number of frames a second, `seconds` the length: the file has `round(seconds * fps)` frames and
 * sound as long as those, to the sample. `bitrate` is bits a second for the picture, else a high quality for
 * its size. `signal` stops it (the promise then fails with the signal's reason), `progress(share)` is told how
 * far it is, from 0 to 1, and who encodes.
 *
 * `encoder(settings)` opens an encoder outside the browser (`openEncoder` of web/encode), or answers null. It is asked for
 * H.264 of a given `bitrate`, and `by` of the answer names the one that did it, or is empty. When it fails in the middle the
 * film is written once more from its beginning by the browser's own. `picture` hears `{ canvas: true }` as its third word
 * when a canvas is better than a VideoFrame.
 */
export async function exportFilm({ as = "mp4", width, height, fps = 30, seconds, picture, mix = null, file = null, writable = null, signal = null, progress = null, bitrate = null, soundBitrate = 192000, encoder = null } = {}) {
	if (!(seconds > 0) || !(fps > 0) || !(width > 0) || !(height > 0)) throw Error("An export needs a size, a number of frames a second and a length.");
	if (signal?.aborted) throw stopped(signal);
	const kinds = await exportKinds({ as, width, height, rate: mix?.rate });
	if (!kinds.picture) throw Error(kinds.notes[0]);
	const notes = [...kinds.notes];
	const hasSound = !!mix && !!kinds.sound;
	// Encoders want an even number of pixels each way: a row or column is added by stretching, hardly to be seen.
	const [w, h] = [width + (width % 2), height + (height % 2)];
	let even = null;
	if (w !== width || h !== height) {
		even = new OffscreenCanvas(w, h).getContext("2d");
		notes.push(`The picture is ${w} by ${h} pixels, not ${width} by ${height}: a video needs an even number each way.`);
	}

	const total = Math.max(1, Math.round(seconds * fps));
	// The sound ends with the last frame.
	const length = total / fps;
	/** Milliseconds: what `picture` took, what the encoder kept waiting, and the mix, which runs beside them. */
	const times = { pictures: 0, encoding: 0, sound: 0 };
	/** Where the bytes go when they do not stay in memory: this function decides whether they are kept. */
	let out = null;
	let card = null;
	/** How many samples of silence the browser puts before the sound: see lead.js. */
	let lead = 0;

	/** Writes the film once from its first picture to its last. With `own` the browser encodes the pictures itself. */
	const written = async (own) => {
		// The sound is made beside the pictures: when either ends early, this stops the other.
		const halt = new AbortController();
		const stop = () => halt.abort(stopped(signal));
		signal?.addEventListener("abort", stop, { once: true });
		let output = null;
		let target = null;
		let sounding = null;
		let writes = Promise.resolve();
		let drawn = 0;
		let mixed = 0;
		const told = () => progress?.(Math.min(1, hasSound ? 0.85 * (drawn / total) + 0.15 * mixed : drawn / total), card?.by ?? "");
		// The sound waits when it is too far ahead of the pictures; `step` lets it look again.
		let step = () => {};
		let failure = null;
		const began = performance.now();
		try {
			/** Why the file takes no more, or null. */
			let broken = null;
			const write = ({ position, data }) => (writes = halt.signal.aborted ? Promise.resolve() : out.write(position, data).catch((e) => Promise.reject((broken = e))));
			target = out ? new StreamTarget(new WritableStream({ write }), { chunked: true }) : new BufferTarget();
			output = new Output({ format: FILES[as].format({ fastStart: out ? false : "in-memory" }), target });
			const coded = async ({ bytes, isKey, index, config }) => {
				try {
					await packets.add(new EncodedPacket(bytes, isKey ? "key" : "delta", index / fps, 1 / fps), config && { decoderConfig: config });
				} catch (e) {
					// The file is all right: it is the picture that can't go into it.
					throw broken ?? Object.assign(Error(e.message, { cause: e }), { name: "EncoderError" });
				}
			};
			card = own
				? null
				: await encoder({ width: w, height: h, fps, bitrate, coded, signal }).catch((e) => {
						console.info(`The browser encodes by itself: ${e.message}`);
						return null;
					});
			if (signal?.aborted) throw stopped(signal);
			const packets = card ? new EncodedVideoPacketSource("avc") : null;
			const pictures = card ? null : new VideoSampleSource({ codec: kinds.picture, bitrate: bitrate ?? QUALITY_HIGH, keyFrameInterval: KEY_EVERY, latencyMode: "quality" });
			output.addVideoTrack(packets ?? pictures, { frameRate: fps });
			const sounds = hasSound ? new AudioBufferSource({ codec: kinds.sound, bitrate: soundBitrate }) : null;
			if (sounds) output.addAudioTrack(sounds);
			await output.start();
			sounding = sounds
				? (async () => {
						const silence = lead ? withoutLead(output, lead, mix.rate) : null;
						if (silence) await sounds.add(silence);
						let at = 0;
						for await (const piece of mix.render(0, length, { signal: halt.signal, progress: (share) => ((mixed = share), told()) })) {
							while (at > drawn / fps + SOUND_AHEAD && !failure) await new Promise((done) => (step = done));
							if (failure) return;
							await sounds.add(piece);
							at += piece.duration;
							times.sound = performance.now() - began;
						}
						sounds.close();
					})().catch((e) => {
						failure ??= e;
					})
				: null;
			for (let index = 0; index < total; index++) {
				if (signal?.aborted) throw stopped(signal);
				if (failure) throw failure;
				const time = index / fps;
				let from = performance.now();
				let image = await picture(time, index, { canvas: !!card });
				times.pictures += performance.now() - from;
				if (!image) throw Error(`The picture at ${time.toFixed(2)} s could not be drawn.`);
				if (even) {
					even.drawImage(image, 0, 0, w, h);
					if (typeof image.close === "function") image.close();
					image = even.canvas;
				}
				from = performance.now();
				if (card) {
					await card.add(image);
					if (typeof image.close === "function") image.close();
				} else {
					// A canvas is copied here, so it may be drawn on again; a VideoFrame becomes the sample's and goes with it.
					const sample = new VideoSample(image, { timestamp: time, duration: 1 / fps });
					try {
						await pictures.add(sample);
					} finally {
						sample.close();
					}
				}
				times.encoding += performance.now() - from;
				drawn = index + 1;
				step();
				told();
			}
			if (card) {
				const from = performance.now();
				await card.end();
				times.encoding += performance.now() - from;
			}
			(packets ?? pictures).close();
			step();
			await sounding;
			if (failure) throw failure;
			if (signal?.aborted) throw stopped(signal);
			await output.finalize();
			return { target, type: await output.getMimeType().catch(() => FILES[as].type) };
		} catch (e) {
			failure ??= e;
			step();
			halt.abort(failure);
			// What was written is thrown away.
			await output?.cancel().catch(() => {});
			// The mix may still be at work: who called closes it when this is over. An encoder that hangs is not waited for.
			await Promise.race([sounding, new Promise((done) => setTimeout(done, 5000))]);
			await writes.catch(() => {});
			throw failure;
		} finally {
			await card?.close();
			signal?.removeEventListener("abort", stop);
		}
	};

	let whole = null;
	try {
		if (file || writable) out = await openTarget({ file, writable });
		lead = hasSound && kinds.sound === "aac" ? await leadOf(mix.rate, soundBitrate) : 0;
		const isForCard = !!encoder && kinds.picture === "avc" && bitrate > 0;
		try {
			whole = await written(!isForCard);
		} catch (e) {
			// Only the encoder of the card failed: the browser's own writes the film, from its beginning.
			if (e?.name !== "EncoderError" || signal?.aborted) throw e;
			console.info(`The export begins once more, encoded by the browser: ${e.message}`);
			await out?.again();
			whole = await written(true);
		}
	} catch (e) {
		// The stream is given up, never closed.
		await out?.giveUp(e);
		throw signal?.aborted ? stopped(signal) : e;
	}
	await out?.close();
	progress?.(1, card?.by ?? "");
	const bytes = out ? null : new Uint8Array(whole.target.buffer);
	return { bytes, type: whole.type, size: out?.size ?? bytes.byteLength, frames: total, seconds: total / fps, picture: kinds.picture, sound: hasSound ? kinds.sound : null, by: card?.by ?? "", times, notes };
}
