// A track's sound effects (#1689) in the export's mix: its clips go through them together.
import { afterEach, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack } from "mediabunny";
import { TestAudioBuffer } from "./audio-buffer";
import { mixTimelineAudio } from "@/media/audio-mixdown";
import { clipAlone } from "@/media/clip-loudness";
import type { MediaAsset } from "@/media/types";
import type { ParamValues } from "@/params";
import type { SceneTracks, UploadAudioElement } from "@/timeline";
import { getHost, scene, t } from "@/timeline/__tests__/compound-fixtures";
import { buildCompoundFromElements, ungroupCompoundElement } from "@/timeline/compound";

const sampleRate = 8_000;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const cleanup: Array<() => void> = [];
afterEach(() => { for (const restore of cleanup.splice(0).reverse()) restore(); });

/** A recording: loud and quiet in turns, so a compressor has work. */
function stubRecording(valueAt = (i: number) => Math.sin(i * 0.4) * (Math.floor(i / 1000) % 3 === 0 ? 0.7 : 0.1)) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(async function* () {
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: 20 * sampleRate, sampleRate });
		buffer.getChannelData(0).forEach((_, i, data) => { data[i] = valueAt(i); });
		yield { buffer, timestamp: 0, duration: buffer.duration };
	});
	cleanup.push(() => getTrack.mockRestore(), () => buffers.mockRestore(), () => {
		if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
		else Reflect.deleteProperty(globalThis, "AudioBuffer");
	});
}

const clip = (id: string, start: number, trim: number, duration: number, params: ParamValues = {}): UploadAudioElement => ({
	id, name: id, type: "audio", sourceType: "upload", mediaId: asset.id, startTime: t(start), trimStart: t(trim), duration: t(duration), trimEnd: t(0), params: { volume: 0, ...params },
});
const tracksOf = (audioFx: ParamValues | undefined, ...elements: UploadAudioElement[]): SceneTracks => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [],
	audio: [{ id: "audio", type: "audio", name: "Audio", muted: false, ...(audioFx && { audioFx }), elements }],
});
async function mix(tracks: SceneTracks, seconds: number, scenes = [scene("main", tracks)]): Promise<number[]> {
	const blocks = await Array.fromAsync(mixTimelineAudio({ tracks, scenes, mediaAssets: [asset], duration: t(seconds), sampleRate }));
	return blocks.flatMap((block) => Array.from(block.getChannelData(0)));
}
/** The largest difference of two mixes. */
const apart = (a: number[], b: number[]) => a.length === b.length ? a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0) : Infinity;
const PRESSED: ParamValues = { compOn: true, compThreshold: -30, compRatio: 6, compRelease: 400, eqLowDb: 4 };

test("one clip sounds the same with the effects on its track as with them on itself, across the mix's blocks", async () => {
	stubRecording();
	const own = await mix(tracksOf(undefined, clip("a", 0, 0, 8, PRESSED)), 8);
	expect(apart(await mix(tracksOf(PRESSED, clip("a", 0, 0, 8)), 8), own)).toBeLessThan(1e-6);
	expect(apart(await mix(tracksOf(undefined, clip("a", 0, 0, 8)), 8), own)).toBeGreaterThan(0.05);
});

test("a cut clip goes through its track's effects as one; with effects of their own its pieces start afresh", async () => {
	stubRecording();
	const whole = await mix(tracksOf(PRESSED, clip("a", 0, 0, 6)), 6);
	expect(apart(await mix(tracksOf(PRESSED, clip("a", 0, 0, 3.1), clip("b", 3.1, 3.1, 2.9)), 6), whole)).toBeLessThan(1e-6);
	expect(apart(await mix(tracksOf(undefined, clip("a", 0, 0, 3.1, PRESSED), clip("b", 3.1, 3.1, 2.9, PRESSED)), 6), whole)).toBeGreaterThan(0.01);
});

