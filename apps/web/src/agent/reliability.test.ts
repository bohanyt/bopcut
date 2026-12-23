import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { GraphicElement, SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

// Stub the GPU modules (unused here) before EditorCore pulls them in; see scene-history.test.ts.
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { applyDraft, agentReadiness } = await import("./bridge");
const { storageService } = await import("@/services/storage/service");
const { buildSceneSnapshot } = await import("./snapshot");
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const el = (type: string, id: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, type, name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {}, ...extra }) as unknown as TimelineElement;
const scene = (id: string, tracks: SceneTracks): TScene => ({ id, name: id, isMain: true, tracks, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) });

/** Main track: five visuals v1–v5 (2 s each, agentIds clip-1…clip-5); a graphic "box" on an overlay. */
function timeline(): TScene[] {
	const visuals = [1, 2, 3, 4, 5].map((n) => el("video", `v${n}`, (n - 1) * 2, 2, { agentId: `clip-${n}`, mediaId: "m-1", sourceDuration: T(10), trimEnd: T(8) }));
	return [scene("main", {
		overlay: [{ id: "t-g", name: "Shapes", type: "graphic", hidden: false, elements: [el("graphic", "box", 0, 4, { agentId: "box", definitionId: "line", params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5, drawProgress: 1 } }) as GraphicElement] }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: visuals as VideoElement[] },
		audio: [],
	})];
}

const asset = (id: string, extra: Partial<MediaAsset> = {}) => ({ id, name: id, type: "image", file: new File(["x"], `${id}.png`, { type: "image/png" }), width: 400, height: 200, ...extra }) as MediaAsset;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = timeline();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [asset("m-1"), asset("logo-a"), asset("clip-b", { type: "video", duration: 6, width: 1920, height: 1080 }), asset("song", { type: "audio", duration: 6 })] });
	return editor;
}
const mainScene = (editor: ReturnType<typeof setup>) => editor.scenes.getScenes().find((s) => s.id === "main") as TScene;
const all = (s: TScene) => [...s.tracks.overlay, s.tracks.main, ...s.tracks.audio].flatMap((track): TimelineElement[] => track.elements);
const find = (editor: ReturnType<typeof setup>, agentId: string) => all(mainScene(editor)).find((e) => e.agentId === agentId || e.id === agentId);
const state = (editor: ReturnType<typeof setup>) => JSON.stringify(editor.scenes.getScenes().map((s) => ({ id: s.id, tracks: s.tracks })));
const draft = (ops: unknown[], extra: Record<string, unknown> = {}) => ({ schema: "opencut-agent-draft-1", rev: "r", ops, ...extra }) as Parameters<typeof applyDraft>[0];

/** Runs `action` with fetch mocked: asset files fail to load (as a failed media save does); returns the posted draft result. */
async function withAgentApi(action: () => Promise<void>): Promise<any> {
	const posted: any[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url).startsWith("/api/agent/file")) return { ok: false, status: 500, json: async () => ({}) };
		if (String(url) === "/api/agent/applied") posted.push(JSON.parse(init?.body ?? "{}"));
		return { ok: true, json: async () => ({}) };
	}) as unknown as typeof fetch;
	try {
		await action();
	} finally {
		globalThis.fetch = realFetch;
	}
	return posted.at(-1);
}

afterEach(() => EditorCore.reset());

