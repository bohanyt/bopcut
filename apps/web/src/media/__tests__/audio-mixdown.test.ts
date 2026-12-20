import { afterEach, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer } from "mediabunny";
import { TestAudioBuffer } from "./audio-buffer";
import { collectAudioClips } from "@/media/audio";
import { mixTimelineAudio } from "@/media/audio-mixdown";
import { designAudioEffect } from "@/media/audio-effects";
import { openAudioInput, decodeAudioWindow, sliceAudioWindow } from "@/media/audio-window";
import * as audioWindow from "@/media/audio-window";
import { createBlockMastering } from "@/media/audio-mastering";
import { createStereoSampler } from "@/media/audio-resample";
import { createPitchReader } from "@/retime/audio-stretch";
import { speedCurve } from "@/retime/curve";
import { buildAudioGainAutomation } from "@/timeline/audio-state";
import { buildCompoundFromElements } from "@/timeline/compound";
import { findCompound, getHost, scene, t } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, UploadAudioElement } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { splitElementAt } from "@/timeline/split";
import { subMediaTime, TICKS_PER_SECOND } from "@/wasm";

const sampleRate = 8_000;
const second = (samples: number) => samples / sampleRate;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const cleanup: Array<() => void> = [];

function installBuffer() {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	cleanup.push(() => {
		if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
		else Reflect.deleteProperty(globalThis, "AudioBuffer");
	});
}

afterEach(() => {
	for (const restore of cleanup.splice(0).reverse()) restore();
});

function stubPackets(packets: (start: number, end: number) => AsyncGenerator<WrappedAudioBuffer, void, unknown>) {
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(
		(start = 0, end = Infinity) => packets(start, end),
	);
	cleanup.push(() => getTrack.mockRestore(), () => buffers.mockRestore());
	return buffers;
}

function packet(timestamp: number, length: number, channel: number, numberOfChannels = 1): WrappedAudioBuffer {
	const buffer = new AudioBuffer({ numberOfChannels, length, sampleRate });
	buffer.getChannelData(channel).fill(0.5);
	return { buffer, timestamp, duration: buffer.duration };
}

function clip(id: string, start: number, trim: number, duration: number): UploadAudioElement {
	return {
		id, name: id, type: "audio", sourceType: "upload", mediaId: asset.id,
		startTime: t(start), trimStart: t(trim), duration: t(duration), trimEnd: t(0), params: { volume: 0 },
	};
}

/** Distinct long recordings, each its own file. */
function recordings(count: number): MediaAsset[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `recording-${index}`, name: `Recording ${index}`, type: "audio", file: new File([`audio ${index}`], `${index}.mp3`),
	}));
}

function timeline(...elements: UploadAudioElement[]): SceneTracks {
	return {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [],
		audio: [{ id: "audio", type: "audio", name: "Audio", muted: false, elements }],
	};
}

test.each([false, true])("compound trim keeps the child's audio fades with nesting %s", async (nested) => {
	installBuffer();
	stubPackets(async function* () { yield packet(0, 4 * sampleRate, 0); });
	const child = { ...clip("child", 0, 0, 4), params: { volume: 0, fadeIn: 1, fadeOut: 1 } };
	let group = buildCompoundFromElements({
		scenes: [scene("main", timeline(child))],
		hostSceneId: "main",
		elements: [{ trackId: "audio", elementId: child.id }],
	});
	if (nested) {
		Object.assign(findCompound(group.scenes), { trimStart: t(0.25), duration: t(3.5), trimEnd: t(0.25) });
		group = buildCompoundFromElements({ scenes: group.scenes, hostSceneId: "main", elements: [group.compound] });
	}
	const start = nested ? 0.25 : 2;
	const duration = nested ? 3 : 1;
	const compound = findCompound(group.scenes);
	const trimEnd = subMediaTime({ a: compound.duration, b: t(start + duration) });
	Object.assign(compound, { trimStart: t(start), duration: t(duration), trimEnd });
	const { scenes } = group;
	const tracks = getHost(scenes).tracks;
	const [block] = await Array.fromAsync(mixTimelineAudio({
		tracks, scenes, mediaAssets: [asset], duration: t(duration), sampleRate,
	}));
	const samples = block.getChannelData(0);
	expect(samples[0]).toBeCloseTo(nested ? 0.25 : 0.5, 5);
	expect(samples[Math.floor(samples.length / 2)]).toBeCloseTo(0.5, 5);
	expect(samples.at(-1)).toBeCloseTo(nested ? 0.25 + 0.5 / sampleRate : 0.5, 5);

	const [playbackClip] = await collectAudioClips({ tracks, scenes, mediaAssets: [asset] });
	const points = buildAudioGainAutomation({
		element: playbackClip.timelineElement,
		fromLocalTime: 0,
		toLocalTime: duration,
		stepSeconds: 4,
	});
	expect(points.map(({ localTime, gain }) => [localTime, gain])).toEqual(nested
		? [[0, 0.5], [0.5, 1], [2.5, 1], [3, 0.5]]
		: [[0, 1], [1, 1]]);
});

