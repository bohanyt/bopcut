import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { CompoundElement, TimelineElement } from "@/timeline";
import { buildDefaultScene } from "@/timeline/scenes";
import { t as ticks, video } from "@/timeline/__tests__/compound-fixtures";
import type { LinedRecording } from "./line-up-answer";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { getBrowserTranslator } = await import("@/i18n/browser");
const { createMulticamFromMedia, mediaForMulticam, useNotLinedUp } = await import("./create-selected");
const { useLiningUp } = await import("./line-up-selected");
const { closeAngles, useAngles } = await import("./angles-store");

const FPS = { numerator: 30, denominator: 1 };
const asset = (id: string, type: "video" | "audio" | "image", more: object = {}) => ({ id, name: `${id}.${type === "audio" ? "wav" : "mp4"}`, type, hasAudio: true, duration: 60, file: new File([], id), ...more });
const HOST = asset("host", "video", { width: 1280, height: 720, fps: 25 });
const GUEST = asset("guest", "video", { width: 1920, height: 1080, fps: 25, duration: 50 });
const MIC = asset("mic", "audio", { duration: 68 });
const FOUND: LinedRecording[] = [{ id: "mic", group: 0, at: 0, range: 40 }, { id: "host", group: 0, at: 2, range: 10 }, { id: "guest", group: 0, at: -3, range: 30 }];
const IDS = ["host", "guest", "mic"];

let told: { kind: string; title: string; description?: string }[] = [];
const spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
	EditorCore.reset();
	told = [];
	for (const kind of ["loading", "success", "warning", "info", "error"] as const) {
		spies.push(spyOn(toast, kind).mockImplementation(((title: string, options?: { description?: string }) => {
			told.push({ kind, title, ...(options?.description && { description: options.description }) });
			return 7;
		}) as never));
	}
	spies.push(spyOn(toast, "dismiss").mockImplementation((() => 7) as never));
});
afterEach(() => {
	for (const spy of spies.splice(0)) spy.mockRestore();
	useNotLinedUp.setState({ question: null });
	closeAngles();
	useLiningUp.setState({ running: false });
	EditorCore.reset();
});

/** A project with these clips on Main and the files in Media. */
function open(onMain: TimelineElement[] = [], assets: object[] = [HOST, GUEST, MIC, asset("photo", "image")]) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const main = buildDefaultScene({ name: "Main scene", isMain: true });
	const scenes = [{ ...main, id: "main", tracks: { ...main.tracks, main: { ...main.tracks.main, id: "t-main", elements: onMain } } }] as never;
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1080, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: assets as never });
	return {
		editor,
		content: () => editor.scenes.getScenes().find(({ multicam }) => multicam),
		clips: () => { const { overlay, main: row, audio } = editor.scenes.getActiveScene().tracks; return [...overlay, row, ...audio].flatMap((track) => (track.elements as TimelineElement[]).map((element) => ({ track: track.id, element }))); },
	};
}
const server = (found: LinedRecording[], meanwhile: () => void = () => {}) => (async () => { meanwhile(); return Response.json({ recordings: found }); }) as never as typeof fetch;
const starts = (tracks: readonly { name: string; elements: readonly { startTime: number; trimStart: number }[] }[]) => tracks.map(({ name, elements }) => [name, elements[0].startTime / ticks(1), elements[0].trimStart / ticks(1)]);

test("files in Media can become one when they are two or more recordings with a video among them", () => {
	const { editor } = open();
	expect(mediaForMulticam(editor, IDS)?.map(({ id }) => id)).toEqual(IDS);
	expect(mediaForMulticam(editor, ["host"])).toBeNull();
	expect(mediaForMulticam(editor, ["host", "photo"])).toBeNull();
	expect(mediaForMulticam(editor, ["mic", "gone"])).toBeNull();
});

