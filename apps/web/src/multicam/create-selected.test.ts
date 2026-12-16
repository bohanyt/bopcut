import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { TimelineElement, TScene } from "@/timeline";
import { getHost, t as ticks, text } from "@/timeline/__tests__/compound-fixtures";
import { CLIPS, FPS, pieceOf, recordings } from "./__tests__/multicam-fixtures";
import type { LinedRecording } from "./line-up-answer";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { getBrowserTranslator } = await import("@/i18n/browser");
const { canCreateMulticam, createMulticamSelected, useNotLinedUp } = await import("./create-selected");
const { useLiningUp } = await import("./line-up-selected");
const { closeAngles, useAngles } = await import("./angles-store");

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	useNotLinedUp.setState({ question: null });
	closeAngles();
	useLiningUp.setState({ running: false });
	EditorCore.reset();
});

function open(silent: string[] = [], change: (scenes: TScene[]) => void = () => {}) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = recordings();
	change(scenes);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const media = spyOn(editor.media, "getAssets").mockReturnValue(["cam-1", "cam-2", "mic"].map((name) => ({ id: `media-${name}`, name, type: name === "mic" ? "audio" : "video", hasAudio: !silent.includes(name) })) as never);
	const told: { kind: string; title: string; description?: string }[] = [];
	const spies = (["loading", "success", "warning", "info", "error"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((title: string, options?: { description?: string }) => {
		told.push({ kind, title, ...(options?.description && { description: options.description }) });
		return 7;
	}) as never));
	const dismiss = spyOn(toast, "dismiss").mockImplementation((() => 7) as never);
	cleanups.push(() => [media, dismiss, ...spies].forEach((spy) => spy.mockRestore()));
	return { editor, told, dismiss, content: () => editor.scenes.getScenes().find(({ multicam }) => multicam) };
}
const FOUND: LinedRecording[] = [{ id: "media-cam-1", group: 0, at: 0, range: 10 }, { id: "media-cam-2", group: 0, at: 6, range: 30 }, { id: "media-mic", group: 0, at: -2, range: 40 }];
const contents = (scenes: readonly TScene[]) => scenes.map(({ id, tracks, multicam }) => ({ id, tracks, multicam }));
const server = (found: LinedRecording[]) => (async () => Response.json({ recordings: found })) as never as typeof fetch;

test("the menu has it for two or more recordings with a video among them", () => {
	const { tracks } = open().editor.scenes.getActiveScene();
	expect(canCreateMulticam(tracks, CLIPS)).toBe(true);
	expect(canCreateMulticam(tracks, CLIPS.slice(1))).toBe(true);
	expect(canCreateMulticam(tracks, [CLIPS[2]])).toBe(false);
});

describe("making the clip", () => {
	test("lines the recordings up and puts them in one clip, in one Undo step, and says what it chose", async () => {
		const { editor, told, content } = open();
		const t = getBrowserTranslator();
		const before = contents(editor.scenes.getScenes());
		await createMulticamSelected({ editor, clips: CLIPS, fetchImpl: server(FOUND) });
		expect(told.at(-1)).toEqual({ kind: "success", title: t("multicam.ready", { count: 2, name: "Mic" }), description: t("multicam.readyHint") });
		expect(useAngles.getState().open).toBe(true);
		// The second camera was moved from 4.5 s to where its sound matches.
		expect(content()!.tracks.overlay.map(({ name, elements }) => [name, elements[0].startTime / ticks(1)])).toEqual([["Host", 0], ["Guest", 6]]);
		const piece = pieceOf(editor.scenes.getScenes());
		expect(editor.selection.getSelectedElements().map(({ elementId }) => elementId)).toEqual([piece.id]);
		expect(editor.command.getUndoLabel()).toBe("history.createMulticam");
		editor.command.undo();
		expect(contents(editor.scenes.getScenes())).toEqual(before);
	});

	test("without a microphone the camera nearest to the voice is heard", async () => {
		const { editor, told } = open();
		const t = getBrowserTranslator();
		await createMulticamSelected({ editor, clips: CLIPS.slice(0, 2), fetchImpl: server(FOUND.slice(0, 2)) });
		expect(told.at(-1)?.title).toBe(t("multicam.ready", { count: 2, name: "Guest" }));
	});

	test("asks first when one could not be lined up, and then keeps it where it was", async () => {
		const { editor, told, dismiss, content } = open();
		const t = getBrowserTranslator();
		await createMulticamSelected({ editor, clips: CLIPS, fetchImpl: server(FOUND.map((one) => (one.id === "media-mic" ? { ...one, group: 1 } : one))) });
		expect(content()).toBeUndefined();
		expect(dismiss).toHaveBeenCalled();
		expect(useNotLinedUp.getState().question?.notes).toEqual([t("lineUp.weak", { name: "Mic.wav" })]);
		useNotLinedUp.getState().question!.goOn();
		// The sure one went to its place all the same.
		expect(content()!.tracks.overlay.map(({ elements }) => elements[0].startTime / ticks(1))).toEqual([0, 6]);
		expect(content()!.tracks.audio[0].elements[0].startTime).toBe(0 as never);
		expect(told.at(-1)?.kind).toBe("success");
		editor.command.undo();
		expect(content()).toBeUndefined();
	});

	test("asks without asking the server when there is nothing to compare, and uses the timeline as it is by then", async () => {
		const { editor, content } = open(["cam-1", "cam-2"]);
		const t = getBrowserTranslator();
		await createMulticamSelected({ editor, clips: CLIPS, fetchImpl: (() => { throw new Error("asked"); }) as never });
		expect(useNotLinedUp.getState().question?.notes).toEqual([t("lineUp.noSound", { name: "Guest.mp4" }), t("lineUp.noSound", { name: "Host.mp4" })]);
		editor.timeline.updateElements({ updates: [{ trackId: "t-b", elementId: "cam-2", patch: { startTime: ticks(8) } }] });
		useNotLinedUp.getState().question!.goOn();
		expect(content()!.tracks.overlay.map(({ elements }) => elements[0].startTime / ticks(1))).toEqual([0, 8]);
	});

	test("leaves locked recordings and too many angles alone, and says so", async () => {
		const locked = open([], (scenes) => { getHost(scenes).tracks.audio[0].locked = true; });
		await createMulticamSelected({ editor: locked.editor, clips: CLIPS, fetchImpl: server(FOUND) });
		expect(locked.content()).toBeUndefined();
		expect(locked.told).toHaveLength(1);
		for (const cleanup of cleanups.splice(0).reverse()) cleanup();
		EditorCore.reset();
		const refs = Array.from({ length: 9 }, (_, index) => ({ trackId: `o${index}`, elementId: `c${index}` }));
		const many = open([], (scenes) => {
			const { tracks } = getHost(scenes);
			tracks.overlay = refs.map(({ trackId, elementId }) => ({ id: trackId, name: trackId, type: "video", muted: false, hidden: false, elements: [{ ...tracks.main.elements[0], id: elementId, mediaId: elementId } as TimelineElement] })) as never;
		});
		await createMulticamSelected({ editor: many.editor, clips: [CLIPS[0], ...refs], fetchImpl: server(FOUND) });
		expect(many.told).toEqual([{ kind: "info", title: getBrowserTranslator()("multicam.tooManyAngles", { count: 10, max: 9 }) }]);
	});
});

