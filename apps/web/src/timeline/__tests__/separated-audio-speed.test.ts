import { afterEach, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { AudioElement, VideoElement } from "@/timeline";
import { buildSeparatedAudioElement } from "@/timeline/audio-separation";
import { audio, fixture, getHost, t, video } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

afterEach(() => EditorCore.reset());

/** A 4 s video whose sound was extracted to the audio track, and a music clip after it on that track. */
function setup({ musicAt = 6, split = false }: { musicAt?: number; split?: boolean } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const clip = { ...video("clip", 0, 4), isSourceAudioEnabled: false } as VideoElement;
	const separated = { ...buildSeparatedAudioElement({ sourceElement: clip }), id: "clip-audio" } as AudioElement;
	const pieces: AudioElement[] = split
		? [{ ...separated, id: "clip-audio-a", duration: t(1) } as AudioElement, { ...separated, id: "clip-audio-b", startTime: t(1), trimStart: t(1), duration: t(3) } as AudioElement]
		: [separated];
	const host = getHost(scenes);
	host.tracks.main.elements = [clip];
	host.tracks.audio = [{ id: "t-voice", name: "Audio", type: "audio", muted: false, elements: [...pieces, audio("music", musicAt, 2)] }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const element = (id: string) => [...editor.scenes.getActiveScene().tracks.audio[0].elements, ...editor.scenes.getActiveScene().tracks.main.elements]
		.find((candidate) => candidate.id === id)!;
	return { editor, element };
}

const seconds = (ticks: number) => Math.round((ticks / t(1)) * 1000) / 1000;

test("the extracted sound follows the video's new speed, and Undo puts both back", () => {
	const { editor, element } = setup();
	editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 2 } });
	expect(seconds(element("clip").duration)).toBe(2);
	expect(element("clip-audio")).toMatchObject({ retime: { rate: 2 } });
	expect(seconds(element("clip-audio").duration)).toBe(2);
	expect(seconds(element("clip-audio").startTime)).toBe(0);
	expect(seconds(element("music").startTime)).toBe(6);

	editor.command.undo();
	expect(seconds(element("clip").duration)).toBe(4);
	expect(seconds(element("clip-audio").duration)).toBe(4);
	expect((element("clip-audio") as AudioElement).retime).toBeUndefined();
});

test("with ripple, the sound taken out of the later videos moves with them", () => {
	for (const [rate, at] of [[2, 2], [0.5, 8]]) {
		const { editor, element } = setup({ musicAt: 20 });
		const { tracks } = editor.scenes.getActiveScene();
		const later = { ...video("later", 4, 3), isSourceAudioEnabled: false } as VideoElement;
		const sound = { ...buildSeparatedAudioElement({ sourceElement: later }), id: "later-audio" } as AudioElement;
		// Its own sound track, and one the first video's sound is on.
		for (const own of [true, false]) {
			editor.timeline.updateTracks({
				...tracks, main: { ...tracks.main, elements: [...tracks.main.elements, later] },
				audio: own ? [{ ...tracks.audio[0], elements: [sound] }] : [{ ...tracks.audio[0], elements: [tracks.audio[0].elements[0], sound] }],
			});
			editor.command.rippleScope = "main";
			editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate } });
			expect([seconds(element("later").startTime), seconds(element("later-audio").startTime)]).toEqual([at, at]);
			editor.command.undo();
			expect(seconds(element("later-audio").startTime)).toBe(4);
		}
	}
});

test("pieces of it after a split keep their place in the picture", () => {
	const { editor, element } = setup({ split: true });
	editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 2 } });
	expect([seconds(element("clip-audio-a").startTime), seconds(element("clip-audio-a").duration)]).toEqual([0, 0.5]);
	expect([seconds(element("clip-audio-b").startTime), seconds(element("clip-audio-b").duration)]).toEqual([0.5, 1.5]);
});

test("slower sound that would run into the next clip: pushed back with ripple, refused without it", () => {
	const blocked = setup({ musicAt: 5 });
	expect(blocked.editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 0.5 } })).toBe("overlap");
	expect(seconds(blocked.element("clip").duration)).toBe(4);
	expect(seconds(blocked.element("clip-audio").duration)).toBe(4);

	const rippled = setup({ musicAt: 5 });
	rippled.editor.command.isRippleEnabled = true;
	rippled.editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 0.5 } });
	expect(seconds(rippled.element("clip").duration)).toBe(8);
	expect(seconds(rippled.element("clip-audio").duration)).toBe(8);
	expect(seconds(rippled.element("music").startTime)).toBe(9);

	// With ripple, a locked music clip is not pushed: the slower speed is refused.
	const locked = setup({ musicAt: 5 });
	locked.editor.command.isRippleEnabled = true;
	const { tracks } = locked.editor.scenes.getActiveScene();
	locked.editor.timeline.updateTracks({ ...tracks, audio: tracks.audio.map((track) => ({
		...track, elements: track.elements.map((element) => element.id === "music" ? { ...element, locked: true } : element),
	})) });
	expect(locked.editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 0.5 } })).toBe("locked");
	expect([seconds(locked.element("clip").duration), seconds(locked.element("music").startTime)]).toEqual([4, 5]);
});

test("with ripple, a locked piece of the sound, or a locked clip a piece would land on, refuses the speed", () => {
	const lockPiece = setup();
	lockPiece.editor.command.isRippleEnabled = true;
	const lock = (editor: typeof lockPiece.editor, id: string) => {
		const { tracks } = editor.scenes.getActiveScene();
		editor.timeline.updateTracks({ ...tracks, audio: tracks.audio.map((track) => ({
			...track, elements: track.elements.map((element) => element.id === id ? { ...element, locked: true } : element),
		})) });
	};
	lock(lockPiece.editor, "clip-audio");
	expect(lockPiece.editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 2 } })).toBe("locked");
	expect([seconds(lockPiece.element("clip").duration), seconds(lockPiece.element("clip-audio").duration)]).toEqual([4, 4]);

	// The second piece (1–4 s) moves to 0.5 s at double speed: onto a locked clip where the first one was.
	const landing = setup({ split: true });
	landing.editor.command.isRippleEnabled = true;
	const { tracks } = landing.editor.scenes.getActiveScene();
	landing.editor.timeline.updateTracks({ ...tracks, audio: tracks.audio.map((track) => ({
		...track, elements: track.elements.map((element) => element.id === "clip-audio-a" ? { ...audio("locked", 0, 1), locked: true } : element),
	})) });
	expect(landing.editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 2 } })).toBe("locked");
	expect([seconds(landing.element("clip").duration), seconds(landing.element("clip-audio-b").startTime)]).toEqual([4, 1]);
});

test("a video with its own sound, or an audio clip moved away from it, is left alone", () => {
	const { editor, element } = setup();
	// Moved: no longer in sync with the picture, so not its separated sound any more.
	editor.timeline.updateElements({ updates: [{ trackId: "t-voice", elementId: "clip-audio", patch: { startTime: t(0.5) } }] });
	editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: { rate: 2 } });
	expect((element("clip-audio") as AudioElement).retime).toBeUndefined();
	expect(seconds(element("clip-audio").duration)).toBe(4);
});