test("overlapping cuts share one late decode window and muted clips do not request samples", async () => {
	installBuffer();
	const buffers = stubPackets(async function* () { yield packet(7200, 4 * sampleRate, 0); });
	const muted = { ...clip("muted", 0, 7, 1), params: { muted: true } };
	const tracks = timeline(clip("a", 0, 7200, 2), clip("b", 2, 7201, 2), clip("c", 5, 7201, 1), muted);
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: [asset], duration: t(6), sampleRate }));
	expect(buffers).toHaveBeenCalledTimes(1);
	const [start, end] = buffers.mock.calls[0];
	expect(start).toBeCloseTo(7200, 2);
	expect(end).toBeCloseTo(7203, 2);
	expect(blocks.map((block) => block.length)).toEqual([5 * sampleRate, sampleRate]);
	expect(blocks[0].getChannelData(0)[0]).toBeCloseTo(0.5);
	expect(blocks[0].getChannelData(0)[4 * sampleRate]).toBe(0);
	expect(blocks[1].getChannelData(0)[0]).toBeCloseTo(0.5);
});

test.each([1 / 24, 1001 / 30_000])("touching clips at a fractional-sample cut (%f s) add into no sample twice", async (cut) => {
	installBuffer();
	stubPackets(async function* () { yield packet(0, sampleRate, 0); });
	// At 8 kHz neither cut is a whole number of samples (333.3 and 266.9).
	const tracks = timeline(clip("a", 0, 0, cut), clip("b", cut, cut, cut));
	const [block] = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: [asset], duration: t(2 * cut), sampleRate }));
	const samples = Array.from(block.getChannelData(0));
	expect(Math.max(...samples)).toBeCloseTo(0.5, 5);
	expect(Math.min(...samples)).toBeCloseTo(0.5, 5);
});

test("a late range mixes only that interval and preserves leading silence inside it", async () => {
	installBuffer();
	const buffers = stubPackets(async function* () { yield packet(10, sampleRate, 0); });
	const tracks = timeline(clip("earlier", 0, 0, 5), clip("in-range", 101, 10, 1));
	const [block] = await Array.fromAsync(mixTimelineAudio({
		tracks, mediaAssets: [asset], rangeStart: t(100.5), duration: t(101.5), sampleRate,
	}));
	expect(buffers).toHaveBeenCalledTimes(1);
	expect(buffers.mock.calls[0][0]).toBeCloseTo(10, 2);
	expect(block.length).toBe(sampleRate);
	expect(block.getChannelData(0)[0]).toBe(0);
	expect(block.getChannelData(0)[sampleRate / 2]).toBeCloseTo(0.5);
});

test("a two-hour, loud timeline starts with bounded PCM and does not open a live audio context", async () => {
	installBuffer();
	stubPackets(async function* (start) { yield packet(Math.round(start), sampleRate, 0); });
	const tracks = timeline(...Array.from({ length: 3 }, (_, index) => clip(String(index), 0, 0, 7200)));
	const stream = mixTimelineAudio({ tracks, mediaAssets: [asset], duration: t(7200), sampleRate });
	try {
		const first = await stream.next();
		expect(first.done).toBe(false);
		if (first.done) throw new Error("Expected audio");
		expect(first.value.length).toBe(5 * sampleRate);
		expect(first.value.getChannelData(0)[0]).toBeCloseTo(0.98);
	} finally {
		await stream.return();
	}
});