describe("transactional drafts", () => {
	test("5 deletes + 5 compounds whose assets fail: nothing is applied and every failure is reported", async () => {
		const editor = setup();
		const before = state(editor);
		const ops = [
			...[1, 2, 3, 4, 5].map((n) => ({ op: "delete", match: { agentId: `clip-${n}` } })),
			...[1, 2, 3, 4, 5].map((n) => ({
				op: "compound", agent_id: `scene-${n}`, name: `Scene ${n}`, start: (n - 1) * 2, track: { name: "Main" },
				elements: [{ agent_id: `logo-${n}`, name: `Logo ${n}`, asset: { path: `logos/${n}.png`, type: "image", name: `logo ${n}` }, start: 0, duration: 2, track: { name: "Logos" } }],
			})),
		];
		const result = await withAgentApi(() => applyDraft(draft(ops)));
		// Old behaviour: the deletes applied and the timeline lost all five visuals.
		expect(state(editor)).toBe(before);
		expect(all(mainScene(editor)).filter((e) => e.agentId?.startsWith("clip-")).length).toBe(5);
		expect(editor.command.canUndo()).toBe(false);
		expect(result.applied).toBe(false);
		expect(result.ok).toBe(false);
		expect(result.results).toHaveLength(10);
		expect(result.results.every((r: any) => r.ok === false)).toBe(true);
		expect(result.results.slice(0, 5).every((r: any) => r.skipped === true)).toBe(true);
		for (const [n, r] of result.results.slice(5).entries()) expect(r.error).toContain(`logos/${n + 1}.png`);
	});

	test("new text is fitted after its font has come in", async () => {
		const editor = setup();
		const order: string[] = [];
		const fonts = await import("@/fonts/google-fonts");
		const loading = spyOn(fonts, "loadFonts").mockImplementation(async ({ families = [] }) => { order.push(`fonts ${families.join(",")}`); });
		const fitting = await import("@/text/fit-new-text");
		const fit = spyOn(fitting, "fitNewTextToCanvas");
		fit.mockImplementation((args) => { order.push("fit"); fit.mockRestore(); return fitting.fitNewTextToCanvas(args); });
		try {
			const result = await withAgentApi(() => applyDraft(draft([
				{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "Title", text: "Hi", start: 0, duration: 1, params: { fontFamily: "Lobster" } } },
			])));
			expect(result.applied).toBe(true);
			expect(order).toEqual(["fonts Lobster", "fit"]);
		} finally {
			loading.mockRestore();
			fit.mockRestore();
		}
		expect(all(mainScene(editor)).some((e) => e.agentId === "title") || editor.scenes.getActiveScene().tracks.overlay.some((t) => t.elements.some((e) => e.agentId === "title"))).toBe(true);
	});

	test("only fonts that new text is fitted in are awaited, nested ones too", async () => {
		setup();
		const asked: string[][] = [];
		const fonts = await import("@/fonts/google-fonts");
		const loading = spyOn(fonts, "loadFonts").mockImplementation(async ({ families = [] }) => { asked.push([...families].sort()); });
		try {
			const result = await withAgentApi(() => applyDraft(draft([
				{ op: "compound", agent_id: "card", name: "Card", start: 0, track: { name: "Cards" }, elements: [
					{ agent_id: "inner", name: "Inner", text: "In", start: 0, duration: 1, track: { name: "Inner text", type: "text" }, params: { fontFamily: "Lobster" } },
				] },
				// Sized by the agent: kept at its size, so nothing measures its font.
				{ op: "add", track: { name: "Sized", type: "text" }, element: { agent_id: "sized", name: "Sized", text: "Big", start: 0, duration: 1, params: { fontFamily: "Pacifico", fontSize: 90 } } },
				// No font given: measured in the default text font.
				{ op: "add", track: { name: "Plain", type: "text" }, element: { agent_id: "plain", name: "Plain", text: "Hi", start: 0, duration: 1 } },
			])));
			expect(result.applied).toBe(true);
			expect(asked).toEqual([["Arial", "Lobster"]]);
		} finally {
			loading.mockRestore();
		}
	});

	test("a project opened while the font loads stops the draft", async () => {
		const editor = setup();
		const fonts = await import("@/fonts/google-fonts");
		const loading = spyOn(fonts, "loadFonts").mockImplementation(async () => {
			const other = { ...editor.project.getActive(), metadata: { ...editor.project.getActive().metadata, id: "other" } };
			editor.project.setActiveProject({ project: other });
		});
		try {
			const result = await withAgentApi(() => applyDraft(draft([
				{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "Title", text: "Hi", start: 0, duration: 1, params: { fontFamily: "Lobster" } } },
			])));
			expect(result.applied).toBe(false);
			expect(result.error).toContain("another project was opened");
		} finally {
			loading.mockRestore();
		}
		expect(all(mainScene(editor)).some((e) => e.agentId === "title")).toBe(false);
	});

	test("a drag that starts or a project that closes while the font loads stops the draft", async () => {
		const editor = setup();
		const fonts = await import("@/fonts/google-fonts");
		const core = await import("./bridge-core");
		let busy = false;
		const title = { op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "Title", text: "Hi", start: 0, duration: 1, params: { fontFamily: "Lobster" } } };
		const dragging = spyOn(core, "timelineBusy").mockImplementation(() => busy);
		const released = spyOn(core, "whenPreviewEnds").mockImplementation(async () => false);
		let loading = spyOn(fonts, "loadFonts").mockImplementation(async () => { busy = true; });
		try {
			const dragged = await withAgentApi(() => applyDraft(draft([title])));
			expect(dragged.applied).toBe(false);
			expect(dragged.error).toContain("kept dragging");
			busy = false;
			loading.mockRestore();
			// The font never comes in; closing the project ends the wait at once, not after FONT_WAIT_MS.
			loading = spyOn(fonts, "loadFonts").mockImplementation(() => {
				queueMicrotask(() => editor.project.closeProject());
				return new Promise<void>(() => {});
			});
			const closed = await withAgentApi(() => applyDraft(draft([title], { rev: "r2" })));
			expect(closed.applied).toBe(false);
			expect(closed.error).toContain("another project was opened");
		} finally {
			loading.mockRestore();
			dragging.mockRestore();
			released.mockRestore();
		}
	});

	test("a caption's font is not awaited, and a malformed text is left to its own op", async () => {
		setup();
		const fonts = await import("@/fonts/google-fonts");
		const loading = spyOn(fonts, "loadFonts").mockImplementation(async () => {});
		try {
			const result = await withAgentApi(() => applyDraft(draft([
				// Built as a caption (not measured), though it also has text and a font of its own.
				{ op: "add", track: { name: "Captions" }, element: { agent_id: "cap", name: "cap", text: "hi", params: { fontFamily: "Lobster" }, caption: { text: "hi", style: { fontFamily: "Lobster" } }, start: 0, duration: 1 } },
				{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "bad", name: "Bad", text: "Hi", start: 0, duration: 1, params: { fontFamily: "Pacifico" }, keyframes: [{ time: 0, value: 1 }] } },
			])));
			expect(loading).not.toHaveBeenCalled();
			expect(result.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
		} finally {
			loading.mockRestore();
		}
	});

	test("a bundle's new text is fitted after its font has come in", async () => {
		setup();
		const order: string[] = [];
		const fonts = await import("@/fonts/google-fonts");
		const loading = spyOn(fonts, "loadFonts").mockImplementation(async ({ families = [] }) => { order.push(`fonts ${families.join(",")}`); });
		const fitting = await import("@/text/fit-new-text");
		const fit = spyOn(fitting, "fitNewTextToCanvas");
		fit.mockImplementation((args) => { order.push("fit"); fit.mockRestore(); return fitting.fitNewTextToCanvas(args); });
		const saving = spyOn(storageService, "saveProject").mockResolvedValue(undefined);
		try {
			const { createProjectFromBundle } = await import("./importer");
			await createProjectFromBundle({ onStatus: () => {}, bundle: {
				name: "b", width: 1080, height: 1920, assets: [], main: [], audio: [],
				overlay: [{ name: "Titles", type: "text", elements: [{ agent_id: "t", name: "T", text: "Hi", start: 0, duration: 1, params: { fontFamily: "Lobster" } }] }],
			} });
			expect(order).toEqual(["fonts Lobster", "fit"]);
			expect(saving).toHaveBeenCalledTimes(1);
		} finally {
			loading.mockRestore();
			fit.mockRestore();
			saving.mockRestore();
		}
	});

	test("a missing mediaId fails the whole draft before anything changes", async () => {
		const editor = setup();
		const before = state(editor);
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "delete", match: { agentId: "clip-1" } },
			{ op: "add", track: { name: "Logos" }, element: { agent_id: "l1", name: "L1", mediaId: "not-there", start: 0, duration: 1 } },
		])));
		expect(state(editor)).toBe(before);
		expect(result.applied).toBe(false);
		expect(result.results[1].error).toContain("not-there");
	});

	test("atomic: a failing op rolls back the ops before it", async () => {
		const editor = setup();
		const before = state(editor);
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "delete", match: { agentId: "clip-1" } },
			{ op: "set", match: { agentId: "nope" }, start: 1 },
		], { atomic: true })));
		expect(state(editor)).toBe(before);
		expect(result.applied).toBe(false);
		expect(result.results[0]).toMatchObject({ ok: false, skipped: true });
		expect(result.results[1].ok).toBe(false);
	});

	test("without atomic, failed ops are skipped and the rest applies (unchanged contract)", async () => {
		const editor = setup();
		// Saving works in this test: the result reports the write.
		(storageService as any).saveProject = async () => {};
		editor.save.start();
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "delete", match: { agentId: "clip-1" } },
			{ op: "set", match: { agentId: "nope" }, start: 1 },
		]))).finally(() => delete (storageService as any).saveProject);
		expect(find(editor, "clip-1")).toBeUndefined();
		expect(result.applied).toBe(true);
		expect(result.saved).toBe(true);
		expect(result.results.map((r: any) => r.ok)).toEqual([true, false]);
	});

	test("a draft applied while saving is off is reported as not saved", async () => {
		setup();
		const result = await withAgentApi(() => applyDraft(draft([{ op: "delete", match: { agentId: "clip-1" } }])));
		expect(result.applied).toBe(true);
		expect(result.saved).toBe(false);
		expect(result.saveError).toBe("saving is off");
	});

	test("a draft applied while its project is still loading is written once the load is done", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		const stored = {
			metadata: { id: "p", name: "p", thumbnail: "t", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: timeline(), currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject;
		let releaseMedia!: () => void;
		const mediaGate = new Promise<void>((resolve) => { releaseMedia = resolve; });
		const written: TProject[] = [];
		const stubs = {
			ensureMigrations: async () => {},
			loadProject: async () => ({ project: structuredClone(stored) }),
			loadAllMediaAssets: async () => { await mediaGate; return [asset("m-1")]; },
			saveProject: async ({ project }: { project: TProject }) => { written.push(project); },
		};
		Object.assign(storageService, stubs);
		try {
			const loading = editor.project.loadProject({ id: "p" });
			while (!editor.scenes.getActiveSceneOrNull()) await new Promise((resolve) => setTimeout(resolve, 1));
			const posted = withAgentApi(() => applyDraft(draft([{ op: "delete", match: { agentId: "clip-1" } }])));
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(written).toEqual([]);
			releaseMedia();
			await loading;
			expect(await posted).toMatchObject({ applied: true, saved: true });
			const last = written.at(-1)!;
			expect(last.scenes.flatMap(all).some((e) => e.agentId === "clip-1")).toBe(false);
		} finally {
			for (const key of Object.keys(stubs)) delete (storageService as any)[key];
		}
	});
});

