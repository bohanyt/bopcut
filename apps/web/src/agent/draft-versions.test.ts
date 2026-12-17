// The earlier version kept before an agent draft (#1734), and the draft op that goes back to one.
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import type { TScene } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { storageService } = await import("@/services/storage/service");
const { applyDraft } = await import("./bridge");
const { scenesFromStored, scenesToStored } = await import("@/sync/stored-scenes");

const settings = { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } };
const version = { id: "5000000000000-draft", at: new Date(1).toISOString(), kind: "draft" as const, duration: 0, clips: 0, revision: "r" };
const bg = (scenes: TScene[]) => scenes.find(({ id }) => id === "main")!.tracks.main.elements[0];

const realFetch = globalThis.fetch;
const spies: { mockRestore: () => void }[] = [];
afterEach(() => {
	globalThis.fetch = realFetch;
	for (const spy of spies.splice(0)) spy.mockRestore();
	EditorCore.reset();
});

function open() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const results: Record<string, any>[] = [];
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") results.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	const keep = spyOn(storageService, "keepProjectVersion").mockResolvedValue({ version, made: true });
	const drop = spyOn(storageService, "deleteProjectVersion").mockResolvedValue(undefined);
	const load = spyOn(storageService, "loadProjectVersion");
	spies.push(keep, drop, load, spyOn(editor.save, "settleProject").mockResolvedValue(null), spyOn(storageService, "loadMediaAsset").mockResolvedValue(null));
	return { editor, results, keep, drop, load };
}
let revs = 0;
const send = (ops: unknown[], label?: string) => applyDraft({ schema: "opencut-agent-draft-1", rev: `v${++revs}`, ...(label && { label }), ops } as Parameters<typeof applyDraft>[0]);
const fade = { op: "set", match: { id: "bg" }, params: { opacity: 0.5 } };

describe("a draft an editor applies", () => {
	test("keeps the project as it was first, under the draft's label, and names that version in its result", async () => {
		const { editor, results, keep, drop } = open();
		keep.mockImplementationOnce(async () => {
			expect(bg(editor.scenes.getScenes()).params.opacity).not.toBe(0.5);
			return { version, made: true };
		});
		await send([fade], "Fade the background");
		expect(keep).toHaveBeenCalledWith({ projectId: "p", kind: "draft", label: "Fade the background" });
		expect(bg(editor.scenes.getScenes()).params.opacity).toBe(0.5);
		expect(results[0]).toMatchObject({ applied: true, versionBefore: version.id });
		expect(drop).not.toHaveBeenCalled();
	});

	test("sends what Reject needs of it along when it staged an edit for review", async () => {
		const { results } = open();
		await send([fade, { op: "note", text: "Faded", start: 1 }]);
		expect(results[0]).not.toHaveProperty("staged");
		await send([{ ...fade, params: { opacity: 0.7 } }, { op: "note", text: "Too much?", start: 2, review: true }]);
		expect(results[1]).toMatchObject({ versionBefore: version.id, staged: { notes: [results[1].results[1].id], changes: expect.stringContaining("params.opacity") } });
	});

	test("that does not apply leaves no version behind, unless it was there already", async () => {
		const { results, keep, drop } = open();
		await send([{ ...fade, match: { id: "nope" } }]);
		expect(results[0]).toMatchObject({ applied: false });
		expect(results[0]).not.toHaveProperty("versionBefore");
		expect(drop).toHaveBeenCalledWith({ projectId: "p", versionId: version.id });
		drop.mockClear();
		keep.mockResolvedValueOnce({ version, made: false });
		await send([{ ...fade, match: { id: "nope" } }]);
		expect(drop).not.toHaveBeenCalled();
	});

	test("applies all the same when no version could be kept", async () => {
		const { editor, results, keep } = open();
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		spies.push(warn);
		keep.mockRejectedValueOnce(new Error("no space"));
		await send([fade]);
		expect(bg(editor.scenes.getScenes()).params.opacity).toBe(0.5);
		expect(results[0]).toMatchObject({ applied: true });
		expect(results[0]).not.toHaveProperty("versionBefore");
		expect(warn).toHaveBeenCalled();
	});

	test("applies nothing when another project was opened while the version was kept", async () => {
		const { editor, results, keep, drop } = open();
		const session = editor.project.getSession();
		keep.mockImplementationOnce(async () => {
			spies.push(spyOn(editor.project, "getSession").mockReturnValue(session + 1));
			return { version, made: true };
		});
		await send([fade]);
		expect(bg(editor.scenes.getScenes()).params.opacity).not.toBe(0.5);
		expect(results[0]).toMatchObject({ applied: false });
		expect(drop).toHaveBeenCalled();
	});
});

describe("restore-version", () => {
	test("puts the project back as one Undo step that counts as the agent's", async () => {
		const { editor, results, load, keep } = open();
		const then = fixture();
		(bg(then) as { name: string }).name = "Earlier";
		load.mockResolvedValue({ scenes: scenesFromStored(JSON.parse(JSON.stringify(scenesToStored(then)))), settings: settings as never, currentSceneId: "main" });
		const asAgent = spyOn(editor.command, "asAgent");
		spies.push(asAgent);
		await send([{ op: "restore-version", id: "v1" }], "Back to the first cut");
		expect(load).toHaveBeenCalledWith({ projectId: "p", versionId: "v1" });
		expect(keep).toHaveBeenCalledWith({ projectId: "p", kind: "restore", label: undefined });
		expect(asAgent).toHaveBeenCalledTimes(1);
		expect(bg(editor.scenes.getScenes()).name).toBe("Earlier");
		expect(results[0]).toMatchObject({ applied: true, saved: true, versionBefore: version.id, results: [{ op: "restore-version", id: "v1", ok: true }] });
		editor.command.undo();
		expect(bg(editor.scenes.getScenes()).name).not.toBe("Earlier");
		expect(bg(editor.scenes.getScenes()).startTime).toBe(t(0));
	});

	test("goes alone in its draft, and says why when the version is gone", async () => {
		const { results, load } = open();
		await send([{ op: "restore-version", id: "v1" }, fade]);
		expect(results[0]).toMatchObject({ ok: false, applied: false, error: "restore-version must be the only op of its draft", results: [{ ok: false }, { op: "set", skipped: true }] });
		expect(load).not.toHaveBeenCalled();
		load.mockRejectedValue(new Error("This version is no longer kept"));
		await send([{ op: "restore-version", id: "v1" }]);
		expect(results[1]).toMatchObject({ ok: false, applied: false, error: "This version is no longer kept" });
	});
});
