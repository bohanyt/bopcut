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
// After that it goes through its effects and those of its tracks, which are nodes of Web Audio: the same graph
// for playing and for an export. An effect has a place in `effects`; one that has none there is not heard, and
// `notes` says so.

import { ALL_FORMATS, AudioSampleSink, Input, UrlSource } from "mediabunny";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;
/** A file is decoded in blocks of this many seconds, and so many of a file are kept. */
const BLOCK = 4;
const KEPT = 24;
/** While it plays, the mix is made in pieces of this many seconds, this far ahead of what is heard. */
const WINDOW = 0.25;
const AHEAD = 0.8;
/** After a change, what plays within this many seconds stays as it was. */
const SETTLED = 0.1;
/** An export is mixed in pieces of this many seconds; each starts this much earlier, so that effects have their past. */
const PIECE = 30;
const RUN_IN = 3;
const CACHE = 16 * 1024 * 1024;

/** The effects of a clip or a track in the order they run, and when each is at work. */
const CHAIN = ["gate", "eq", "comp", "sat", "deess", "fx", "rev", "limit"];
const NAMES = { gate: "noise gate", eq: "equalizer", comp: "compressor", sat: "saturation", deess: "de-esser", fx: "audio effect", rev: "reverb", limit: "limiter", pitch: "pitch shift", stretch: "speed that keeps the pitch" };
const on = (v) => v === true || v === 1 || v === "true";
const AT_WORK = {
	gate: (s) => on(s.gateOn),
	eq: (s) => !on(s.eqBypass) && (on(s.eqLowCut) || on(s.eqHighCut) || ["eqLowDb", "eqMid1Db", "eqMid2Db", "eqMid3Db", "eqHighDb"].some((name) => Number(s[name]) !== 0 && s[name] !== undefined)),
	comp: (s) => on(s.compOn),
	sat: (s) => on(s.satOn),
	deess: (s) => on(s.deessOn),
	fx: (s) => !!s.audioEffect && s.audioEffect !== "none" && !on(s.audioEffectOff),
	rev: (s) => on(s.revOn),
	limit: (s) => on(s.limitOn),
};

/** Resonances of filters in a row that together fall 3 dB at their frequency and are flat before it. */
const STEEP = { 12: [Math.SQRT1_2], 24: [0.5412, 1.3066], 48: [0.5098, 0.6013, 0.9, 2.5629] };

/**
 * The equalizer, as docs/agent/audio.md describes it: a low cut, a low shelf, three bells, a high shelf and a
 * high cut. A band that changes nothing is not built.
 */
export function equalizer(context, s) {
	const nodes = [];
	const filter = (type, frequency, gain, q) => {
		const node = context.createBiquadFilter();
		node.type = type;
		node.frequency.value = Math.min(20000, Math.max(20, Number(frequency)));
		if (gain !== null) node.gain.value = Math.min(24, Math.max(-24, Number(gain)));
		if (q !== null) node.Q.value = q;
		nodes.push(node);
	};
	// The resonance of a cut is given to the browser in decibels.
	const cut = (type, frequency, slope) => {
		for (const q of STEEP[Number(slope)] ?? STEEP[12]) filter(type, frequency, null, 20 * Math.log10(q));
	};
	if (on(s.eqLowCut)) cut("highpass", s.eqLowCutHz ?? 80, s.eqLowCutSlope ?? 12);
	if (Number(s.eqLowDb)) filter("lowshelf", s.eqLowHz ?? 100, s.eqLowDb, null);
	for (const [n, usual] of [[1, 300], [2, 1000], [3, 3500]]) if (Number(s[`eqMid${n}Db`])) filter("peaking", s[`eqMid${n}Hz`] ?? usual, s[`eqMid${n}Db`], Math.min(18, Math.max(0.1, Number(s[`eqMid${n}Q`] ?? 1))));
	if (Number(s.eqHighDb)) filter("highshelf", s.eqHighHz ?? 8000, s.eqHighDb, null);
	if (on(s.eqHighCut)) cut("lowpass", s.eqHighCutHz ?? 16000, s.eqHighCutSlope ?? 12);
	if (!nodes.length) return null;
	for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
	return { input: nodes[0], output: nodes[nodes.length - 1] };
}

