import { afterEach, describe, expect, mock, test } from "bun:test";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { completeProjectSettings } from "./settings-defaults";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { storageService } = await import("@/services/storage/service");

const realAdapter = (storageService as unknown as { projectsAdapter: unknown }).projectsAdapter;
afterEach(() => {
	(storageService as unknown as { projectsAdapter: unknown }).projectsAdapter = realAdapter;
});

/** A project.json as a hand or another tool may write it: settings with only fps and canvasSize. */
function storedWith(settings: unknown) {
	return {
		version: CURRENT_PROJECT_VERSION,
		metadata: { id: "p", name: "p", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
		scenes: [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [], captions: [] } }],
		currentSceneId: "main",
		settings,
	};
}

describe("a stored project's settings", () => {
	test("open with the background of a new project when it is missing, keeping what is there", async () => {
		(storageService as unknown as { projectsAdapter: unknown }).projectsAdapter = {
			get: async () => storedWith({ fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }),
			revisionOf: () => undefined,
		};
		const opened = await storageService.loadProject({ id: "p", readOnly: true });
		expect(opened?.project.settings).toEqual({ fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } });
	});

	test("fill what is missing or unusable, and keep a valid background as it is", () => {
		expect(completeProjectSettings(undefined)).toEqual({ fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } });
		expect(completeProjectSettings({ fps: { numerator: 0, denominator: 1 }, canvasSize: { width: -1, height: 2 }, background: { type: "image" } })).toMatchObject({
			fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" },
		});
		expect(completeProjectSettings({ background: { type: "blur" } }).background).toEqual({ type: "blur", blurIntensity: 10 });
		const kept = { fps: { numerator: 60, denominator: 1 }, canvasSize: { width: 1080, height: 1080 }, canvasSizeMode: "custom", background: { type: "blur", blurIntensity: 4 } };
		expect(completeProjectSettings(kept)).toEqual(kept as never);
	});
});
