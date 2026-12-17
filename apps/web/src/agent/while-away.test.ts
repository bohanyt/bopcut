// "Since you were last here" (#1735): what drafts changed in a project while the person did not have it open.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import type { TScene } from "@/timeline";
import type { ProjectVersion, VersionKind } from "@/services/storage/types";
import { LATEST_VERSIONS } from "@/services/storage/version-limits";
import { lastVisit, rememberVisit } from "@/project/last-visits";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { storageService } = await import("@/services/storage/service");
const { dismissWhileAway, showWhileAway, useWhileAway } = await import("./while-away");

const spies: { mockRestore: () => void }[] = [];
const reset = () => {
	for (const spy of spies.splice(0)) spy.mockRestore();
	dismissWhileAway();
	EditorCore.reset();
};
afterEach(reset);

const titleAt = (seconds: number): TScene[] => {
	const scenes = fixture();
	(scenes.find(({ id }) => id === "main")!.tracks.overlay[0].elements[0] as { startTime: number }).startTime = t(seconds);
	return scenes;
};
/** A copy kept at `at`; `changes`: an agent's draft of that many changes started from it (at `draftAt`). */
const copy = (at: number, { kind = "draft", changes, draftAt = at }: { kind?: VersionKind; changes?: number; draftAt?: number } = {}): ProjectVersion => ({
	id: `${at}-${kind}`, at: new Date(at).toISOString(), kind, duration: 0, clips: 0, revision: String(at),
	...(changes && { draft: { at: new Date(draftAt).toISOString(), changes } }),
});

/** The project saved at `saved` with the title at 9 s, and the copies kept of it (latest first), each with the title at 2 s. */
function open({ saved = 1000, versions = [] as ProjectVersion[], before = () => fixture() as TScene[] | null } = {}) {
	reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = titleAt(9);
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.save.open({ projectId: "p", session: editor.project.getSession(), name: "p", savedAt: new Date(saved), loading: false });
	const list = spyOn(storageService, "listProjectVersions").mockImplementation(async () => versions);
	const read = spyOn(storageService, "readVersionScenes").mockImplementation(async () => before());
	spies.push(list, read, spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(true));
	return { editor, scenes, list, read };
}
const shown = () => useWhileAway.getState().away;

describe("what changed since the last visit", () => {
	test("compares with the copy the first draft since then started from, and counts the changes of all of them", async () => {
		const { editor, scenes, read } = open({ versions: [copy(900, { changes: 3 }), copy(700, { kind: "export" }), copy(600, { changes: 4 }), copy(400, { changes: 50 })] });
		await showWhileAway({ editor, projectId: "p", left: 500 });
		expect(read.mock.calls).toEqual([[{ projectId: "p", versionId: "600-draft" }]]);
		expect(shown()).toMatchObject({ projectId: "p", count: "7" });
		expect(shown()?.after).toBe(scenes);
		expect(shown()?.before).not.toBe(scenes);
	});

	test("a draft that started from a copy of before the visit's end (an export) counts too", async () => {
		const { editor, read } = open({ versions: [copy(400, { kind: "export", changes: 2, draftAt: 800 })] });
		await showWhileAway({ editor, projectId: "p", left: 500 });
		expect(read.mock.calls).toEqual([[{ projectId: "p", versionId: "400-export" }]]);
		expect(shown()?.count).toBe("2");
	});

	test("says that there may be more when older copies made room for newer ones", async () => {
		const { editor } = open({ saved: 5000, versions: Array.from({ length: LATEST_VERSIONS }, (_, i) => copy(2000 - i, { changes: 1 })) });
		await showWhileAway({ editor, projectId: "p", left: 500 });
		expect(shown()?.count).toBe(`${LATEST_VERSIONS}+`);
	});

	test("asks nothing when the project was not saved since, and reads no copy when no draft came", async () => {
		const unsaved = open({ saved: 500, versions: [copy(900, { changes: 3 })] });
		await showWhileAway({ editor: unsaved.editor, projectId: "p", left: 500 });
		expect(unsaved.list).not.toHaveBeenCalled();
		const own = open({ versions: [copy(900, { kind: "saved" }), copy(400, { changes: 3 })] });
		await showWhileAway({ editor: own.editor, projectId: "p", left: 500 });
		expect(own.list).toHaveBeenCalledTimes(1);
		expect(own.read).not.toHaveBeenCalled();
		expect(shown()).toBeNull();
	});

	test("says nothing about a draft that was undone, or a copy that is gone", async () => {
		const versions = [copy(900, { changes: 3 })];
		for (const before of [() => titleAt(9), () => null]) {
			const { editor, read } = open({ versions, before });
			await showWhileAway({ editor, projectId: "p", left: 500 });
			expect(read).toHaveBeenCalledTimes(1);
			expect(shown()).toBeNull();
		}
	});

	test("says nothing when another project was opened meanwhile, or the copies cannot be read", async () => {
		const other = open({ versions: [copy(900, { changes: 3 })] });
		other.read.mockImplementation(async () => {
			other.editor.project.setActiveProject({ project: { ...other.editor.project.getActive(), metadata: { ...other.editor.project.getActive().metadata, id: "q" } } });
			return fixture();
		});
		await showWhileAway({ editor: other.editor, projectId: "p", left: 500 });
		expect(shown()).toBeNull();
		const away = open();
		away.list.mockImplementation(async () => { throw new Error("offline"); });
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		spies.push(warn);
		await showWhileAway({ editor: away.editor, projectId: "p", left: 500 });
		expect([shown(), warn.mock.calls.length]).toEqual([null, 1]);
	});
});

describe("the last visit to each project", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const kept = new Map<string, string>();
	beforeAll(() => Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } }));
	beforeEach(() => kept.clear());
	afterAll(() => {
		if (original) Object.defineProperty(globalThis, "localStorage", original);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	});

	test("is kept per project, the latest 200 of them", () => {
		expect(lastVisit("p")).toBeNull();
		const start = Date.now();
		rememberVisit("p");
		expect(lastVisit("p")).toBeGreaterThanOrEqual(start);
		expect(lastVisit("q")).toBeNull();
		for (let i = 0; i < 199; i++) rememberVisit(`other-${i}`);
		expect(lastVisit("p")).not.toBeNull();
		rememberVisit("one more");
		expect([lastVisit("p"), typeof lastVisit("other-0")]).toEqual([null, "number"]);
	});

	test("reads nothing from something damaged, and goes on from there", () => {
		for (const damaged of ["{", "{\"p\":1}", "[1,[\"p\"],[\"p\",\"x\"]]"]) {
			kept.set("bopcut.last-visits", damaged);
			expect(lastVisit("p")).toBeNull();
			rememberVisit("p");
			expect(lastVisit("p")).not.toBeNull();
		}
	});
});