test("more overlapping sources than kept inputs open each source once, not once per block", async () => {
	installBuffer();
	stubPackets(async function* (start) { yield packet(Math.round(start), sampleRate, 0); });
	const opens = spyOn(audioWindow, "openAudioInput");
	cleanup.push(() => opens.mockRestore());
	// Six long recordings play together for a minute: twelve blocks that each mix all six.
	const sources = recordings(6);
	const tracks = timeline(...sources.map((source) => ({ ...clip(source.id, 0, 0, 60), mediaId: source.id })));
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: sources, duration: t(60), sampleRate }));
	expect(blocks).toHaveLength(12);
	expect(opens).toHaveBeenCalledTimes(6);
});

test("inputs of sources that stopped playing close down to the kept number", async () => {
	installBuffer();
	stubPackets(async function* (start) { yield packet(Math.round(start), sampleRate, 0); });
	const dispose = spyOn(Input.prototype, "dispose");
	cleanup.push(() => dispose.mockRestore());
	// Six recordings play for 10 s, then the first goes on alone.
	const sources = recordings(6);
	const tracks = timeline(...sources.map((source, index) => ({ ...clip(source.id, 0, 0, index ? 10 : 30), mediaId: source.id })));
	const stream = mixTimelineAudio({ tracks, mediaAssets: sources, duration: t(30), sampleRate });
	try {
		await stream.next();
		await stream.next();
		expect(dispose).toHaveBeenCalledTimes(0);
		await stream.next();
		expect(dispose).toHaveBeenCalledTimes(2);
	} finally {
		await stream.return();
	}
});

test("timestamps in a trim keep leading silence and packet gaps and discard negative preroll", async () => {
	installBuffer();
	stubPackets(async function* () {
		yield packet(-second(4), 3, 0);
		yield packet(second(2), 2, 0);
		yield packet(second(6), 2, 0);
	});
	const input = openAudioInput(asset.file);
	try {
		const window = await decodeAudioWindow({ input, start: second(1), end: second(8) });
		expect(window?.start).toBe(second(1));
		expect(Array.from(window!.buffer.getChannelData(0))).toEqual([0, 0.5, 0.5, 0, 0, 0.5, 0.5]);
	} finally {
		input.dispose();
	}
});

test("uploaded WAV audio uses the window decoder without Web Audio decoding", async () => {
	installBuffer();
	const wav = new ArrayBuffer(44 + 2 * sampleRate);
	const header = new DataView(wav);
	for (const [offset, fourCC] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]] as const) {
		for (let i = 0; i < fourCC.length; i++) header.setUint8(offset + i, fourCC.charCodeAt(i));
	}
	header.setUint32(4, wav.byteLength - 8, true);
	header.setUint32(16, 16, true);
	header.setUint16(20, 1, true);
	header.setUint16(22, 1, true);
	header.setUint32(24, sampleRate, true);
	header.setUint32(28, 2 * sampleRate, true);
	header.setUint16(32, 2, true);
	header.setUint16(34, 16, true);
	header.setUint32(40, wav.byteLength - 44, true);
	for (let i = sampleRate / 2; i < sampleRate; i++) header.setInt16(44 + 2 * i, 8192, true);

	const tracks = timeline(clip("wave", 0, 0.75, 0.01));
	const [block] = await Array.fromAsync(mixTimelineAudio({
		tracks, mediaAssets: [{ ...asset, file: new File([wav], "source.wav") }],
		duration: t(0.01), sampleRate,
	}));
	expect(block.length).toBe(80);
	expect(block.getChannelData(0)[0]).toBeCloseTo(0.25);
	expect(block.getChannelData(1)[79]).toBeCloseTo(0.25);
});

test("mixdown puts center-only 5.1 dialogue in both stereo channels and ignores LFE", async () => {
	installBuffer();
	stubPackets(async function* () {
		yield packet(0, 4, 2, 6);
		yield packet(second(4), 4, 3, 6);
	});
	const tracks = timeline(clip("dialogue", 0, 0, second(8)));
	const [block] = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: [asset], duration: t(second(8)), sampleRate }));
	for (let side = 0; side < 2; side++) {
		expect(block.getChannelData(side)[0]).toBeCloseTo(0.5 * Math.SQRT1_2);
		expect(block.getChannelData(side)[4]).toBe(0);
	}
});