describe("replace", () => {
	test("puts a compound in place of a clip on the same track, keeping agentId and span, as one undo", async () => {
		const editor = setup();
		const before = state(editor);
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "replace", match: { agentId: "clip-3" }, element: { name: "Scene 3", compound: { elements: [{ agent_id: "logo", name: "Logo", mediaId: "logo-a", start: 0, duration: 2, track: { name: "Logos" } }] } } },
		])));
		const r = result.results[0];
		expect(r.ok).toBe(true);
		expect(r.replaced).toEqual({ sceneId: "main", id: "v3" });
		const main = mainScene(editor).tracks.main.elements;
		expect(main.map((e) => e.agentId)).toEqual(["clip-1", "clip-2", "clip-4", "clip-5", "clip-3"]);
		const replacement = main.find((e) => e.agentId === "clip-3") as TimelineElement & { sceneId: string };
		expect(replacement.type).toBe("compound");
		expect(replacement.startTime).toBe(T(4));
		expect(replacement.duration).toBe(T(2));
		const content = editor.scenes.getScenes().find((s) => s.id === replacement.sceneId) as TScene;
		expect((all(content)[0] as any).mediaId).toBe("logo-a");
		editor.command.undo();
		expect(state(editor)).toBe(before);
	});

	test("an audio-only compound replacing a clip on the main track stays on that track", async () => {
		const editor = setup();
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "replace", match: { agentId: "clip-3" }, element: { name: "Sound", compound: { audio: [{ agent_id: "song", name: "Song", mediaId: "song", start: 0, duration: 2 }] } } },
		])));
		expect(result.results[0].ok).toBe(true);
		const main = mainScene(editor).tracks.main.elements;
		expect(main.find((e) => e.agentId === "clip-3")?.type).toBe("compound");
		expect(mainScene(editor).tracks.audio.flatMap((t) => t.elements).some((e) => e.agentId === "clip-3")).toBe(false);
	});

	test("a replacement that cannot be built leaves the original in place", async () => {
		const editor = setup();
		const before = state(editor);
		const result = await withAgentApi(() => applyDraft(draft([{ op: "replace", match: { agentId: "clip-2" }, element: { name: "Empty", compound: {} } }])));
		expect(result.results[0].ok).toBe(false);
		expect(state(editor)).toBe(before);
	});
});

