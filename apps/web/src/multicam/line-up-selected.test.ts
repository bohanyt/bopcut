import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { audio, fixture, getHost, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, TimelineElement } from "@/timeline";
import type { LinedRecording } from "./line-up-answer";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { getBrowserTranslator } = await import("@/i18n/browser");
const { createTranslator } = await import("@/i18n/translate");
const { TICKS_PER_SECOND } = await import("@/wasm");
const { canLineUp, lineUpNotes, lineUpNotice, lineUpSelected, useLiningUp } = await import("./line-up-selected");

const FPS = { numerator: 30, denominator: 1 };
const en = createTranslator("en");
const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	useLiningUp.setState({ running: false });
	EditorCore.reset();
});

/** Two cameras and a microphone (which started first), open in the editor; `silent` files have no sound. */
function open(silent: string[] = [], more: TimelineElement[] = []) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = {
		overlay: [{ id: "t-b", name: "B", type: "video", muted: false, hidden: false, elements: [video("cam-2", 3, 50)] }, { id: "t-x", name: "X", type: "text", hidden: false, elements: [text("title", 0, 2)] }],
		main: { ...host.tracks.main, elements: [video("cam-1", 0, 60)] },
		audio: [{ ...host.tracks.audio[0], id: "t-mic", elements: [audio("mic", 1, 70), ...more] }],
	} as SceneTracks;
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const assets = ["cam-1", "cam-2", "mic"].map((name) => ({ id: `media-${name}`, name, type: name === "mic" ? "audio" : "video", hasAudio: !silent.includes(name) }));
	const media = spyOn(editor.media, "getAssets").mockReturnValue(assets as never);
	const told: { kind: string; title: string; description?: string; id?: unknown }[] = [];
	const spies = (["loading", "success", "warning", "info", "error"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((title: string, options?: { description?: string; id?: unknown; action?: { onClick: () => void } }) => {
		told.push({ kind, title, ...(options?.description && { description: options.description }), ...(options?.id !== undefined && { id: options.id }) });
		if (options?.action) state.cancel = options.action.onClick;
		return 7;
	}) as never));
	cleanups.push(() => [media, ...spies].forEach((spy) => spy.mockRestore()));
	const state: { cancel?: () => void } = {};
	return { editor, told, state };
}
const CLIPS = [{ trackId: "t-main", elementId: "cam-1" }, { trackId: "t-b", elementId: "cam-2" }, { trackId: "t-mic", elementId: "mic" }];
const starts = (tracks: SceneTracks) => Object.fromEntries([...tracks.overlay, tracks.main, ...tracks.audio].flatMap(({ elements }) => elements.map((each) => [each.id, [each.startTime / TICKS_PER_SECOND, each.trimStart / TICKS_PER_SECOND]])));
const FOUND: LinedRecording[] = [{ id: "media-mic", group: 0, at: 0 }, { id: "media-cam-1", group: 0, at: 2 }, { id: "media-cam-2", group: 0, at: 6.5, drift: 0.2, agreement: 1 }];
/** A server that answers with these recordings (or an error) after `meanwhile` ran. */
const server = (recordings: LinedRecording[] | string, meanwhile?: () => void) => {
	const asked: unknown[] = [];
	const fetchImpl = (async (_url: string, init?: { body?: string }) => {
		asked.push(JSON.parse(init?.body ?? "{}"));
		meanwhile?.();
		return typeof recordings === "string" ? Response.json({ error: recordings }, { status: 400 }) : Response.json({ recordings });
	}) as typeof fetch;
	return { asked, fetchImpl };
};

test("the menu has it for two or more recordings, not for a title beside one", () => {
	const { tracks } = open().editor.scenes.getActiveScene();
	expect(canLineUp(tracks, CLIPS)).toBe(true);
	expect(canLineUp(tracks, [CLIPS[0], { trackId: "t-x", elementId: "title" }])).toBe(false);
	expect(canLineUp(tracks, [CLIPS[0]])).toBe(false);
});

