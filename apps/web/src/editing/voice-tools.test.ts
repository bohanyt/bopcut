import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer } from "mediabunny";
import { toast } from "sonner";
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import type { EditorCore } from "@/core";
import { TestAudioBuffer } from "@/media/__tests__/audio-buffer";
import { readAudioChain } from "@/media/audio-chain";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement, UploadAudioElement } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import type { ElementRef } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { mediaTimeToSeconds } from "@/wasm";
import { cleanVoice, cleanVoicePatch } from "./clean-voice";
import { duckedAnimations, lowerMusicUnderSpeech, speakingClips } from "./duck-music";
import { useNormalizing } from "./normalize-loudness";

const sampleRate = 48_000;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const silentVideo: MediaAsset = { id: "silent", name: "Screen", type: "video", hasAudio: false, file: new File(["video"], "screen.mp4") };
const song: MediaAsset = { id: "song", name: "Song", type: "audio", file: new File(["audio"], "song.mp3") };
const noSpeech: MediaAsset = { id: "ambience", name: "Ambience", type: "audio", words: [], file: new File(["audio"], "room.wav") };
const offline = { id: "offline", name: "Offline", type: "audio" } as MediaAsset;
const cleanup: Array<() => void> = [];

afterEach(() => {
	for (const restore of cleanup.splice(0).reverse()) restore();
	useNormalizing.setState({ running: false });
});

/**
 * Every file decodes to 3 s of mono 1 kHz sine, `level(second)` its peak (dBFS) in each second, null
 * for silence; `onDecode` runs as it is read.
 */
function stubTone(level: (second: number) => number | null = () => -23, onDecode?: () => void) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(async function* (): AsyncGenerator<WrappedAudioBuffer, void, unknown> {
		onDecode?.();
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: 3 * sampleRate, sampleRate });
		const data = buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) {
			const db = level(Math.floor(i / sampleRate));
			data[i] = db === null ? 0 : 10 ** (db / 20) * Math.sin((2 * Math.PI * 1000 * i) / sampleRate);
		}
		yield { buffer, timestamp: 0, duration: buffer.duration };
	});
	cleanup.push(() => {
		getTrack.mockRestore();
		buffers.mockRestore();
		if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
		else Reflect.deleteProperty(globalThis, "AudioBuffer");
	});
}

function toasts() {
	const spies = {
		loading: spyOn(toast, "loading").mockImplementation(() => 1),
		success: spyOn(toast, "success").mockImplementation(() => 1),
		warning: spyOn(toast, "warning").mockImplementation(() => 1),
		info: spyOn(toast, "info").mockImplementation(() => 1),
		error: spyOn(toast, "error").mockImplementation(() => 1),
	};
	cleanup.push(() => Object.values(spies).forEach((spy) => spy.mockRestore()));
	return spies;
}

function clip(id: string, start: number, extra: Partial<UploadAudioElement> = {}): UploadAudioElement {
	return {
		id, name: id, type: "audio", sourceType: "upload", mediaId: asset.id,
		startTime: t(start), trimStart: t(0), duration: t(3), trimEnd: t(0), params: { volume: 0 }, ...extra,
	} as UploadAudioElement;
}

/** A music clip, of a file of its own. */
const bed = (id: string, start: number, extra: Partial<UploadAudioElement> = {}) => clip(id, start, { mediaId: song.id, ...extra });

/** An editor with one timeline: its tracks can be replaced meanwhile, and its changes are recorded. */
function fakeEditor(initial: SceneTracks) {
	const state = { tracks: initial };
	const updates: ElementUpdate[][] = [];
	const all = () => [...state.tracks.overlay, state.tracks.main, ...state.tracks.audio];
	const editor = {
		scenes: { getActiveSceneOrNull: () => ({ tracks: state.tracks }), getScenes: () => [] },
		media: { getAssets: () => [asset, silentVideo, song, noSpeech, offline] },
		project: { getSessionSignal: () => new AbortController().signal },
		timeline: {
			getElementsWithTracks: ({ elements }: { elements: ElementRef[] }) => elements.flatMap((ref) => {
				const track = all().find(({ id }) => id === ref.trackId);
				const element = track?.elements.find(({ id }) => id === ref.elementId);
				return track && element ? [{ track, element }] : [];
			}),
			updateElements: ({ updates: made }: { updates: ElementUpdate[] }) => { updates.push(made); },
		},
	} as unknown as EditorCore;
	return { editor, state, updates };
}