describe("set keyframes and mediaId reuse", () => {
	const keys = (e: TimelineElement | undefined, path: string) => ((e?.animations?.[path] as any)?.keys ?? []).map((k: any) => [k.time / TICKS_PER_SECOND, k.value, k.segmentToNext]);

	test("merge upserts keys, replace drops the old ones; graphic params and scale resolve like add", async () => {
		const editor = setup();
		await withAgentApi(() => applyDraft(draft([
			{ op: "set", match: { agentId: "box" }, keyframes: [{ path: "opacity", time: 0, value: 0 }, { path: "opacity", time: 1, value: 1, interpolation: "hold" }, { path: "drawProgress", time: 0, value: 0 }] },
		])));
		let box = find(editor, "box");
		expect(keys(box, "opacity")).toEqual([[0, 0, "linear"], [1, 1, "step"]]);
		expect(keys(box, "params.drawProgress")).toEqual([[0, 0, "linear"]]);

		await withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "box" }, keyframes: [{ path: "opacity", time: 1, value: 0.5 }, { path: "scale", time: 2, value: 2 }] }])));
		box = find(editor, "box");
		expect(keys(box, "opacity").map((k: any[]) => k.slice(0, 2))).toEqual([[0, 0], [1, 0.5]]);
		expect(keys(box, "transform.scaleX")).toEqual([[2, 1, "linear"]]);

		await withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "box" }, keyframesMode: "replace", keyframes: [{ path: "opacity", time: 3, value: 0.2 }] }])));
		box = find(editor, "box");
		expect(Object.keys(box?.animations ?? {})).toEqual(["opacity"]);
		expect(keys(box, "opacity").map((k: any[]) => k.slice(0, 2))).toEqual([[3, 0.2]]);
		// Three drafts, three undo steps.
		editor.command.undo();
		editor.command.undo();
		editor.command.undo();
		expect(find(editor, "box")?.animations).toBeUndefined();
	});

	test("add and replace refuse a key the element cannot take, as set does", async () => {
		const editor = setup();
		const before = state(editor);
		const rect = ({ agentId, keyframes }: { agentId: string; keyframes: unknown[] }) => ({ agent_id: agentId, name: "Rect", start: 6, duration: 3, graphic: { definitionId: "rectangle" }, params: { fill: "#abc" }, keyframes });
		const reveal = [{ path: "drawProgress", time: 0, value: 0 }, { path: "drawProgress", time: 2, value: 1 }];
		let result = await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Graphics", type: "graphic" }, element: rect({ agentId: "sh", keyframes: reveal }) }])));
		expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("cannot animate drawProgress on graphic Rect") });
		expect(state(editor)).toBe(before);
		// A value the path cannot use is refused too.
		result = await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Graphics", type: "graphic" }, element: rect({ agentId: "sh", keyframes: [{ path: "opacity", time: 0, value: "loud" }] }) }])));
		expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("invalid value for opacity") });
		expect(state(editor)).toBe(before);
		result = await withAgentApi(() => applyDraft(draft([{ op: "replace", match: { agentId: "box" }, element: rect({ agentId: "box", keyframes: [{ path: "nonsense", time: 0, value: 1 }] }) }])));
		expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("cannot animate nonsense") });
		expect(state(editor)).toBe(before);

		// Keys the element can take still apply, a line's own drawProgress included.
		result = await withAgentApi(() => applyDraft(draft([
			{ op: "add", track: { name: "Graphics", type: "graphic" }, element: rect({ agentId: "fade", keyframes: [{ path: "opacity", time: 0, value: 0 }, { path: "opacity", time: 1, value: 1 }] }) },
			{ op: "add", track: { name: "Lines", type: "graphic" }, element: { agent_id: "stroke", name: "Stroke", start: 6, duration: 3, graphic: { definitionId: "line" }, keyframes: reveal } },
		])));
		expect(result.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true]);
		expect(keys(find(editor, "fade"), "opacity").map((k: unknown[]) => k.slice(0, 2))).toEqual([[0, 0], [1, 1]]);
		expect(keys(find(editor, "stroke"), "params.drawProgress").map((k: unknown[]) => k.slice(0, 2))).toEqual([[0, 0], [2, 1]]);
	});

	test("an unknown keyframe path fails the op and changes nothing", async () => {
		const editor = setup();
		const result = await withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "box" }, start: 1, keyframes: [{ path: "nonsense", time: 0, value: 1 }] }])));
		expect(result.results[0].ok).toBe(false);
		expect(find(editor, "box")?.startTime).toBe(T(0));
	});

	test("set, add and replace refuse -1, 0 and 1e-9; 0.001 and missing duration behave as before", async () => {
		const editor = setup();
		const before = state(editor);
		for (const duration of [-1, 0, 1e-9]) {
			let result = await withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "box" }, duration }])));
			expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("duration must be above 0") });
			expect(state(editor)).toBe(before);
			result = await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: { agent_id: "bad", name: "Bad", mediaId: "clip-b", start: 20, duration } }])));
			expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("duration must be above 0") });
			expect(state(editor)).toBe(before);
			result = await withAgentApi(() => applyDraft(draft([{ op: "replace", match: { agentId: "clip-2" }, element: { name: "X", mediaId: "clip-b", start: 2, duration } }])));
			expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("duration must be above 0") });
			expect(state(editor)).toBe(before);
		}
		await withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "box" }, duration: 0.001 }])));
		expect(find(editor, "box")?.duration).toBe(T(0.001));
		await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: { agent_id: "short", name: "Short", mediaId: "clip-b", start: 20, duration: 0.001 } }])));
		expect(find(editor, "short")?.duration).toBe(T(0.001));
		const countBefore = all(mainScene(editor)).length;
		await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: { agent_id: "full", name: "Full", mediaId: "clip-b", start: 30 } as any }])));
		expect(all(mainScene(editor)).length).toBe(countBefore + 1);
		expect(find(editor, "full")?.duration).toBe(T(6));
		const clip2Dur = find(editor, "clip-2")?.duration;
		await withAgentApi(() => applyDraft(draft([{ op: "replace", match: { agentId: "clip-2" }, element: { name: "Clip 2", mediaId: "m-1", start: 2 } as any }])));
		expect(find(editor, "clip-2")?.duration).toBe(clip2Dur);
	});

	test("add and compound elements reuse project media by mediaId (nothing imported)", async () => {
		const editor = setup();
		const count = editor.media.getAssets().length;
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "add", track: { name: "Footage" }, element: { agent_id: "b", name: "B", mediaId: "clip-b", start: 10, duration: 2, trimStart: 1 } },
			{ op: "compound", agent_id: "c", name: "C", start: 12, track: { name: "Clips" }, elements: [{ agent_id: "c-logo", name: "Logo", mediaId: "logo-a", start: 0, duration: 1, size: [200, 100], track: { name: "Logos" } }] },
		])));
		expect(result.results.map((r: any) => r.ok)).toEqual([true, true]);
		expect(editor.media.getAssets().length).toBe(count);
		const b = find(editor, "b") as any;
		expect(b.mediaId).toBe("clip-b");
		expect(b.type).toBe("video");
		expect(b.trimStart).toBe(T(1));
		expect(b.trimEnd).toBe(T(3));
	});
});

