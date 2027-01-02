// The page of the sound checks: mixes made-up sounds as the player would and measures what came out.
// A sound is given as its points: [second of the timeline, gain, second of the file].

import { openSound } from "../../web/sources/pieces.js";
import { Mix } from "../../web/sources/sound.js";
import { address, limited, listOf, RATE } from "./readers.js";

const report = { ready: false };
window.check = report;

/** Where a sound's points say it is at a second: its gain and its place in the file, or nothing outside them. */
function along(points, t) {
	if (t < points[0][0] || t >= points[points.length - 1][0]) return null;
	let i = 1;
	while (i < points.length - 1 && points[i][0] <= t) i++;
	const [a, b] = [points[i - 1], points[i]];
	const share = (t - a[0]) / (b[0] - a[0]);
	return [a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
}

function measure(left, right, from, what, sounds) {
	const [a, b] = [Math.max(0, Math.round((what.from - from) * RATE)), Math.min(left.length, Math.round((what.to - from) * RATE))];
	if (what.kind === "tones") {
		// The furthest any sample is from the tones its points promise: each `amp` times a sine of `hz` in its file.
		let worst = 0;
		for (let i = a; i < b; i++) {
			const t = from + i / RATE;
			let want = 0;
			for (const s of sounds) {
				const now = s.amp ? along(s.points, t) : null;
				if (now) want += s.amp * now[0] * Math.sin(2 * Math.PI * (s.hz ?? 440) * now[1]);
			}
			worst = Math.max(worst, Math.abs(left[i] - want));
			if (!what.leftOnly) worst = Math.max(worst, Math.abs(right[i] - want));
		}
		return worst;
	}
	if (what.kind === "rms") {
		let sum = 0;
		for (let i = a; i < b; i++) sum += left[i] * left[i];
		return Math.sqrt(sum / Math.max(1, b - a));
	}
	if (what.kind === "holes") {
		// How far the level of any hundredth of a second is from that of all of it, in decibels: a tone that breaks off or jumps.
		const power = (from, to) => {
			let sum = 0;
			for (let i = from; i < to; i++) sum += left[i] * left[i];
			return sum / (to - from);
		};
		const [whole, size] = [power(a, b), RATE / 100];
		let worst = 0;
		for (let i = a; i + size <= b; i += size / 4) worst = Math.max(worst, Math.abs(10 * Math.log10(power(i, i + size) / whole)));
		return worst;
	}
	if (what.kind === "tone") {
		// How strong a tone of `hz` is in it: its level as the root of its power.
		let [re, im] = [0, 0];
		const data = what.right ? right : left;
		for (let i = a; i < b; i++) {
			const turn = (2 * Math.PI * what.hz * i) / RATE;
			re += data[i] * Math.cos(turn);
			im += data[i] * Math.sin(turn);
		}
		return (Math.SQRT2 * Math.hypot(re, im)) / (b - a);
	}
	if (what.kind === "peak") {
		let peak = 0;
		const data = what.right ? right : left;
		for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(data[i]));
		return peak;
	}
	if (what.kind === "steps") {
		let most = 0;
		for (let i = a + 1; i < b; i++) most = Math.max(most, Math.abs(left[i] - left[i - 1]));
		return most;
	}
	if (what.kind === "clicks") {
		// Where a sample is louder than `level` after 400 quiet ones.
		const out = [];
		let quiet = 400;
		for (let i = a; i < b; i++) {
			if (Math.abs(left[i]) > what.level) {
				if (quiet >= 400) out.push(i);
				quiet = 0;
			} else quiet++;
		}
		return out;
	}
	return null;
}

function mixOf(c, more = {}) {
	return new Mix({ address, sounds: listOf(c.sounds), rate: RATE, ...more });
}

async function offline(mix, from, to) {
	const left = new Float32Array(Math.round(to * RATE) - Math.round(from * RATE));
	const right = new Float32Array(left.length);
	let at = 0;
	let pieces = 0;
	for await (const piece of mix.render(from, to)) {
		left.set(piece.getChannelData(0), at);
		right.set(piece.getChannelData(1), at);
		at += piece.length;
		pieces++;
	}
	return { left, right, frames: at, pieces };
}

