import { afterEach, expect, mock, test } from "bun:test";
import type { AudioElement, TimelineElement, TScene, VideoElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { audio, scene, t, video } = await import("@/timeline/__tests__/compound-fixtures");
const { sharedRate, speedClips, speedSkippedNotes, speedUpdates } = await import("./multi-speed");
const { createTranslator } = await import("@/i18n/translate");

afterEach(() => EditorCore.reset());

function open(main: VideoElement[], music: AudioElement[] = []) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = [scene("main", {
		overlay: [],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
		audio: [{ id: "t-music", name: "Audio", type: "audio", muted: false, elements: music }],
	})];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const clips = (editor: ReturnType<typeof open>) => {
	const tracks = editor.scenes.getActiveScene().tracks;
	return [...tracks.main.elements, ...(tracks.audio[0]?.elements ?? [])].map((element) => ({
		id: element.id, start: element.startTime / t(1), duration: element.duration / t(1), retime: (element as VideoElement).retime,
	}));
};
const ref = (trackId: string, element: TimelineElement) => ({ trackId, element });

test("several clips get one speed in one Undo step, each keeping its own pitch choice (#1450)", () => {
	const voice = { ...audio("voice", 0, 2), retime: { rate: 1.5, maintainPitch: true } } as AudioElement;
	const editor = open([video("a", 0, 2), video("b", 2, 2)], [voice]);
	const picked = [ref("t-main", video("a", 0, 2)), ref("t-main", video("b", 2, 2)), ref("t-music", voice)];
	expect(editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips: picked, rate: 2 }) })).toEqual({ changed: 3, overlap: 0, locked: 0 });
	expect(clips(editor)).toEqual([
		{ id: "a", start: 0, duration: 1, retime: { rate: 2, maintainPitch: false } },
		{ id: "b", start: 2, duration: 1, retime: { rate: 2, maintainPitch: false } },
		{ id: "voice", start: 0, duration: 1.5, retime: { rate: 2, maintainPitch: true } },
	]);
	editor.command.undo();
	expect(clips(editor).map(({ duration }) => duration)).toEqual([2, 2, 2]);
	expect(editor.command.canUndo()).toBe(false);
});

test("without Ripple a clip that would overlap the next keeps its speed; with Ripple the clips after it move (#1450)", () => {
	const editor = open([video("a", 0, 2), video("b", 2, 2), { ...video("c", 9, 1), locked: true } as VideoElement]);
	const picked = [ref("t-main", video("a", 0, 2)), ref("t-main", video("b", 2, 2)), ref("t-main", video("c", 9, 1))];
	// Half speed: a would run into b; b has room up to c; c is locked.
	expect(editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips: picked, rate: 0.5 }) })).toEqual({ changed: 1, overlap: 1, locked: 1 });
	expect(clips(editor).map(({ id, start, duration }) => [id, start, duration])).toEqual([["a", 0, 2], ["b", 2, 4], ["c", 9, 1]]);
	editor.command.undo();
	editor.command.isRippleEnabled = true;
	expect(editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips: picked.slice(0, 2), rate: 0.5 }) })).toEqual({ changed: 2, overlap: 0, locked: 0 });
	// b is retimed where a pushed it.
	expect(clips(editor).map(({ id, start, duration }) => [id, start, duration])).toEqual([["a", 0, 4], ["b", 4, 4], ["c", 9, 1]]);
});

test("a committed speed preview marks only the retimed clips' speed and length as the person's (#1450)", () => {
	const agent = (id: string, start: number) => ({ ...video(id, start, 2), agentId: `agent-${id}` }) as VideoElement;
	const picture = { ...agent("a", 0), isSourceAudioEnabled: false } as VideoElement;
	const sound = { ...audio("s", 0, 2), mediaId: picture.mediaId, agentId: "agent-s" } as AudioElement;
	const editor = open([picture, agent("b", 2), agent("c", 4)], [sound]);
	editor.command.isRippleEnabled = true;
	const picked = [ref("t-main", picture), ref("t-main", agent("b", 2))];
	editor.timeline.previewElementsRetime({ updates: speedUpdates({ clips: picked, rate: 0.5 }) });
	editor.timeline.commitPreview();
	const tracks = editor.scenes.getActiveScene().tracks;
	const marks = Object.fromEntries([...tracks.main.elements, ...tracks.audio[0].elements].map((element) => [element.id, [...(element.humanFields ?? [])].sort()]));
	// c only moved with the ripple, and the sound only followed its video: the agent may still change them.
	expect(marks).toEqual({ a: ["duration", "retime"], b: ["duration", "retime"], c: [], s: [] });
	expect(clips(editor).find(({ id }) => id === "s")?.duration).toBe(4);
});