describe("speed and masks on added clips", () => {
	const window = { centerX: 0.25, centerY: 0, width: 0.5, height: 1 };

	test("a clip added at 1.5x with a rectangle mask plays 1.5x its duration of source, keeps the mask, and one Undo removes both", async () => {
		const editor = setup();
		const before = state(editor);
		const result = await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: {
			agent_id: "fast", name: "Fast", mediaId: "clip-b", start: 10, duration: 2, trimStart: 1, speed: 1.5,
			masks: [{ type: "rectangle", params: window }],
		} }])));
		expect(result.results[0]).toMatchObject({ ok: true });
		const fast = find(editor, "fast") as VideoElement;
		expect(fast.retime).toEqual({ rate: 1.5, maintainPitch: false });
		expect([fast.startTime, fast.duration, fast.trimStart]).toEqual([T(10), T(2), T(1)]);
		// 2 s at 1.5x shows 3 s of the 6 s file from 1 s: 2 s are left after it.
		expect(fast.trimEnd).toBe(T(2));
		expect(fast.masks).toHaveLength(1);
		expect(fast.masks?.[0]).toMatchObject({ type: "rectangle", params: { ...window, rotation: 0, scale: 1, feather: 0, inverted: false } });
		expect(typeof fast.masks?.[0].id).toBe("string");
		// The agent's next snapshot shows both.
		const view = buildSceneSnapshot({ scenes: editor.scenes.getScenes(), rootSceneId: "main", mediaName: new Map() });
		const shown = view.tracks.flatMap((track) => track.elements).find((element) => element.agentId === "fast");
		expect(shown).toMatchObject({ speed: 1.5, start: 10, duration: 2, trimStart: 1, trimEnd: 2, masks: [{ type: "rectangle", params: window }] });
		editor.command.undo();
		expect(state(editor)).toBe(before);
	});

	test("without a duration a sped-up clip plays to the end of its file; sound can keep its pitch", async () => {
		const editor = setup();
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "add", track: { name: "Footage" }, element: { agent_id: "rest", name: "Rest", mediaId: "clip-b", start: 10, trimStart: 1, speed: 2 } as any },
			{ op: "add", track: { name: "Music" }, element: { agent_id: "slow", name: "Slow", mediaId: "song", start: 0, duration: 4, speed: 0.5, maintainPitch: true } },
		])));
		expect(result.results.map((r: any) => r.ok)).toEqual([true, true]);
		const rest = find(editor, "rest") as VideoElement;
		expect([rest.duration, rest.trimEnd, rest.retime?.rate]).toEqual([T(2.5), T(0), 2]);
		const slow = find(editor, "slow") as any;
		expect(slow.retime).toEqual({ rate: 0.5, maintainPitch: true });
		// 4 s at 0.5x shows 2 s of the 6 s song.
		expect([slow.duration, slow.trimEnd]).toEqual([T(4), T(4)]);
	});

	test("a clip added with a speed ramp plays the file along it, shows it back, and takes it in a set", async () => {
		const editor = setup();
		const before = state(editor);
		// From 1 s of the 6 s file: 1 s at 1x, evenly to 3x over 2 s of the file (1 s of the clip), and on at 3x.
		const speed = [{ at: 2, rate: 1, easing: "linear" as const }, { at: 4, rate: 3 }];
		const result = await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: {
			agent_id: "ramp", name: "Ramp", mediaId: "clip-b", start: 10, trimStart: 1, speed, muteRamp: true,
		} as any }])));
		expect(result.results[0]).toMatchObject({ ok: true });
		const clip = () => find(editor, "ramp") as VideoElement;
		expect(clip().retime).toEqual({ rate: 1, maintainPitch: false, muteRamp: true, points: [{ time: T(2), rate: 1, easing: "linear" }, { time: T(4), rate: 3 }] });
		// To the end of the file: the last 2 s at 3x.
		expect(clip().duration / TICKS_PER_SECOND).toBeCloseTo(1 + 1 + 2 / 3, 1);
		expect(clip().trimEnd).toBeLessThan(T(0.1));
		const view = buildSceneSnapshot({ scenes: editor.scenes.getScenes(), rootSceneId: "main", mediaName: new Map() });
		expect(view.tracks.flatMap((track) => track.elements).find((element) => element.agentId === "ramp")).toMatchObject({ speed, muteRamp: true });

		const set = (fields: Record<string, unknown>) => withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "ramp" }, ...fields }])));
		// The same part of the file at one speed, and back along a ramp.
		expect((await set({ speed: 2 })).results[0]).toMatchObject({ ok: true });
		expect(clip().retime).toEqual({ rate: 2, maintainPitch: false });
		expect(clip().duration / TICKS_PER_SECOND).toBeCloseTo(2.5, 1);
		expect((await set({ speed })).results[0]).toMatchObject({ ok: true });
		expect(clip().duration / TICKS_PER_SECOND).toBeCloseTo(1 + 1 + 2 / 3, 1);
		const longer = await set({ duration: 5 });
		expect(longer.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("past the end of the media") });
		for (let undone = 0; undone < 3; undone++) editor.command.undo();
		expect(state(editor)).toBe(before);
	});

	test("a set cannot make a sped-up clip play past the end of its file", async () => {
		const editor = setup();
		await withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" }, element: {
			agent_id: "fast", name: "Fast", mediaId: "clip-b", start: 10, duration: 2, trimStart: 1, speed: 1.5,
		} }])));
		const before = state(editor);
		const set = (fields: Record<string, unknown>) => withAgentApi(() => applyDraft(draft([{ op: "set", match: { agentId: "fast" }, ...fields }])));
		// 5 s of the 6 s file are left after 1 s: at 1.5x that is 3.333 s on the timeline, not 3.5 s.
		const longer = await set({ duration: 3.5 });
		expect(longer.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("plays 0.25 s past the end of the media; at most 3.333 s fits (fast)") });
		const later = await set({ trimStart: 3.5 });
		expect(later.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("past the end of the media") });
		expect(state(editor)).toBe(before);
		// Up to the end of the file the stored cut follows: what plays and what is left add up to the file.
		const whole = await set({ duration: 3.3333 });
		expect(whole.results[0]).toMatchObject({ ok: true });
		const fast = find(editor, "fast");
		if (!fast) throw new Error("the clip is missing");
		expect(fast.trimStart + Math.round(fast.duration * 1.5) + fast.trimEnd).toBeGreaterThanOrEqual(T(6) - 1);
		expect(fast.trimStart + Math.round(fast.duration * 1.5) + fast.trimEnd).toBeLessThanOrEqual(T(6));
		expect(fast.trimEnd).toBeLessThan(T(0.001));
		// Less than a frame too long is a rounded length: the clip plays to its end instead of being refused.
		expect((await set({ duration: 3.35 })).results[0]).toMatchObject({ ok: true });
		expect(find(editor, "fast")!.duration).toBeLessThanOrEqual(T(3.3334));
		expect(find(editor, "fast")!.duration).toBeGreaterThan(T(3.332));
	});

	test("speed and masks the editor cannot use fail the op with the reason, and nothing changes", async () => {
		const editor = setup();
		const before = state(editor);
		const add = (element: Record<string, unknown>) => withAgentApi(() => applyDraft(draft([{ op: "add", track: { name: "Footage" },
			element: { agent_id: "x", name: "X", mediaId: "clip-b", start: 10, duration: 2, ...element } }])));
		const cases: [Record<string, unknown>, string][] = [
			[{ mediaId: "logo-a", speed: 2 }, "speed is for video and audio clips"],
			[{ speed: 0 }, "speed must be within 0.01..5"],
			[{ speed: 6 }, "speed must be within 0.01..5"],
			[{ maintainPitch: true }, "maintainPitch goes with speed"],
			[{ speed: 2, muteRamp: true }, "muteRamp goes with a speed ramp"],
			[{ speed: [{ at: 1, rate: 2 }] }, "a speed ramp needs 2 to 64 points (x)"],
			[{ speed: [{ at: 1, rate: 2 }, { at: 1, rate: 1 }] }, "speed point 2 must come after the one before it"],
			[{ speed: [{ at: -1, rate: 2 }, { at: 1, rate: 1 }] }, "speed point 1: at is seconds of the media"],
			[{ speed: [{ at: 0, rate: 2 }, { at: 1, rate: 9 }] }, "speed point 2: rate must be within 0.01..5"],
			[{ speed: [{ at: 0, rate: 2, easing: "bounce" }, { at: 1, rate: 1 }] }, "speed point 1: easing must be smooth, linear, hold"],
			[{ mediaId: "song", masks: [{ type: "rectangle" }] }, "masks are for clips with a picture, not audio clips"],
			[{ masks: { type: "rectangle" } }, "masks must be a list"],
			[{ masks: [{ type: "rectangle" }, { type: "ellipse", mode: "cut" }] }, "masks[1] of x: mode must be one of add, subtract, intersect, none"],
			[{ masks: [{ type: "hexagon" }] }, "masks[0] of x: type must be one of"],
			[{ masks: [{ type: "rectangle", params: { radius: 2 } }] }, "masks[0] of x: rectangle has no param radius"],
			[{ masks: [{ type: "rectangle", params: { width: "50%" } }] }, "masks[0] of x: width must be a number"],
			[{ masks: [{ type: "ellipse", params: { feather: -1 } }] }, "masks[0] of x: feather must be within 0..1000"],
			// Sizes are fractions; the editor shows them as percent.
			[{ masks: [{ type: "rectangle", params: { width: 0 } }] }, "masks[0] of x: width must be within 0.01..inf"],
			[{ masks: [{ type: "rectangle", params: { strokeAlign: "middle" } }] }, "masks[0] of x: strokeAlign must be one of inside, center, outside"],
			[{ masks: [{ type: "split", params: { canvasLocked: true } }] }, "masks[0] of x: split has no param canvasLocked"],
		];
		for (const [element, error] of cases) {
			const result = await add(element);
			expect(result.results[0]).toMatchObject({ ok: false, error: expect.stringContaining(error) });
			expect(state(editor)).toBe(before);
		}
	});

	test("a box mask can be locked to the canvas, and an image takes masks too", async () => {
		const editor = setup();
		const result = await withAgentApi(() => applyDraft(draft([
			{ op: "add", track: { name: "Footage" }, element: { agent_id: "cam", name: "Cam", mediaId: "clip-b", start: 10, duration: 2,
				masks: [{ type: "rectangle", params: { ...window, canvasLocked: true } }] } },
			{ op: "add", track: { name: "Logos" }, element: { agent_id: "logo", name: "Logo", mediaId: "logo-a", start: 0, duration: 1, masks: [{ type: "heart", params: { inverted: true } }] } },
		])));
		expect(result.results.map((r: any) => r.ok)).toEqual([true, true]);
		const cam = find(editor, "cam") as VideoElement;
		expect(cam.masks?.map((mask) => [mask.type, (mask.params as { canvasLocked?: boolean }).canvasLocked, mask.params.inverted])).toEqual([["rectangle", true, false]]);
		expect((find(editor, "logo") as any).masks.map((mask: { type: string; params: { inverted: boolean } }) => [mask.type, mask.params.inverted])).toEqual([["heart", true]]);
	});
});