/** The mix without a loudspeaker, measured. */
report.offline = (c) =>
	limited(
		(async () => {
			const mix = mixOf(c);
			const began = performance.now();
			const { left, right, frames, pieces } = await offline(mix, c.from, c.to);
			const out = { frames, pieces, measures: c.measures.map((what) => measure(left, right, c.from, what, c.sounds)), notes: mix.notes.map((n) => n.problem), ms: Math.round(performance.now() - began) };
			mix.close();
			return out;
		})(),
		150,
	);

/** How far a stretch from the middle is from the same stretch of the whole mix, and the loudest sample of it. */
report.middle = (c) =>
	limited(
		(async () => {
			const whole = await offline(mixOf(c), 0, c.wholeTo ?? c.to);
			const part = await offline(mixOf(c), c.from, c.to);
			const skip = Math.round(c.from * RATE);
			let [worst, loudest] = [0, 0];
			for (let i = 0; i < part.left.length; i++) {
				worst = Math.max(worst, Math.abs(part.left[i] - whole.left[skip + i]), Math.abs(part.right[i] - whole.right[skip + i]));
				loudest = Math.max(loudest, Math.abs(part.left[i]));
			}
			return { worst, loudest, pieces: whole.pieces };
		})(),
	);

/** Plays for real and catches what goes to the loudspeaker: it is the mix an export would get, sample by sample. */
report.live = (c) =>
	limited(
		(async () => {
			const context = new AudioContext({ sampleRate: RATE });
			const [tap, blocks] = await tapOf(context);
			const list = listOf(c.sounds);
			let [mix, stale] = [null, 0];
			/** Asks for sound that is past already. */
			const sounds = (from, to) => {
				if (mix?.time > to / 120000 + 0.25) stale++;
				return list(from, to);
			};
			const slowly = (kind, name) => (c.slow?.[name] ? new Promise((done) => setTimeout(() => done(address(kind, name)), c.slow[name])) : address(kind, name));
			const [Decoder, Beside] = [window.AudioDecoder, window.Worker];
			let decoders = 0;
			window.AudioDecoder = class extends Decoder {
				constructor(how) {
					super(how);
					decoders++;
				}
			};
			const Floats = window.Float32Array;
			// No memory for a block of this many samples.
			if (c.noRoomFor)
				window.Float32Array = new Proxy(Floats, {
					construct(of, [size, ...rest]) {
						if (size === c.noRoomFor) throw RangeError("Array buffer allocation failed");
						return new of(size, ...rest);
					},
				});
			if (c.isAlone) window.Worker = class { constructor() { setTimeout(() => this.onerror(new Event("error", { cancelable: true })), 50); } postMessage() {} terminate() {} };
			mix = mixOf(c, { context, output: () => tap, sounds, address: slowly });
			const asked = performance.now();
			await mix.play(c.from);
			const waited = performance.now() - asked;
			const started = mix.started;
			// The page can do nothing else meanwhile, as when a slow computer draws: `[after milliseconds, for so many]`.
			if (c.stops) setTimeout(() => {
				for (const end = performance.now() + c.stops[1]; performance.now() < end; );
			}, c.stops[0]);
			const clock = [];
			const until = performance.now() + c.seconds * 1000;
			while (performance.now() < until) {
				clock.push([context.currentTime, mix.time]);
				await new Promise((done) => setTimeout(done, 50));
			}
			mix.stop();
			const late = mix.late;
			const inPage = decoders;
			[window.AudioDecoder, window.Worker, window.Float32Array] = [Decoder, Beside, Floats];
			await new Promise((done) => setTimeout(done, 200));
			// How loud the very last samples are: one that stops at once is heard as a click.
			const all = blocks.flatMap((block) => [...block.left]);
			while (all.length && all.at(-1) === 0) all.pop();
			const ends = Math.max(...all.slice(-5).map(Math.abs));
			const want = await offline(mixOf(c), c.from, c.from + c.seconds);
			// A caught sample is the sample of the mix that many frames after the start.
			const first = Math.round(started * RATE);
			let [worst, worstAt, compared, loudest] = [0, 0, 0, 0];
			// It comes within 5 ms when it does not begin with the film.
			const comes = c.from > 0 ? 0.005 * RATE : 0;
			let loudestComing = 0;
			for (const block of blocks)
				for (let i = 0; i < block.left.length; i++) {
					const at = block.frame + i - first;
					if (at >= 0 && at < comes) {
						const share = Math.abs(want.left[at]) < 1e-4 ? 0 : block.left[i] / want.left[at];
						loudestComing = Math.max(loudestComing, Math.abs(share - at / comes));
						continue;
					}
					if (at < 0 || at >= want.left.length - RATE * 0.3) continue;
					const apart = Math.max(Math.abs(block.left[i] - want.left[at]), Math.abs(block.right[i] - want.right[at]));
					if (apart > worst) [worst, worstAt] = [apart, c.from + at / RATE];
					loudest = Math.max(loudest, Math.abs(want.left[at]));
					compared++;
				}
			// The clock of the mix against the clock of the context.
			const drift = Math.max(...clock.filter(([, time]) => time !== null).map(([now, time]) => Math.abs(time - (c.from + Math.max(0, now - started - (context.outputLatency || 0))))));
			const out = { ends, coming: loudestComing, apart: stretches(blocks, first, [want.left], want.left.length - RATE * 0.3), holes: holes(blocks), renumbered: blocks.renumbered ?? 0, worst, worstAt, stale, waited, inPage, lead: mix.lead, phase: first % 128, compared, loudest, late, drift, ran: clock.length ? clock[clock.length - 1][1] - c.from : 0, notes: mix.notes.map((n) => n.problem) };
			mix.close();
			await context.close();
			return out;
		})(),
	);