test("48 kHz export resampling excludes the first sample past a fractional trim end", async () => {
	installBuffer();
	const nativeRate = 48_000;
	const end = 480.5 / nativeRate;
	const trim = 0.25 / nativeRate;
	const buffer = new AudioBuffer({ length: 1000, sampleRate: nativeRate });
	buffer.getChannelData(0)[481] = 1;
	const tracks = timeline();
	tracks.audio[0].elements.push({
		...clip("fractional", 0, trim, end - trim), sourceType: "library", sourceUrl: "/library/fractional.wav", buffer,
	});
	const [block] = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: [], duration: t(end), sampleRate: 44_100 }));
	const peak = Math.max(...block.getChannelData(0).map(Math.abs));
	expect(peak).toBe(0);
});

test("96 kHz sources reject ultrasonic aliases across mix block boundaries", async () => {
	installBuffer();
	const nativeRate = 96_000;
	const outputRate = 44_100;
	const buffer = new AudioBuffer({ length: 11 * nativeRate, sampleRate: nativeRate });
	const source = buffer.getChannelData(0);
	for (let frame = 0; frame < source.length; frame++) {
		const time = frame / nativeRate;
		source[frame] = 0.25 * Math.sin(2 * Math.PI * 1_000 * time) + 0.4 * Math.sin(2 * Math.PI * 44_000 * time);
	}
	const tracks = timeline();
	tracks.audio[0].elements.push({
		...clip("library", 0, 0, 26), sourceType: "library", sourceUrl: "/library/high-rate.wav", buffer,
	});

	const blocks = mixTimelineAudio({ tracks, mediaAssets: [], duration: t(26), sampleRate: outputRate });
	try {
		for (let block = 0; block < 2; block++) {
			const result = await blocks.next();
			if (result.done) throw new Error("Expected an audio block");
			const samples = result.value.getChannelData(0);
			let peakError = 0;
			for (let frame = block ? 0 : 128; frame < samples.length; frame++) {
				const time = block * 5 + frame / outputRate;
				const expected = 0.25 * Math.sin(2 * Math.PI * 1_000 * time);
				peakError = Math.max(peakError, Math.abs(samples[frame] - expected));
			}
			expect(peakError).toBeLessThan(0.002);
		}
	} finally {
		await blocks.return();
	}
});

test("abort disposes an active reader without waiting for a pending packet", async () => {
	installBuffer();
	const requested = Promise.withResolvers<void>();
	const pending = Promise.withResolvers<void>();
	stubPackets(async function* () {
		requested.resolve();
		await pending.promise;
	});
	const dispose = spyOn(Input.prototype, "dispose");
	cleanup.push(() => dispose.mockRestore());
	const controller = new AbortController();
	const tracks = timeline(clip("audio", 0, 10, 1), clip("next", 6, 20, 1));
	const stream = mixTimelineAudio({ tracks, mediaAssets: [asset], duration: t(9), sampleRate, signal: controller.signal });
	const first = stream.next();
	try {
		await requested.promise;
		controller.abort();
		await expect(first).rejects.toMatchObject({ name: "AbortError" });
		expect(dispose).toHaveBeenCalled();
	} finally {
		pending.resolve();
		await stream.return();
	}
});

test("mixing yields even with ready PCM, allowing a queued cancel to stop before export", async () => {
	installBuffer();
	const buffer = new AudioBuffer({ length: sampleRate * 5, sampleRate });
	const tracks = timeline();
	tracks.audio[0].elements.push({
		...clip("library", 0, 0, 5), sourceType: "library", sourceUrl: "/library/audio.wav", buffer,
	});
	const controller = new AbortController();
	const { port1, port2 } = new MessageChannel();
	port1.onmessage = () => controller.abort();
	port2.postMessage(null);
	const stream = mixTimelineAudio({ tracks, mediaAssets: [], duration: t(5), sampleRate, signal: controller.signal });
	try {
		await expect(stream.next()).rejects.toMatchObject({ name: "AbortError" });
	} finally {
		port1.close();
		port2.close();
		await stream.return();
	}
});

test("mastering carries its release between blocks", async () => {
	installBuffer();
	const limit = createBlockMastering(sampleRate);
	const first = new AudioBuffer({ numberOfChannels: 2, length: 1, sampleRate });
	const second = new AudioBuffer({ numberOfChannels: 2, length: 2, sampleRate });
	first.getChannelData(0)[0] = 2;
	second.getChannelData(1).fill(0.5);
	await limit.process(first);
	await limit.process(second);
	expect(first.getChannelData(0)[0]).toBeCloseTo(0.98);
	expect(second.getChannelData(1)[0]).toBeCloseTo(0.245, 2);
	expect(second.getChannelData(1)[1]).toBeGreaterThan(second.getChannelData(1)[0]);
});

