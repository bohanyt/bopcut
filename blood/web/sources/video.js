// Frames of video files by time, as sources of the drawer. A file is read in ranges over HTTP and decoded with
// WebCodecs; one file is opened once and each clip that shows it has a decoder of its own, so two clips of one
// file play side by side. Clips that show the same moment of it, as a video before its blurred copy, share one. The rule from a time to a frame is one: the last frame that starts at or before it
// (a millisecond early still counts), and before the first frame the first.
//
//   const videos = new Videos({ address, changed });
//   videos.begin();                                   // a frame of the timeline begins
//   const source = videos.frame(clip, media, ticks);   // nothing while no frame is decoded yet
//
// While it plays, the answer is the nearest frame that is decoded, and the decoder runs ahead. With `exact` the
// answer is that frame or nothing, and `settled()` waits until every frame asked for is there: for an export.
//
// A large file may have a light copy, `address("light", name)`: the same frames at the same times, smaller. While the
// picture moves that one shows, and where it stands still the file itself. With `exact` there is only the file.

import { EncodedPacketSink } from "mediabunny";
import { openInput } from "./files.js";
import { LeanSink, WAITING } from "./lean.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** So many frames are decoded ahead of the one that shows. Behind it wait some more, see lean.js. */
const AHEAD = 4;
/** A time further than this ahead of what is decoded is looked up anew rather than decoded towards. */
const JUMP = 1;
/** In an export, and where a video plays many times as fast: from this far on it is asked whether a key frame is nearer. */
const NEAR = 0.3;
/** Played so many times as fast as it was recorded, a video goes from key frame to key frame. */
const FAST = 4;
/** Playing backwards, frames are decoded in stretches of this many seconds, and at most so many are kept. */
const BACK = 0.5;
const KEPT_BACK = 16;
/** A clip nobody asked for in this many milliseconds lets go of its decoder and frames. */
const IDLE = 4000;
/** At most so many decoders are open beside those the last frame showed or that were opened ahead of a cut. */
const SPARE = 6;
/** And no more than this many bytes of frames: of a picture of 3840 by 2160 one frame has 12 MB. */
const SPARE_BYTES = 256 * 1024 * 1024;
/** Nor than this many while the film stands still. */
const REST_BYTES = 64 * 1024 * 1024;
const bytesOf = ({ file }) => (AHEAD + WAITING + 2) * file.width * file.height * 1.5;
/** So many files stay open that no clip shows now; the others are opened again when they come back. */
const FILES = 6;
/** Of so many clips that are gone a small copy of the last picture is kept, with this many pixels on its longer side. */
const LAST = 32;
const SMALL = 256;
/** Bytes of a file kept in memory. */
const CACHE = 24 * 1024 * 1024;
const EPS = 1e-6;
/** The kinds of frames whose bytes nothing shines through. */
const OPAQUE = ["I420", "NV12"];
/**
 * A frame counts as begun this many seconds before the time its file gives it: files round the times of their
 * frames, WebM to whole milliseconds, and a frame of the timeline must not get the frame before for that.
 */
const SOON = 0.001;
/**
 * A decoder can give up without a fault in the file: the browser took it back, or the graphics card was busy elsewhere.
 * So the same place is tried again after so many milliseconds each time. After those of `TRIES` the file counts as
 * damaged there, and the preview looks again after those of `LATER`.
 */
const TRIES = [100, 500];
/** An export has nobody who looks again later: it waits longer before it goes on without the picture. */
const PATIENT = [100, 500, 1500, 4000];
const LATER = [2000, 5000, 15000, 60000];
/** A look-up that decodes nothing for this many milliseconds is begun anew, and then after twice as long. */
const SILENT = 8000;

/** A picture with more pixels than this is shown by its light copy while it moves. */
const LARGE_PIXELS = 1920 * 1080;
/** The key of what belongs to the light copy: of its file, and of a clip's decoder for it. */
const lightOf = (key) => `${key}|light`;
/** How far the picture a reader shows is from the one of a time; one that begins later is further than any before it. */
const farFrom = (reader, t) => (!reader?.source.image ? Infinity : reader.shown > t + SOON ? 1e6 + reader.shown - t : t - reader.shown);

