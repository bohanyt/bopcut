import { afterEach, describe, expect, mock, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { AudioElement, TScene, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { SeparateVoiceCommand } = await import("@/commands/timeline");
const { clipSourceRange } = await import("./separate-voice");
const { loadSeparateAvailable, resetSeparateAvailable, separateClipVoice, useSeparateAvailable } = await import("@/editing/separate-voice");
const { updateElementInSceneTracks } = await import("@/timeline/track-element-update");

function setup(clip: TimelineElement, onMain: boolean, music?: TimelineElement) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = [];
	host.tracks.main.elements = onMain ? [clip as VideoElement] : [];
	host.tracks.audio = onMain ? [] : [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [clip] } as never];
	if (music) host.tracks.audio.push({ id: "t-music", name: "Music", type: "audio", muted: false, elements: [music] } as never);
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const tracks = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const all = () => [...tracks().overlay, tracks().main, ...tracks().audio].flatMap((track): TimelineElement[] => track.elements);
const parts = [{ mediaId: "media-v", name: "take · voice", duration: t(10) }, { mediaId: "media-b", name: "take · background", duration: t(10) }] as const;

afterEach(() => EditorCore.reset());

describe("Separate voice", () => {
	test("lays the voice and the background under an audio clip, lined up with it, and mutes the clip; one Undo takes it all back", () => {
		// The clip plays 2..12 s of a 20 s recording at 5..15 s, with a fade and its volume.
		const clip = { ...audio("take", 5, 10, -3), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20), params: { volume: -3, fadeIn: 0.2 } } as UploadAudioElement;
		const editor = setup(clip, false, audio("music", 20, 10));
		expect(clipSourceRange(clip)).toEqual({ start: t(2), span: t(10) });
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-voice", elementId: "take", parts: [parts[0], parts[1]] }) });
		const added = all().filter((element) => element.id !== "take" && element.id !== "music") as AudioElement[];
		expect(added.map((element) => ({ ...element, id: "" }))).toEqual(parts.map((part) => expect.objectContaining({
			type: "audio", sourceType: "upload", mediaId: part.mediaId, name: part.name,
			startTime: t(5), duration: t(10), trimStart: t(0), trimEnd: t(0), sourceDuration: t(10),
			params: { volume: -3, muted: false, fadeIn: 0.2 },
		})));
		// Each part on a new track of its own, right below the clip's (the music track has room, but it is not used).
		expect(tracks().audio.map((track) => track.elements.map((element) => element.name))).toEqual([["take"], ["take · voice"], ["take · background"], ["music"]]);
		expect(all().find((element) => element.id === "take")?.params.muted).toBe(true);
		editor.command.undo();
		expect(all().map((element) => element.id)).toEqual(["take", "music"]);
		expect(all()[0].params.muted).toBeUndefined();
	});

	test("a video clip's own sound: the parts keep its speed and the video is muted", () => {
		// At double speed, 5 s on the timeline play 10 s of the source.
		const clip = { ...video("cam", 0, 5), sourceDuration: t(10), retime: { rate: 2, maintainPitch: true } } as VideoElement;
		const editor = setup(clip, true);
		expect(clipSourceRange(clip).span).toBe(t(10));
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-main", elementId: "cam", parts: [parts[0], { ...parts[1], duration: t(10.05) }] }) });
		const [voice, background] = tracks().audio.flatMap((track) => track.elements) as AudioElement[];
		expect(voice).toMatchObject({ mediaId: "media-v", startTime: t(0), duration: t(5), trimStart: t(0), trimEnd: t(0), retime: { rate: 2, maintainPitch: true } });
		// A part a little longer than the range: the rest is trimmed off its end.
		expect(background).toMatchObject({ mediaId: "media-b", trimEnd: t(0.05), sourceDuration: t(10.05) });
		expect(tracks().main.elements[0].params.muted).toBe(true);
	});

	test("does nothing when the clip is gone", () => {
		const editor = setup(audio("take", 0, 4), false);
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-voice", elementId: "missing", parts: [parts[0], parts[1]] }) });
		expect(all().map((element) => element.id)).toEqual(["take"]);
	});
});

describe("Separate voice from the editor", () => {
	afterEach(() => resetSeparateAvailable());
	const names = () => tracks().audio.map((track) => track.elements.map((element) => element.name));

	test("asks the server once per page whether it can separate voices", async () => {
		const calls: string[] = [];
		const answering = (async (url: string) => {
			calls.push(url);
			return Response.json({ available: true });
		}) as unknown as typeof fetch;
		await Promise.all([loadSeparateAvailable(answering), loadSeparateAvailable(answering)]);
		await loadSeparateAvailable(answering);
		expect(calls).toEqual(["/api/agent/separate"]);
		expect(useSeparateAvailable.getState().available).toBe(true);
		resetSeparateAvailable();
		await loadSeparateAvailable((async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch);
		expect(useSeparateAvailable.getState().available).toBe(false);
	});

	/** An editor with the clip on an audio track, a stand-in Media import and a server that `answer`s the separation. */
	function separating(answer: () => Response) {
		const clip = { ...audio("take", 5, 10), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20) } as AudioElement;
		const editor = setup(clip, false);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${name}`);
			return { id: `imported-${imported.length}`, duration: 10 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/separate") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return answer();
		}) as unknown as typeof fetch;
		const run = () => separateClipVoice({ editor, clip: { trackId: "t-voice", elementId: "take" }, fetchImpl });
		return { editor, imported, sent, run };
	}
	const parts = () => Response.json({ voice: "separated/clip-1.voice.wav", background: "separated/clip-1.background.wav", duration: 10 });

	test("sends the clip's source range, brings both parts into Media and lays them under the clip", async () => {
		const { imported, sent, run } = separating(parts);
		await run();
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-take", start: 2, end: 12 }]);
		expect(imported).toEqual(["take voice.wav | take · voice", "take background.wav | take · background"]);
		expect(names()).toEqual([["take"], ["take · voice"], ["take · background"]]);
		expect(all().filter((element) => element.id !== "take").map((element) => (element as UploadAudioElement).mediaId)).toEqual(["imported-1", "imported-2"]);
	});

	test("a clip trimmed meanwhile keeps the parts in Media only; a failed separation changes nothing", async () => {
		const trimmed = separating(() => {
			trimmed.editor.timeline.updateTracks(updateElementInSceneTracks({
				tracks: tracks(), trackId: "t-voice", elementId: "take", update: (clip) => ({ ...clip, trimStart: t(3) }) as TimelineElement,
			}));
			return parts();
		});
		await trimmed.run();
		expect(trimmed.imported).toHaveLength(2);
		expect(names()).toEqual([["take"]]);
		expect(all()[0].params.muted).toBeUndefined();

		const failed = separating(() => Response.json({ error: "The voice separation command failed: model weights missing" }, { status: 400 }));
		await failed.run();
		expect(failed.imported).toEqual([]);
		expect(names()).toEqual([["take"]]);
	});
});
