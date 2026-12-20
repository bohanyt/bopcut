import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer } from "mediabunny";
import { TestAudioBuffer } from "./audio-buffer";
import { addAudioFx } from "@/media/audio-chain";
import {
	clipAlone, ClipUnreadable, findNormalizeShift, hasNormalizableSound, levelDependent, measureClipLevel, NORMALIZE_TARGETS,
	NORMALIZE_TOLERANCE, volumeRoom, volumeShiftPatch, type ClipLevel,
} from "@/media/clip-loudness";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement, UploadAudioElement } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";

const sampleRate = 48_000;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const other: MediaAsset = { id: "other", name: "Music", type: "audio", file: new File(["music"], "music.wav") };
const cleanup: Array<() => void> = [];

afterEach(() => {
	for (const restore of cleanup.splice(0).reverse()) restore();
});

function installBuffer() {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	cleanup.push(() => {
		if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
		else Reflect.deleteProperty(globalThis, "AudioBuffer");
	});
}

/** Every file decodes to a mono 1 kHz sine of `peakDb` dBFS peak, `seconds` long. */
function stubSine(peakDb: number, seconds: number) {
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(async function* (): AsyncGenerator<WrappedAudioBuffer, void, unknown> {
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: Math.round(seconds * sampleRate), sampleRate });
		const data = buffer.getChannelData(0);
		const amplitude = 10 ** (peakDb / 20);
		for (let i = 0; i < data.length; i++) data[i] = amplitude * Math.sin((2 * Math.PI * 1000 * i) / sampleRate);
		yield { buffer, timestamp: 0, duration: buffer.duration };
	});
	cleanup.push(() => getTrack.mockRestore(), () => buffers.mockRestore());
}

function clip(id: string, start: number, duration: number, params: Record<string, unknown> = {}, mediaId = asset.id): UploadAudioElement {
	return {
		id, name: id, type: "audio", sourceType: "upload", mediaId,
		startTime: t(start), trimStart: t(0), duration: t(duration), trimEnd: t(0), params: { volume: 0, ...params },
	} as UploadAudioElement;
}

function timeline(elements: UploadAudioElement[], { muted = false } = {}): SceneTracks {
	return {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [],
		audio: [{ id: "audio", type: "audio", name: "Audio", muted, elements }],
	};
}

const keyed = (element: UploadAudioElement, values: number[]): UploadAudioElement => ({
	...element,
	animations: {
		volume: {
			keys: values.map((value, index) => ({ id: `k${index}`, time: t(index), value, segmentToNext: "linear" as const, tangentMode: "auto" as const })),
		},
	},
} as UploadAudioElement);