export class Mix {
	/** What is not heard and why, in plain words: `{ name, problem }`. */
	notes = [];
	/**
	 * The place of the effects: `effects.set("comp", (context, settings) => ({ input, output }))`, by the names
	 * `gate`, `eq`, `comp`, `sat`, `deess`, `fx`, `rev`, `limit`. `settings` are those of the clip or the track,
	 * as the project has them. Only the equalizer is here; the others come with the rules of the package `sound`.
	 */
	effects = new Map([["eq", equalizer]]);
	/** For the checks: pieces that were ready too late while playing. */
	late = 0;
	/** The least time, in seconds, a piece was ready before it had to play: how near the mix came to a gap. */
	lead = Infinity;
	rate;
	#address;
	#sounds;
	#output;
	#files = new Map();
	#context = null;
	#owns = true;
	#run = null;

	/**
	 * `address(kind, name)` answers where a file is: `media` for a file of the project, `sound` for one of the
	 * library. `sounds(from, to)` answers the sounds of that stretch, in ticks. `rate` is the samples a second of
	 * the mix. `context` is an AudioContext the page has already, and `output(context)` answers the node the mix
	 * goes to, when that is not the loudspeaker.
	 */
	constructor({ address, sounds, rate = 48000, context = null, output } = {}) {
		this.#address = address ?? (() => null);
		this.#sounds = sounds ?? (() => []);
		this.#output = output ?? ((made) => made.destination);
		this.#context = context;
		this.#owns = !context;
		this.rate = context?.sampleRate ?? rate;
	}

