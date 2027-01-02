// Mixes the sounds `reel` names: for playing, with the clock of the sound leading the picture, and the same mix
// without a loudspeaker for an export.
//
//   const mix = new Mix({ address, sounds });        // sounds(fromTicks, toTicks) answers the list of the reader
//   await mix.play(seconds);                         // from a click: browsers start sound only then
//   mix.time                                         // the second of the timeline that is heard now
//   mix.stop();
//   for await (const piece of mix.render(0, length)) …   // AudioBuffers, one after the other, for an export
//
// A sound is read from its file in blocks, by time. Its speed, a ramp of it and playing backwards are in the
// points of `reel`: each sample of the mix is taken from the file where the points say, times the gain they say.
// Another pitch, and another speed with the pitch kept, are made there too (`Stretch`). After that it goes through
// its effects and those of its tracks, one node each (`web/sound`): the same graph for playing and for an export.

import * as reader from "mediabunny";
import * as effects from "../sound/sound.js";
import { spans, Stretch } from "../sound/stretch.js";
import { BLOCK, Decoding, openSound } from "./blocks.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** So many blocks of a file are kept. */
const KEPT = 24;
/** And so many, the last ones, a while after it stopped: a second of them takes as much memory as a picture of the preview. */
const KEPT_AT_REST = 2;
/** What comes after so many seconds is asked for, so that the first sound of a cut is on its way long before its piece. */
const SOON = 1;
/** While it plays, the mix is made in pieces of this many seconds, this far ahead of what is heard. */
const WINDOW = 0.25;
const AHEAD = 0.8;
/**
 * What is this near is made at once. After that it gets further ahead a piece at a time, up to so many seconds: a slow
 * computer draws some pictures for a second and more, and nothing is made ready meanwhile.
 */
const FURTHEST = 4;
/** A piece waits for a sound that is slow to come until it has to play in so many seconds. Then the others go without it. */
const WAITS = 0.3;
/** And the start waits so many seconds for all of them. */
const WAITS_FIRST = 4;
/** After a change, what plays within this many seconds stays as it was. */
const SETTLED = 0.1;
/** An export is mixed in pieces of this many seconds. Behind effects each starts earlier, so that they have their past. */
const PIECE = 30;
/** No effect remembers longer than this, in seconds. */
const PAST = 30;
/** Samples effects may come late are taken off before them: a mix without a loudspeaker has this many before its start. */
const EARLY = 4096;
/** So many files stay open, and those used within the last pieces of sound; the others are opened again when they come back. */
const FILES = 8;

export class Mix {
	/** What is not heard and why, in plain words: `{ name, problem }`. */
	notes = [];
	/** For the checks: pieces that were ready too late while playing. */
	late = 0;
	/** The least time, in seconds, a piece was ready before it had to play: how near the mix came to a gap. */
	lead = Infinity;
	rate;
	#address;
	#sounds;
	#output;
	#ear;
	#files = new Map();
	/** Where the files of a mix that plays are decoded (sound-worker.js): null before, and false where that can't be. */
	#beside = null;
	#isClosed = false;
	/** Counts the pieces of sound made so far. */
	#pieces = 0;
	/** For each sound that needs one: the points of its whole clip, stretched. Null where it is read as it is. */
	#stretches = new Map();
	#context = null;
	#owns = true;
	#run = null;

	/**
	 * `address(kind, name)` answers where a file is: `media` for a file of the project, `sound` for one of the
	 * library. `sounds(from, to)` answers the sounds of that stretch, in ticks. `rate` is the samples a second of
	 * the mix. `context` is an AudioContext the page has already, and `output(context)` answers the node the mix
	 * goes to, when that is not the loudspeaker. `ear` (web/sound/ear.js) says who plays without effects for now and
	 * who watches what they do: only for the preview.
	 */
	constructor({ address, sounds, rate = 48000, context = null, output, ear = null } = {}) {
		this.#ear = ear;
		this.#address = address ?? (() => null);
		this.#sounds = sounds ?? (() => []);
		this.#output = output ?? ((made) => made.destination);
		this.#context = context;
		this.#owns = !context;
		this.rate = context?.sampleRate ?? rate;
	}