test("pitch processing keeps the same samples across block boundaries and reads only short windows", async () => {
	installBuffer();
	const source = new AudioBuffer({ length: 2 * sampleRate, sampleRate, numberOfChannels: 6 });
	const center = source.getChannelData(2);
	for (let i = 0; i < center.length; i++) center[i] = 0.5 * Math.sin(i * 2 * Math.PI * 300 / sampleRate);
	const readWindow = async (start: number, end: number) => {
		expect(end - start).toBeLessThan(1.01);
		return sliceAudioWindow(source, start, end);
	};
	const options = { readWindow, sourceStart: 0, sourceEnd: 2, speed: speedCurve({ retime: { rate: 1.5 }, trimStart: 0 }), sampleRate };
	const split = createPitchReader(options);
	const before = await split(4999);
	const after = await split(3001);
	const whole = await createPitchReader(options)(8000);
	expect(Array.from(whole.getChannelData(0))).toEqual([
		...before.getChannelData(0), ...after.getChannelData(0),
	]);
	expect(whole.getChannelData(0).some((sample) => Math.abs(sample) > 0.1)).toBe(true);
	expect(whole.getChannelData(1)).toEqual(whole.getChannelData(0));
});

const resampleCases = [
	{ nativeRate: 48_000, targetRate: 44_100 },
	{ nativeRate: 44_100, targetRate: 48_000 },
	{ nativeRate: 48_000, targetRate: 48_000 },
];
test.each(resampleCases.flatMap((rates) =>
	(["leading", "trailing"] as const).map((edge) => ({ ...rates, edge })),
))("resampling keeps a flat signal at the $edge cut ($nativeRate to $targetRate Hz)", ({ nativeRate, targetRate, edge }) => {
	installBuffer();
	const buffer = new AudioBuffer({ length: 256, sampleRate: nativeRate, numberOfChannels: 2 });
	const start = 64;
	const end = 192;
	const left = buffer.getChannelData(0);
	const right = buffer.getChannelData(1);
	left.fill(-1);
	right.fill(1);
	left.fill(0.5, start, end);
	right.fill(-0.25, start, end);
	const step = nativeRate / targetRate;
	const sample = createStereoSampler(buffer, step, { start, end });
	const stereo = new Float64Array(2);
	for (let offset = 0.25; offset < 20; offset += step) {
		sample(edge === "leading" ? start - 1 + offset : end - offset, stereo);
		expect(stereo[0]).toBeCloseTo(0.5, 6);
		expect(stereo[1]).toBeCloseTo(-0.25, 6);
	}
});

test.each(resampleCases)("resampling distinguishes cuts from window boundaries ($nativeRate to $targetRate Hz)", ({ nativeRate, targetRate }) => {
	installBuffer();
	const buffer = new AudioBuffer({ length: 64, sampleRate: nativeRate, numberOfChannels: 2 });
	buffer.getChannelData(0).fill(0.5);
	buffer.getChannelData(1).fill(-0.25);
	const step = nativeRate / targetRate;
	const stereo = new Float64Array(2);
	const unbounded = createStereoSampler(buffer, step);
	const insideTrim = createStereoSampler(buffer, step, { start: -64, end: 128 });
	for (const position of [-0.25, 63.75]) {
		unbounded(position, stereo);
		const expected = stereo.slice();
		insideTrim(position, stereo);
		expect(stereo).toEqual(expected);
	}

	createStereoSampler(buffer, step, { start: 12, end: 13 })(11.75, stereo);
	expect(stereo[0]).toBeCloseTo(0.5, 6);
	expect(stereo[1]).toBeCloseTo(-0.25, 6);
	createStereoSampler(buffer, step, { start: 12, end: 12 })(11.75, stereo);
	expect([...stereo]).toEqual([0, 0]);
});

test.each([44_100, 48_000])("pitch retiming ignores loud samples outside a fractional trim at %d Hz", async (targetRate) => {
	installBuffer();
	const nativeRate = targetRate === 44_100 ? 48_000 : 44_100;
	const source = new AudioBuffer({ length: 2 * nativeRate, sampleRate: nativeRate });
	const start = 0.25 + 0.25 / nativeRate;
	const end = start + 0.5;
	const data = source.getChannelData(0);
	data.fill(1, 0, Math.ceil(start * nativeRate));
	data.fill(-1, Math.ceil(end * nativeRate));
	const read = createPitchReader({
		readWindow: async (from, to) => sliceAudioWindow(source, from, to),
		sourceStart: start, sourceEnd: end, speed: speedCurve({ retime: { rate: 2 }, trimStart: 0 }), sampleRate: targetRate,
	});
	const result = await read(targetRate / 4);
	expect(result.getChannelData(0).every((sample) => sample === 0)).toBe(true);
	expect(result.getChannelData(1)).toEqual(result.getChannelData(0));
});