/** How the note of a damaged stretch begins. */
const DAMAGED = "This video is damaged near";
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class Videos {
	/** What could not be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	/** Decoders that were opened for a picture that needed them at once, in words, since somebody emptied the list. */
	firsts = [];
	/** For the checks: frames decoded, look-ups in a file, decoders open now. */
	stats = { decoded: 0, lookups: 0, open: 0 };
	#address;
	#changed;
	#exact;
	#without;
	#files = new Map();
	#readers = new Map();
	#counts = new Map();
	/** Which clip asked first for a moment of a file, in the picture that is made now. */
	#firsts = new Map();
	/** The clip whose decoder another one shares, by the key of the one that has none. */
	#follows = new Map();
	#waits = new Set();
	#pass = 0;
	#small;
	/** By the key of a decoder that was let go of the last picture it showed: `{ media, seconds, source }`, the newest at the end. */
	#last = new Map();
	/** "still", "jump" while the pointer is dragged along the timeline, or "play". Light copies care, and `readsBytes`. */
	#pace = "still";
	/**
	 * WebGPU without a card takes half a second for a picture of 1080 by 1920. With this the bytes of a frame are read beside
	 * the page while the picture moves (`source.bytes`), which takes some milliseconds. Their colours can be a little off, so what stands still is
	 * sent as ever.
	 */
	readsBytes = false;

	/**
	 * `address("media", name)` answers where a file is, `changed()` is called when a frame has arrived that the
	 * last answer did not have. `exact`: see above. `without`: do as if the browser had no WebCodecs. `small(source,
	 * most, keep)` makes the copies `nearest` answers: see `small` of the player.
	 */
	constructor({ address, changed, exact = false, without = false, small = null } = {}) {
		this.#address = address ?? (() => null);
		this.#changed = changed ?? (() => {});
		this.#exact = exact;
		this.#without = without;
		this.#small = exact ? null : small;
	}

	get pace() {
		return this.#pace;
	}

	set pace(name) {
		this.#pace = name;
		if (name === "still") for (const reader of this.#readers.values()) this.#asSent(reader);
	}

	/** A picture that showed by its bytes goes to the card as it is now. */
	#asSent(reader) {
		const { source } = reader;
		this.#unready(reader);
		reader.spare = null;
		if (!source.bytes) return;
		source.bytes = null;
		source.version++;
	}

	/** Whether a picture shows by its bytes now. */
	get hasBytes() {
		return [...this.#readers.values()].some(({ source }) => source.bytes);
	}

	/** Somebody calls `tidy` between two pictures, now and then: none has to wait for it. */
	tidiesLater = false;

	/** A frame of the timeline begins: a clip that is asked for twice in it gets two decoders. */
	begin() {
		this.#counts.clear();
		this.#firsts.clear();
		this.late = 0;
		if (this.#follows.size > 200) this.#follows.clear();
		this.#pass++;
		if (!this.tidiesLater) this.tidy();
	}

	/** Lets go of decoders and files that the last pictures did not need. */
	tidy() {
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
		// On the way to a picture nobody waits for any more, a decoder only takes the time of those that are needed.
		for (const reader of this.#readers.values()) if (reader.seeking && !reader.isWarm && isSpare(reader)) this.#stop(reader);
		for (const [key, reader] of this.#readers)
			if (isSpare(reader) && (spare > SPARE || bytes > (pictures ? SPARE_BYTES : REST_BYTES) || now - reader.asked > IDLE)) {
				spare--;
				bytes -= bytesOf(reader);
				this.#remember(key, reader);
				this.#let(reader);
				this.#readers.delete(key);
			}
		return spare;
	}

	/** Keeps the last picture of a clip that is gone. It lies on the card already, and is copied there. */
	#remember(key, { file, source, shown, last }) {
		// One that was opened ahead and never asked for was not drawn: to send it there now would take time.
		if (!this.#small || !source.image || last === null) return;
		const before = this.#last.get(key);
		const copy = this.#small(source, SMALL, before?.source ?? null);
		if (!copy) return;
		this.#last.delete(key);
		this.#last.set(key, { media: file.name, seconds: shown, source: copy });
		if (this.#last.size > LAST) this.#forgetLast(([oldest]) => oldest === this.#last.keys().next().value);
	}

	/** Lets go of the pictures of clips that are gone: those that `isIt([key, picture])` says, or all. */
	#forgetLast(isIt = () => true) {
		for (const one of [...this.#last].filter(isIt)) {
			one[1].source.texture.destroy();
			this.#last.delete(one[0]);
		}
	}

	/** Another card draws from now on: what lay on the last one is gone. */
	anew() {
		this.#forgetLast();
	}

	/**
	 * The picture of a file that is nearest to `ticks` of it, of those that are here already: what its other decoders
	 * show, and what clips that are gone showed last. `{ source, seconds }` or null; nothing is decoded for it.
	 */
	nearest(media, ticks) {
		const t = ticks / SECOND;
		let best = null;
		const look = (source, seconds) => {
			if (!best || Math.abs(seconds - t) < Math.abs(best.seconds - t)) best = { source, seconds };
		};
		for (const { file, source, shown } of this.#readers.values()) if (file.name === media && source.image) look(source, shown);
		for (const one of this.#last.values()) if (one.media === media) look(one.source, one.seconds);
		return best;
	}

	/** Closes files no decoder reads, but for the few that were used last. */
	#closeFiles() {
		const used = new Set([...this.#readers.values()].map((reader) => reader.file));
		const idle = [...this.#files.values()].filter((file) => !used.has(file) && (file.state === "open" || file.state === "plain"));
		idle.sort((a, b) => b.pass - a.pass);
		for (const file of idle.slice(FILES)) {
			file.input?.dispose();
			this.#files.delete(file.key);
		}
	}

	/** How many files are open. */
	get files() {
		return this.#files.size;
	}

	/**
	 * The frame of `media` at `ticks` of its own time, for the clip `clip`. `isPaired`: it goes with a frame of another file, of the same
	 * moment. Read by their bytes the two would come one after the other, so they are sent as ever.
	 */
	frame(clip, media, ticks, isPaired = false) {
		const nth = this.#counts.get(clip) ?? 0;
		this.#counts.set(clip, nth + 1);
		const t = Math.max(0, ticks / SECOND);
		const key = this.#sharedBy(`${clip}|${media}|${nth}`, `${media}|${t}`);
		const file = this.#file(media);
		const light = this.#lightFor(file);
		if (light) {
			const source = this.#either(key, file, light, t, isPaired);
			if (!source && file.state !== "broken") this.late++;
			return source;
		}
		const reader = this.#ask(key, file, t, isPaired);
		if (!reader.source.image && file.state !== "broken" && reader.badUntil === null) this.late++;
		if (this.#exact) {
			if (reader.exactFor === t) return reader.source.image ? reader.source : null;
			this.#await(reader);
			return null;
		}
		return reader.source.image ? reader.source : null;
	}

	/** Whether a light copy is in use: then the picture is another one when it comes to rest. */
	get hasLight() {
		return [...this.#files.values()].some((file) => file.isLight && file.state === "open");
	}

	/** The file has a light copy now, or none any more: it is asked for anew. */
	light(media) {
		const file = this.#files.get(media);
		if (file) file.hasNoLight = false;
		const light = this.#files.get(lightOf(media));
		if (light) this.#dropLight(light);
	}

	/** The light copy of a file, when it is open: it is looked for once the file is known to be large. */
	#lightFor(file) {
		if (this.#exact || file.hasNoLight || (file.state !== "open" && file.state !== "plain") || file.width * file.height <= LARGE_PIXELS) return null;
		file.pass = this.#pass;
		const light = this.#file(file.name, true);
		light.pass = this.#pass;
		if (light.state !== "open") return null;
		// An address that knows nothing of light copies answers the file itself.
		if (light.width * light.height < file.width * file.height) return light;
		file.hasNoLight = true;
		this.#dropLight(light);
		return null;
	}

	#dropLight(light) {
		for (const [key, reader] of this.#readers)
			if (reader.file === light) {
				this.#let(reader);
				this.#readers.delete(key);
			}
		light.input?.dispose();
		if (this.#files.get(lightOf(light.name)) === light) this.#files.delete(lightOf(light.name));
	}

	/** Clips of the picture that is made now whose video has no frame yet, though it can come. */
	late = 0;

	/** Whose decoder shows a clip: its own, or that of the clip before it that shows the same moment (`now`) of the file. */
	#sharedBy(key, now) {
		const first = this.#firsts.get(now);
		if (first === undefined) this.#firsts.set(now, key);
		if (this.#readers.has(key) || this.#readers.has(lightOf(key))) return key;
		if (first !== undefined) {
			this.#follows.set(key, first);
			return first;
		}
		// The clip it shared with is gone from the picture: its decoder is where this one goes on.
		const before = this.#follows.get(key);
		this.#follows.delete(key);
		if (before !== undefined)
			for (const [from, to] of [[before, key], [lightOf(before), lightOf(key)]]) {
				const reader = this.#readers.get(from);
				if (!reader || reader.pass === this.#pass) continue;
				this.#readers.delete(from);
				this.#readers.set(to, reader);
			}
		return key;
	}

	/** The frame of a file with a light copy: of the one that is nearer to the time, and at rest of the file itself. */
	#either(key, file, light, t, isPaired) {
		let own = this.#readers.get(key);
		let small = this.#readers.get(lightOf(key));
		if (this.pace === "still") {
			own = this.#ask(key, file, t, isPaired);
			// Until it has its frame, the light copy goes on.
			own.leans = !!small && own.exactFor !== t;
			if (own.leans) this.#ask(lightOf(key), light, t, isPaired);
		} else if (this.pace === "jump" && own && holds(own, t)) this.#ask(key, file, t, isPaired);
		else {
			// Where the file was on its way to is left again: it would only take the time of the light copy.
			if (this.pace === "jump" && own && own.exactFor !== own.want) this.#stop(own);
			small = this.#ask(lightOf(key), light, t, isPaired);
			if (this.pace === "play" && own) {
				// It goes on until the copy has caught up, and then lets go: of a large picture it holds a lot.
				if (small.exactFor !== t) this.#ask(key, file, t, isPaired);
				else {
					this.#let(own);
					this.#readers.delete(key);
					own = null;
				}
			}
		}
		const source = (farFrom(own, t) <= farFrom(small, t) + 2 * SOON ? own : small)?.source;
		return source?.image ? source : null;
	}

	/** The reader of `key`, brought to a time. */
	#ask(key, file, t, isPaired) {
		let reader = this.#readers.get(key);
		if (!reader) {
			reader = newReader(file);
			this.#readers.set(key, reader);
			this.stats.open++;
			this.firsts.push(`decoder ${file.name}`);
		}
		if (reader.last !== null) {
			if (t < reader.last - EPS) reader.back = true;
			else if (t > reader.last + EPS) reader.back = false;
			// By the clock, so a slow machine that asks seldom is not taken for a fast video. One look alone says little.
			if (this.pace === "play" && t !== reader.last) reader.speed += 0.2 * (Math.min(100, Math.max(0, (1000 * (t - reader.last)) / Math.max(1, nowMs() - reader.asked))) - reader.speed);
		}
		reader.isWarm = false;
		reader.isPaired = isPaired;
		reader.step = reader.last === null ? 0 : Math.min(JUMP, Math.max(0, t - reader.last));
		reader.last = t;
		reader.want = t;
		reader.asked = nowMs();
		reader.pass = this.#pass;
		// In the order they were used last.
		this.#readers.delete(key);
		this.#readers.set(key, reader);
		file.pass = this.#pass;
		if (file.state === "open") this.#serve(reader);
		else if (file.state === "plain") this.#servePlain(reader);
		else if (file.state === "broken") reader.exactFor = t;
		return reader;
	}

	/**
	 * Opens the decoder of a clip that comes soon, at `ticks` of its file, so that its first frame is there when
	 * the clip begins. One that a clip has from before, when it stood elsewhere, is moved there. Nothing happens
	 * for a clip that is on screen.
	 */
	warm(clip, media, ticks) {
		const t = Math.max(0, ticks / SECOND);
		let file = this.#file(media);
		let key = `${clip}|${media}|0`;
		if (!this.#readers.has(key) && !this.#readers.has(lightOf(key))) {
			// It is on screen with the decoder of another clip, also of one that has just left, or begins together with one at the same moment.
			const isWith = (reader) => this.#pass - (reader?.pass ?? -2) <= 1 || (reader?.isWarm && t >= reader.want && t < reader.want + JUMP);
			const before = this.#follows.get(key);
			if (before !== undefined && (isWith(this.#readers.get(before)) || isWith(this.#readers.get(lightOf(before))))) return;
			for (const [other, reader] of this.#readers)
				if (reader.file.name === media && reader.isWarm && reader.want === t) {
					this.#follows.set(key, other.replace(/\|light$/, ""));
					return;
				}
		}
		const light = this.pace === "play" ? this.#lightFor(file) : null;
		if (light) [file, key] = [light, lightOf(key)];
		let reader = this.#readers.get(key);
		if (reader) {
			if (reader.isWarm || reader.pass === this.#pass || (t >= reader.want && t < reader.want + JUMP / 2)) return;
			reader.back = false;
			reader.last = null;
		} else {
			reader = newReader(file);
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

	/**
	 * The picture a clip that comes soon shows first, at `ticks` of its file, opened as `warm` does: null while it is on its
	 * way, and undefined when there is nothing to wait for.
	 */
	early(clip, media, ticks) {
		this.warm(clip, media, ticks);
		const file = this.#files.get(media);
		const light = this.#files.get(lightOf(media));
		if (file?.state === "opening" || light?.state === "opening") return null;
		const key = `${clip}|${media}|0`;
		const reader = this.#readers.get(lightOf(key)) ?? this.#readers.get(key);
		if (!reader || reader.file.state === "broken" || reader.badUntil !== null) return undefined;
		return reader.source.image && !reader.seeking ? reader.source : null;
	}

	/** Clips were moved: a decoder that was opened for one that comes soon may have to go elsewhere. */
	cool() {
		for (const reader of this.#readers.values()) reader.isWarm = false;
	}

	/** A file has other bytes, or is there now: it is opened again when it is asked for. */
	forget(media) {
		this.notes = this.notes.filter((n) => n.name !== media);
		this.#forgetLast(([, one]) => one.media === media);
		for (const [key, reader] of this.#readers)
			if (reader.file.name === media) {
				this.#let(reader);
				this.#readers.delete(key);
			}
		for (const key of [media, lightOf(media)]) {
			this.#files.get(key)?.input?.dispose();
			this.#files.delete(key);
		}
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

	/** Whether a file that was asked for cannot be read. */
	isBroken(media) {
		return this.#files.get(media)?.state === "broken";
	}

	/** What a file is like, for who lays out the project: `{ width, height, seconds, turned }`, or null. */
	async describe(media) {
		const file = this.#file(media);
		await file.opened;
		return file.state === "open" || file.state === "plain" ? { width: file.width, height: file.height, seconds: file.seconds, turned: file.turned } : null;
	}

	/** How many videos of the last picture are not on the canvas with their own frame: one from before stands in until it is decoded and drawn. */
	get behind() {
		return this.#now().filter((reader) => reader.file.state !== "broken" && reader.badUntil === null && (reader.exactFor !== reader.want || reader.drawn !== reader.shown)).length;
	}

	/** What the videos show by now is drawn. */
	drew() {
		for (const reader of this.#now()) reader.drawn = reader.shown;
	}

	/** Those the last picture asked for. */
	#now() {
		return [...this.#readers.values()].filter((reader) => reader.pass === this.#pass && !reader.isWarm);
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
		this.#forgetLast();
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

	#file(media, isLight = false) {
		const key = isLight ? lightOf(media) : media;
		let file = this.#files.get(key);
		if (!file) {
			file = { name: media, key, isLight, hasNoLight: false, state: "opening", pass: this.#pass, input: null, track: null, packets: null, address: null, first: 0, width: 0, height: 0, seconds: 0, turned: false, opened: null };
			this.#files.set(key, file);
			file.opened = this.#open(file).then(() => {
				for (const reader of this.#readers.values())
					if (reader.file === file) {
						if (file.state === "open") this.#serve(reader);
						else if (file.state === "plain") this.#servePlain(reader);
						else this.#answered(reader);
					}
				if (this.#files.get(key) === file) this.#changed();
			});
		}
		return file;
	}

	async #open(file) {
		try {
			file.address = await this.#address(file.isLight ? "light" : "media", file.name);
			// Closed or forgotten meanwhile: nothing is opened that nobody would close.
			if (this.#files.get(file.key) !== file) throw Error("it is not asked for any more");
			if (!file.address) throw Error("it has no address");
			file.input = openInput(file.address, {
				cache: CACHE,
				// The server may throw a light copy away at any time.
				mayGo: file.isLight,
				changed: () => {
					if (this.#files.get(file.key) !== file) return;
					if (file.isLight) {
						// Asked for again at once it could go on like this for ever: `light` says when there is another one.
						this.#noLight(file);
						return this.#changed();
					}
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
			else if (!file.isLight && typeof document !== "undefined") {
				file.state = "plain";
				this.#note(file.name, `This browser cannot read the frames of this video one by one${track.codec ? ` (${track.codec})` : ""}. Its own player shows it, so a picture can be a frame off.`);
			} else throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
		} catch (e) {
			file.state = "broken";
			file.input?.dispose();
			file.input = null;
			// Opened anew meanwhile, or closed: nobody waits for this one.
			if (this.#files.get(file.key) !== file) return;
			// Without its light copy a file shows as it always did.
			if (file.isLight) return this.#noLight(file);
			this.#note(file.name, `This video cannot be read: ${e?.message ?? e}.`);
		}
	}

	#noLight(light) {
		const file = this.#files.get(light.name);
		if (file) file.hasNoLight = true;
		this.#dropLight(light);
	}

	/** Brings the reader as close to the time it is asked for as what is decoded allows, and decodes on. */
	#serve(reader, isAsked = false) {
		const { file, have } = reader;
		const t = reader.want;
		if (reader.rests) return;
		if (reader.badUntil !== null) {
			this.#clear(reader);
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
		// A video many times as fast passes a lot of frames between two pictures. Where a key frame lies between, the way
		// from there is shorter; without one the decoder goes on, for a look-up would begin before what is here.
		if (!this.#hasLeaps(reader)) {
			// Looked up just there already, it is a picture that stands long, or the last one of the file: the decoder says.
			if (t > newest + JUMP && t > reader.from + JUMP && !reader.ended) {
				// What was found is nearer than what shows, also when the look-up took so long that it is late already.
				if (farFrom(reader, t) > t - newest) {
					this.#show(reader, have[have.length - 1]);
					Object.assign(reader.source, { from: reader.shown, to: null, isFirst: false });
				}
				if (this.pace === "play") reader.lates++;
				return this.#restart(reader, t);
			}
		} else if (t > newest + NEAR && !reader.ended) {
			// While it does not play, the way there is not shown.
			const isFar = t > newest + JUMP && this.pace !== "play";
			if (!isAsked && reader.askedFor !== t) {
				if (!reader.leaping) this.#leap(reader);
				if (isFar) return;
			}
			if (isFar) {
				for (const sample of have.splice(0, have.length - 1)) sample.close();
				reader.at = 0;
				if (!reader.pump && reader.badUntil === null) this.#pump(reader, newest, newest);
				return reader.wake?.();
			}
		}
		if (t <= newest + NEAR) reader.lates = 0;
		let i = 0;
		while (i + 1 < have.length && have[i + 1].timestamp <= t + SOON) i++;
		this.#show(reader, have[i]);
		reader.at = i;
		// Its bytes may still be on their way.
		const isShown = reader.shown === have[i].timestamp;
		// It is the frame of that time for sure when the one after it is known, or there is none.
		if (isShown && (i + 1 < have.length || reader.ended)) this.#answered(reader);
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
		if (this.#pace === "play" && !reader.reading) this.#readNext(reader);
		// Which stretch of the file the frame that shows stands for, as far as that is known.
		const next = reader.have[reader.at + 1];
		if (isShown) Object.assign(reader.source, { from: reader.shown, isFirst: i === 0 && isFirstOfAll, to: next ? next.timestamp : reader.ended ? Infinity : null });
		reader.wake?.();
	}

	/**
	 * Reads the bytes of a frame, for when it is wanted. One at a time: when it is there, the one that is wanted by then is
	 * next. So a slow computer leaves frames out, and none shows after a later one.
	 */
	async #read(reader, sample) {
		if (reader.reading) return;
		const frame = sample.toVideoFrame();
		reader.reading = true;
		let bytes = null;
		try {
			const size = frame.displayWidth * frame.displayHeight * 4;
			bytes = reader.spare?.length === size ? reader.spare : new Uint8Array(size);
			reader.spare = null;
			await frame.copyTo(bytes, { format: "RGBA" });
		} catch {
			// This browser can't: they are sent as ever.
			this.readsBytes = false;
		}
		reader.reading = false;
		if (reader.isGone || !this.readsBytes || this.#pace === "still") {
			frame.close();
			if (!reader.isGone) this.#arrived(reader);
			return;
		}
		this.#unready(reader);
		reader.ready = { timestamp: sample.timestamp, frame, bytes };
		// One that is late already is still nearer than what shows.
		const { want, shown } = reader;
		const off = (at) => Math.abs(at - want);
		if (sample.timestamp <= want + SOON && (shown === null || off(sample.timestamp) < off(shown))) {
			this.#take(reader);
			this.#changed();
		}
		this.#arrived(reader);
	}

	/** What was read shows now. */
	#take(reader) {
		const { source, ready, have, file, ended } = reader;
		const { timestamp, frame, bytes } = ready;
		reader.ready = null;
		reader.frame?.close();
		reader.frame = source.image = frame;
		reader.spare = source.bytes;
		source.bytes = bytes;
		source.version++;
		reader.shown = timestamp;
		const next = have.find((one) => one.timestamp > timestamp);
		Object.assign(source, { from: timestamp, isFirst: timestamp <= file.first + EPS, to: next ? next.timestamp : ended ? Infinity : null });
	}

	#unready(reader) {
		if (!reader.ready) return;
		reader.ready.frame.close();
		reader.spare = reader.ready.bytes;
		reader.ready = null;
	}

	/** Reads what will be wanted next, when it goes on as far as the last time. */
	#readNext(reader) {
		const { have, want, step, shown } = reader;
		const next = have.findLast((one) => one.timestamp <= want + step + SOON);
		if (next && next.timestamp > want + SOON && next.timestamp !== shown && next.timestamp !== reader.ready?.timestamp && this.#canRead(reader, next)) this.#read(reader, next);
	}

	/** Whether a frame shows by its bytes now. */
	#canRead(reader, sample) {
		return this.readsBytes && !reader.isPaired && this.#pace !== "still" && OPAQUE.includes(sample.format) && isPlain(sample);
	}

	#show(reader, sample) {
		if (reader.shown === sample.timestamp && reader.source.image) return;
		const source = reader.source;
		if (this.#canRead(reader, sample)) {
			if (reader.ready?.timestamp === sample.timestamp) this.#take(reader);
			else this.#read(reader, sample);
			return;
		}
		source.bytes = null;
		if (isPlain(sample)) {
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
	#arrived(reader, isAsked = false) {
		const { shown: before, source } = reader;
		const { to } = source;
		this.#serve(reader, isAsked);
		const isThere = reader.leans && reader.exactFor === reader.want;
		if (isThere) reader.leans = false;
		if (reader.shown !== before || isThere || (source.isEndWanted && to === null && source.to !== null)) this.#changed();
	}

	#stop(reader) {
		reader.pump = null;
		reader.seeking = false;
		reader.wake?.();
		// It may be far from the frame it looks for: its decoder gets nothing more.
		reader.sink?.stop();
	}

	/**
	 * Whether the way to a time goes by key frames. Else a decoder that is too slow would show every frame it is late for.
	 * One whose look-ups came too late twice goes that way too: the next one would come too late as well.
	 */
	#hasLeaps(reader) {
		return this.#exact || (this.pace === "play" && (reader.speed > FAST || reader.lates > 1));
	}

	/** Goes to the last key frame before the time that is wanted, if that is nearer than what is decoded. */
	async #leap(reader) {
		const { file, epoch } = reader;
		const t = reader.want;
		reader.leaping = true;
		let key = -Infinity;
		try {
			file.packets ??= new EncodedPacketSink(file.track);
			key = (await file.packets.getKeyPacket(t + SOON, { metadataOnly: true }))?.timestamp ?? key;
		} catch {
			// What is wrong with the file is for the decoder to say.
		}
		reader.leaping = false;
		// Looked up anew, let go of or damaged meanwhile.
		if (reader.isGone) return;
		// Nothing was done for the time that is wanted while this was asked: it is looked at again.
		if (reader.epoch !== epoch || reader.seeking || !reader.have.length || !this.#hasLeaps(reader)) return this.#arrived(reader);
		reader.askedFor = t;
		if (!reader.ended && reader.want + SOON >= key && key > reader.have.at(-1).timestamp + NEAR) {
			// While it plays each frame on the way shows: a decoder that is too slow for all of them still has a picture.
			this.#restart(reader, reader.want, this.pace === "play" ? key : reader.want + SOON);
		} else this.#arrived(reader, true);
	}

	#restart(reader, t, start = t + SOON) {
		this.#stop(reader);
		reader.epoch++;
		for (const sample of reader.have.splice(0)) sample.close();
		reader.at = 0;
		reader.ended = false;
		// Whatever was found damaged is looked at again on the way.
		reader.badUntil = null;
		reader.askedFor = null;
		reader.from = t;
		reader.seeking = true;
		this.stats.lookups++;
		this.#pump(reader, start, -Infinity);
		this.#mind(reader);
	}

	/** A look-up of the preview that hangs is begun anew. An export has a patience of its own: see `settled`. */
	#mind(reader) {
		clearTimeout(reader.minds);
		if (this.#exact) return;
		const { sink, epoch } = reader;
		const patience = SILENT * 2 ** reader.hangs;
		const began = nowMs();
		const look = () => {
			if (reader.isGone || reader.epoch !== epoch || !reader.seeking || reader.sink !== sink) return;
			const quiet = nowMs() - Math.max(began, sink.heard);
			if (quiet < patience) return void (reader.minds = setTimeout(look, patience - quiet + 50));
			reader.hangs = Math.min(3, reader.hangs + 1);
			this.#restart(reader, reader.want);
		};
		reader.minds = setTimeout(look, patience);
	}

	/** Where a file cannot be read, the last good picture before that place stays. One of another place says nothing here: rather none. */
	#clear(reader) {
		const { source, shown, badFrom, badUntil } = reader;
		const t = reader.want + SOON;
		if (!source.image || t < badFrom || t >= badUntil || (shown <= t && shown >= badFrom - JUMP)) return;
		reader.frame?.close();
		reader.frame = null;
		reader.shown = null;
		source.image = source.bytes = null;
		source.version++;
	}

	/** Decodes forward from `start`, a few frames ahead of the one that shows. Frames up to `after` are there already. */
	async #pump(reader, start, after) {
		const sink = new LeanSink(reader.file.track);
		const frames = sink.samples(start);
		reader.pump = frames;
		reader.sink = sink;
		const alive = () => reader.pump === frames;
		try {
			for (;;) {
				// Backwards one frame after the one that shows is enough: it proves which frame that is.
				while (alive() && !reader.seeking && reader.have.length - reader.at > (reader.back ? 1 : AHEAD)) await new Promise((done) => (reader.wake = done));
				if (!alive()) break;
				const step = await frames.next();
				if (step.value) sink.took(step.value);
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
				reader.hangs = 0;
				if (reader.fault) this.#passed(reader, step.value.timestamp);
				this.#arrived(reader);
			}
		} catch (e) {
			if (alive()) this.#failed(reader, e);
		} finally {
			sink.stop();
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
		const sink = new LeanSink(file.track);
		try {
			for await (const sample of sink.samples(from, until)) {
				sink.took(sample);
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
		} finally {
			sink.stop();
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
		if (file.isLight) {
			this.#noLight(file);
			return this.#changed();
		}
		const at = have.length ? have[have.length - 1].timestamp : reader.want;
		this.#stop(reader);
		reader.epoch++;
		if (!reader.fault || Math.abs(at - reader.fault.at) > JUMP) reader.fault = { at, had: have.length > 0, until: Infinity, tries: 0, problem: "" };
		const { fault } = reader;
		const tried = fault.tries++;
		const waits = this.#exact ? PATIENT : TRIES;
		if (tried < waits.length) {
			reader.rests = true;
			return this.#tryAgain(reader, waits[tried]);
		}
		if (!this.#exact) this.#tryAgain(reader, LATER[Math.min(tried - waits.length, LATER.length - 1)]);
		reader.badFrom = at;
		reader.badUntil = Infinity;
		reader.source.to = Infinity;
		if (!fault.problem) {
			// In the preview it is about where the playhead is: the note of another place goes.
			if (!this.#exact) this.#mend(file.name);
			fault.problem = `${DAMAGED} ${clock(at)} (${error?.message ?? error}). The picture before it stays until the file can be read again.`;
			this.#note(file.name, fault.problem);
		}
		this.#clear(reader);
		this.#answered(reader);
		this.#changed();
		const epoch = reader.epoch;
		(async () => {
			const packets = new EncodedPacketSink(file.track);
			const here = await packets.getPacket(Math.max(at, reader.want), { metadataOnly: true });
			const next = here ? await packets.getNextKeyPacket(here, { metadataOnly: true }) : null;
			if (reader.epoch === epoch && reader.badUntil === Infinity && next && next.timestamp > at + EPS) reader.badUntil = fault.until = next.timestamp;
		})().catch(() => {});
	}

	/** Looks the wanted time up once more a while after a decoder gave up, when nothing else happened meanwhile. */
	#tryAgain(reader, wait) {
		const { epoch } = reader;
		clearTimeout(reader.again);
		reader.again = setTimeout(() => {
			reader.rests = false;
			if (reader.isGone || reader.epoch !== epoch) return;
			this.#restart(reader, reader.want);
		}, wait);
	}

	/** A frame came: when it is of the place where the decoder gave up, the file is not damaged there after all. */
	#passed(reader, at) {
		const { fault } = reader;
		if (fault.had ? at <= fault.at + EPS : at < fault.at - JUMP) return;
		reader.fault = null;
		// It decodes, so what was said of the file may have been the decoder's trouble. A damaged place says so again.
		if (!this.#exact) this.#mend(reader.file.name);
		else if (at < fault.until) this.notes = this.notes.filter((note) => note.name !== reader.file.name || note.problem !== fault.problem);
	}

	/** Takes back what was said of damage in a file. */
	#mend(name) {
		this.notes = this.notes.filter((note) => note.name !== name || !note.problem.startsWith(DAMAGED));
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
				// It is there, but not always to be drawn yet. Where it was before, no new one is told of: that wait is short.
				if (reader.isDue && player.requestVideoFrameCallback) return void (reader.late ??= setTimeout(drawn, 150));
				reader.source.image = player;
				reader.source.version++;
				reader.source.from = reader.shown = player.currentTime;
				if (reader.goal !== null && Math.abs(reader.goal - reader.want) < EPS) this.#answered(reader);
				reader.moving = false;
				this.#changed();
				this.#servePlain(reader);
			};
			const drawn = () => {
				clearTimeout(reader.late);
				reader.late = null;
				reader.isDue = false;
				if (reader.player === player) came();
			};
			let turn = 0;
			reader.due = () => {
				const mine = ++turn;
				reader.isDue = true;
				player.requestVideoFrameCallback?.(() => mine === turn && drawn());
			};
			reader.due();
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
		reader.due();
		player.currentTime = t;
	}

	#let(reader) {
		reader.isGone = true;
		clearTimeout(reader.again);
		clearTimeout(reader.minds);
		this.#stop(reader);
		reader.epoch++;
		for (const sample of reader.have.splice(0)) sample.close();
		this.#unready(reader);
		reader.frame?.close();
		reader.frame = null;
		reader.source.image = reader.source.bytes = reader.spare = null;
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

/** Whether a frame is upright, with square pixels. */
const isPlain = (sample) => sample.rotation === 0 && sample.squarePixelWidth === sample.visibleRect.width && sample.squarePixelHeight === sample.visibleRect.height;

/** Whether a reader has the frame of a time decoded, and knows that it is the one. */
function holds({ have, ended }, t) {
	return have.length > 0 && have[0].timestamp <= t + SOON && (ended || have[have.length - 1].timestamp > t + SOON);
}

function newReader(file) {
	const reader = {
		file,
		/** Decoded frames in the order of their times, none missing between them; `at` is the one that shows. */
		have: [],
		at: 0,
		/** The last of `have` is the last of the file. */
		ended: false,
		/** The decoder that runs ahead; another one makes it stop. */
		pump: null,
		/** Where that decoder's frames come from. */
		sink: null,
		/** A look-up is on its way and has not brought its first frame. */
		seeking: false,
		/** Opened or moved for a clip that has not begun yet. */
		isWarm: false,
		/** The time it was last looked up at. */
		from: -Infinity,
		/** Seconds of the file that pass in one of the clock while it plays, about. */
		speed: 0,
		/** It is asked where a key frame is, and the time it was last asked for. */
		leaping: false,
		askedFor: null,
		/** Let go of: nothing is read for it any more. */
		isGone: false,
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
		/** Which of its frames was drawn last, like `shown`. */
		drawn: null,
		waiter: null,
		/** The light copy shows in its place until its frame is there. */
		leans: false,
		badFrom: 0,
		badUntil: null,
		/** Where a decoder gave up last, `{ at, had, until, tries, problem }`: after which frame if it had one, up to which key frame. */
		fault: null,
		/** It waits a moment before it tries there again. */
		rests: false,
		again: 0,
		/** Look-ups in a row that hung, and the clock that sees to it. */
		hangs: 0,
		minds: 0,
		/** Look-ups in a row that came too late while the film played. */
		lates: 0,
		frame: null,
		/** The bytes of a frame are on their way, or are there and it does not show yet; and the room of the last ones, for the next. */
		reading: false,
		ready: null,
		/** Its frame goes with one of another file. */
		isPaired: false,
		/** How far it went on the last time. */
		step: 0,
		spare: null,
		canvas: null,
		player: null,
		goal: null,
		moving: false,
		broken: false,
		source: { image: null, bytes: null, slot: null, version: 0, from: null, to: null, isFirst: false, isEndWanted: false },
	};
	reader.source.slot = reader;
	return reader;
}