describe("speed and masks on existing clips", () => {
	const set = (editor: ReturnType<typeof setup>, op: Record<string, unknown>) =>
		withAgentApi(() => applyDraft(draft([{ op: "set", ...op }])));
	const timing = (e: TimelineElement | undefined) => [e?.startTime, e?.duration, e?.trimStart, e?.trimEnd].map((t) => (t ?? NaN) / TICKS_PER_SECOND);

	test("a new speed keeps the clip's source span, so the clip gets longer or shorter; speed 1 removes it; each draft is one Undo", async () => {
		const editor = setup();
		const before = state(editor);
		// clip-5 plays 0-2 s of its 10 s file at 8-10 s, the last clip on the main track.
		expect((await set(editor, { match: { agentId: "clip-5" }, speed: 0.5, maintainPitch: true })).results[0]).toMatchObject({ ok: true });
		expect((find(editor, "clip-5") as VideoElement).retime).toEqual({ rate: 0.5, maintainPitch: true });
		expect(timing(find(editor, "clip-5"))).toEqual([8, 4, 0, 8]);
		await set(editor, { match: { agentId: "clip-5" }, speed: 2 });
		expect(timing(find(editor, "clip-5"))).toEqual([8, 1, 0, 8]);
		await set(editor, { match: { agentId: "clip-5" }, speed: 1 });
		expect(find(editor, "clip-5")).not.toHaveProperty("retime");
		expect(timing(find(editor, "clip-5"))).toEqual([8, 2, 0, 8]);
		editor.command.undo();
		editor.command.undo();
		editor.command.undo();
		expect(state(editor)).toBe(before);
	});

	test("a clip that would grow into the next clip is refused; a duration on a sped-up clip is read in source time", async () => {
		const editor = setup();
		const before = state(editor);
		const blocked = await set(editor, { match: { agentId: "clip-1" }, speed: 0.5 });
		expect(blocked.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("at speed 0.5 clip-1 would overlap v2; make room first") });
		expect(state(editor)).toBe(before);
		// Speed and duration in one op: 1.5 s at 2x shows 3 s of the 10 s file.
		await set(editor, { match: { agentId: "clip-5" }, speed: 2, duration: 1.5 });
		expect(timing(find(editor, "clip-5"))).toEqual([8, 1.5, 0, 7]);
		// A later duration keeps the speed: 2.5 s at 2x shows 5 s.
		await set(editor, { match: { agentId: "clip-5" }, duration: 2.5 });
		expect(timing(find(editor, "clip-5"))).toEqual([8, 2.5, 0, 5]);
		// A leading trim keeps the length: 2.5 s at 2x now shows 1 s to 6 s, so 4 s are left after it.
		await set(editor, { match: { agentId: "clip-5" }, trimStart: 1 });
		expect(timing(find(editor, "clip-5"))).toEqual([8, 2.5, 1, 4]);
		editor.command.undo();
		expect(timing(find(editor, "clip-5"))).toEqual([8, 2.5, 0, 5]);
		editor.command.redo();
		expect(timing(find(editor, "clip-5"))).toEqual([8, 2.5, 1, 4]);
	});

	test("masks replace the clip's masks and [] removes them; speed is only for video and audio", async () => {
		const editor = setup();
		await set(editor, { match: { agentId: "clip-3" }, masks: [{ type: "rectangle", params: { width: 0.5 } }] });
		expect((find(editor, "clip-3") as VideoElement).masks?.map((mask) => mask.type)).toEqual(["rectangle"]);
		const modes = () => (find(editor, "clip-3") as VideoElement).masks?.map((mask) => [mask.type, mask.mode]);
		const before = modes();
		expect((await set(editor, { match: { agentId: "clip-3" }, masks: [{ type: "star" }, { type: "ellipse", mode: "subtract" }] })).results[0].ok).toBe(true);
		expect(modes()).toEqual([["star", "add"], ["ellipse", "subtract"]]);
		editor.command.undo();
		expect(modes()).toEqual(before);
		await set(editor, { match: { agentId: "clip-3" }, masks: [{ type: "star" }] });
		expect((find(editor, "clip-3") as VideoElement).masks?.map((mask) => mask.type)).toEqual(["star"]);
		await set(editor, { match: { agentId: "clip-3" }, masks: [] });
		expect(find(editor, "clip-3")).not.toHaveProperty("masks");
		const graphic = await set(editor, { match: { agentId: "box" }, speed: 2 });
		expect(graphic.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("speed is for video and audio clips") });
		const typo = await set(editor, { match: { agentId: "clip-3" }, masks: [{ type: "rectangle", params: { size: 1 } }] });
		expect(typo.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("rectangle has no param size") });
	});

	test("with basedOn, a speed or masks the person changed since the snapshot make the op stale; under keep their speed stays", () => {
		const read = timeline();
		const changed = (patch: Record<string, unknown>) => timeline().map((scene) => ({ ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main,
			elements: scene.tracks.main.elements.map((element) => (element.agentId === "clip-5" ? { ...element, ...patch } : element)) } } })) as TScene[];
		const run = (scenes: TScene[], op: Record<string, unknown>, onConflict?: "keep") => computeAgentDraft({
			scenes, rootSceneId: "main", ops: [{ op: "set", match: { agentId: "clip-5" }, ...op }] as never, mediaFor: () => undefined,
			canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base: fieldsMapOf(read), onConflict,
		}).results[0];
		const faster = changed({ retime: { rate: 1.5 }, duration: T(4 / 3) });
		expect(run(faster, { speed: 2 })).toMatchObject({ ok: false, stale: true, fields: ["retime"], current: { retime: { rate: 1.5 } } });
		const masked = changed({ masks: [{ id: "k", type: "ellipse", params: {} }] });
		expect(run(masked, { masks: [] })).toMatchObject({ ok: false, stale: true, fields: ["masks"] });
		expect(run(masked, { masks: [] }, "keep")).toMatchObject({ ok: false, stale: true, fields: ["masks"] });
		// The person's own speed (a human field) stays under keep and is reported as kept.
		const owned = changed({ retime: { rate: 1.5 }, duration: T(4 / 3), humanFields: ["retime"] });
		expect(run(owned, { speed: 2, params: { opacity: 0.5 } }, "keep")).toMatchObject({ ok: true, kept: ["retime"] });
	});
});