function timeline(voices: TimelineElement[], music: TimelineElement[] = [], video: TimelineElement[] = []): SceneTracks {
	return {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: video },
		overlay: [],
		audio: [
			{ id: "audio", type: "audio", name: "Voice", muted: false, elements: voices },
			{ id: "music", type: "audio", name: "Music", muted: false, elements: music },
		],
	} as SceneTracks;
}

const ref = (elementId: string, trackId = "audio") => ({ trackId, elementId });

describe("clean voice", () => {
	test("sets the gate, equalizer, compressor and de-esser on, keeping the clip's other effects and its order", () => {
		const patch = cleanVoicePatch({ audioEffect: "echo", audioEffectAmount: 40, audioChain: "comp,fx" });
		expect(patch).toMatchObject({ gateOn: true, gateReduction: -12, eqBypass: false, compOn: true, compRatio: 3, deessOn: true, deessAmount: 3 });
		// The compressor already there keeps its place; the others take their usual one around it.
		expect(patch.audioChain).toBe("gate,eq,comp,deess,fx");
		expect(readAudioChain({ ...patch, audioEffect: "echo" })).toEqual(["gate", "eq", "comp", "deess", "fx"]);
		// The echo's own settings are not touched.
		expect(patch.audioEffect).toBeUndefined();
		expect(patch.audioEffectAmount).toBeUndefined();
	});

	test("adds the chain and the volume for the voice target in one change", async () => {
		stubTone();
		const spies = toasts();
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0)]));
		await cleanVoice({ editor, clip: ref("voice") });
		expect(updates).toHaveLength(1);
		expect(updates[0]).toHaveLength(1);
		const params = updates[0][0].patch.params as Record<string, unknown>;
		expect(params).toMatchObject({ gateOn: true, compOn: true, deessOn: true, audioChain: "gate,eq,comp,deess" });
		// -23 LUFS before: the volume is what brings the clip, through the chain, to the target.
		expect(typeof params.volume).toBe("number");
		expect(params.volume).not.toBe(0);
		expect(spies.success.mock.calls[0]?.[0]).toMatch(/^voice: voice cleaned, -1[56]\.\d LUFS$/);
		expect(spies.loading.mock.calls.map(([text]) => String(text))[0]).toBe("Cleaning the voice in voice… 0%");
		expect(useNormalizing.getState().running).toBe(false);
	});

	test("a silent clip gets the chain and keeps its volume", async () => {
		stubTone(() => null);
		const spies = toasts();
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0)]));
		await cleanVoice({ editor, clip: ref("voice") });
		const params = updates[0][0].patch.params as Record<string, unknown>;
		expect(params.gateOn).toBe(true);
		expect(params.volume).toBeUndefined();
		const [title, options] = spies.success.mock.calls[0] as unknown as [string, { description?: string }];
		expect(title).toBe("voice: voice effects added");
		expect(options.description).toBe("The clip is silent, so its volume was left as is.");
	});

	test("a locked clip, or one changed while it was measured, stays as it is", async () => {
		const spies = toasts();
		const held = fakeEditor(timeline([clip("voice", 0, { locked: true })]));
		await cleanVoice({ editor: held.editor, clip: ref("voice") });
		expect(held.updates).toHaveLength(0);
		expect(spies.info.mock.calls[0]?.[0]).toBe("Locked, left as is: voice");

		const { editor, state, updates } = fakeEditor(timeline([clip("voice", 0)]));
		stubTone(() => -23, () => { state.tracks = timeline([{ ...clip("voice", 0), name: "renamed" }]); });
		await cleanVoice({ editor, clip: ref("voice") });
		expect(updates).toHaveLength(0);
		expect(spies.warning.mock.calls[0]?.[0]).toBe("voice changed while it was measured, so it was left as is.");
	});
});

/** The music's volume keys as [seconds, dB]. */
function volumeKeys(animations: TimelineElement["animations"]): Array<[number, number]> {
	const data = animations?.volume;
	if (!data || !isLeafChannelData(data) || !isScalarChannel(data)) return [];
	return data.keys.map((key) => [Math.round(mediaTimeToSeconds({ time: key.time }) * 1000) / 1000, Number(key.value)]);
}