test("the separated audio of a selected video goes with the video, also when the video keeps its speed (#1450)", () => {
	const picture = { ...video("v", 0, 2), isSourceAudioEnabled: false } as VideoElement;
	const sound = { ...audio("s", 0, 2), mediaId: picture.mediaId } as AudioElement;
	const editor = open([picture, video("w", 2, 2)], [sound]);
	const selection = [{ trackId: "t-main", elementId: "v" }, { trackId: "t-music", elementId: "s" }];
	const picked = speedClips(editor.timeline.getElementsWithTracks({ elements: selection }));
	expect(picked.map(({ element }) => element.id)).toEqual(["v"]);
	// No room for the video at half speed: both keep theirs, still in sync.
	expect(editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips: picked, rate: 0.5 }) })).toEqual({ changed: 0, overlap: 1, locked: 0 });
	expect(clips(editor).map(({ id, duration }) => [id, duration])).toEqual([["v", 2], ["w", 2], ["s", 2]]);
	// With room: the sound follows the video.
	expect(editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips: picked, rate: 2 }) })).toMatchObject({ changed: 1 });
	expect(clips(editor).map(({ id, duration }) => [id, duration])).toEqual([["v", 1], ["w", 2], ["s", 1]]);
	// The video locked: its sound is still left to it.
	const locked = [{ track: { id: "t-main", locked: true }, element: picture }, { track: { id: "t-music" }, element: sound }] as never;
	expect(speedClips(locked)).toEqual([]);
	// A sound clip on its own (not its video's) is changed as any clip.
	expect(speedClips([{ track: { id: "t-music" }, element: { ...sound, startTime: t(5) } }] as never).map(({ element }) => element.id)).toEqual(["s"]);
});

test("the field shows the shared speed, else Mixed, and says which clips kept theirs (#1450)", async () => {
	const fast = { ...video("f", 0, 1), retime: { rate: 2 } } as VideoElement;
	expect(sharedRate([{ element: fast }, { element: { ...fast, id: "g" } }])).toBe(2);
	expect(sharedRate([{ element: fast }, { element: video("n", 0, 1) }])).toBeNull();
	expect(sharedRate([{ element: video("m", 0, 1) }, { element: video("n", 0, 1) }])).toBe(1);
	const en = createTranslator("en");
	expect(speedSkippedNotes({ counts: { changed: 1, overlap: 2, locked: 1 }, t: en })).toEqual([
		"2 clip(s) kept their speed: it would overlap the next clip. Enable Ripple or make room on the track.",
		"1 clip(s) kept their speed: it would change or run into a locked clip.",
	]);
	expect(speedSkippedNotes({ counts: { changed: 3, overlap: 0, locked: 0 }, t: en })).toEqual([]);
	const panel = (await Bun.file(new URL("../../components/editor/panels/properties/index.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(panel).toContain("<MultiSpeedControl refs={selectedElements} />");
	const section = (await Bun.file(new URL("./multi-speed.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(section).toContain("const clips = speedClips(editor.timeline.getElementsWithTracks({ elements: [...refs] }));");
	// The number follows a drag, and no "x" sits over the Mixed placeholder.
	expect(section).toContain("const shown = dragged !== null ? rateToDisplay({ rate: dragged }) : draft.displayValue;");
	expect(section).toContain('suffix={shown ? "x" : undefined}');
	expect(section).toContain('placeholder={shared === null ? t("properties.animationMixed") : undefined}');
	expect(section).toContain("scrubStart={DEFAULT_RETIME_RATE}");
});

test("a clip with a speed ramp has no shared speed, and one speed for all replaces the ramp", () => {
	const points = [{ time: t(0), rate: 1 }, { time: t(1), rate: 1 }];
	const ramped = { ...video("a", 0, 2), retime: { rate: 1, points, muteRamp: true, maintainPitch: true } } as VideoElement;
	const picked = [ref("t-main", ramped), ref("t-main", video("b", 2, 2))];
	expect(sharedRate(picked)).toBeNull();
	expect(sharedRate([picked[1]])).toBe(1);
	expect(speedUpdates({ clips: picked, rate: 2 }).map(({ retime }) => retime)).toEqual([{ rate: 2, maintainPitch: true }, { rate: 2, maintainPitch: false }]);
});