	/** Plays from `seconds` of the timeline, `speed` times as fast: 1, 2 or 4. Resolves when the first sound is on its way to the loudspeaker. */
	async play(seconds = 0, speed = 1) {
		this.stop();
		this.#context ??= new AudioContext({ sampleRate: this.rate, latencyHint: "interactive" });
		const context = this.#context;
		if (this.#beside === null) this.#startBeside();
		const run = { context, from: seconds, speed, base: null, next: 0, epoch: 0, feeding: false, strips: new Map(), nodes: new Set(), timer: null, out: this.#output(context) };
		this.#run = run;
		if (context.state !== "running") {
			// Without a click before it, this waits for one as long as it takes.
			await Promise.race([context.resume().catch(() => {}), new Promise((done) => setTimeout(done, 1500))]);
			if (context.state !== "running" && this.#run === run) {
				this.stop();
				throw Error("The browser plays sound only after a click or a key on the page.");
			}
		}
		// Stopped, closed or played anew meanwhile: that one goes on, not this.
		if (this.#run !== run) return;
		this.#stretches.clear();
		await this.#ready(run);
		if (this.#run !== run) return;
		const frames = Math.round(WINDOW * this.rate);
		let first;
		for (let epoch = -1; epoch !== run.epoch; ) {
			epoch = run.epoch;
			const parts = (first = []);
			const until = performance.now() + WAITS_FIRST * 1000;
			const came = (part) => {
				if (run.base === null) parts.push(part);
				else if (this.#run === run && run.epoch === epoch) this.#schedule(run, [part], 0, frames);
			};
			await inTime(this.#window(seconds, frames * speed, came), () => (until - performance.now()) / 1000);
			if (this.#run !== run) return;
		}
		// The clock starts now: this moment of the context, on a whole sample, is `seconds` of the timeline.
		const late = Math.max(0, ...first.map(({ sound }) => [sound, ...sound.buses].reduce((sum, { settings }) => sum + effects.delay(settings), 0)));
		run.base = Math.ceil((context.currentTime + 0.06) * this.rate + late) / this.rate;
		this.#schedule(run, first, 0, frames);
		run.next = 1;
		run.timer = setInterval(() => this.#feed(run), 80);
		// Nobody waits for this: on a slow computer it is at work nearly all the time, and the picture goes on with the clock.
		this.#feed(run);
	}

	/** The sounds changed: what has not begun to play is mixed anew. */
	changed() {
		const run = this.#run;
		if (!run) return;
		// What is being made ready now is made once more, and pitches are worked out anew.
		run.epoch++;
		this.#stretches.clear();
		if (run.base === null) return;
		const first = Math.max(0, Math.ceil((run.context.currentTime + SETTLED - run.base) / WINDOW));
		// The piece that is on its way counts as begun: from the first one that can still change, all are made anew.
		if (first >= run.next) return void this.#feed(run);
		for (const node of run.nodes)
			if (node.window >= first) {
				node.stop();
				node.disconnect();
				run.nodes.delete(node);
				node.strip.filled = Math.min(node.strip.filled, node.begins);
			}
		run.next = first;
		this.#feed(run);
	}

	/** A file has other bytes, or is there now: it is read again. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		for (const [key, file] of this.#files)
			if (file.name === name) {
				file.close();
				this.#files.delete(key);
			}
	}

	/** The second of the timeline that is heard now, or null while nothing plays. The picture follows it. */
	get time() {
		const run = this.#run;
		if (!run || run.base === null) return null;
		const late = Number.isFinite(run.context.outputLatency) ? run.context.outputLatency : 0;
		return run.from + Math.max(0, run.context.currentTime - run.base - late) * run.speed;
	}

	get playing() {
		return this.#run !== null;
	}

	/** The time of the AudioContext at which the second it was started from plays, or null. */
	get started() {
		return this.#run?.base ?? null;
	}

	stop() {
		const run = this.#run;
		if (!run) return;
		this.#run = null;
		clearInterval(run.timer);
		for (const node of run.nodes) {
			try {
				node.stop();
			} catch {}
			node.disconnect();
		}
		for (const strip of run.strips.values()) take(strip);
	}

	/** It stopped a while ago: most of what was decoded goes. */
	rest() {
		if (this.#run) return;
		for (const { blocks } of this.#files.values())
			for (const [index, block] of [...blocks].slice(0, -KEPT_AT_REST)) {
				block.leave();
				blocks.delete(index);
			}
	}

	/**
	 * The mix from `from` to `to` seconds as AudioBuffers, one after the other; together they are as long as the
	 * stretch, to the sample. `signal` stops it; `progress(share)` is told how far it is.
	 */
	async *render(from, to, { signal, progress } = {}) {
		const rate = this.rate;
		const [first, last] = [Math.round(from * rate), Math.round(to * rate)];
		const piece = Math.round(PIECE * rate);
		this.#stretches.clear();
		for (let begin = first; begin < last; begin += piece) {
			const end = Math.min(last, begin + piece);
			const past = this.#past(begin / rate, end / rate);
			const lead = Math.min(Math.round(past * rate), begin);
			const before = lead + EARLY;
			const context = new OfflineAudioContext(2, end - begin + before, rate);
			const run = { context, from: (begin - lead) / rate, speed: 1, strips: new Map(), nodes: new Set(), out: context.destination, base: EARLY / rate };
			if (past > 0) await this.#ready(run);
			// A second at a time is taken from the files and put on its place in the piece.
			for (let at = begin - lead; at < end; at += rate) {
				if (signal?.aborted) throw signal.reason ?? new DOMException("Stopped", "AbortError");
				const frames = Math.min(rate, end - at);
				const parts = await this.#window(at / rate, frames);
				this.#schedule(run, parts, (at - (begin - lead)) / rate, frames);
			}
			const whole = await context.startRendering();
			const out = new AudioBuffer({ numberOfChannels: 2, length: end - begin, sampleRate: rate });
			for (let c = 0; c < 2; c++) out.copyToChannel(whole.getChannelData(c).subarray(before), c);
			progress?.((end - first) / (last - first));
			yield out;
		}
	}

	/** How many seconds before `from` a mix has to begin so that its effects sound as if it had begun at the start. */
	#past(from, to) {
		const start = Math.max(0, from - PAST);
		let most = 0;
		for (const sound of this.#sounds(Math.floor(start * SECOND), Math.ceil(to * SECOND)) ?? []) {
			const chain = [sound.settings.all(), ...[...sound.buses].map((bus) => bus.settings.all())].filter((one) => effects.works(one));
			if (chain.length) most = Math.max(most, chain.reduce((sum, one) => sum + effects.lead(one), 0));
		}
		return Math.min(PAST, most);
	}

	/** Gets a context ready for effects. Where that fails the sounds play without them, and `notes` says why. */
	async #ready(run) {
		try {
			await effects.ready(run.context);
			run.hasEffects = true;
		} catch (e) {
			run.hasEffects = false;
			run.why = e?.message ?? String(e);
		}
	}

	/** What a file's sound is like: `{ seconds, rate, channels }`, or null when it has none that can be read. */
	async describe(kind, name) {
		const file = this.#file(kind, name);
		await file.opened;
		return file.state === "open" ? { seconds: file.seconds, rate: file.rate, channels: file.channels } : null;
	}

	close() {
		this.stop();
		this.#isClosed = true;
		if (this.#owns) this.#context?.close().catch(() => {});
		this.#context = null;
		for (const file of this.#files.values()) file.close();
		this.#files.clear();
		if (this.#beside) this.#beside.terminate();
	}

	#note(name, problem) {
		if (!this.notes.some((n) => n.name === name && n.problem === problem)) this.notes.push({ name, problem });
	}

	async #feed(run) {
		if (run.feeding || this.#run !== run) return;
		run.feeding = true;
		const frames = Math.round(WINDOW * this.rate);
		const passed = () => run.context.currentTime - run.base;
		try {
			for (let more = 1; this.#run === run && run.next * WINDOW < passed() + (more > 0 ? FURTHEST : AHEAD); ) {
				// What is past by now nobody hears any more: made all the same, it would hold up every piece after it.
				const now = Math.floor(passed() / WINDOW);
				if (run.next < now) {
					this.late += now - run.next;
					run.next = now;
				}
				if (run.next * WINDOW >= passed() + AHEAD) more--;
				const index = run.next++;
				const { epoch } = run;
				const isSame = () => this.#run === run && run.epoch === epoch;
				this.#foresee(run.from + (index * WINDOW + SOON) * run.speed, frames * run.speed);
				const made = this.#window(run.from + index * WINDOW * run.speed, frames * run.speed, (part) => isSame() && this.#schedule(run, [part], index * WINDOW, frames, index));
				await inTime(made, () => index * WINDOW - passed() - WAITS);
				if (this.#run !== run) return;
				// Changed meanwhile: this piece is on the list once more.
				if (run.epoch !== epoch && run.next === index + 1) run.next = index;
			}
			// Tracks and clips that fell silent let go of their nodes.
			const now = run.context.currentTime;
			for (const [key, strip] of run.strips)
				if (now > strip.until + 1) {
					take(strip);
					run.strips.delete(key);
				}
		} finally {
			run.feeding = false;
		}
	}

	/** Has the files of a window that comes soon opened and decoded. */
	#foresee(seconds, frames) {
		for (const sound of this.#taken(Math.floor(seconds * SECOND), Math.ceil((seconds + frames / this.rate) * SECOND))) {
			if (sound.keepsPitch) continue;
			const file = this.#file(sound.kind, sound.name, sound.track);
			for (const { low, high } of spans(sound.points, seconds, frames, this.rate)) this.#range(file, low - 0.02, high + 0.02, true).catch(() => {});
		}
	}

	/** The sounds of `frames` samples from `seconds` on: for each its samples, with speed and gain in them. `came` is told each when it is there. */
	async #window(seconds, frames, came = null) {
		const rate = this.rate;
		const taken = this.#taken(Math.floor(seconds * SECOND), Math.ceil((seconds + frames / rate) * SECOND));
		for (const sound of taken) sound.stretch = this.#stretch(sound);
		this.#pieces++;
		if (this.#files.size > FILES) this.#closeFiles();
		const parts = [];
		const make = async (sound) => {
			const { points, stretch } = sound;
			const left = new Float32Array(frames);
			const right = new Float32Array(frames);
			let wrote = false;
			// One after the other: of each file only so many blocks are kept.
			for (const { first, count, low: from, high: to } of spans(points, seconds, frames, rate)) {
				const begins = seconds + first / rate;
				const [low, high] = stretch ? stretch.reach(begins, count) : [from, to];
				// A file that changes while it is read is opened anew, and read once more.
				let file;
				let isThere;
				for (let tries = 0; tries < 3; tries++) {
					if (this.#isClosed) return;
					file = this.#file(sound.kind, sound.name, sound.track);
					isThere = await this.#range(file, low - 0.02, high + 0.02, !!came);
					if (this.#files.get(file.key) === file) break;
				}
				if (!isThere) return;
				const [l, r] = [left.subarray(first, first + count), right.subarray(first, first + count)];
				if (stretch) {
					stretch.fill(begins, count, (from, many, a, b) => copied(file, from, many, rate, a, b), l, r);
					wrote = true;
				} else wrote = fill(file, points, begins, count, rate, l, r) || wrote;
			}
			if (!wrote) return;
			const part = { sound, left, right };
			parts.push(part);
			came?.(part);
		};
		await Promise.all(
			taken.map((sound) =>
				make(sound).catch((error) => {
					// While it plays one that fails, as where the memory is full, is left out and named. An export fails with it.
					if (!came) throw error;
					if (!this.#isClosed) this.#note(sound.name, `This sound is not heard here: ${error?.message ?? error}.`);
				}),
			),
		);
		return parts;
	}

	/** The sounds of a stretch, in ticks, as they are now: the reader writes into the same objects next time. */
	#taken(from, to) {
		const taken = [];
		for (const sound of this.#sounds(from, to) ?? []) {
			const { count } = sound.points;
			if (count < 2) continue;
			const points = new Float64Array(count * 3);
			for (let i = 0; i < count; i++) {
				points[i * 3] = sound.points.time(i) / SECOND;
				points[i * 3 + 1] = sound.points.gain(i);
				points[i * 3 + 2] = sound.points.media(i) / SECOND;
			}
			const heard = (kind, id, { settings }) => (this.#ear?.isDry(kind, id) ? effects.without(settings.all()) : settings.all());
			taken.push({
				key: `${[...sound.within].join("/")}/${sound.clip}`,
				clip: sound.clip,
				kind: sound.source === "library" ? "sound" : "media",
				name: sound.name,
				start: sound.start,
				end: sound.start + sound.duration,
				keepsPitch: sound.keepsPitch,
				track: trackOf(sound.settings.all()),
				settings: heard("clip", sound.clip, sound),
				buses: [...sound.buses].map((bus) => ({ key: `${[...bus.within].join("/")}/${bus.track}`, track: bus.track, settings: heard("track", bus.track, bus) })),
				points,
			});
		}
		return taken;
	}

	/** What stretches a sound, or null. The points of a window are not enough for it: it gets those of the whole clip. */
	#stretch({ key, start, end, keepsPitch, settings }) {
		let kept = this.#stretches.get(key);
		if (kept === undefined) {
			const how = { pitch: settings.pitch ?? 0, keepsPitch };
			const points = keepsPitch || Number(how.pitch) ? this.#taken(Math.floor(start), Math.ceil(end)).find((one) => one.key === key)?.points : null;
			kept = points && Stretch.needed(points, how) ? new Stretch({ points, rate: this.rate, ...how }) : null;
			this.#stretches.set(key, kept);
		}
		return kept;
	}

	/**
	 * Puts the parts of a window on their place in the context, each through the effects of its clip and tracks. Faster,
	 * a window holds that many more samples, and they are played that much faster.
	 */
	#schedule(run, parts, at, frames, index = 0) {
		const { context, speed } = run;
		for (const { sound, left, right } of parts) {
			const buffer = context.createBuffer(2, frames * speed, this.rate);
			buffer.copyToChannel(left, 0);
			buffer.copyToChannel(right, 1);
			const node = context.createBufferSource();
			node.buffer = buffer;
			node.window = index;
			if (speed !== 1) node.playbackRate.value = speed;
			const { strip, late } = this.#strip(run, sound, at + frames / this.rate);
			node.connect(strip.input);
			// What the effects hold back is given to them that much earlier.
			let when = Math.round((run.base + at) * this.rate - late) / this.rate;
			let skip = 0;
			const isLive = !(context instanceof OfflineAudioContext);
			if (isLive) this.lead = Math.min(this.lead, when - context.currentTime);
			if (context.currentTime > when && isLive) {
				// It was ready too late: what is past is left out, the rest plays in time.
				skip = context.currentTime - when + 0.005;
				when += skip;
				this.late++;
			}
			// An effect that came just now holds back more than the piece before this one knew of: nothing plays twice.
			const twice = strip.filled - when;
			if (isLive && twice > 0.5 / this.rate) {
				skip += twice;
				when += twice;
			}
			if (skip < frames / this.rate) node.start(when, skip * speed);
			[node.strip, node.begins] = [strip, when];
			strip.filled = when + Math.max(0, frames / this.rate - skip);
			run.nodes.add(node);
			node.onended = () => {
				node.disconnect();
				run.nodes.delete(node);
			};
		}
	}

	/**
	 * What a clip's sound goes into: its own effects, then those of its tracks, then out. A strip has one node for
	 * all its effects, and none while they change nothing. `until` is when the sound ends that comes now.
	 */
	#strip(run, sound, until) {
		const { context, strips } = run;
		let late = 0;
		const made = (key, settings, who, next, end, [kind, id]) => {
			let strip = strips.get(key);
			if (!strip) {
				strip = { input: context.createGain(), node: null, isWatched: false, tones: null, isDrawn: false, filled: 0, next: null, signature: null, end: null, until: 0, tail: 0, late: 0 };
				strips.set(key, strip);
			}
			const signature = JSON.stringify(settings);
			if (strip.signature !== signature) {
				strip.signature = signature;
				if (strip.node) effects.change(strip.node, settings);
				else if (effects.works(settings)) {
					if (run.hasEffects) {
						strip.node = effects.make(context, settings, { end });
						strip.end = end;
						strip.input.disconnect();
						strip.input.connect(strip.node);
						strip.next = null;
					} else this.#note(who, `The effects of "${who}" are not heard: ${run.why ?? "this browser has no place for them"}`);
				}
				strip.tail = strip.node ? effects.tail(settings) : 0;
				strip.late = strip.node ? effects.delay(settings) : 0;
			}
			const isWatched = !!strip.node && !!this.#ear?.isWatched(kind, id);
			if (strip.isWatched !== isWatched) {
				strip.isWatched = isWatched;
				if (strip.node) effects.meter(strip.node, isWatched ? (values) => this.#ear.heard(kind, id, values) : null);
			}
			if (strip.next !== next) {
				const last = strip.node ?? strip.input;
				if (strip.next) last.disconnect();
				last.connect(next);
				strip.next = next;
				// Whoever listened in was cut off with it.
				strip.isDrawn = false;
			}
			// The tones are heard after the effects, as the loudspeaker gets them.
			const isDrawn = !!this.#ear?.isDrawn?.(kind, id);
			if (strip.isDrawn !== isDrawn) {
				strip.isDrawn = isDrawn;
				strip.tones ??= new AnalyserNode(context, { fftSize: 4096, smoothingTimeConstant: 0.75 });
				const last = strip.node ?? strip.input;
				if (isDrawn) last.connect(strip.tones);
				else last.disconnect(strip.tones);
				this.#ear.tones(kind, id, isDrawn ? strip.tones : null);
			}
			if (strip.node && strip.end !== end) effects.end(strip.node, (strip.end = end));
			late += strip.late;
			return strip;
		};
		const chain = [];
		let next = run.out;
		for (let i = sound.buses.length - 1; i >= 0; i--) {
			const bus = sound.buses[i];
			chain.unshift(made(`bus:${bus.key}`, bus.settings, `track ${bus.key}`, next, null, ["track", bus.track]));
			next = chain[0].input;
		}
		const clip = made(`clip:${sound.key}`, sound.settings, sound.clip, next, run.base + (sound.end / SECOND - run.from) / run.speed, ["clip", sound.clip]);
		// Each lives until what comes into it has ended and rung out.
		let ends = run.base + until;
		for (const strip of [clip, ...chain]) ends = strip.until = Math.max(strip.until, ends + strip.tail);
		return { strip: clip, late };
	}

	#closeFiles() {
		const idle = [...this.#files].filter(([, file]) => this.#pieces - file.used > FILES).sort((a, b) => a[1].used - b[1].used);
		for (const [key, file] of idle.slice(0, this.#files.size - FILES)) {
			// What could not be read is remembered: it would only be tried again.
			if (file.state === "broken" || file.state === "silent") continue;
			file.close();
			this.#files.delete(key);
		}
	}

	/** How many files are open. */
	get files() {
		return this.#files.size;
	}

	#startBeside() {
		this.#beside = false;
		if (typeof Worker !== "function") return;
		const worker = new Worker(new URL("./sound-worker.js", import.meta.url), { type: "module" });
		worker.onmessage = ({ data }) => this.#heard(data);
		worker.onerror = (event) => {
			event.preventDefault();
			if (this.#beside !== worker) return;
			console.info(`The sound is decoded in the page: ${event.message || "the worker did not start"}`);
			worker.terminate();
			this.#beside = false;
			const gone = [...this.#files.values()];
			this.#files.clear();
			// Who waits for one of them goes on.
			for (const file of gone) {
				file.tell?.({ is: "broken", why: "" });
				file.close();
			}
			this.changed();
		};
		this.#beside = worker;
	}

	/** What the worker says of a file. */
	#heard({ key, is, index, at, left, right, why, ...facts }) {
		const file = [...this.#files.values()].find((one) => one.id === key);
		if (!file) return;
		const block = file.blocks.get(index);
		if (is === "part") block?.put(at, left, right ?? left);
		else if (is === "end") block?.ends(why);
		else if (is === "changed") this.#isOther(file);
		else file.tell({ is, why, ...facts });
	}

	/** The file has other bytes now. */
	#isOther(file) {
		if (this.#files.get(file.key) !== file) return;
		this.forget(file.name);
		this.#note(file.name, "This sound changed while it was open. It was read again.");
		this.changed();
	}

	/** `number` is which audio track of the file, from 0: each is a file of its own here. */
	#file(kind, name, number = 0) {
		const key = `${kind}:${number}:${name}`;
		let file = this.#files.get(key);
		if (!file) {
			const worker = this.#beside || null;
			file = { key, name, id: ++ids, worker, state: "opening", sound: null, rate: 0, channels: 0, seconds: 0, frames: 0, blocks: new Map(), opened: null, used: 0, tell: null };
			file.close = () => {
				for (const block of file.blocks.values()) block.leave();
				if (worker) worker.postMessage({ key: file.id, does: "close" });
				else file.sound?.input.dispose();
			};
			this.#files.set(key, file);
			file.opened = (async () => {
				try {
					const address = await this.#address(kind, name);
					// Closed or forgotten meanwhile: nothing is opened that nobody would close.
					if (this.#files.get(key) !== file) throw Error("it is not asked for any more");
					if (!address) throw Error("it has no address");
					if (worker) {
						const said = new Promise((done) => (file.tell = done));
						// A worker has neither the address of the page nor its import map.
						worker.postMessage({ key: file.id, does: "open", address: new URL(address, document.baseURI).href, track: number, reader: import.meta.resolve("mediabunny") });
						const { is, why, ...facts } = await said;
						if (is === "broken") throw Error(why);
						if (is === "silent") return void (file.state = "silent");
						Object.assign(file, facts);
					} else {
						file.sound = await openSound(reader, address, number, () => this.#isOther(file));
						// A video without sound is no fault.
						if (!file.sound) return void (file.state = "silent");
						const { rate, channels, seconds, frames } = file.sound;
						Object.assign(file, { rate, channels, seconds, frames });
					}
					file.state = "open";
				} catch (e) {
					file.state = "broken";
					if (this.#files.get(key) === file) this.#note(name, `This sound cannot be played: ${e?.message ?? e}.`);
				}
			})();
		}
		file.used = this.#pieces;
		return file;
	}

	/** Makes sure the samples of a file between two of its seconds are decoded. False when it has none. `isLive`: no more than that is wanted for now. */
	async #range(file, from, to, isLive = false) {
		await file.opened;
		if (file.state !== "open" || !(to >= from)) return false;
		const [first, last] = [Math.max(0, Math.floor(from / BLOCK)), Math.max(0, Math.floor(to / BLOCK))];
		const waits = [];
		for (let i = first; i <= last; i++) waits.push(this.#block(file, i, isLive ? Math.min(file.frames, Math.ceil((to - i * BLOCK) * file.rate) + 2) : file.frames));
		await Promise.all(waits);
		return true;
	}

	/** Resolves when the first `count` samples of a block are there. */
	#block(file, index, count) {
		let block = file.blocks.get(index);
		// Asked for again: it is the newest.
		if (block) file.blocks.delete(index);
		else {
			block = this.#newBlock(file, index);
			if (file.blocks.size >= KEPT) {
				const [oldest, one] = file.blocks.entries().next().value;
				one.leave();
				file.blocks.delete(oldest);
			}
		}
		file.blocks.set(index, block);
		if (block.isWhole || block.there >= count) return undefined;
		const ready = new Promise((done) => block.waits.push({ count, done }));
		block.want(count);
		return ready;
	}

	#newBlock(file, index) {
		const block = { left: new Float32Array(file.frames), right: new Float32Array(file.frames), there: 0, isWhole: false, waits: [] };
		const tell = () => (block.waits = block.waits.filter(({ count, done }) => (block.isWhole || block.there >= count ? done() : true)));
		block.put = (at, left, right) => {
			block.left.set(left, at);
			block.right.set(right, at);
			block.there = at + left.length;
			tell();
		};
		block.ends = (error) => {
			block.isWhole = true;
			const start = index * BLOCK;
			// Closed, or opened anew because it changed: that is no damage.
			if (error && this.#files.get(file.key) === file) this.#note(file.name, `This sound is damaged near ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, "0")}: it is silent there.`);
			tell();
		};
		const decoding = file.worker ? null : new Decoding(file.sound, index, block);
		block.want = (count) => (decoding ? decoding.want(count) : file.worker.postMessage({ key: file.id, does: "want", index, count }));
		// Who still waits for it gets what there is.
		block.leave = () => {
			if (decoding) decoding.leave();
			else file.worker.postMessage({ key: file.id, does: "leave", index });
			block.isWhole = true;
			tell();
		};
		return block;
	}
}

/** The files a worker has open are told apart by these. */
let ids = 0;

/** Waits for `made`, but no longer than `left()` says, in seconds: asked again when that is over, as the clock may stand. */
async function inTime(made, left) {
	let timer = 0;
	let isOver = false;
	const late = new Promise((done) => {
		const look = () => {
			const rest = left();
			if (isOver || rest <= 0) done();
			else timer = setTimeout(look, rest * 1000 + 1);
		};
		look();
	});
	try {
		await Promise.race([made, late]);
	} finally {
		isOver = true;
		clearTimeout(timer);
		made.catch(() => {});
	}
}

/** Which audio track of its file a clip plays, from 0. */
function trackOf(settings) {
	const number = Math.floor(Number(settings["sound.track"] ?? 0));
	return number > 0 ? number : 0;
}

/** Takes a strip out of the mix. */
function take(strip) {
	strip.input.disconnect();
	if (strip.node) effects.drop(strip.node);
}

/**
 * Writes a sound into `left` and `right`: `frames` samples from `seconds` of the timeline on, `rate` a second.
 * Between two points the place in the file and the gain run in a straight line. A sample between two of the
 * file is the curve through the four around it. False when nothing was written.
 */
function fill(file, points, seconds, frames, rate, left, right) {
	const span = file.frames;
	let wrote = false;
	let held = -1;
	let block = null;
	const at = (channel, i) => {
		if (i < 0) return 0;
		const b = Math.floor(i / span);
		if (b !== held) {
			held = b;
			block = file.blocks.get(b) ?? null;
		}
		return block ? (channel ? block.right : block.left)[i - b * span] : 0;
	};
	const curve = (channel, i, f) => {
		const [p0, p1, p2, p3] = [at(channel, i - 1), at(channel, i), at(channel, i + 1), at(channel, i + 2)];
		return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
	};
	for (let p = 3; p < points.length; p += 3) {
		const [t0, g0, m0, t1, g1, m1] = [points[p - 3], points[p - 2], points[p - 1], points[p], points[p + 1], points[p + 2]];
		if (!(t1 > t0)) continue;
		const first = Math.max(0, Math.ceil((t0 - seconds) * rate - 1e-9));
		const last = Math.min(frames, Math.ceil((t1 - seconds) * rate - 1e-9));
		if (g0 === 0 && g1 === 0) continue;
		for (let k = first; k < last; k++) {
			const share = (seconds + k / rate - t0) / (t1 - t0);
			const place = (m0 + (m1 - m0) * share) * file.rate;
			const whole = Math.floor(place + 1e-7);
			const part = Math.max(0, place - whole);
			const gain = g0 + (g1 - g0) * share;
			left[k] = gain * (part < 1e-6 ? at(0, whole) : curve(0, whole, part));
			right[k] = gain * (part < 1e-6 ? at(1, whole) : curve(1, whole, part));
			wrote = true;
		}
	}
	return wrote;
}

/** Writes `count` samples of a file as if it had `rate` a second, from sample `first` on; silence around the file. */
function copied(file, first, count, rate, left, right) {
	fill(file, [first / rate, 1, first / rate, (first + count) / rate, 1, (first + count) / rate], first / rate, count, rate, left, right);
}