describe("lower music under speech", () => {
	test("hears only the clips that can speak under the music", () => {
		const music = bed("music", 0, { duration: t(10) });
		const library = { ...clip("library", 1), sourceType: "library", sourceUrl: "https://example.test/song.mp3" } as unknown as TimelineElement;
		const screen = { ...clip("screen", 0), type: "video", mediaId: silentVideo.id, isSourceAudioEnabled: true } as unknown as TimelineElement;
		const camera = { ...clip("camera", 3), type: "video", isSourceAudioEnabled: true } as unknown as TimelineElement;
		const tracks = timeline([clip("voice", 2), clip("later", 12), library], [music], [screen, camera]);
		expect(speakingClips(tracks, music, [asset, silentVideo, song])).toEqual([ref("camera", "main"), ref("voice")]);
		// A copy of the bed, and media whose words were read and held none, are not voices.
		const music2 = bed("bed", 0, { duration: t(10) });
		const withCopy = timeline([clip("voice", 2), bed("copy", 0), clip("room", 0, { mediaId: noSpeech.id })], [music2]);
		expect(speakingClips(withCopy, music2, [asset, song, noSpeech])).toEqual([ref("voice")]);
	});

	test("lowers the music where the voice speaks, in one change", async () => {
		// Speech in the first and the last second, a pause between.
		stubTone((second) => (second === 1 ? null : -12));
		const spies = toasts();
		const music = bed("music", 0, { params: { volume: -8 } });
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0)], [music]));
		await lowerMusicUnderSpeech({ editor, clip: ref("music", "music") });
		expect(updates).toHaveLength(1);
		expect(updates[0][0]).toMatchObject(ref("music", "music"));
		expect(volumeKeys(updates[0][0].patch.animations)).toEqual([[0, -20], [1, -20], [1.5, -8], [1.85, -8], [2, -20], [3, -20]]);
		expect(spies.success.mock.calls[0]?.[0]).toBe("music now goes down while someone speaks.");
		expect(useNormalizing.getState().running).toBe(false);
	});

	test("a bed that starts later and is trimmed gets its keys in its own time", async () => {
		// The voice speaks from 0 to 1 s and from 2 to 3 s of the timeline; the bed starts at 1.5 s, 4 s into its file.
		stubTone((second) => (second === 1 ? null : -12));
		toasts();
		const music = bed("music", 1.5, { trimStart: t(4) });
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0)], [music]));
		await lowerMusicUnderSpeech({ editor, clip: ref("music", "music") });
		// Speech from 0.5 s into the bed (2 s on the timeline) to the voice's end at 1.5 s.
		expect(volumeKeys(updates[0][0].patch.animations)).toEqual([[0, 0], [0.35, 0], [0.5, -12], [1.5, -12], [2, 0]]);
	});

	test("a voice whose file is not in Media is left out and named; a voice changed meanwhile leaves the music as it is", async () => {
		const spies = toasts();
		stubTone((second) => (second === 1 ? null : -12));
		const lost = fakeEditor(timeline([clip("voice", 0), clip("lost", 0, { mediaId: offline.id })], [bed("music", 0)]));
		await lowerMusicUnderSpeech({ editor: lost.editor, clip: ref("music", "music") });
		expect(lost.updates).toHaveLength(1);
		expect((spies.success.mock.calls[0] as unknown as [string, { description?: string }])[1].description).toBe("Their file could not be read: lost");

		const { editor, state, updates } = fakeEditor(timeline([clip("voice", 0)], [bed("music", 0)]));
		cleanup.splice(0).reverse().forEach((restore) => restore());
		toasts();
		stubTone(() => -12, () => { state.tracks = timeline([{ ...clip("voice", 0), startTime: t(1) }], [bed("music", 0)]); });
		await lowerMusicUnderSpeech({ editor, clip: ref("music", "music") });
		expect(updates).toHaveLength(0);
	});

	test("replaces the music's volume keys and keeps its other animations", () => {
		const music = bed("music", 0);
		const first = duckedAnimations(music, [{ path: "volume", time: 0, value: -3 }, { path: "volume", time: 2, value: -9 }]);
		const withOther = { ...first, other: first?.volume };
		const again = duckedAnimations({ ...music, animations: withOther }, [{ path: "volume", time: 1, value: -12 }, { path: "volume", time: 5, value: 0 }]);
		// A key past the end lands on it.
		expect(volumeKeys(again)).toEqual([[1, -12], [3, 0]]);
		expect(again?.other).toEqual(first?.volume);
	});

	test("says so when nothing speaks under the music", async () => {
		const spies = toasts();
		const alone = fakeEditor(timeline([], [bed("music", 0)]));
		await lowerMusicUnderSpeech({ editor: alone.editor, clip: ref("music", "music") });
		expect(spies.info.mock.calls[0]?.[0]).toBe("No clip with sound plays under music.");

		stubTone(() => null);
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0)], [bed("music", 0)]));
		await lowerMusicUnderSpeech({ editor, clip: ref("music", "music") });
		expect(updates).toHaveLength(0);
		expect(spies.info.mock.calls[1]?.[0]).toBe("No speech was heard under music.");
	});
});