	/** Plays from `seconds` of the timeline. Resolves when the first sound is on its way to the loudspeaker. */
	async play(seconds = 0) {
		this.stop();
		this.#context ??= new AudioContext({ sampleRate: this.rate, latencyHint: "interactive" });
		const context = this.#context;
		const run = { context, from: seconds, base: null, next: 0, epoch: 0, feeding: false, strips: new Map(), nodes: new Set(), timer: null, out: this.#output(context) };
		this.#run = run;
		if (context.state !== "running") {
			// Without a click before it, this waits for one as long as it takes.
			await Promise.race([context.resume().catch(() => {}), new Promise((done) => setTimeout(done, 1500))]);
			if (context.state !== "running" && this.#run === run) {
				this.stop();
				throw Error("The browser plays sound only after a click or a key on the page.");
			}
		}
		const frames = Math.round(WINDOW * this.rate);
		const first = await this.#window(seconds, frames);
		if (this.#run !== run) return;
		// The clock starts now: this moment of the context, on a whole sample, is `seconds` of the timeline.
		run.base = Math.ceil((context.currentTime + 0.06) * this.rate) / this.rate;
		this.#schedule(run, first, 0, frames);
		run.next = 1;
		run.timer = setInterval(() => this.#feed(run), 80);
		await this.#feed(run);
	}

	/** The sounds changed: what has not begun to play is mixed anew. */
	changed() {
		const run = this.#run;
		if (!run || run.base === null) return;
		const first = Math.max(0, Math.ceil((run.context.currentTime + SETTLED - run.base) / WINDOW));
		if (first >= run.next) return;
		for (const node of run.nodes)
			if (node.window >= first) {
				node.stop();
				node.disconnect();
				run.nodes.delete(node);
			}
		run.next = first;
		run.epoch++;
		this.#feed(run);
	}

	/** A file has other bytes, or is there now: it is read again. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		for (const [key, file] of this.#files)
			if (file.name === name) {
				file.input?.dispose();
				this.#files.delete(key);
			}
	}

	/** The second of the timeline that is heard now, or null while nothing plays. The picture follows it. */
	get time() {
		const run = this.#run;
		if (!run || run.base === null) return null;
		const late = Number.isFinite(run.context.outputLatency) ? run.context.outputLatency : 0;
		return run.from + Math.max(0, run.context.currentTime - run.base - late);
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
		for (const strip of run.strips.values()) strip.output.disconnect();
	}

	/**
	 * The mix from `from` to `to` seconds as AudioBuffers, one after the other; together they are as long as the
	 * stretch, to the sample. `signal` stops it; `progress(share)` is told how far it is.
	 */
	async *render(from, to, { signal, progress } = {}) {
		const rate = this.rate;
		const [first, last] = [Math.round(from * rate), Math.round(to * rate)];
		const piece = Math.round(PIECE * rate);
		for (let begin = first; begin < last; begin += piece) {
			const end = Math.min(last, begin + piece);
			const lead = Math.min(Math.round(RUN_IN * rate), begin);
			const context = new OfflineAudioContext(2, end - begin + lead, rate);
			const run = { context, strips: new Map(), nodes: new Set(), out: context.destination, base: 0 };
			// A second at a time is taken from the files and put on its place in the piece.
			for (let at = begin - lead; at < end; at += rate) {
				if (signal?.aborted) throw signal.reason ?? new DOMException("Stopped", "AbortError");
				const frames = Math.min(rate, end - at);
				const parts = await this.#window(at / rate, frames);
				this.#schedule(run, parts, (at - (begin - lead)) / rate, frames);
			}
			const whole = await context.startRendering();
			const out = new AudioBuffer({ numberOfChannels: 2, length: end - begin, sampleRate: rate });
			for (let c = 0; c < 2; c++) out.copyToChannel(whole.getChannelData(c).subarray(lead), c);
			progress?.((end - first) / (last - first));
			yield out;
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
		if (this.#owns) this.#context?.close().catch(() => {});
		this.#context = null;
		for (const file of this.#files.values()) file.input?.dispose();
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
				const parts = await this.#window(run.from + index * WINDOW, frames);
				if (this.#run !== run) return;
				// Changed meanwhile: this piece is on the list once more.
				if (run.epoch === epoch) this.#schedule(run, parts, index * WINDOW, frames, index);
			}
			// Tracks and clips that fell silent let go of their nodes.
			const now = run.context.currentTime;
			for (const [key, strip] of run.strips)
				if (now - strip.used > 3) {
					strip.output.disconnect();
					run.strips.delete(key);
				}
		} finally {
			run.feeding = false;
		}
	}

	/** The sounds of `frames` samples from `seconds` on: for each its samples, with speed and gain in them. */
	async #window(seconds, frames) {
		const rate = this.rate;
		const list = this.#sounds(Math.floor(seconds * SECOND), Math.ceil((seconds + frames / rate) * SECOND)) ?? [];
		// The reader writes into the same objects next time: what is needed is taken out now.
		const taken = [];
		for (const sound of list) {
			const count = sound.points.count;
			if (count < 2) continue;
			const points = new Float64Array(count * 3);
			for (let i = 0; i < count; i++) {
				points[i * 3] = sound.points.time(i) / SECOND;
				points[i * 3 + 1] = sound.points.gain(i);
				points[i * 3 + 2] = sound.points.media(i) / SECOND;
			}
			taken.push({
				key: `${[...sound.within].join("/")}/${sound.clip}`,
				clip: sound.clip,
				kind: sound.source === "library" ? "sound" : "media",
				name: sound.name,
				keepsPitch: sound.keepsPitch,
				settings: sound.settings.all(),
				buses: [...sound.buses].map((bus) => ({ key: `${[...bus.within].join("/")}/${bus.track}`, settings: bus.settings.all() })),
				points,
			});
		}
		const parts = [];
		await Promise.all(
			taken.map(async (sound) => {
				const file = this.#file(sound.kind, sound.name);
				const { points } = sound;
				let [low, high] = [Infinity, -Infinity];
				for (let i = 2; i < points.length; i += 3) {
					low = Math.min(low, points[i]);
					high = Math.max(high, points[i]);
				}
				if (!(await this.#range(file, low - 0.02, high + 0.02))) return;
				const left = new Float32Array(frames);
				const right = new Float32Array(frames);
				if (fill(file, points, seconds, frames, rate, left, right)) parts.push({ sound, left, right });
			}),
		);
		return parts;
	}

	/** Puts the parts of a window on their place in the context, each through the effects of its clip and tracks. */
	#schedule(run, parts, at, frames, index = 0) {
		const { context } = run;
		for (const { sound, left, right } of parts) {
			const buffer = context.createBuffer(2, frames, this.rate);
			buffer.copyToChannel(left, 0);
			buffer.copyToChannel(right, 1);
			const node = context.createBufferSource();
			node.buffer = buffer;
			node.window = index;
			node.connect(this.#strip(run, sound).input);
			let when = run.base + at;
			let skip = 0;
			const isLive = !(context instanceof OfflineAudioContext);
			if (isLive) this.lead = Math.min(this.lead, when - context.currentTime);
			if (context.currentTime > when && isLive) {
				// It was ready too late: what is past is left out, the rest plays in time.
				skip = context.currentTime - when + 0.005;
				when += skip;
				this.late++;
			}
			if (skip < frames / this.rate) node.start(when, skip);
			run.nodes.add(node);
			node.onended = () => {
				node.disconnect();
				run.nodes.delete(node);
			};
		}
	}

	/** The nodes a clip's sound goes through: its own effects, then those of its tracks, then out. */
	#strip(run, sound) {
		const { context, strips } = run;
		const made = (key, settings, who, next) => {
			const signature = JSON.stringify(settings);
			let strip = strips.get(key);
			if (strip && strip.signature === signature && strip.next === next) {
				strip.used = context.currentTime;
				return strip;
			}
			// Other settings: new nodes, and the old ones play out what they hold.
			const old = strip;
			if (old) setTimeout(() => old.output.disconnect(), 400);
			const input = context.createGain();
			let output = input;
			for (const name of orderOf(settings)) {
				if (!AT_WORK[name](settings)) continue;
				const build = this.effects.get(name);
				const part = build?.(context, settings) ?? null;
				if (!build) this.#note(who, `The ${NAMES[name]} of "${who}" is not heard yet.`);
				if (!part) continue;
				output.connect(part.input);
				output = part.output;
			}
			output.connect(next);
			strip = { input, output, signature, next, used: context.currentTime };
			strips.set(key, strip);
			return strip;
		};
		let next = run.out;
		for (let i = sound.buses.length - 1; i >= 0; i--) next = made(`bus:${sound.buses[i].key}`, sound.buses[i].settings, `track ${sound.buses[i].key}`, next).input;
		if (Number(sound.settings.pitch)) this.#note(sound.clip, `The ${NAMES.pitch} of "${sound.clip}" is not heard yet.`);
		if (sound.keepsPitch && speeds(sound.points)) this.#note(sound.clip, `The ${NAMES.stretch} of "${sound.clip}" is not heard yet: its pitch moves with its speed.`);
		return made(`clip:${sound.key}`, sound.settings, sound.clip, next);
	}

	#file(kind, name) {
		const key = `${kind}:${name}`;
		let file = this.#files.get(key);
		if (!file) {
			file = { name, state: "opening", input: null, sink: null, rate: 0, channels: 0, seconds: 0, frames: 0, blocks: new Map(), opened: null };
			this.#files.set(key, file);
			file.opened = (async () => {
				try {
					const address = await this.#address(kind, name);
					if (!address) throw Error("it has no address");
					file.input = new Input({ formats: ALL_FORMATS, source: new UrlSource(address, { maxCacheSize: CACHE, getRetryDelay: (tries) => (tries < 2 ? 0.3 : null) }) });
					const track = await file.input.getPrimaryAudioTrack();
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
					file.sink = new AudioSampleSink(track);
					file.state = "open";
				} catch (e) {
					file.state = "broken";
					file.input?.dispose();
					file.input = null;
					this.#note(name, `This sound cannot be played: ${e?.message ?? e}.`);
				}
			})();
		}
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
		block = { left: new Float32Array(file.frames), right: new Float32Array(file.frames), ready: null };
		file.blocks.set(index, block);
		if (file.blocks.size > KEPT) file.blocks.delete(file.blocks.keys().next().value);
		block.ready = (async () => {
			const start = index * BLOCK;
			let one = new Float32Array(0);
			try {
				for await (const sample of file.sink.samples(start, start + BLOCK)) {
					const count = sample.numberOfFrames;
					const at = Math.round(sample.timestamp * file.rate) - index * file.frames;
					if (one.length < count) one = new Float32Array(count);
					const [from, to] = [Math.max(0, -at), Math.min(count, file.frames - at)];
					if (to > from) {
						sample.copyTo(one, { planeIndex: 0, format: "f32-planar" });
						block.left.set(one.subarray(from, to), at + from);
						if (sample.numberOfChannels > 1) sample.copyTo(one, { planeIndex: 1, format: "f32-planar" });
						block.right.set(one.subarray(from, to), at + from);
					}
					sample.close();
				}
			} catch (e) {
				this.#note(file.name, `This sound is damaged near ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, "0")}: it is silent there.`);
			}
		})();
		return block.ready;
	}
}

/** The order the effects of a clip run in: as `audioChain` says, the others in their usual place after them. */
function orderOf(settings) {
	const asked = String(settings.audioChain ?? "").split(",").map((name) => name.trim()).filter((name) => CHAIN.includes(name));
	return [...new Set([...asked, ...CHAIN])];
}

/** Whether a sound runs at another speed than its file anywhere between its points. */
function speeds(points) {
	for (let i = 3; i < points.length; i += 3) {
		const [time, media] = [points[i] - points[i - 3], points[i + 2] - points[i - 1]];
		if (time > 0 && Math.abs(media / time - 1) > 1e-3) return true;
	}
	return false;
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