describe("normalize loudness: measuring a clip", () => {
	test("a -23 LUFS clip measures -23 alone, muted on a muted track among other clips, and is brought to -16 with +7 dB", async () => {
		installBuffer();
		stubSine(-23, 6);
		const target = clip("voice", 2, 5, { muted: true });
		const tracks = timeline([clip("before", 0, 2, {}, other.id), target, clip("after", 7, 3, {}, other.id)], { muted: true });
		const ref = { trackId: "audio", elementId: "voice" };
		const progress: number[] = [];
		const level = await measureClipLevel({ tracks, scenes: [], mediaAssets: [asset, other], clip: ref, onProgress: (done) => progress.push(done) });
		expect(level!.loudness).toBeCloseTo(-23, 0);
		expect(level!.peak).toBeCloseTo(-23, 0);
		expect(progress.at(-1)).toBe(1);

		const result = await findNormalizeShift({
			target: NORMALIZE_TARGETS.voice, room: volumeRoom(target), checks: levelDependent(target),
			measure: (shift) => measureClipLevel({ tracks, scenes: [], mediaAssets: [asset, other], clip: ref, shift }),
		});
		expect(result!.shift).toBeCloseTo(7, 0);
		expect(result!.after.loudness).toBeCloseTo(-16, 1);
		expect(result!.limited).toBe(false);
		// The moved volume measures the target.
		const moved = await measureClipLevel({ tracks, scenes: [], mediaAssets: [asset, other], clip: ref, shift: result!.shift });
		expect(Math.abs(moved!.loudness - NORMALIZE_TARGETS.voice)).toBeLessThanOrEqual(NORMALIZE_TOLERANCE);
	});

	test("a compressed clip is measured again at its new volume, and ends closer to the target than the first guess", async () => {
		installBuffer();
		stubSine(-30, 4);
		const target = clip("voice", 0, 4, { ...addAudioFx({}, "comp"), compThreshold: -30, compRatio: 2, compMakeup: 0 });
		expect(levelDependent(target)).toBe(true);
		const tracks = timeline([target]);
		const ref = { trackId: "audio", elementId: "voice" };
		const measure = (shift: number) => measureClipLevel({ tracks, scenes: [], mediaAssets: [asset], clip: ref, shift });
		const shifts: number[] = [];
		const result = await findNormalizeShift({
			target: NORMALIZE_TARGETS.music, room: volumeRoom(target), checks: true,
			measure: (shift) => { shifts.push(shift); return measure(shift); },
		});
		// The first guess takes a dB of volume for a dB of loudness; over the threshold it adds less, so it is measured again and raised.
		expect(shifts).toHaveLength(3);
		expect(shifts[1]).toBeCloseTo(16, 0);
		expect(result!.shift).toBeGreaterThan(shifts[1]);
		const guessed = await measure(shifts[1]);
		const moved = await measure(result!.shift);
		expect(Math.abs(moved!.loudness - NORMALIZE_TARGETS.music)).toBeLessThan(Math.abs(guessed!.loudness - NORMALIZE_TARGETS.music) - 1);
	});

	test("a clip whose file is not in Media is unreadable, not silent", async () => {
		installBuffer();
		stubSine(-23, 2);
		const tracks = timeline([clip("voice", 0, 2)]);
		await expect(measureClipLevel({ tracks, scenes: [], mediaAssets: [other], clip: { trackId: "audio", elementId: "voice" } })).rejects.toBeInstanceOf(ClipUnreadable);
	});

	test("the clip alone: only it, heard, and null when it is gone", () => {
		const tracks = timeline([clip("a", 0, 1), clip("b", 1, 1, { muted: true })], { muted: true });
		const alone = clipAlone(tracks, { trackId: "audio", elementId: "b" }, 3)!;
		expect(alone.audio[0].elements.map(({ id }) => id)).toEqual(["b"]);
		expect(alone.audio[0].muted).toBe(false);
		expect((alone.audio[0].elements[0].params as { muted?: boolean; volume?: number })).toMatchObject({ muted: false, volume: 3 });
		expect(clipAlone(tracks, { trackId: "audio", elementId: "gone" })).toBeNull();
		// The timeline itself is untouched.
		expect(tracks.audio[0].elements).toHaveLength(2);
	});
});

