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

import { AudioSampleSink } from "mediabunny";
import { between, rowOf } from "../sound/between.js";
import { sidesOf } from "../sound/sides.js";
import * as effects from "../sound/sound.js";
import { spans, Stretch } from "../sound/stretch.js";
import { openInput } from "./files.js";
import { mp3Front } from "./mp3-front.js";
import { Onward } from "./onward.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** A file is decoded in blocks of this many seconds, and so many of a file are kept. */
const BLOCK = 4;
const KEPT = 24;
/** A block that was not decoded right after the one before it may lie a hair beside that one: each goes on for so many seconds, in which it gives way to the next. */
const OVER = 0.01;
/** While it plays, the mix is made in pieces of this many seconds, this far ahead of what is heard. */
const WINDOW = 0.25;
const AHEAD = 0.8;
/** After a change, what plays within this many seconds stays as it was. */
const SETTLED = 0.1;
/** So many seconds the sound takes to come and to go when it is played from the middle and stopped: at once it would click. */
const SOFTLY = 0.005;
/** An export is mixed in pieces of this many seconds. Behind effects each starts earlier, so that they have their past. */
const PIECE = 30;
/** No effect remembers longer than this, in seconds. */
const PAST = 30;
/** Samples effects may come late are taken off before them: a mix without a loudspeaker has this many before its start. */
const EARLY = 4096;
const CACHE = 16 * 1024 * 1024;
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
		const run = { context, from: seconds, speed, base: null, next: 0, epoch: 0, feeding: false, strips: new Map(), nodes: new Set(), parts: new Map(), turn: null, timer: null, out: context.createGain() };
		run.out.connect(this.#output(context));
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
			first = await this.#window(seconds, frames * speed);
			if (this.#run !== run) return;
		}
		// The clock starts now: this moment of the context, on a whole sample, is `seconds` of the timeline.
		const late = Math.max(0, ...first.map(({ sound }) => [sound, ...sound.buses].reduce((sum, { settings }) => sum + effects.delay(settings), 0)));
		run.base = Math.ceil((context.currentTime + 0.06) * this.rate + late) / this.rate;
		if (seconds > 0) {
			run.out.gain.setValueAtTime(0, run.base);
			run.out.gain.linearRampToValueAtTime(1, run.base + SOFTLY);
		}
		run.parts.set(0, first);
		this.#schedule(run, first, 0, frames);
		run.next = 1;
		run.timer = setInterval(() => this.#feed(run), 80);
		await this.#feed(run);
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
		// What was going to play there fades into what comes now.
		if (run.turn?.index !== first) run.turn = { index: first, parts: run.parts.get(first) ?? [] };
		run.next = first;
		this.#feed(run);
	}

	/** A file has other bytes, or is there now: it is read again. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		for (const [key, file] of this.#files)
			if (file.name === name) {
				shut(file);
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
		const { currentTime } = run.context;
		const { gain } = run.out;
		gain.cancelScheduledValues(currentTime);
		gain.setValueAtTime(currentTime < run.base + SOFTLY && run.from > 0 ? 0 : 1, currentTime);
		gain.linearRampToValueAtTime(0, currentTime + SOFTLY);
		for (const node of run.nodes)
			try {
				node.stop(currentTime + 2 * SOFTLY);
			} catch {}
		setTimeout(() => {
			for (const node of run.nodes) node.disconnect();
			for (const strip of run.strips.values()) take(strip);
			run.out.disconnect();
		}, 50);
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
			// Effects that come late hear what follows the piece, or its last samples would not fit the first of the next.
			const until = end + (run.hasEffects ? EARLY : 0);
			for (let at = begin - lead; at < until; at += rate) {
				if (signal?.aborted) throw signal.reason ?? new DOMException("Stopped", "AbortError");
				const frames = Math.min(rate, until - at);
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
		for (const file of this.#files.values()) shut(file);
		this.#files.clear();
	}

	#note(name, problem) {
		if (!this.notes.some((n) => n.name === name && n.problem === problem)) this.notes.push({ name, problem });
	}

	async #feed(run) {
		if (run.feeding || this.#run !== run) return;
		run.feeding = true;
		const frames = Math.round(WINDOW * this.rate);
		try {
			while (this.#run === run && run.next * WINDOW < run.context.currentTime - run.base + AHEAD) {
				const index = run.next++;
				const { epoch } = run;
				const parts = await this.#window(run.from + index * WINDOW * run.speed, frames * run.speed);
				if (this.#run !== run) return;
				// Changed meanwhile: this piece is on the list once more.
				if (run.epoch === epoch) {
					run.parts.set(index, parts);
					for (const old of run.parts.keys()) if (old < index - 8) run.parts.delete(old);
					this.#schedule(run, run.turn?.index === index ? turned(run.turn.parts, parts, Math.round(SOFTLY * this.rate) * run.speed) : parts, index * WINDOW, frames, index);
				} else if (run.next === index + 1) run.next = index;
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

	/** The sounds of `frames` samples from `seconds` on: for each its samples, with speed and gain in them. */
	async #window(seconds, frames) {
		const rate = this.rate;
		const taken = this.#taken(Math.floor(seconds * SECOND), Math.ceil((seconds + frames / rate) * SECOND));
		for (const sound of taken) sound.stretch = this.#stretch(sound);
		this.#pieces++;
		if (this.#files.size > FILES) this.#closeFiles();
		const parts = [];
		await Promise.all(
			taken.map(async (sound) => {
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
						isThere = await this.#range(file, low - 0.02 - OVER, high + 0.02);
						if (this.#files.get(file.key) === file) break;
					}
					if (!isThere) return;
					const [l, r] = [left.subarray(first, first + count), right.subarray(first, first + count)];
					if (stretch) {
						stretch.fill(begins, count, (from, many, a, b) => copied(file, from, many, rate, a, b), l, r);
						wrote = true;
					} else wrote = fill(file, points, begins, count, rate, l, r) || wrote;
				}
				if (wrote) parts.push({ sound, left, right });
			}),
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
						strip.node = effects.make(context, settings, { end, zero: run.base - run.from / run.speed });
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
			shut(file);
			this.#files.delete(key);
		}
	}

	/** How many files are open. */
	get files() {
		return this.#files.size;
	}

	/** `number` is which audio track of the file, from 0: each is a file of its own here. */
	#file(kind, name, number = 0) {
		const key = `${kind}:${number}:${name}`;
		let file = this.#files.get(key);
		if (!file) {
			file = { key, name, state: "opening", input: null, row: null, rate: 0, channels: 0, seconds: 0, front: 0, frames: 0, over: 0, blocks: new Map(), opened: null, used: 0 };
			this.#files.set(key, file);
			file.opened = (async () => {
				try {
					const address = await this.#address(kind, name);
					// Closed or forgotten meanwhile: nothing is opened that nobody would close.
					if (this.#files.get(key) !== file) throw Error("it is not asked for any more");
					if (!address) throw Error("it has no address");
					file.input = openInput(address, {
						cache: CACHE,
						changed: () => {
							if (this.#files.get(key) !== file) return;
							this.forget(name);
							this.#note(name, "This sound changed while it was open. It was read again.");
							this.changed();
						},
					});
					const track = (number && (await file.input.getAudioTracks())[number]) || (await file.input.getPrimaryAudioTrack());
					if (!track) {
						// A video without sound is no fault.
						file.state = "silent";
						return;
					}
					if (!(await track.canDecode())) throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
					file.rate = track.sampleRate;
					file.channels = track.numberOfChannels;
					file.seconds = await track.computeDuration();
					file.frames = Math.round(BLOCK * file.rate);
					file.over = Math.round(OVER * file.rate);
					if (track.codec === "mp3") file.front = (await mp3Front(address)) / file.rate;
					file.row = new Onward(new AudioSampleSink(track), await track.getFirstTimestamp());
					file.state = "open";
				} catch (e) {
					file.state = "broken";
					shut(file);
					file.input = null;
					if (this.#files.get(key) === file) this.#note(name, `This sound cannot be played: ${e?.message ?? e}.`);
				}
			})();
		}
		file.used = this.#pieces;
		return file;
	}

	/** Makes sure the samples of a file between two of its seconds are decoded. False when it has none. */
	async #range(file, from, to) {
		await file.opened;
		if (file.state !== "open" || !(to >= from)) return false;
		const [first, last] = [Math.max(0, Math.floor(from / BLOCK)), Math.max(0, Math.floor(to / BLOCK))];
		const waits = [];
		for (let i = first; i <= last; i++) waits.push(this.#block(file, i));
		await Promise.all(waits);
		return true;
	}

	#block(file, index) {
		let block = file.blocks.get(index);
		if (block) {
			// Asked for again: it is the newest.
			file.blocks.delete(index);
			file.blocks.set(index, block);
			return block.ready;
		}
		const long = file.frames + file.over;
		block = { left: new Float32Array(long), right: new Float32Array(long), ready: null };
		file.blocks.set(index, block);
		if (file.blocks.size > KEPT) file.blocks.delete(file.blocks.keys().next().value);
		const before = file.blocks.get(index - 1);
		block.ready = (async () => {
			// It goes on from there with the same decoder.
			await before?.ready;
			const start = index * BLOCK;
			let one = new Float32Array(0);
			const take = (sample) => {
				const count = sample.numberOfFrames;
				const at = Math.round((sample.timestamp - file.front) * file.rate) - index * file.frames;
				if (one.length < count) one = new Float32Array(count);
				const [from, to] = [Math.max(0, -at), Math.min(count, long - at)];
				if (to <= from) return;
				block.left.fill(0, at + from, at + to);
				block.right.fill(0, at + from, at + to);
				sidesOf(sample.numberOfChannels).forEach(([left, right], planeIndex) => {
					if (!left && !right) return;
					sample.copyTo(one, { planeIndex, format: "f32-planar" });
					for (let i = from; i < to; i++) {
						block.left[at + i] += left * one[i];
						block.right[at + i] += right * one[i];
					}
				});
			};
			try {
				// What was closed or opened anew meanwhile is not read any more.
				if (this.#files.get(file.key) === file) await file.row.read(start + file.front, start + BLOCK + file.front, OVER, take);
			} catch (e) {
				// Closed, or opened anew because it changed: that is no damage.
				if (this.#files.get(file.key) !== file) return;
				this.#note(file.name, `This sound is damaged near ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, "0")}: it is silent there.`);
			}
		})();
		return block.ready;
	}
}

/** Which audio track of its file a clip plays, from 0. */
function trackOf(settings) {
	const number = Math.floor(Number(settings["sound.track"] ?? 0));
	return number > 0 ? number : 0;
}

/** The sounds of a piece after a change, which begin as those that were there before it and turn into them within `count` samples. */
function turned(before, after, count) {
	const silence = (sound) => ({ sound, left: new Float32Array(after[0]?.left.length ?? before[0].left.length), right: new Float32Array(after[0]?.left.length ?? before[0].left.length) });
	const of = (parts, { sound }) => parts.find((one) => one.sound.key === sound.key);
	const gone = before.filter((part) => !of(after, part)).map(({ sound }) => silence(sound));
	return [...after, ...gone].map((part) => {
		const was = of(before, part);
		const side = (name) => {
			const out = part[name].slice();
			for (let i = 0; i < count; i++) out[i] = (out[i] * i + (was?.[name][i] ?? 0) * (count - i)) / count;
			return out;
		};
		return { sound: part.sound, left: side("left"), right: side("right") };
	});
}

function shut(file) {
	file.row?.close();
	file.input?.dispose();
}

/** Takes a strip out of the mix. */
function take(strip) {
	strip.input.disconnect();
	if (strip.node) effects.drop(strip.node);
}

/**
 * Writes a sound into `left` and `right`: `frames` samples from `seconds` of the timeline on, `rate` a second.
 * Between two points the place in the file and the gain run in a straight line. What lies between two samples of the
 * file is worked out from those around it (`between`). False when nothing was written.
 */
function fill(file, points, seconds, frames, rate, left, right) {
	const { frames: span, over } = file;
	let wrote = false;
	let held = -1;
	let block = null;
	let before = null;
	const at = (channel, i) => {
		if (i < 0) return 0;
		const b = Math.floor(i / span);
		if (b !== held) {
			held = b;
			block = file.blocks.get(b) ?? null;
			before = file.blocks.get(b - 1) ?? null;
		}
		if (!block) return 0;
		const place = i - b * span;
		const sample = (channel ? block.right : block.left)[place];
		if (place >= over || !before) return sample;
		const gone = (channel ? before.right : before.left)[span + place];
		return gone + ((sample - gone) * (place + 1)) / (over + 1);
	};
	const sum = (channel, first, shares, row, count) => {
		let all = 0;
		const inside = first - Math.floor(first / span) * span;
		// Nearly always all of them lie in one block, away from where the one before it ends.
		if (first >= 0 && inside >= over && inside + count <= span) {
			at(channel, first);
			if (!block) return 0;
			const side = channel ? block.right : block.left;
			for (let k = 0; k < count; k++) all += side[inside + k] * shares[row + k];
		} else for (let k = 0; k < count; k++) all += at(channel, first + k) * shares[row + k];
		return all;
	};
	for (let p = 3; p < points.length; p += 3) {
		const [t0, g0, m0, t1, g1, m1] = [points[p - 3], points[p - 2], points[p - 1], points[p], points[p + 1], points[p + 2]];
		if (!(t1 > t0)) continue;
		const first = Math.max(0, Math.ceil((t0 - seconds) * rate - 1e-9));
		const last = Math.min(frames, Math.ceil((t1 - seconds) * rate - 1e-9));
		if (g0 === 0 && g1 === 0) continue;
		const every = Math.abs((m1 - m0) / (t1 - t0)) * (file.rate / rate);
		const isWhole = every < 1.001;
		const { half, shares } = between(every);
		for (let k = first; k < last; k++) {
			const share = (seconds + k / rate - t0) / (t1 - t0);
			const place = (m0 + (m1 - m0) * share) * file.rate;
			const whole = Math.floor(place + 1e-7);
			const part = Math.max(0, place - whole);
			const gain = g0 + (g1 - g0) * share;
			if (isWhole && part < 1e-6) {
				left[k] = gain * at(0, whole);
				right[k] = gain * at(1, whole);
			} else {
				const row = rowOf(part, half);
				left[k] = gain * sum(0, whole - half + 1, shares, row, 2 * half);
				right[k] = gain * sum(1, whole - half + 1, shares, row, 2 * half);
			}
			wrote = true;
		}
	}
	return wrote;
}

/** Writes `count` samples of a file as if it had `rate` a second, from sample `first` on; silence around the file. */
function copied(file, first, count, rate, left, right) {
	fill(file, [first / rate, 1, first / rate, (first + count) / rate, 1, (first + count) / rate], first / rate, count, rate, left, right);
}