/** Plays, changes the sounds to `then` after a moment, and answers the largest step from one sample to the next. */
report.turns = (c) =>
	limited(
		(async () => {
			const context = new AudioContext({ sampleRate: RATE });
			const [tap, blocks] = await tapOf(context);
			let now = listOf(c.sounds);
			const mix = new Mix({ address, sounds: (from, to) => now(from, to), context, output: () => tap });
			await mix.play(0.1);
			for (const then of c.then) {
				await new Promise((done) => setTimeout(done, 400));
				now = listOf(then);
				mix.changed();
			}
			await new Promise((done) => setTimeout(done, 700));
			mix.stop();
			await new Promise((done) => setTimeout(done, 100));
			const all = blocks.flatMap((block) => [...block.left]);
			let most = 0;
			for (let i = 1; i < all.length; i++) most = Math.max(most, Math.abs(all[i] - all[i - 1]));
			const levels = [];
			for (let i = 0; i + 2400 <= all.length; i += 2400) levels.push(Math.max(...all.slice(i, i + 2400)));
			mix.close();
			await context.close();
			return { most, levels };
		})(),
	);

/** Plays, stops, and plays on from `from` after a while, when the decoders are gone: the largest step from one sample to the next then. */
report.again = (c) =>
	limited(
		(async () => {
			const context = new AudioContext({ sampleRate: RATE });
			const [tap, blocks] = await tapOf(context);
			const mix = mixOf(c, { context, output: () => tap });
			await mix.play(0);
			await new Promise((done) => setTimeout(done, 1000));
			mix.stop();
			await new Promise((done) => setTimeout(done, c.waits));
			mix.rest();
			blocks.length = 0;
			await mix.play(c.from);
			await new Promise((done) => setTimeout(done, c.seconds * 1000));
			mix.stop();
			await new Promise((done) => setTimeout(done, 100));
			let [most, loudest, last] = [0, 0, null];
			for (const { left } of blocks) for (const x of left) {
				if (last !== null) most = Math.max(most, Math.abs(x - last));
				loudest = Math.max(loudest, Math.abs(x));
				last = x;
			}
			mix.close();
			await context.close();
			return { most, loudest };
		})(),
	);