describe("a multicam clip straight from Media", () => {
	test("sets up an empty project from the first video, lines up without losing a start, and is one Undo step", async () => {
		const { editor, content, clips } = open();
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND) });
		const t = getBrowserTranslator();
		expect(told.at(-1)).toEqual({ kind: "success", title: t("multicam.ready", { count: 2, name: "mic" }), description: t("multicam.readyHint") });
		// The guest started first: 3 s before the microphone and 5 s before the host.
		expect(starts(content()!.tracks.overlay)).toEqual([["host", 5, 0], ["guest", 0, 0]]);
		expect(starts(content()!.tracks.audio)).toEqual([["mic", 3, 0]]);
		expect(content()!.multicam!.angles).toEqual(content()!.tracks.overlay.map(({ id }) => id));
		expect(content()).not.toHaveProperty("compoundOrigin");
		// One piece on Main, from where angle 1 and the microphone both run.
		const [{ track, element }, ...others] = clips();
		expect(others).toEqual([]);
		expect([track, element.startTime, element.trimStart / ticks(1)]).toEqual(["t-main", 0 as never, 5]);
		expect((element as CompoundElement).angle).toBe(content()!.multicam!.angles[0]);
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: track, elementId: element.id }]);
		expect(useAngles.getState().open).toBe(true);
		expect(editor.project.getActive().settings).toMatchObject({ fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1280, height: 720 } });
		expect(editor.command.getUndoLabel()).toBe("history.createMulticam");

		const made = editor.scenes.getScenes();
		editor.command.undo();
		expect(clips()).toEqual([]);
		expect(content()).toBeUndefined();
		expect(editor.project.getActive().settings).toMatchObject({ fps: FPS, canvasSize: { width: 1080, height: 1080 } });
		expect(editor.command.canUndo()).toBe(false);
		editor.command.redo();
		expect(editor.scenes.getScenes().map(({ id, tracks }) => ({ id, tracks }))).toEqual(made.map(({ id, tracks }) => ({ id, tracks })));
	});

	test("keeps the start of every part of a chain, where the first and the last share nothing", async () => {
		const { editor, content } = open([], [HOST, GUEST, asset("late", "video", { duration: 50 })]);
		const chain: LinedRecording[] = [{ id: "host", group: 0, at: 0, range: 10 }, { id: "guest", group: 0, at: -45, range: 30 }, { id: "late", group: 0, at: -90, range: 20 }];
		await createMulticamFromMedia({ editor, mediaIds: ["host", "guest", "late"], fetchImpl: server(chain) });
		expect(starts(content()!.tracks.overlay)).toEqual([["host", 90, 0], ["guest", 45, 0], ["late", 0, 0]]);
	});

	test("goes to the playhead as it was when asked, over what is there, and leaves the project's frame alone", async () => {
		const { editor, clips } = open([video("bg", 0, 30)]);
		editor.playback.seek({ time: ticks(10) });
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND, () => editor.playback.seek({ time: ticks(20) })) });
		expect(clips().map(({ track, element }) => [track === "t-main", element.startTime / ticks(1)])).toEqual([[false, 10], [true, 0]]);
		expect(editor.project.getActive().settings).toMatchObject({ fps: FPS, canvasSize: { width: 1080, height: 1080 } });
	});

	test("in a vertical frame the notice fills it with every camera in one press; in a fitting one it has no button", async () => {
		const { editor, content } = open([video("bg", 0, 5)]);
		editor.project.updateSettings({ settings: { canvasSize: { width: 1080, height: 1920 } }, pushHistory: false });
		const action = () => (toast.success as unknown as { mock: { calls: [string, { action?: { label: string; onClick: () => void } }][] } }).mock.calls.at(-1)![1].action;
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND) });
		expect(action()!.label).toBe(getBrowserTranslator()("landscapeBar.fill"));
		action()!.onClick();
		expect(content()!.tracks.overlay.map(({ elements }) => Number((elements[0].params["transform.scaleX"] as number).toFixed(2)))).toEqual([3.16, 3.16]);
		expect(editor.command.getUndoLabel()).toBe("history.changeMulticam");

		editor.project.updateSettings({ settings: { canvasSize: { width: 1280, height: 720 } }, pushHistory: false });
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND) });
		expect(action()).toBeUndefined();
	});

	test("Make normal clips puts the recordings on the timeline", async () => {
		const { editor, content, clips } = open();
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND) });
		editor.timeline.ungroupCompounds(editor.selection.getSelectedElements());
		expect(content()).toBeUndefined();
		expect(clips().map(({ element }) => [element.type, element.startTime / ticks(1), element.trimStart / ticks(1)])).toEqual([["video", 0, 0], ["audio", 0, 2]]);
	});

	test("asks about a recording it is not sure of, which then starts with the longest", async () => {
		const { editor, content, clips } = open();
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND.map((one) => (one.id === "guest" ? { ...one, group: 1 } : one))) });
		expect(clips()).toEqual([]);
		expect(useNotLinedUp.getState().question?.notes).toEqual([getBrowserTranslator()("lineUp.weak", { name: "guest.mp4" })]);
		useNotLinedUp.getState().question!.goOn();
		expect(starts(content()!.tracks.overlay)).toEqual([["host", 2, 0], ["guest", 0, 0]]);
		expect(clips()).toHaveLength(1);
	});

	test("makes nothing when a file was deleted meanwhile", async () => {
		const { editor, clips } = open();
		await createMulticamFromMedia({ editor, mediaIds: IDS, fetchImpl: server(FOUND, () => editor.media.setAssets({ assets: [HOST, MIC] as never })) });
		expect(clips()).toEqual([]);
		expect(told.at(-1)).toEqual({ kind: "info", title: getBrowserTranslator()("lineUp.changed") });
	});
});
