// The page of the sound checks: mixes made-up sounds as the player would and measures what came out.
// A sound is given as its points: [second of the timeline, gain, second of the file].

import { Mix } from "../../web/sources/sound.js";

const report = { ready: false };
window.check = report;

const TICKS = 120000;
const RATE = 48000;
const address = (kind, name) => `/scratch/media/${name}`;
const limited = (work, seconds = 90) => Promise.race([work, new Promise((_, fail) => setTimeout(() => fail(Error(`no answer after ${seconds} s`)), seconds * 1000))]);

/** The list the reader would answer for a stretch, from plain descriptions. */
const listOf = (sounds) => (from, to) =>
	sounds
		.filter((s) => s.points[0][0] * TICKS < to && s.points[s.points.length - 1][0] * TICKS > from)
		.map((s) => ({
			clip: s.clip,
			source: s.library ? "library" : "media",
			name: s.name,
			keepsPitch: !!s.keepsPitch,
			within: s.within ?? [],
			settings: { all: () => ({ ...(s.settings ?? {}) }) },
			buses: (s.buses ?? []).map((bus) => ({ track: bus.track, within: [], settings: { all: () => ({ ...bus.settings }) } })),
			points: { count: s.points.length, time: (i) => s.points[i][0] * TICKS, gain: (i) => s.points[i][1], media: (i) => s.points[i][2] * TICKS },
		}));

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
	const mix = new Mix({ address, sounds: listOf(c.sounds), rate: RATE, ...more });
	// A stand-in for an effect that comes later: it halves the level, so it can be seen that it has its place.
	if (c.halving) mix.effects.set(c.halving, (context) => {
		const node = context.createGain();
		node.gain.value = 0.5;
		return { input: node, output: node };
	});
	return mix;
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

/** Plays for real and catches what goes to the loudspeaker: it is the mix an export would get, sample by sample. */
report.live = (c) =>
	limited(
		(async () => {
			const context = new AudioContext({ sampleRate: RATE });
			const [tap, blocks] = await tapOf(context);
			const mix = mixOf(c, { context, output: () => tap });
			await mix.play(c.from);
			const started = mix.started;
			const clock = [];
			const until = performance.now() + c.seconds * 1000;
			while (performance.now() < until) {
				clock.push([context.currentTime, mix.time]);
				await new Promise((done) => setTimeout(done, 50));
			}
			mix.stop();
			const late = mix.late;
			const want = await offline(mixOf(c), c.from, c.from + c.seconds);
			// A caught sample is the sample of the mix that many frames after the start.
			const first = Math.round(started * RATE);
			let [worst, worstAt, compared, loudest] = [0, 0, 0, 0];
			for (const block of blocks)
				for (let i = 0; i < block.left.length; i++) {
					const at = block.frame + i - first;
					if (at < 0 || at >= want.left.length - RATE * 0.3) continue;
					const apart = Math.max(Math.abs(block.left[i] - want.left[at]), Math.abs(block.right[i] - want.right[at]));
					if (apart > worst) [worst, worstAt] = [apart, c.from + at / RATE];
					loudest = Math.max(loudest, Math.abs(want.left[at]));
					compared++;
				}
			// The clock of the mix against the clock of the context.
			const drift = Math.max(...clock.filter(([, time]) => time !== null).map(([now, time]) => Math.abs(time - (c.from + Math.max(0, now - started - (context.outputLatency || 0))))));
			const out = { apart: stretches(blocks, first, [want.left], want.left.length - RATE * 0.3), holes: holes(blocks), worst, worstAt, lead: mix.lead, phase: first % 128, compared, loudest, late, drift, ran: clock.length ? clock[clock.length - 1][1] - c.from : 0, notes: mix.notes.map((n) => n.problem) };
			mix.close();
			await context.close();
			return out;
		})(),
	);

/**
 * Pieces of one tone, one behind the other, given to the browser with nothing of `web/sources` in between: what
 * it makes of the edges. Answers the stretches that are not the tone, and by how many samples they are moved.
 * `piece` samples each, the first starts `phase` samples into a block; `feed` hands them over while it plays.
 */
report.bare = ({ piece, phase, count, feed, withOffset, graph }) =>
	limited(
		(async () => {
			const context = new AudioContext({ sampleRate: RATE });
			const [tap, blocks] = await tapOf(context);
			const wave = (i) => Math.fround(0.0625 * Math.sin((2 * Math.PI * 440 * i) / RATE));
			await context.resume();
			const base = (Math.ceil((context.currentTime + 0.1) * (RATE / 128)) * 128 + phase) / RATE;
			const strip = graph ? context.createGain() : tap;
			if (graph) strip.connect(tap);
			const give = (n) => {
				const buffer = context.createBuffer(2, piece, RATE);
				const data = Float32Array.from({ length: piece }, (_, i) => wave(n * piece + i));
				buffer.copyToChannel(data, 0);
				buffer.copyToChannel(data, 1);
				const node = context.createBufferSource();
				node.buffer = buffer;
				node.connect(strip);
				if (withOffset) node.start(base + (n * piece) / RATE, 0);
				else node.start(base + (n * piece) / RATE);
			};
			for (let n = 0; n < count; n++) {
				if (feed) while (context.currentTime < base + (n * piece) / RATE - 0.8) await new Promise((done) => setTimeout(done, 20));
				give(n);
			}
			while (context.currentTime < base + (count * piece) / RATE + 0.1) await new Promise((done) => setTimeout(done, 30));
			const first = Math.round(base * RATE);
			const total = count * piece;
			const want = Float32Array.from({ length: total }, (_, i) => wave(i));
			const out = { apart: stretches(blocks, first, [want], total), blocks: blocks.length, holes: holes(blocks) };
			await context.close();
			return out;
		})(),
	);

/** A node that passes sound on and keeps every block of it, with the frame it began at. */
async function tapOf(context) {
	const code = `class Tap extends AudioWorkletProcessor { process(inputs) { const i = inputs[0]; if (i[0]) this.port.postMessage({ frame: currentFrame, left: i[0].slice(), right: (i[1] ?? i[0]).slice() }); return true; } } registerProcessor("tap", Tap);`;
	await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
	const tap = new AudioWorkletNode(context, "tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" });
	tap.connect(context.destination);
	const blocks = [];
	tap.port.onmessage = (e) => blocks.push(e.data);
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

report.ready = true;