test("a recording's chosen audio track is the one played and mixed, under its own key", async () => {
	installBuffer();
	const chosen = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(chosen, "sampleRate", { value: sampleRate });
	const opened: unknown[] = [];
	const buffers = stubPackets(async function* () { yield packet(0, 2 * sampleRate, 0); });
	buffers.mockImplementation(function (this: unknown) {
		opened.push((this as { _audioSampleSink: { _track: unknown } })._audioSampleSink._track);
		return (async function* () { yield packet(0, 2 * sampleRate, 0); })();
	});
	const all = spyOn(Input.prototype, "getAudioTracks").mockResolvedValue([Object.create(InputAudioTrack.prototype), chosen]);
	cleanup.push(() => all.mockRestore());
	const recording: MediaAsset = { ...asset, audioTrack: 1, audioTracks: 2 };
	const tracks = timeline(clip("a", 0, 0, 1));
	const [playback] = await collectAudioClips({ tracks, mediaAssets: [recording] });
	expect(playback).toMatchObject({ sourceKey: "source#audio1", audioTrack: 1 });
	const [block] = await Array.fromAsync(mixTimelineAudio({ tracks, mediaAssets: [recording], duration: t(1), sampleRate }));
	expect(block.getChannelData(0)[100]).toBeCloseTo(0.5, 5);
	expect(opened).toEqual([chosen]);
	const [first] = await collectAudioClips({ tracks, mediaAssets: [asset] });
	expect(first.sourceKey).toBe("source");
	expect(first).not.toHaveProperty("audioTrack");
});

test("a clip's echo carries across mix blocks and ends with the clip", async () => {
	installBuffer();
	stubPackets(async function* () { yield packet(0, 8 * sampleRate, 0); });
	const echoed = { ...clip("echo", 0, 0, 6), params: { volume: 0, audioEffect: "echo", audioEffectAmount: 0 } };
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks: timeline(echoed), mediaAssets: [asset], duration: t(7), sampleRate }));
	const samples = blocks.flatMap((block) => Array.from(block.getChannelData(0)));
	// Amount 0: a quarter of the sound again after 0.22 s, each repeat a fifth of the last.
	const delay = Math.round(0.22 * sampleRate);
	expect(samples[delay - 1]).toBeCloseTo(0.5, 6);
	expect(samples[delay]).toBeCloseTo(0.5 + 0.25 * 0.5, 6);
	expect(samples[2 * delay]).toBeCloseTo(0.5 + 0.25 * (0.5 + 0.2 * 0.5), 6);
	// The first sample of the second 5 s block still holds the echo built up in the first: every repeat.
	const { repeats } = designAudioEffect({ type: "echo", amount: 0, sampleRate }).echo!;
	const settled = 0.5 + 0.25 * 0.5 * Array.from({ length: repeats }, (_, k) => 0.2 ** k).reduce((a, b) => a + b);
	expect(samples[5 * sampleRate]).toBeCloseTo(settled, 6);
	// No tail past the clip's end.
	expect(samples[6 * sampleRate + 10]).toBe(0);
});

test("a clip's reverb rings on past its end and into the next block, and asks for no more of its file", async () => {
	installBuffer();
	const asked: number[] = [];
	stubPackets(async function* (start, end) {
		asked.push(end);
		yield packet(0, 8 * sampleRate, 0);
	});
	const room = { volume: 0, revOn: true, revDecay: 2, revMix: 50 };
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks: timeline({ ...clip("room", 0, 0, 4.5), params: room }), mediaAssets: [asset], duration: t(8), sampleRate }));
	const samples = blocks.flatMap((block) => Array.from(block.getChannelData(0)));
	const loudest = (from: number, to: number) => Math.max(...samples.slice(from * sampleRate, to * sampleRate).map(Math.abs));
	expect(loudest(4.5, 4.6)).toBeGreaterThan(0.02);
	expect(loudest(5, 5.2)).toBeGreaterThan(0.001);
	expect(loudest(5.6, 5.8)).toBeLessThan(loudest(5, 5.2));
	// Its decay, pre-delay and a moment more: 2.16 s after the end.
	expect(loudest(6.67, 8)).toBe(0);
	expect(asked.every((end) => end < 5)).toBe(true);
});

