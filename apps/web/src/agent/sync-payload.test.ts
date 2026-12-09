import { expect, mock, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TProject, TProjectSettings } from "@/project/types";
import type { TScene } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { syncPayload } = await import("./bridge");
const { writeSyncSnapshot } = await import("./sync-write");

const T = (seconds: number) => mediaTimeFromSeconds({ seconds });
const date = new Date(0);
const settings: TProjectSettings = {
	canvasSize: { width: 1080, height: 1920 },
	background: { type: "color", color: "#000000" },
	fps: { numerator: 30, denominator: 1 },
};
const main: TScene = {
	id: "main", name: "Main", isMain: true, bookmarks: [], createdAt: date, updatedAt: date,
	tracks: {
		overlay: [], audio: [],
		main: {
			id: "track-main", name: "Main", type: "video", muted: false, hidden: false,
			elements: [{ id: "clip", name: "Image", type: "image", mediaId: "image", params: {}, startTime: T(0), duration: T(2), trimStart: T(0), trimEnd: T(0) }],
		},
	},
};

function open() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const project: TProject = {
		metadata: { id: "p", name: "P", duration: T(2), createdAt: date, updatedAt: date },
		scenes: [main], currentSceneId: "main", settings, version: 1,
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [main], activeSceneId: "main" });
	return editor;
}

/** The snapshot as JSON gives it, to compare what was posted with. */
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));

test("the sync posts the snapshot, and serializes the timeline again only after it changed (#670)", () => {
	const editor = open();
	const first = syncPayload();
	if (!first) throw new Error("no snapshot");
	expect(JSON.parse(first.body)).toEqual(asJson(first.snap));

	// A save landing or media loading: a new snapshot of the same timeline.
	const stringify = spyOn(JSON, "stringify");
	const second = syncPayload();
	const timelineCalls = stringify.mock.calls.filter(([value]) => value === second?.snap.tracks || value === second?.snap.compounds).length;
	stringify.mockRestore();
	if (!second) throw new Error("no snapshot");
	expect(timelineCalls).toBe(0);
	expect(second.snap.tracks).toBe(first.snap.tracks);
	expect(second.snap.syncedAt).not.toBe(first.snap.syncedAt);
	expect(JSON.parse(second.body)).toEqual(asJson(second.snap));

	// An edit: the new timeline is posted.
	editor.timeline.updateElements({ updates: [{ trackId: "track-main", elementId: "clip", patch: { duration: T(1) } }] });
	const third = syncPayload();
	if (!third) throw new Error("no snapshot");
	expect(third.snap.tracks).not.toBe(first.snap.tracks);
	const posted = JSON.parse(third.body);
	expect(posted).toEqual(asJson(third.snap));
	expect(posted.tracks[0].elements[0]).toEqual(expect.objectContaining({ id: "clip", duration: 1 }));
	EditorCore.reset();
});

test("the server stores a posted snapshot as sent, and refuses one that is not a JSON object", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "sync-write-"));
	try {
		for (const text of ["not json", "[1]", "null", "\"x\""]) expect(await writeSyncSnapshot(workspace, text)).toBe(false);
		expect(await fs.readdir(workspace)).toEqual([]);

		const text = JSON.stringify({ schema: "opencut-agent-sync-1", projectId: "p/1", tracks: [] });
		expect(await writeSyncSnapshot(workspace, text)).toBe(true);
		// The id's other characters are left out of the file name.
		expect(await fs.readFile(path.join(workspace, "sync", "p1.json"), "utf8")).toBe(text);
		expect(await fs.readFile(path.join(workspace, "project.json"), "utf8")).toBe(text);
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