describe("lining up the selection", () => {
	test("is one Undo step with its own name, selects the recordings, and tells who was trimmed and who drifts", async () => {
		const { editor, told } = open();
		const t = getBrowserTranslator();
		const before = starts(editor.scenes.getActiveScene().tracks);
		const { asked, fetchImpl } = server(FOUND);
		await lineUpSelected({ editor, clips: CLIPS, fetchImpl });
		expect(asked).toEqual([{ projectId: "p", media: ["media-cam-1", "media-cam-2", "media-mic"] }]);
		expect(starts(editor.scenes.getActiveScene().tracks)).toEqual({ ...before, "cam-2": [4.5, 0], mic: [0, 2] });
		expect(editor.selection.getSelectedElements().map(({ elementId }) => elementId).sort()).toEqual(["cam-1", "cam-2", "mic"]);
		expect(told).toEqual([
			{ kind: "loading", title: t("lineUp.running", { count: 3 }) },
			{ kind: "success", title: t("lineUp.done", { count: 2, anchor: "cam-1" }), id: 7, description: `${t("lineUp.drifts", { name: "cam-2", frames: 3 })}\n${t("lineUp.trimmed", { name: "mic" })}` },
		]);
		expect(editor.command.getUndoLabel()).toBe("history.lineUp");
		editor.command.undo();
		expect(starts(editor.scenes.getActiveScene().tracks)).toEqual(before);
		expect(useLiningUp.getState().running).toBe(false);
	});

	test("starts from where the clips are once the server answers, and adds no step when nothing moves", async () => {
		const { editor, told } = open();
		const t = getBrowserTranslator();
		const moved = () => editor.timeline.updateElements({ updates: [{ trackId: "t-b", elementId: "cam-2", patch: { startTime: 4.5 * TICKS_PER_SECOND } as never }] });
		await lineUpSelected({ editor, clips: CLIPS.slice(0, 2), fetchImpl: server(FOUND, moved).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "info", title: t("lineUp.already") });
		expect(editor.command.getUndoLabel()).not.toBe("history.lineUp");
	});

	test("stops when a recording was deleted meanwhile, when cancelled, and when the server cannot", async () => {
		const { editor, told, state } = open();
		const t = getBrowserTranslator();
		const before = editor.scenes.getActiveScene().tracks;
		await lineUpSelected({ editor, clips: CLIPS, fetchImpl: server("The file of cam-2 is not stored with the project.").fetchImpl });
		expect(told.at(-1)).toEqual({ kind: "error", title: t("lineUp.failed"), id: 7, description: t("lineUp.notStored", { name: "cam-2" }) });
		await lineUpSelected({ editor, clips: CLIPS, fetchImpl: server(FOUND, () => state.cancel?.()).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "info", title: t("lineUp.cancelled") });
		await lineUpSelected({ editor, clips: CLIPS, fetchImpl: (async () => { throw new TypeError("Failed to fetch"); }) as never });
		expect(told.at(-1)).toMatchObject({ kind: "error", description: t("lineUp.noAnswer") });
		expect(editor.scenes.getActiveScene().tracks).toBe(before);
		await lineUpSelected({ editor, clips: CLIPS.slice(0, 2), fetchImpl: server(FOUND, () => editor.timeline.deleteElements({ elements: [CLIPS[1]] })).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "info", title: t("lineUp.changed") });
	});

	test("waits for a drag to end, and Cancel does not", async () => {
		const { editor, told, state } = open();
		const dragging = spyOn(editor.timeline, "isPreviewActive").mockReturnValue(true);
		cleanups.push(() => dragging.mockRestore());
		const before = editor.scenes.getActiveScene().tracks;
		const run = lineUpSelected({ editor, clips: CLIPS, fetchImpl: server(FOUND).fetchImpl });
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(editor.scenes.getActiveScene().tracks).toBe(before);
		expect(useLiningUp.getState().running).toBe(true);
		state.cancel?.();
		await run;
		expect(told.at(-1)).toMatchObject({ kind: "info", title: getBrowserTranslator()("lineUp.cancelled") });
		expect(editor.scenes.getActiveScene().tracks).toBe(before);
	});

	test("asks nobody when fewer than two have sound, and says which has none", async () => {
		const { editor, told } = open(["cam-2"]);
		const t = getBrowserTranslator();
		const { asked, fetchImpl } = server(FOUND);
		await lineUpSelected({ editor, clips: CLIPS.slice(0, 2), fetchImpl });
		expect(asked).toEqual([]);
		expect(told).toEqual([{ kind: "info", title: t("lineUp.tooFew"), description: t("lineUp.noSound", { name: "cam-2" }) }]);
	});

	test("takes up to 12 recordings at once", async () => {
		const many = Array.from({ length: 12 }, (_, i) => ({ ...audio(`take-${i}`, 80 + i * 2, 1), mediaId: "media-mic-" + i }) as TimelineElement);
		const { editor, told } = open([], many);
		const assets = editor.media.getAssets();
		(editor.media.getAssets as ReturnType<typeof mock>).mockReturnValue([...assets, ...many.map((each) => ({ id: (each as { mediaId: string }).mediaId, hasAudio: true }))]);
		const { asked, fetchImpl } = server(FOUND);
		await lineUpSelected({ editor, clips: [CLIPS[0], ...many.map(({ id }) => ({ trackId: "t-mic", elementId: id }))], fetchImpl });
		expect(asked).toEqual([]);
		expect(told).toEqual([{ kind: "info", title: getBrowserTranslator()("lineUp.tooMany", { count: 13, max: 12 }) }]);
	});
});

describe("the notice", () => {
	const row = { mediaId: "m", name: "Cam 2", clips: [], by: 1 };
	const anchor = { mediaId: "a", name: "Cam 1", clips: [], by: 0 };
	test("names the one recording, or counts them, without the one that stays", () => {
		expect(lineUpNotice({ anchor, rows: [row], moved: 1 }, en)).toEqual({ kind: "success", title: "Cam 2 is lined up with Cam 1" });
		expect(lineUpNotice({ anchor, rows: [row, { ...row, by: 0 }, { ...row, why: "weak" }], moved: 1 }, en).title).toBe("2 recordings are lined up with Cam 1");
		expect(lineUpNotice({ anchor, rows: [{ ...row, why: "weak" }], moved: 0 }, en)).toEqual({ kind: "warning", title: "None of the sounds match. Nothing was moved." });
	});
	test("says nothing of a drift under a frame, and why each other recording stayed", () => {
		expect(lineUpNotes([{ ...row, drift: 0.03 }], FPS, en)).toEqual([]);
		expect(lineUpNotes([{ ...row, drift: -0.1 }, { ...row, name: "Phone", why: "weak", drift: 0.4 }], FPS, en)).toEqual([
			"Cam 2 slowly drifts: it is about 2 frames off at its start and end.", "Not sure where Phone belongs, so it was left alone. Move it by eye.",
		]);
	});
});