test("a clip with reverb cut in two sounds as loud through the cut as one whole clip", async () => {
	installBuffer();
	stubPackets(async function* () {
		const made = packet(0, 6 * sampleRate, 0);
		const data = made.buffer.getChannelData(0);
		let seed = 7;
		for (let i = 0; i < data.length; i++) data[i] = 0.2 * ((seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1);
		yield made;
	});
	const whole = { ...clip("whole", 0, 0, 4), params: { volume: 0, revOn: true, revDecay: 2, revMix: 50 } };
	const { left, right } = splitElementAt({ element: whole, splitTime: t(2), rightId: "right" })!;
	const [one, two] = [await mixed(whole), await mixed(left as UploadAudioElement, right as UploadAudioElement)];
	const level = (data: number[], from: number) => Math.hypot(...data.slice(from, from + 800));
	for (let from = 1.8 * sampleRate; from < 3 * sampleRate; from += 800) expect(level(two, from) / level(one, from)).toBeWithin(0.85, 1.18);
});

test("a compound clip cut in pieces mixes as before the cut, with the effects inside running on (#1816)", async () => {
	installBuffer();
	// Loud, then too quiet for the gate, then loud again.
	stubPackets(async function* () {
		const made = packet(0, 6 * sampleRate, 0);
		const data = made.buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * 0.4) * (i > 2 * sampleRate && i < 2.5 * sampleRate ? 0.001 : 0.5);
		yield made;
	});
	const child = { ...clip("child", 0, 0, 6), params: { volume: 0, audioEffect: "echo", audioEffectAmount: 60, gateOn: true, gateThreshold: -30, compOn: true, compThreshold: -20, compRatio: 4 } };
	const { scenes, compound } = buildCompoundFromElements({ scenes: [scene("main", timeline(child))], hostSceneId: "main", elements: [{ trackId: "audio", elementId: child.id }] });
	const mix = async () => (await Array.fromAsync(mixTimelineAudio({ tracks: getHost(scenes).tracks, scenes, mediaAssets: [asset], duration: t(6), sampleRate })))
		.flatMap((block) => Array.from(block.getChannelData(0)));
	const whole = await mix();
	const { overlay, main, audio } = getHost(scenes).tracks;
	const track = [...overlay, main, ...audio].find(({ elements }) => elements.some(({ id }) => id === compound.elementId))!;
	const cut = (index: number, seconds: number) => {
		const parts = splitElementAt({ element: track.elements[index], splitTime: t(seconds), rightId: `piece-${seconds}` })!;
		(track.elements as unknown[]).splice(index, 1, parts.left, parts.right);
	};
	cut(0, 1.37);
	cut(1, 2.2);
	cut(2, 4.5);
	expect(await mix()).toEqual(whole);
	// Another volume on a piece: its sound starts there, as that of a clip of its own.
	track.elements[2].params = { ...track.elements[2].params, volume: -6 };
	expect(await mix()).not.toEqual(whole);
});

/** 1x, 2x, 0.5x and back to 1x, over 6 s of the file. */
const speedRamp = { rate: 1, points: [[1, 1], [2, 2], [3, 2], [4, 0.5], [4.5, 0.5], [5, 1]].map(([at, rate]) => ({ time: t(at), rate })) };
const rampSpeed = speedCurve({ retime: speedRamp, trimStart: 0, unit: TICKS_PER_SECOND });
/** The whole of a 6 s file along the ramp, on a sample. */
const rampLength = Math.floor(rampSpeed.clipAt(6) * sampleRate) / sampleRate;

function stubSource(valueAt: (seconds: number) => number) {
	const source = new AudioBuffer({ numberOfChannels: 1, length: 6 * sampleRate, sampleRate });
	const samples = source.getChannelData(0);
	for (let i = 0; i < samples.length; i++) samples[i] = valueAt(i / sampleRate);
	stubPackets(async function* (start, end) {
		const from = Math.max(0, Math.floor(start * sampleRate));
		const part = samples.slice(from, Math.min(samples.length, Math.ceil(end * sampleRate) + 1));
		if (part.length === 0) return;
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: part.length, sampleRate });
		buffer.getChannelData(0).set(part);
		yield { buffer, timestamp: from / sampleRate, duration: buffer.duration };
	});
}