describe("on the timeline", () => {
	const made = async () => {
		const opened = open([], (scenes) => { getHost(scenes).tracks.overlay.unshift({ id: "t-text", name: "Titles", type: "text", hidden: false, elements: [text("title", 5, 2)] } as never); });
		await createMulticamSelected({ editor: opened.editor, clips: CLIPS, fetchImpl: server(FOUND) });
		const { editor } = opened;
		const piece = () => editor.scenes.getActiveScene().tracks.main.elements;
		editor.timeline.splitElements({ elements: [{ trackId: "t-main", elementId: piece()[0].id }], splitTime: ticks(20) });
		return { ...opened, piece, ref: (index: number) => ({ trackId: "t-main", elementId: piece()[index].id }) };
	};
	const shown = (elements: readonly TimelineElement[]) => elements.map((element) => (element.type === "compound" ? element.angle : null));

	test("a piece shows another angle in one step, and choosing the same again adds none", async () => {
		const { editor, piece, ref, content } = await made();
		const [first, second] = content()!.multicam!.angles;
		expect(shown(piece())).toEqual([first, first]);
		expect(editor.timeline.setAngle({ elements: [ref(1)], number: 2 })).toBe(true);
		expect(shown(piece())).toEqual([first, second]);
		expect(editor.command.getUndoLabel()).toBe("history.changeAngle");
		expect(editor.timeline.setAngle({ elements: [ref(1)], number: 2 })).toBe(false);
		editor.command.undo();
		expect(shown(piece())).toEqual([first, first]);
	});

	test("names, order and sound change for every piece in one step each", async () => {
		const { editor, content } = await made();
		const { renamedTrack, heardTrack } = await import("./edit");
		const sceneId = content()!.id;
		const [, second] = content()!.multicam!.angles;
		editor.timeline.changeMulticam({ sceneId, change: (scene) => renamedTrack(scene, second, "Budi") });
		editor.timeline.changeMulticam({ sceneId, change: (scene) => heardTrack(scene, second, true) });
		expect(content()!.tracks.overlay[1]).toMatchObject({ name: "Budi", muted: false });
		expect(editor.command.getUndoLabel()).toBe("history.changeMulticam");
		editor.command.undo();
		expect(content()!.tracks.overlay[1]).toMatchObject({ name: "Budi", muted: true });
	});

	test("several pieces become normal clips in one step", async () => {
		const { editor, piece, ref } = await made();
		editor.timeline.setAngle({ elements: [ref(1)], number: 2 });
		const before = contents(editor.scenes.getScenes());
		editor.timeline.ungroupCompounds([ref(0), ref(1)]);
		expect(piece().map(({ name, type }) => [type, name])).toEqual([["video", "Host.mp4"], ["video", "Guest.mp4"]]);
		expect(editor.scenes.getActiveScene().tracks.audio.flatMap(({ elements }) => elements.map(({ name }) => name))).toEqual(["Mic.wav", "Mic.wav"]);
		editor.command.undo();
		expect(contents(editor.scenes.getScenes())).toEqual(before);
	});
});
