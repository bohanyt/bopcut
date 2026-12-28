// Frames of video files by time, as sources of the drawer. A file is read in ranges over HTTP and decoded with
// WebCodecs; one file is opened once and each clip that shows it has a decoder of its own, so two clips of one
// file play side by side. The rule from a time to a frame is one: the last frame that starts at or before it
// (a millisecond early still counts), and before the first frame the first.
//
//   const videos = new Videos({ address, changed });
//   videos.begin();                                   // a frame of the timeline begins
//   const source = videos.frame(clip, media, ticks);   // nothing while no frame is decoded yet
//
// While it plays, the answer is the nearest frame that is decoded, and the decoder runs ahead. With `exact` the
// answer is that frame or nothing, and `settled()` waits until every frame asked for is there: for an export.

import { EncodedPacketSink, VideoSampleSink } from "mediabunny";
import { openInput } from "./files.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** So many frames are decoded ahead of the one that shows. The file reader decodes a few more by itself. */
const AHEAD = 4;
/** A time further than this ahead of what is decoded is looked up anew rather than decoded towards. */
const JUMP = 1;
/** Playing backwards, frames are decoded in stretches of this many seconds, and at most so many are kept. */
const BACK = 0.5;
const KEPT_BACK = 16;
/** A clip nobody asked for in this many milliseconds lets go of its decoder and frames. */
const IDLE = 4000;
/** At most so many decoders are open beside those the last frame showed or that were opened ahead of a cut. */
const SPARE = 6;
/**
 * And no more than this many bytes of frames. The file reader decodes so many ahead for one that nobody moves on: of a
 * picture of 3840 by 2160 those are half a gigabyte.
 */
const SPARE_BYTES = 256 * 1024 * 1024;
const RUNS_AHEAD = 40;
const bytesOf = ({ file }) => RUNS_AHEAD * file.width * file.height * 1.5;
/** So many files stay open that no clip shows now; the others are opened again when they come back. */
const FILES = 6;
/** Bytes of a file kept in memory. */
const CACHE = 24 * 1024 * 1024;
const EPS = 1e-6;
/**
 * A frame counts as begun this many seconds before the time its file gives it: files round the times of their
 * frames, WebM to whole milliseconds, and a frame of the timeline must not get the frame before for that.
 */
