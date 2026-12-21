import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { EditorCore as EditorCoreType } from "@/core";
import type { MediaBeats } from "@/media/beats";
import type { SceneTracks, VideoElement } from "@/timeline";
import { audio, fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { getBrowserTranslator } = await import("@/i18n/browser");
const { storageService } = await import("@/services/storage/service");
const { TICKS_PER_SECOND } = await import("@/wasm");
const { cutClipsOnBeats, showBeats, useFindingBeats } = await import("./clip-beats");

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	useFindingBeats.setState({ media: [] });
	EditorCore.reset();
});

const BEATS: MediaBeats = { at: [1, 2, 3, 4, 5, 6, 7, 8], bar: 0 };
const image = (id: string, start: number, duration: number) => ({ ...video(id, start, duration), type: "image" }) as unknown as VideoElement;

/** Three pictures on Main over a song, open in the editor. */
function open(beats?: MediaBeats) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = {
		overlay: [],
		main: { ...host.tracks.main, elements: [image("a", 0, 5), image("b", 5, 5), image("c", 10, 5)] },
		audio: [{ ...host.tracks.audio[0], id: "t-song", elements: [audio("song", 0, 9)] }],
	} as SceneTracks;
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	(editor.media as unknown as { assets: unknown[] }).assets = [{ id: "media-song", name: "Song", type: "audio", ...(beats && { beats }) }];
	const stored: unknown[] = [];
	const store = spyOn(storageService, "setMediaBeats").mockImplementation(async (input) => { stored.push(input); });
	const told: { kind: string; title: string; description?: string }[] = [];
	const state: { cancel?: () => void } = {};
	const spies = (["loading", "success", "info", "error"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((title: string, options?: { description?: string; action?: { onClick: () => void } }) => {
		told.push({ kind, title, ...(options?.description && { description: options.description }) });
		if (options?.action) state.cancel = options.action.onClick;
		return 7;
	}) as never));
	cleanups.push(() => [store, ...spies].forEach((spy) => spy.mockRestore()));
	const beatsNow = () => editor.media.getAssets()[0].beats;
	return { editor, stored, told, state, beatsNow };
}

function server(answer: unknown, status = 200, meanwhile?: () => void) {
	const asked: unknown[] = [];
	const fetchImpl = (async (url: string, init?: { body?: string }) => {
		asked.push([url, JSON.parse(init?.body ?? "{}")]);
		meanwhile?.();
		return Response.json(answer, { status });
	}) as typeof fetch;
	return { asked, fetchImpl };
}

describe("Show beats", () => {
	test("finds them once, keeps them with the file, and hides and shows them again without asking", async () => {
		const { editor, stored, told, beatsNow } = open();
		const t = getBrowserTranslator();
		const { asked, fetchImpl } = server({ beats: BEATS });
		const run = showBeats({ editor, mediaId: "media-song", show: true, fetchImpl });
		// A second press meanwhile starts nothing.
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl });
		await run;
		expect(asked).toEqual([["/api/agent/beats", { projectId: "p", mediaId: "media-song" }]]);
		expect(beatsNow()).toEqual(BEATS);
		expect(told).toEqual([
			{ kind: "loading", title: t("beats.finding", { name: "Song" }) },
			{ kind: "success", title: t("beats.found", { count: 8 }), description: t("beats.foundHint") },
		]);
		await showBeats({ editor, mediaId: "media-song", show: false, fetchImpl });
		expect(beatsNow()).toEqual({ ...BEATS, hidden: true });
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl });
		expect(beatsNow()).toEqual(BEATS);
		expect(asked).toHaveLength(1);
		expect(stored).toEqual([BEATS, { ...BEATS, hidden: true }, BEATS].map((beats) => ({ projectId: "p", id: "media-song", beats })));
		expect(useFindingBeats.getState().media).toEqual([]);
	});

	test("says when there is no steady beat, when it cannot be read, and nothing when cancelled", async () => {
		const { editor, stored, told, state, beatsNow } = open();
		const t = getBrowserTranslator();
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl: server({ error: "The file of Song is not stored with the project." }, 400).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "error", title: t("beats.failed", { name: "Song" }) });
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl: server({ beats: { at: [3, 1], bar: 0 } }).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "error" });
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl: server({ beats: BEATS }, 200, () => state.cancel?.()).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "loading" });
		expect([beatsNow(), stored]).toEqual([undefined, []]);
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl: server({ beats: { at: [], bar: 0 } }).fetchImpl });
		expect(told.at(-1)).toMatchObject({ kind: "info", title: t("beats.none", { name: "Song" }) });
	});

	test("beats of a sound that is not heard any more are not kept", async () => {
		const { editor, stored, beatsNow } = open();
		const { fetchImpl } = server({ beats: BEATS }, 200, () => editor.media.setMediaAudioTrack({ id: "media-song", track: 1, tracks: 2 }));
		await showBeats({ editor, mediaId: "media-song", show: true, fetchImpl });
		expect([beatsNow(), stored]).toEqual([undefined, []]);
	});
});

describe("Cut on the beats", () => {
	const clips = ["a", "b", "c"].map((elementId) => ({ trackId: "t-main", elementId }));
	const spans = (editor: EditorCoreType) => editor.scenes.getActiveScene().tracks.main.elements.map(({ startTime, duration }) => [startTime / TICKS_PER_SECOND, duration / TICKS_PER_SECOND]);

	test("is one Undo step with its own name", () => {
		const { editor, told } = open(BEATS);
		expect(cutClipsOnBeats({ editor, clips, every: 2 })).toBe(true);
		expect(spans(editor)).toEqual([[0, 1], [1, 2], [3, 2]]);
		expect(editor.command.getUndoLabel()).toBe("history.cutOnBeats");
		expect(told).toEqual([]);
		editor.command.undo();
		expect(spans(editor)).toEqual([[0, 5], [5, 5], [10, 5]]);
	});

	test("says how many clips are not on a beat, and changes nothing where there are none", () => {
		const { editor, told } = open({ at: [1, 2], bar: 0 });
		const t = getBrowserTranslator();
		cutClipsOnBeats({ editor, clips, every: 1 });
		expect(spans(editor)).toEqual([[0, 1], [1, 1], [2, 5]]);
		expect(told).toEqual([{ kind: "info", title: t("beats.offBeat", { count: 1 }) }]);
		editor.command.undo();
		editor.media.setMediaBeats({ id: "media-song", beats: undefined });
		expect(cutClipsOnBeats({ editor, clips, every: 1 })).toBe(false);
		expect(told.at(-1)).toEqual({ kind: "info", title: t("beats.cannotCut") });
	});
});