describe("readiness", () => {
	test("ready only once the project's media are loaded and nothing is left to save", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		const scenes = timeline();
		const stored: TProject = {
			metadata: { id: "p", name: "p", thumbnail: "t", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject;
		let releaseMedia!: () => void;
		const mediaGate = new Promise<void>((resolve) => { releaseMedia = resolve; });
		let releaseSave!: () => void;
		const saves: Promise<void>[] = [];
		const stubs = {
			ensureMigrations: async () => {},
			loadProject: async () => ({ project: structuredClone(stored) }),
			loadAllMediaAssets: async () => { await mediaGate; return [asset("m-1")]; },
			saveProject: () => { const p = new Promise<void>((resolve) => { releaseSave = resolve; }); saves.push(p); return p; },
		};
		Object.assign(storageService, stubs);
		try {
			const loading = editor.project.loadProject({ id: "p" });
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(agentReadiness()).toMatchObject({ ready: false, mediaLoaded: false });
			releaseMedia();
			await loading;
			expect(agentReadiness()).toMatchObject({ ready: true, mediaLoaded: true, pendingSave: false });

			editor.save.start();
			editor.timeline.deleteElements({ elements: [{ trackId: "t-main", elementId: "v1" }] });
			expect(agentReadiness()).toMatchObject({ ready: false, pendingSave: true });
			const settled = editor.save.settle();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(saves.length).toBe(1);
			expect(agentReadiness().ready).toBe(false);
			releaseSave();
			expect(await settled).toBe(true);
			expect(agentReadiness()).toMatchObject({ ready: true, pendingSave: false, saveError: null });
			expect(agentReadiness().savedAt).not.toBe(new Date(0).toISOString());
		} finally {
			for (const key of Object.keys(stubs)) delete (storageService as any)[key];
		}
	});
});