test("a track's echo and reverb ring on after its last clip, into a later block, and then stop", async () => {
	stubRecording(() => 0.5);
	const samples = await mix(tracksOf({ audioEffect: "echo", audioEffectAmount: 100, revOn: true, revDecay: 2, revMix: 50 }, clip("a", 0, 0, 4.9)), 30);
	const loudest = (from: number, to: number) => samples.slice(from * sampleRate, to * sampleRate).reduce((most, value) => Math.max(most, Math.abs(value)), 0);
	expect(loudest(5, 5.4)).toBeGreaterThan(0.02);
	expect(loudest(25, 30)).toBe(0);
	// A clip after the pause comes through the effects again.
	const again = await mix(tracksOf({ audioEffect: "echo", audioEffectAmount: 100 }, clip("a", 0, 0, 1), clip("b", 26, 0, 1)), 28);
	expect(again.slice(27.05 * sampleRate, 27.1 * sampleRate).some((value) => Math.abs(value) > 0.01)).toBe(true);
});

test("clips grouped into a compound clip, and taken out again, keep their track's effects, once", async () => {
	stubRecording();
	const tracks = tracksOf(PRESSED, clip("a", 0, 0, 2), clip("b", 2.5, 3, 2), clip("c", 5, 0, 1));
	const before = await mix(tracks, 6);
	const all = ["a", "b", "c"].map((elementId) => ({ trackId: "audio", elementId }));
	const { scenes, compound } = buildCompoundFromElements({ scenes: [scene("main", tracks)], hostSceneId: "main", elements: all });
	expect(apart(await mix(getHost(scenes).tracks, 6, scenes), before)).toBeLessThan(1e-6);
	const back = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: compound }).scenes;
	expect(getHost(back).tracks.audio.map(({ audioFx, elements }) => [audioFx, elements.length])).toEqual([[PRESSED, 3]]);
	expect(apart(await mix(getHost(back).tracks, 6, back), before)).toBeLessThan(1e-6);

	// With one of them left behind, the compound clip is on the track with it, under the track's effects only.
	const part = buildCompoundFromElements({ scenes: [scene("main", tracks)], hostSceneId: "main", elements: all.slice(0, 2) });
	expect(part.compound.trackId).toBe("audio");
	expect(apart(await mix(getHost(part.scenes).tracks, 6, part.scenes), before)).toBeLessThan(1e-6);
	const apartAgain = ungroupCompoundElement({ scenes: part.scenes, hostSceneId: "main", ref: part.compound }).scenes;
	expect(getHost(apartAgain).tracks.audio.map(({ audioFx, elements }) => [audioFx, elements.length])).toEqual([[PRESSED, 3]]);
});

test("a compound clip on a track with effects goes through both: those inside, then the track's", async () => {
	stubRecording();
	const inner: ParamValues = { compOn: true, compThreshold: -35, compRatio: 8 }, outer: ParamValues = { satOn: true, satDrive: 12 };
	const { scenes } = buildCompoundFromElements({ scenes: [scene("main", tracksOf(inner, clip("a", 0, 0, 6)))], hostSceneId: "main", elements: [{ trackId: "audio", elementId: "a" }] });
	const host = getHost(scenes);
	const given = scenes.map((entry) => (entry === host ? { ...host, tracks: { ...host.tracks, audio: host.tracks.audio.map((track) => ({ ...track, audioFx: outer })) } } : entry));
	// The same two in one chain on a clip.
	const chained = await mix(tracksOf(undefined, clip("a", 0, 0, 6, { ...inner, ...outer, audioChain: "comp,sat" })), 6);
	expect(apart(await mix(getHost(given).tracks, 6, given), chained)).toBeLessThan(1e-6);
});

test("a clip is measured without the effects of its track", () => {
	const alone = clipAlone(tracksOf(PRESSED, clip("a", 0, 0, 2)), { trackId: "audio", elementId: "a" });
	expect(alone?.audio[0].audioFx).toBeUndefined();
});