/** A node that passes sound on and keeps every block of it, with the frame it began at. */
async function tapOf(context) {
	const code = `class Tap extends AudioWorkletProcessor { process(inputs) { const i = inputs[0]; if (i[0]) this.port.postMessage({ frame: currentFrame, left: i[0].slice(), right: (i[1] ?? i[0]).slice() }); return true; } } registerProcessor("tap", Tap);`;
	await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
	const tap = new AudioWorkletNode(context, "tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" });
	tap.connect(context.destination);
	const blocks = [];
	// Now and then the browser tells the node the frame of the block before once more, and skips one after it: the
	// sound goes on without a step, only the number is old. A block that says so stands behind the one before it.
	tap.port.onmessage = ({ data }) => {
		const before = blocks[blocks.length - 1];
		if (before && data.frame <= before.frame) {
			data.frame = before.frame + 128;
			blocks.renumbered = (blocks.renumbered ?? 0) + 1;
		}
		blocks.push(data);
	};
	return [tap, blocks];
}

/** Blocks that do not follow on the one before: `[frame, frames missing]`. */
const holes = (blocks) => blocks.flatMap((b, i) => (i && b.frame !== blocks[i - 1].frame + 128 ? [[b.frame, b.frame - blocks[i - 1].frame - 128]] : []));

/** Where the caught blocks are not `want`: `{ from, to, block, shift, rest }`, in samples from the start. */
function stretches(blocks, first, [want], length) {
	const got = new Float32Array(length);
	for (const block of blocks)
		for (let i = 0; i < block.left.length; i++) {
			const at = block.frame + i - first;
			if (at >= 0 && at < length) got[at] = block.left[i];
		}
	const out = [];
	for (let i = 0; i < length; i++) {
		if (Math.abs(got[i] - want[i]) < 1e-5) continue;
		const last = out[out.length - 1];
		if (last && i - last.to < 200) last.to = i;
		else out.push({ from: i, to: i });
	}
	for (const one of out) {
		let best = Infinity;
		for (let shift = -300; shift <= 300; shift++) {
			let worst = 0;
			for (let i = one.from; i <= one.to; i++) worst = Math.max(worst, Math.abs(got[i] - (want[i - shift] ?? 0)));
			if (worst < best - 1e-9) [best, one.shift] = [worst, shift];
		}
		let loud = 0;
		for (let i = one.from; i <= one.to; i++) loud = Math.max(loud, Math.abs(got[i]));
		one.rest = Number(best.toExponential(1));
		one.loud = Number(loud.toExponential(1));
		one.block = (first + one.from) % 128;
	}
	return out.slice(0, 8);
}

report.describe = async (kind, name) => {
	const mix = new Mix({ address });
	const out = await mix.describe(kind, name);
	mix.close();
	return out;
};

/** The sound of a file as it is read to be measured: where it is louder than `level`, how far it is from the tone of the files at most, and how high a tone of `hz` is on each side. */
report.pieces = async (name, { from = 0, to = Infinity, level = 0.5, hz = 0 } = {}) => {
	const sound = await openSound(address("media", name));
	const out = { rate: sound.rate, lengths: [], clicks: [], levels: [], off: 0, progress: 0 };
	let at = Math.round(from * sound.rate);
	let last = -Infinity;
	for await (const piece of sound.pieces(from, to, { progress: (share) => (out.progress = share) })) {
		const left = piece.getChannelData(0);
		out.lengths.push(left.length);
		for (let i = 0; i < left.length; i += sound.rate) out.levels.push(left.subarray(i, i + sound.rate).reduce((most, x) => Math.max(most, Math.abs(x)), 0));
		if (hz)
			out.tone = Array.from({ length: piece.numberOfChannels }, (_, side) => {
				let [re, im] = [0, 0];
				piece.getChannelData(side).forEach((x, i) => {
					re += x * Math.cos((2 * Math.PI * hz * i) / sound.rate);
					im += x * Math.sin((2 * Math.PI * hz * i) / sound.rate);
				});
				return (2 * Math.hypot(re, im)) / left.length;
			});
		for (let i = 0; i < left.length; i++) {
			const now = at + i;
			out.off = Math.max(out.off, Math.abs(left[i] - 0.125 * Math.sin((2 * Math.PI * 440 * now) / sound.rate)));
			if (Math.abs(left[i]) < level) continue;
			if (now - last > sound.rate / 10) out.clicks.push(now);
			last = now;
		}
		at += left.length;
	}
	out.faults = sound.faults;
	sound.close();
	return out;
};

report.ready = true;