describe("normalize loudness: the volume change", () => {
	const level = (loudness: number, peak = loudness + 3): ClipLevel => ({ loudness, peak });

	test("a clip without level-dependent effects is measured once", async () => {
		const calls: number[] = [];
		const result = await findNormalizeShift({
			target: -16, room: { down: -60, up: 20 }, checks: false,
			measure: async (shift) => { calls.push(shift); return level(-25 + shift); },
		});
		expect(calls).toEqual([0]);
		expect(result).toMatchObject({ shift: 9, after: { loudness: -16, peak: -13 }, limited: false });
	});

	test("a level-dependent clip is corrected by what a dB was seen to add, and stops once within the tolerance", async () => {
		const calls: number[] = [];
		// Half a dB of loudness per dB of volume.
		const result = await findNormalizeShift({
			target: -14, room: { down: -60, up: 20 }, checks: true,
			measure: async (shift) => { calls.push(shift); return level(-20 + shift / 2); },
		});
		expect(calls).toEqual([0, 6, 12]);
		expect(result).toMatchObject({ shift: 12, after: { loudness: -14 }, limited: false });
	});

	test("a clip a limiter holds gets at most 2.5 dB of volume per LU missing, and is marked short of the target", async () => {
		const calls: number[] = [];
		// A tenth of a dB per dB: the volume would have to rise 60 dB.
		const result = await findNormalizeShift({
			target: -14, room: { down: -60, up: 20 }, checks: true,
			measure: async (shift) => { calls.push(shift); return level(-20 + shift / 10); },
		});
		expect(calls).toHaveLength(3);
		// Each correction is at most 2.5 dB of volume per LU missing.
		expect(calls[2]).toBeCloseTo(6 + 5.4 / 0.4, 5);
		expect(result!.limited).toBe(true);
		// The last, unmeasured step is worked out with the slope it was taken with, not one for one.
		expect(result!.after.loudness).toBeCloseTo(-20 + calls[2] / 10 + (result!.shift - calls[2]) * 0.4, 1);
	});

	test("the volume range stops the change, and the clip is marked short of the target", async () => {
		const result = await findNormalizeShift({
			target: -14, room: { down: -60, up: 4 }, checks: false, measure: async (shift) => level(-30 + shift),
		});
		expect(result).toMatchObject({ shift: 4, after: { loudness: -26 }, limited: true });
	});

	test("a silent clip is not changed", async () => {
		expect(await findNormalizeShift({ target: -16, room: { down: -60, up: 20 }, checks: true, measure: async () => level(-Infinity) })).toBeNull();
		expect(await findNormalizeShift({ target: -16, room: { down: -60, up: 20 }, checks: true, measure: async () => null })).toBeNull();
	});

	test("the volume and every volume key move by the same dB, within the range, and the room keeps the shape", () => {
		const plain = clip("a", 0, 1, { volume: -3 });
		expect(volumeShiftPatch(plain, 5.004)).toEqual({ params: { volume: 2 } } as Partial<TimelineElement>);
		const withKeys = keyed(plain, [-10, 12]);
		expect(volumeRoom(withKeys)).toEqual({ down: -50, up: 8 });
		// A keyframed volume plays its keys: the plain volume does not limit the room.
		expect(volumeRoom(keyed(clip("a", 0, 1, { volume: 20 }), [-10, -4]))).toEqual({ down: -50, up: 24 });
		const patch = volumeShiftPatch(withKeys, 8);
		expect((patch.params as { volume: number }).volume).toBe(5);
		expect((patch.animations!.volume as { keys: { value: number; id: string }[] }).keys.map(({ id, value }) => [id, value])).toEqual([["k0", -2], ["k1", 20]]);
		// The keys' other settings stay.
		expect((patch.animations!.volume as { keys: { segmentToNext: string }[] }).keys[0].segmentToNext).toBe("linear");
	});

	test("which clips are normalized, and which need a second measurement", () => {
		expect(hasNormalizableSound(clip("a", 0, 1), false)).toBe(true);
		const video = { ...clip("v", 0, 1), type: "video", isSourceAudioEnabled: true } as unknown as TimelineElement;
		expect(hasNormalizableSound(video, true)).toBe(true);
		expect(hasNormalizableSound(video, false)).toBe(false);
		expect(hasNormalizableSound({ ...video, isSourceAudioEnabled: false } as TimelineElement, true)).toBe(false);
		expect(hasNormalizableSound({ ...clip("c", 0, 1), type: "compound" } as unknown as TimelineElement, false)).toBe(true);
		expect(hasNormalizableSound({ ...clip("x", 0, 1), type: "text" } as unknown as TimelineElement, true)).toBe(false);

		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "eq")))).toBe(false);
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "fx", "echo")))).toBe(false);
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "fx", "muffled")))).toBe(false);
		// The radio voice saturates.
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "fx", "radio")))).toBe(true);
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "limit")))).toBe(true);
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "sat")))).toBe(true);
		expect(levelDependent(clip("a", 0, 1, addAudioFx({}, "rev")))).toBe(false);
		expect(levelDependent(clip("a", 0, 1, { ...addAudioFx({}, "comp"), compOn: false }))).toBe(false);
		expect(levelDependent({ ...clip("c", 0, 1), type: "compound" } as unknown as TimelineElement)).toBe(true);
	});
});
