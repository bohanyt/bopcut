import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer } from "mediabunny";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { TestAudioBuffer } from "@/media/__tests__/audio-buffer";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement, UploadAudioElement } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import type { ElementRef } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { menuClips, normalizableClips, normalizeLoudness, useNormalizing } from "./normalize-loudness";

const sampleRate = 48_000;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const silentVideo: MediaAsset = { id: "silent", name: "Screen", type: "video", hasAudio: false, file: new File(["video"], "screen.mp4") };
const cleanup: Array<() => void> = [];

afterEach(() => {
	for (const restore of cleanup.splice(0).reverse()) restore();
	useNormalizing.setState({ running: false });
});

/** Every file decodes to a mono 1 kHz sine of -23 dBFS peak (-23 LUFS); `onDecode` runs as it is read. */
function stubSine(onDecode?: () => void) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(async function* (): AsyncGenerator<WrappedAudioBuffer, void, unknown> {
		onDecode?.();
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: 3 * sampleRate, sampleRate });
		const data = buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) data[i] = 10 ** (-23 / 20) * Math.sin((2 * Math.PI * 1000 * i) / sampleRate);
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

/** An editor with one timeline: its tracks can be replaced meanwhile, and its changes are recorded. */
function fakeEditor(initial: SceneTracks) {
	const state = { tracks: initial };
	const updates: ElementUpdate[][] = [];
	const all = () => [...state.tracks.overlay, state.tracks.main, ...state.tracks.audio];
	const editor = {
		scenes: { getActiveSceneOrNull: () => ({ tracks: state.tracks }), getScenes: () => [] },
		media: { getAssets: () => [asset, silentVideo] },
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

function timeline(elements: TimelineElement[], video: TimelineElement[] = []): SceneTracks {
	return {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: video },
		overlay: [],
		audio: [{ id: "audio", type: "audio", name: "Audio", muted: false, elements }],
	} as SceneTracks;
}

const ref = (elementId: string, trackId = "audio") => ({ trackId, elementId });

describe("normalize loudness in the editor", () => {
	test("brings each clip to the target in one change, leaves a locked clip, and says what it did", async () => {
		stubSine();
		const spies = toasts();
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0), clip("held", 4, { locked: true }), clip("quiet", 8, { params: { volume: -6 } })]));
		await normalizeLoudness({ editor, clips: [ref("voice"), ref("held"), ref("quiet")], target: "voice" });
		expect(updates).toHaveLength(1);
		const volumes = Object.fromEntries(updates[0].map(({ elementId, patch }) => [elementId, (patch.params as { volume: number }).volume]));
		expect(Object.keys(volumes).sort()).toEqual(["quiet", "voice"]);
		// -23 LUFS at 0 dB; the quiet one plays at -29 and gets 6 dB more.
		expect(volumes.voice).toBeCloseTo(7, 0);
		expect(volumes.quiet).toBeCloseTo(7, 0);
		expect(spies.success).toHaveBeenCalledTimes(1);
		const [title, options] = spies.success.mock.calls[0] as unknown as [string, { description?: string }];
		expect(title).toBe("2 clips brought to -16 LUFS");
		expect(options.description).toBe("Locked, left as is: held");
		expect(useNormalizing.getState().running).toBe(false);
	});

	test("one clip reports its loudness before and after", async () => {
		stubSine();
		const spies = toasts();
		const { editor } = fakeEditor(timeline([clip("voice", 0)]));
		await normalizeLoudness({ editor, clips: [ref("voice")], target: "music" });
		expect(spies.success.mock.calls[0]?.[0]).toMatch(/^voice: -23\.\d → -14\.\d LUFS \(\+9\.\d dB\)$/);
	});

	test("a compressed clip is checked at its new volume, and the progress never goes back", async () => {
		stubSine();
		const spies = toasts();
		const { editor, updates } = fakeEditor(timeline([clip("voice", 0, { params: { volume: 0, compOn: true, compThreshold: -30, compRatio: 3, audioChain: "comp" } })]));
		await normalizeLoudness({ editor, clips: [ref("voice")], target: "voice" });
		const texts = spies.loading.mock.calls.map(([text]) => String(text));
		expect(texts[0]).toBe("Measuring loudness… 0%");
		expect(texts.some((text) => text.startsWith("Checking at the new volume…"))).toBe(true);
		const firsts = texts.filter((text) => text.startsWith("Measuring")).map((text) => Number(text.match(/(\d+)%/)![1]));
		expect(firsts).toEqual([...firsts].sort((a, b) => a - b));
		// Over the threshold a dB adds less than a dB: more than the 7 dB a plain clip gets.
		expect((updates[0][0].patch.params as { volume: number }).volume).toBeGreaterThan(8);
	});

	test("a clip changed while it was measured stays as it is", async () => {
		const { editor, state, updates } = fakeEditor(timeline([clip("voice", 0)]));
		stubSine(() => { state.tracks = timeline([{ ...clip("voice", 0), name: "renamed" }]); });
		const spies = toasts();
		await normalizeLoudness({ editor, clips: [ref("voice")], target: "voice" });
		expect(updates).toHaveLength(0);
		const [title, options] = spies.warning.mock.calls[0] as unknown as [string, { description?: string }];
		expect(title).toBe("No clip was changed.");
		expect(options.description).toBe("Changed while being measured, left as is: voice");
	});

	test("which clips it works on: clips with sound, and the selection from the clip menu", () => {
		const video = { ...clip("screen", 0), type: "video", mediaId: silentVideo.id, isSourceAudioEnabled: true } as unknown as TimelineElement;
		const text = { ...clip("title", 0), type: "text" } as unknown as TimelineElement;
		const { editor } = fakeEditor(timeline([clip("a", 0), clip("b", 4)], [video, text]));
		expect(normalizableClips(editor, [ref("a"), ref("screen", "main"), ref("title", "main"), ref("gone")])).toEqual([ref("a")]);
		expect(menuClips(editor, ref("a"), [ref("a"), ref("b")])).toEqual([ref("a"), ref("b")]);
		expect(menuClips(editor, ref("b"), [ref("a")])).toEqual([ref("b")]);
	});

	test("nothing to measure says so", async () => {
		const spies = toasts();
		const { editor } = fakeEditor(timeline([clip("held", 0, { locked: true })]));
		await normalizeLoudness({ editor, clips: [ref("held")], target: "voice" });
		expect(spies.info.mock.calls[0]?.[0]).toBe("Locked, left as is: held");
		await normalizeLoudness({ editor, clips: [ref("gone")], target: "voice" });
		expect(spies.info.mock.calls[1]?.[0]).toBe("None of these clips has sound to measure.");
	});
});