const SOON = 0.001;

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class Videos {
	/** What could not be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	/** For the checks: frames decoded, look-ups in a file, decoders open now. */
	stats = { decoded: 0, lookups: 0, open: 0 };
	#address;
	#changed;
	#exact;
	#without;
	#files = new Map();
	#readers = new Map();
	#counts = new Map();
	#waits = new Set();
	#pass = 0;

	/**
	 * `address("media", name)` answers where a file is, `changed()` is called when a frame has arrived that the
	 * last answer did not have. `exact`: see above. `without`: do as if the browser had no WebCodecs.
	 */
	constructor({ address, changed, exact = false, without = false } = {}) {
		this.#address = address ?? (() => null);
		this.#changed = changed ?? (() => {});
		this.#exact = exact;
		this.#without = without;
	}

	/** A frame of the timeline begins: a clip that is asked for twice in it gets two decoders. */
	begin() {
		this.#counts.clear();
		this.#pass++;
		this.#thin(2);
		if (this.#files.size > FILES) this.#closeFiles();
	}

	/** The film stands still and is drawn: true while there are decoders its picture does not need. */
	rest() {
		return this.#thin(0) > 0;
	}

	/** Lets go of decoders that were not asked for in the last pictures, but for a few at hand. Answers how many are. */
	#thin(pictures) {
		const now = nowMs();
		// Those that wait for their clip to begin are none. The oldest first: those asked for lately stand at the end.
		const isSpare = (reader) => this.#pass - reader.pass > pictures && !reader.waiter && (!reader.isWarm || now - reader.asked > IDLE);
		let [spare, bytes] = [0, 0];
		for (const reader of this.#readers.values())
			if (isSpare(reader)) {
				spare++;
				bytes += bytesOf(reader);
			}
		for (const [key, reader] of this.#readers)
			if (isSpare(reader) && (spare > SPARE || bytes > SPARE_BYTES || now - reader.asked > IDLE)) {
				spare--;
				bytes -= bytesOf(reader);
				this.#let(reader);
				this.#readers.delete(key);
			}
		return spare;
	}

	/** Closes files no decoder reads, but for the few that were used last. */
	#closeFiles() {
		const used = new Set([...this.#readers.values()].map((reader) => reader.file));
		const idle = [...this.#files.values()].filter((file) => !used.has(file) && (file.state === "open" || file.state === "plain"));
		idle.sort((a, b) => b.pass - a.pass);
		for (const file of idle.slice(FILES)) {
			file.input?.dispose();
			this.#files.delete(file.name);
		}
	}

	/** How many files are open. */
	get files() {
		return this.#files.size;
	}

	/** The frame of `media` at `ticks` of its own time, for the clip `clip`. */
	frame(clip, media, ticks) {
		const nth = this.#counts.get(clip) ?? 0;
		this.#counts.set(clip, nth + 1);
		const key = `${clip}|${media}|${nth}`;
		let reader = this.#readers.get(key);
		if (!reader) {
			reader = newReader(this.#file(media));
			this.#readers.set(key, reader);
			this.stats.open++;
		}
		const t = Math.max(0, ticks / SECOND);
		if (reader.last !== null) {
			if (t < reader.last - EPS) reader.back = true;
			else if (t > reader.last + EPS) reader.back = false;
		}
		reader.isWarm = false;
		reader.last = t;
		reader.want = t;
		reader.asked = nowMs();
		reader.pass = this.#pass;
		// In the order they were used last.
		this.#readers.delete(key);
		this.#readers.set(key, reader);
		const file = reader.file;
		file.pass = this.#pass;
		if (file.state === "open") this.#serve(reader);
		else if (file.state === "plain") this.#servePlain(reader);
		else if (file.state === "broken") reader.exactFor = t;
		if (this.#exact) {
			if (reader.exactFor === t) return reader.source.image ? reader.source : null;
			this.#await(reader);
			return null;
		}
		return reader.source.image ? reader.source : null;
	}

	/**
	 * Opens the decoder of a clip that comes soon, at `ticks` of its file, so that its first frame is there when
	 * the clip begins. One that a clip has from before, when it stood elsewhere, is moved there. Nothing happens
	 * for a clip that is on screen.
	 */
	warm(clip, media, ticks) {
		const key = `${clip}|${media}|0`;
		const t = Math.max(0, ticks / SECOND);
		let reader = this.#readers.get(key);
		if (reader) {
			if (reader.isWarm || reader.pass === this.#pass || (t >= reader.want && t < reader.want + JUMP / 2)) return;
			reader.back = false;
			reader.last = null;
		} else {
			reader = newReader(this.#file(media));
			this.#readers.set(key, reader);
			this.stats.open++;
		}
		reader.isWarm = true;
		reader.want = t;
		reader.asked = nowMs();
		reader.pass = this.#pass;
		if (reader.file.state === "open") this.#serve(reader);
		else if (reader.file.state === "plain") this.#servePlain(reader);
	}

	/** Clips were moved: a decoder that was opened for one that comes soon may have to go elsewhere. */
	cool() {
		for (const reader of this.#readers.values()) reader.isWarm = false;
	}

	/** A file has other bytes, or is there now: it is opened again when it is asked for. */
	forget(media) {
		this.notes = this.notes.filter((n) => n.name !== media);
		for (const [key, reader] of this.#readers)
			if (reader.file.name === media) {
				this.#let(reader);
				this.#readers.delete(key);
			}
		this.#files.get(media)?.input?.dispose();
		this.#files.delete(media);
	}

	/** Whether a frame asked for with `exact` is still on its way. */
	get waiting() {
		return this.#waits.size > 0;
	}

	/**
	 * Resolves when every frame asked for with `exact` is there, or cannot come. A decoder that says nothing for
	 * `patience` milliseconds is taken for broken, so an export never hangs on a damaged file.
	 */
	async settled(patience = 15000) {
		while (this.#waits.size) {
			const before = this.stats.decoded;
			let timer;
			const late = new Promise((done) => (timer = setTimeout(() => done("late"), patience)));
			const what = await Promise.race([Promise.all([...this.#waits]), late]);
			clearTimeout(timer);
			if (what === "late" && this.stats.decoded === before) for (const reader of this.#readers.values()) if (reader.waiter) this.#failed(reader, Error("the decoder does not answer"));
		}
	}

	/** What a file is like, for who lays out the project: `{ width, height, seconds, turned }`, or null. */
	async describe(media) {
		const file = this.#file(media);
		await file.opened;
		return file.state === "open" || file.state === "plain" ? { width: file.width, height: file.height, seconds: file.seconds, turned: file.turned } : null;
	}

	/** For the checks, and for who looks into a picture that does not come: what each decoder holds and waits for. */
	state() {
		return [...this.#readers].map(([key, r]) => ({
			key,
			file: r.file.state,
			want: r.want,
			have: r.have.map((sample) => sample.timestamp),
			at: r.at,
			shown: r.shown,
			isEnded: r.ended,
			isDecoding: r.pump !== null,
			isSeeking: r.seeking,
			isFetching: r.fetching,
			isBackwards: r.back,
			bad: r.badUntil === null ? null : [r.badFrom, r.badUntil],
			exactFor: r.exactFor,
			isAwaited: r.waiter !== null,
		}));
	}

	/** Lets go of every decoder, frame and file. */
	close() {
		for (const reader of this.#readers.values()) this.#let(reader);
		this.#readers.clear();
		for (const file of this.#files.values()) file.input?.dispose();
		this.#files.clear();
	}

	#note(name, problem) {
		if (!this.notes.some((n) => n.name === name && n.problem === problem)) this.notes.push({ name, problem });
	}

	#await(reader) {
		if (reader.waiter) return;
		let resolve;
		const promise = new Promise((done) => (resolve = done));
		reader.waiter = { promise, resolve };
		this.#waits.add(promise);
		promise.then(() => this.#waits.delete(promise));
	}

	#answered(reader) {
		reader.exactFor = reader.want;
		if (reader.waiter) {
			reader.waiter.resolve();
			reader.waiter = null;
		}
	}

	#file(media) {
		let file = this.#files.get(media);
		if (!file) {
			file = { name: media, state: "opening", pass: this.#pass, input: null, track: null, address: null, first: 0, width: 0, height: 0, seconds: 0, turned: false, opened: null };
			this.#files.set(media, file);
			file.opened = this.#open(file).then(() => {
				for (const reader of this.#readers.values())
					if (reader.file === file) {
						if (file.state === "open") this.#serve(reader);
						else if (file.state === "plain") this.#servePlain(reader);
						else this.#answered(reader);
					}
				if (this.#files.get(media) === file) this.#changed();
			});
		}
		return file;
	}

	async #open(file) {
		try {
			file.address = await this.#address("media", file.name);
			// Closed or forgotten meanwhile: nothing is opened that nobody would close.
			if (this.#files.get(file.name) !== file) throw Error("it is not asked for any more");
			if (!file.address) throw Error("it has no address");
			file.input = openInput(file.address, {
				cache: CACHE,
				changed: () => {
					if (this.#files.get(file.name) !== file) return;
					this.forget(file.name);
					this.#note(file.name, "This video changed while it was open. It was read again.");
					this.#changed();
				},
			});
			const track = await file.input.getPrimaryVideoTrack();
			if (!track) throw Error("it has no picture");
			file.track = track;
			file.first = await track.getFirstTimestamp();
			file.seconds = await track.computeDuration();
			file.width = track.displayWidth;
			file.height = track.displayHeight;
			file.turned = track.rotation !== 0;
			const reads = !this.#without && typeof VideoDecoder === "function" && (await track.canDecode());
			if (reads) await smallAsPlayed(track);
			if (reads) file.state = "open";
			else if (typeof document !== "undefined") {
				file.state = "plain";
				this.#note(file.name, `This browser cannot read the frames of this video one by one${track.codec ? ` (${track.codec})` : ""}. Its own player shows it, so a picture can be a frame off.`);
			} else throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
		} catch (e) {
			file.state = "broken";
			file.input?.dispose();
			file.input = null;
			// Opened anew meanwhile, or closed: nobody waits for this one.
			if (this.#files.get(file.name) !== file) return;
			this.#note(file.name, `This video cannot be read: ${e?.message ?? e}.`);
		}
	}

	/** Brings the reader as close to the time it is asked for as what is decoded allows, and decodes on. */
	#serve(reader) {
		const { file, have } = reader;
		const t = reader.want;
		if (reader.badUntil !== null) {
			// After a damaged stretch the file is read again; inside it the last good frame stays. Before it,
			// what is decoded serves, and nothing is decoded towards the damage once more.
			if (t + SOON >= reader.badUntil) {
				reader.badUntil = null;
				return this.#restart(reader, t);
			}
			if (t + SOON >= reader.badFrom) return this.#answered(reader);
		}
		if (reader.seeking) return;
		if (!have.length) {
			// A file without a single frame has nothing to wait for.
			if (reader.ended) this.#answered(reader);
			else if (!reader.pump && !reader.fetching) this.#restart(reader, t);
			return;
		}
		const first = have[0].timestamp;
		const newest = have[have.length - 1].timestamp;
		const isFirstOfAll = first <= file.first + EPS;
		// The same rule as below says whether the first frame that is there has begun: else this would look up
		// the frame before it again and again.
		if (first > t + SOON && !isFirstOfAll) {
			if (reader.back && first - t <= 2 * BACK) {
				if (!reader.fetching) this.#fetchBack(reader);
			} else if (!reader.fetching) this.#restart(reader, t);
			return;
		}
		// Looked up just there already, it is a picture that stands long, or the last one of the file: the decoder says.
		if (t > newest + JUMP && t > reader.from + JUMP && !reader.ended) return this.#restart(reader, t);
		let i = 0;
		while (i + 1 < have.length && have[i + 1].timestamp <= t + SOON) i++;
		this.#show(reader, have[i]);
		reader.at = i;
		// It is the frame of that time for sure when the one after it is known, or there is none.
		if (i + 1 < have.length || reader.ended) this.#answered(reader);
		if (reader.back) {
			// The decoder that ran ahead is not needed; one frame after this one proves which it is.
			if (have.length > i + 2) {
				this.#stop(reader);
				for (const sample of have.splice(i + 2)) sample.close();
				reader.ended = false;
			}
			if (i < 4 && !isFirstOfAll && !reader.fetching) this.#fetchBack(reader);
			// The newest frame shows and nothing decodes the one after it: that one is still owed.
			if (i + 1 >= have.length && !reader.ended && !reader.pump && reader.badUntil === null) this.#pump(reader, newest, newest);
		} else {
			for (const sample of have.splice(0, i)) sample.close();
			reader.at = 0;
			if (!reader.pump && !reader.ended && reader.badUntil === null) this.#pump(reader, newest, newest);
		}
		reader.wake?.();
	}

	#show(reader, sample) {
		if (reader.shown === sample.timestamp && reader.source.image) return;
		const source = reader.source;
		const plain = sample.rotation === 0 && sample.squarePixelWidth === sample.visibleRect.width && sample.squarePixelHeight === sample.visibleRect.height;
		if (plain) {
			const frame = sample.toVideoFrame();
			reader.frame?.close();
			reader.frame = frame;
			source.image = frame;
		} else {
			// A video that lies on its side, or whose pixels are not square, is drawn upright first.
			const [w, h] = [sample.displayWidth, sample.displayHeight];
			if (!reader.canvas || reader.canvas.width !== w || reader.canvas.height !== h) reader.canvas = new OffscreenCanvas(w, h);
			const ink = reader.canvas.getContext("2d");
			ink.clearRect(0, 0, w, h);
			sample.draw(ink, 0, 0, w, h);
			source.image = reader.canvas;
		}
		source.version++;
		reader.shown = sample.timestamp;
	}

	/** What a decoder brought is looked at: maybe the frame that is wanted is there now. */
	#arrived(reader) {
		const before = reader.shown;
		this.#serve(reader);
		if (reader.shown !== before) this.#changed();
	}

	#stop(reader) {
		reader.pump = null;
		reader.seeking = false;
		reader.wake?.();
	}

	#restart(reader, t) {
		this.#stop(reader);
		reader.epoch++;
		for (const sample of reader.have.splice(0)) sample.close();
		reader.at = 0;
		reader.ended = false;
		reader.seeking = true;
		reader.from = t;
		this.stats.lookups++;
		this.#pump(reader, t + SOON, -Infinity);
	}

	/** Decodes forward from `start`, a few frames ahead of the one that shows. Frames up to `after` are there already. */
	async #pump(reader, start, after) {
		reader.sink ??= new VideoSampleSink(reader.file.track);
		const frames = reader.sink.samples(start);
		reader.pump = frames;
		const alive = () => reader.pump === frames;
		try {
			for (;;) {
				// Backwards one frame after the one that shows is enough: it proves which frame that is.
				while (alive() && !reader.seeking && reader.have.length - reader.at > (reader.back ? 1 : AHEAD)) await new Promise((done) => (reader.wake = done));
				if (!alive()) break;
				const step = await frames.next();
				if (!alive()) {
					step.value?.close();
					break;
				}
				if (step.done) {
					reader.ended = true;
					reader.seeking = false;
					reader.pump = null;
					this.#arrived(reader);
					break;
				}
				this.stats.decoded++;
				if (step.value.timestamp <= after + EPS) {
					step.value.close();
					continue;
				}
				reader.have.push(step.value);
				reader.seeking = false;
				this.#arrived(reader);
			}
		} catch (e) {
			if (alive()) this.#failed(reader, e);
		} finally {
			frames.return?.().catch?.(() => {});
		}
	}

	/** Decodes the stretch before what is there, for a clip that plays backwards. */
	async #fetchBack(reader) {
		const { have, file } = reader;
		const until = have[0].timestamp;
		const from = Math.max(file.first, until - BACK);
		const epoch = reader.epoch;
		reader.fetching = true;
		this.stats.lookups++;
		const list = [];
		try {
			reader.sink ??= new VideoSampleSink(file.track);
			for await (const sample of reader.sink.samples(from, until)) {
				this.stats.decoded++;
				if (reader.epoch !== epoch || sample.timestamp >= until - EPS) {
					sample.close();
					if (reader.epoch !== epoch) break;
					continue;
				}
				list.push(sample);
				if (list.length > KEPT_BACK) list.shift().close();
			}
		} catch (e) {
			for (const sample of list.splice(0)) sample.close();
			reader.fetching = false;
			if (reader.epoch === epoch) this.#failed(reader, e);
			return;
		}
		reader.fetching = false;
		if (reader.epoch !== epoch) {
			for (const sample of list) sample.close();
			return;
		}
		if (list.length) {
			have.unshift(...list);
			reader.at += list.length;
		}
		// Nothing before it: it is the first frame of the file after all.
		else file.first = Math.max(file.first, until);
		this.#arrived(reader);
	}

	/** A decoder gave up: the last good frame stays until the next frame the file can be read from. */
	#failed(reader, error) {
		const { file, have } = reader;
		const at = have.length ? have[have.length - 1].timestamp : reader.want;
		this.#stop(reader);
		reader.epoch++;
		reader.badFrom = at;
		reader.badUntil = Infinity;
		this.#note(file.name, `This video is damaged near ${clock(at)} (${error?.message ?? error}). The picture before it stays until the file can be read again.`);
		this.#answered(reader);
		this.#changed();
		const epoch = reader.epoch;
		(async () => {
			const packets = new EncodedPacketSink(file.track);
			const here = await packets.getPacket(Math.max(at, reader.want), { metadataOnly: true });
			const next = here ? await packets.getNextKeyPacket(here, { metadataOnly: true }) : null;
			if (reader.epoch === epoch && reader.badUntil === Infinity && next && next.timestamp > at + EPS) reader.badUntil = next.timestamp;
		})().catch(() => {});
	}

	/** Without WebCodecs: the browser's own player, moved to the time and shown as it is. */
	#servePlain(reader) {
		const { file } = reader;
		if (!reader.player) {
			const player = document.createElement("video");
			player.muted = true;
			player.playsInline = true;
			player.preload = "auto";
			player.crossOrigin = "anonymous";
			const came = () => {
				if (player.readyState < 2 || player.seeking) return;
				reader.source.image = player;
				reader.source.version++;
				reader.shown = player.currentTime;
				if (reader.goal !== null && Math.abs(reader.goal - reader.want) < EPS) this.#answered(reader);
				reader.moving = false;
				this.#changed();
				this.#servePlain(reader);
			};
			player.addEventListener("seeked", came);
			player.addEventListener("loadeddata", came);
			player.addEventListener("error", () => {
				this.#note(file.name, "This video cannot be played by the browser either.");
				reader.source.image = null;
				reader.broken = true;
				this.#answered(reader);
			});
			player.src = file.address;
			reader.player = player;
		}
		if (reader.broken) return this.#answered(reader);
		const player = reader.player;
		if (player.readyState < 1 || reader.moving) return;
		const t = Math.min(reader.want, Math.max(0, (Number.isFinite(player.duration) ? player.duration : file.seconds) - 0.001));
		if (reader.goal !== null && Math.abs(reader.goal - reader.want) < EPS) {
			if (player.readyState >= 2) this.#answered(reader);
			return;
		}
		reader.goal = reader.want;
		reader.moving = true;
		player.currentTime = t;
	}

	#let(reader) {
		this.#stop(reader);
		reader.epoch++;
		for (const sample of reader.have.splice(0)) sample.close();
		reader.frame?.close();
		reader.frame = null;
		reader.source.image = null;
		if (reader.player) {
			reader.player.removeAttribute("src");
			reader.player.load();
			reader.player = null;
		}
		if (reader.waiter) this.#answered(reader);
		this.stats.open--;
	}
}

/** The colours of a picture below this height that says nothing of them are those of Rec. 601. */
const LARGE = 720;
/**
 * A file need not say how its colours were written. The browser's own player then takes a small picture for Rec. 601 and
 * a large one for Rec. 709, a decoder alone every one for 709: it is told what the player would take. Where the picture
 * itself says it, the decoder goes by that. The settings are those the file reader keeps and gives to each decoder.
 */
async function smallAsPlayed(track) {
	if (!["avc", "hevc"].includes(track.codec) || track.codedHeight >= LARGE || (await track.getColorSpace()).matrix) return;
	const settings = await track.getDecoderConfig();
	settings.colorSpace = { primaries: "smpte170m", transfer: "smpte170m", matrix: "smpte170m", fullRange: false, ...settings.colorSpace };
}

function newReader(file) {
	const reader = {
		file,
		sink: null,
		/** Decoded frames in the order of their times, none missing between them; `at` is the one that shows. */
		have: [],
		at: 0,
		/** The last of `have` is the last of the file. */
		ended: false,
		/** The decoder that runs ahead; another one makes it stop. */
		pump: null,
		/** A look-up is on its way and has not brought its first frame. */
		seeking: false,
		/** Opened or moved for a clip that has not begun yet. */
		isWarm: false,
		/** The time it was last looked up at. */
		from: -Infinity,
		fetching: false,
		epoch: 0,
		wake: null,
		want: 0,
		last: null,
		back: false,
		asked: 0,
		pass: 0,
		shown: null,
		exactFor: null,
		waiter: null,
		badFrom: 0,
		badUntil: null,
		frame: null,
		canvas: null,
		player: null,
		goal: null,
		moving: false,
		broken: false,
		source: { image: null, slot: null, version: 0 },
	};
	reader.source.slot = reader;
	return reader;
}
