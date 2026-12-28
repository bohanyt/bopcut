// The page of the check: the effects as nodes, in a graph that is mixed at once and in one that plays.

import { change, drop, end, loudnessMeter, make, meter, ready, tail } from "../../web/sound/sound.js";
import { Meter } from "../../web/sound/meter.js";
import { Chain } from "../../web/sound/chain.js";

const RATE = 48000;

/** Something like a voice: words with gaps, low and high tones, a little hiss; the right side a bit softer. */
function voice(seconds) {
	const buffer = new AudioBuffer({ numberOfChannels: 2, length: seconds * RATE, sampleRate: RATE });
	const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
	let state = 5;
	for (let i = 0; i < left.length; i++) {
		state = Math.imul(state, 48271) % 2147483647;
		const word = i % 24000 < 15000 ? 1 : 0.01;
		left[i] = word * (0.3 * Math.sin(i / 42) + 0.1 * Math.sin(i / 4) + 0.05 * Math.sin(i * 0.9)) + (0.002 * state) / 2147483647;
		right[i] = 0.8 * left[i];
	}
	return buffer;
}

function play(context, node, buffer, when = 0) {
	const source = context.createBufferSource();
	source.buffer = buffer;
	source.connect(node);
	source.start(when);
	return source;
}

const apart = (a, b, from = 0, to = Math.min(a.length, b.length)) => {
	let most = 0;
	for (let i = from; i < to; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
	return most;
};
const loud = (data, from, to) => {
	let sum = 0;
	for (let i = Math.round(from * RATE); i < to * RATE; i++) sum += data[i] ** 2;
	return Math.sqrt(sum / ((to - from) * RATE));
};

/** Mixed at once, against the same effects on arrays. */
async function offline(settings, seconds = 3) {
	const context = new OfflineAudioContext(2, seconds * RATE, RATE);
	await ready(context);
	const sound = voice(seconds);
	const node = make(context, settings);
	node.connect(context.destination);
	play(context, node, sound);
	const began = performance.now();
	const out = await context.startRendering();
	const ms = performance.now() - began;
	const [left, right] = [Float64Array.from(sound.getChannelData(0)), Float64Array.from(sound.getChannelData(1))];
	new Chain(RATE, settings).run(left, right);
	return { apart: Math.max(apart(out.getChannelData(0), left), apart(out.getChannelData(1), right)), loud: loud(out.getChannelData(0), 0, seconds), ms: ms / seconds };
}

/** A clip of one second in a mix of four, which ends: what is heard after it. */
async function ends(settings) {
	const context = new OfflineAudioContext(2, 4 * RATE, RATE);
	await ready(context);
	const node = make(context, settings, { end: 1 });
	node.connect(context.destination);
	play(context, node, voice(1));
	const data = (await context.startRendering()).getChannelData(0);
	return { after: loud(data, 1.1, 1.2), last: loud(data, 1 + tail(settings) + 0.02, 4) };
}

/** Played for real, caught on its way to the loudspeaker, against the mix that is made at once. */
async function live(settings, seconds) {
	const context = new AudioContext({ sampleRate: RATE });
	await ready(context);
	const code = `registerProcessor("tap", class extends AudioWorkletProcessor { process([input]) { if (input[0]) this.port.postMessage([currentFrame, input[0].slice()]); return true; } });`;
	await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
	const tap = new AudioWorkletNode(context, "tap");
	const caught = [];
	tap.port.onmessage = ({ data }) => caught.push(data);
	tap.connect(context.destination);
	await context.resume();
	const node = make(context, settings);
	node.connect(tap);
	const read = [];
	meter(node, (now) => read.push(now));
	const heardLoud = [];
	const ear = loudnessMeter(context, (now) => heardLoud.push(now));
	node.connect(ear);
	const sound = voice(seconds);
	const start = Math.ceil((context.currentTime + 0.2) * RATE);
	play(context, node, sound, start / RATE);
	await new Promise((done) => setTimeout(done, (seconds + 0.4) * 1000));
	const mix = new OfflineAudioContext(2, seconds * RATE, RATE);
	await ready(mix);
	const other = make(mix, settings);
	other.connect(mix.destination);
	play(mix, other, sound);
	const want = (await mix.startRendering()).getChannelData(0);
	let [worst, compared] = [0, 0];
	for (const [frame, data] of caught)
		for (let i = 0; i < data.length; i++) {
			const at = frame + i - start;
			if (at < 0 || at >= want.length) continue;
			worst = Math.max(worst, Math.abs(data[i] - want[at]));
			compared++;
		}
	// Then the settings change while a tone plays, and the clip ends.
	caught.length = 0;
	const tone = context.createOscillator();
	tone.frequency.value = 110;
	tone.connect(node);
	tone.start();
	await new Promise((done) => setTimeout(done, 200));
	change(node, { audioEffect: "muffled", audioEffectAmount: 100 });
	await new Promise((done) => setTimeout(done, 200));
	const heard = Math.max(...caught.at(-1)[1].map(Math.abs));
	end(node, context.currentTime);
	await new Promise((done) => setTimeout(done, 200));
	const silent = Math.max(...caught.at(-1)[1].map(Math.abs));
	const meters = read.find((now) => now.comp?.down < -1) ?? null;
	drop(node);
	drop(ear);
	await context.close();
	const mostLoud = Math.max(...heardLoud.map(({ lufs }) => lufs ?? -100));
	return { worst, compared, heard, silent, meters, loudness: [mostLoud, heardLoud.at(-1)?.peak ?? null, heardLoud[0]?.lufs ?? null] };
}

/** The meter on the page, with a tone of -20 dB on the left side only, and what it shows at each moment. */
async function metered() {
	const context = new AudioContext({ sampleRate: RATE });
	await context.resume();
	const mix = new GainNode(context, { gain: 0.1 });
	const one = new Meter(document.body);
	const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));
	await one.listen(context, mix);
	const tone = new OscillatorNode(context, { frequency: 1000 });
	const left = new ChannelMergerNode(context, { numberOfInputs: 2 });
	tone.connect(left, 0, 0).connect(mix);
	tone.start();
	await wait(0.5);
	const before = one.shown;
	one.play();
	await wait(1.6);
	const during = one.shown;
	const text = one.element.innerText.replace(/\s+/g, " ");
	one.stop();
	const after = one.shown;
	one.play();
	const again = one.shown;
	one.deaf();
	await context.close();
	return { before, during, after, again, text };
}

window.check = { offline, ends, live, metered, ready: true };