async function mixed(...elements: UploadAudioElement[]): Promise<number[]> {
	const end = Math.max(...elements.map((element) => element.startTime + element.duration));
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks: timeline(...elements), mediaAssets: [asset], duration: t(end / TICKS_PER_SECOND), sampleRate }));
	return blocks.flatMap((block) => Array.from(block.getChannelData(0)));
}
const ramped = (retime: object = {}): UploadAudioElement => ({ ...clip("ramped", 0, 0, rampLength), retime: { ...speedRamp, ...retime } });

test("a speed ramp plays the sound of the moment the picture shows, to its last sample", async () => {
	installBuffer();
	// The sound says where in the file it is.
	stubSource((seconds) => seconds / 10);
	const samples = await mixed(ramped());
	expect(samples.length).toBe(Math.round(rampLength * sampleRate));
	for (let i = 100; i < samples.length - 100; i += 37) expect(samples[i] * 10).toBeCloseTo(rampSpeed.sourceAt(i / sampleRate), 2);

	// Split in the middle of the ramp, the pieces play the same sound.
	const at = t(Math.round(rampSpeed.clipAt(3.4) * 30) / 30);
	const parts = splitElementAt({ element: ramped(), splitTime: at, rightId: "rest" })!;
	const pieces = await mixed(parts.left as UploadAudioElement, parts.right as UploadAudioElement);
	const cut = Math.round(at / TICKS_PER_SECOND * sampleRate);
	for (let i = 100; i < samples.length - 100; i += 37) if (Math.abs(i - cut) > 40) expect(pieces[i]).toBeCloseTo(samples[i], 3);
});

test("with its pitch kept, a speed ramp changes when a sound comes and not how high it is", async () => {
	installBuffer();
	// A 440 Hz tone with a gap in it, in the slow part of the file.
	stubSource((seconds) => (seconds > 4.1 && seconds < 4.4 ? 0 : 0.5 * Math.sin(seconds * 2 * Math.PI * 440)));
	const samples = await mixed(ramped({ maintainPitch: true }));
	expect(samples.length).toBe(Math.round(rampLength * sampleRate));
	const pitch = (from: number, seconds = 0.4) => {
		let crossings = 0;
		const start = Math.round(from * sampleRate);
		for (let i = start; i < start + seconds * sampleRate; i++) if (samples[i] < 0 && samples[i + 1] >= 0) crossings++;
		return crossings / seconds;
	};
	for (const source of [0.2, 2.1, 5.2]) expect(Math.abs(pitch(rampSpeed.clipAt(source)) - 440)).toBeLessThan(15);
	const loudness = (from: number, to: number) => Math.max(...samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate)).map(Math.abs));
	// 0.3 s of silence at half speed lasts 0.6 s.
	const [from, to] = [rampSpeed.clipAt(4.1), rampSpeed.clipAt(4.4)];
	expect(to - from).toBeCloseTo(0.6, 2);
	expect(loudness(from + 0.06, to - 0.06)).toBeLessThan(0.02);
	expect(loudness(from - 0.15, from - 0.05)).toBeGreaterThan(0.4);
	expect(loudness(to + 0.05, to + 0.15)).toBeGreaterThan(0.4);
	// And the last of the file is the last of the clip.
	expect(loudness(rampLength - 0.1, rampLength)).toBeGreaterThan(0.3);

	// The pitch follows the speed when it is not kept.
	const tape = await mixed(ramped());
	samples.splice(0, samples.length, ...tape);
	expect(Math.abs(pitch(rampSpeed.clipAt(2.1)) - 880)).toBeLessThan(15);
});

test("a muted ramp is silent where the speed changes and plays at the clip's own speed", async () => {
	installBuffer();
	stubSource(() => 0.5);
	const samples = await mixed(ramped({ muteRamp: true }));
	const at = (source: number) => samples[Math.round(rampSpeed.clipAt(source) * sampleRate)];
	expect([0.5, 0.95, 5.1, 5.8].map(at)).toEqual(Array(4).fill(expect.closeTo(0.5, 3)));
	expect([1.2, 2.5, 3.5, 4.2, 4.9].map(at)).toEqual(Array(5).fill(0));
});
