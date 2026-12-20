import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import type { ProcessedMediaAsset } from "@/media/processing";
import * as urlRelease from "@/media/url-release";
import { DragDropController, type DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { TimelineDragSource } from "@/timeline/drag-source";
import { fixture, getHost, t } from "./compound-fixtures";

const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
beforeAll(() => {
	Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (callback: () => void) => setTimeout(callback, 0) });
});
afterAll(() => {
	if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
	else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
});

const until = async (done: () => boolean) => {
	for (let tries = 0; !done(); tries++) {
		if (tries > 300) throw new Error("timed out");
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
};

test("a timeline drop of many small files reads the next ones while one is saved, in order (#1637)", async () => {
	const tracks = getHost(fixture()).tracks;
	const files = Array.from({ length: 9 }, (_, index) => new File([String(index)], `part${index}.png`, { type: "image/png" }));
	const reads: string[] = [];
	const readSignals: AbortSignal[] = [];
	const imports: { name: string; processed: boolean }[] = [];
	let firstSave: (() => void) | undefined;
	const firstSaved = new Promise<void>((resolve) => { firstSave = resolve; });
	const processed = (file: File) => ({ name: file.name, type: "image", file, url: `blob:${file.name}`, width: 1, height: 1 }) as ProcessedMediaAsset;
	const session = { projectId: "p", signal: new AbortController().signal };
	const config: DragDropConfig = {
		dragSource: new TimelineDragSource(), zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => null,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), startMediaImport: () => session, getSceneId: () => "main",
		getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [],
		readMediaFile: async ({ file, signal }) => {
			reads.push(file.name);
			readSignals.push(signal);
			return processed(file);
		},
		// "part3.png" is already in Media: it is not read ahead, and the one in Media is used.
		isImportedMedia: (file) => file.name === "part3.png",
		findImportedMedia: (file) => (file.name === "part3.png" ? { id: "m3", name: "part3.png" } as MediaAsset : undefined),
		importMediaFile: async ({ file, processed: reading }) => {
			imports.push({ name: file.name, processed: reading !== undefined });
			if (imports.length === 1) await firstSaved;
			await reading;
			// Not added to Media here, so nothing is placed: only the reads and their order are looked at.
			return null;
		},
		executeCommand: () => undefined, insertElement: () => undefined, addClipEffect: () => {},
	};
	const loading = spyOn(toast, "loading").mockImplementation(() => "drop");
	const dismiss = spyOn(toast, "dismiss").mockImplementation(() => "");
	const release = spyOn(urlRelease, "releaseMediaAssetUrls");
	try {
		const controller = new DragDropController({ configRef: { current: config } });
		const dropping = (controller as unknown as { executeFileDrop: (args: object) => Promise<void> })
			.executeFileDrop({ session, sceneId: "main", files, mouseX: 0, mouseY: 0 });
		await until(() => imports.length === 1);
		await new Promise((resolve) => setTimeout(resolve, 5));
		// While the first is saved, the next six small files are read, except the one already in Media.
		expect(reads).toEqual(["part0.png", "part1.png", "part2.png", "part4.png", "part5.png", "part6.png"]);
		firstSave?.();
		await dropping;
		expect(imports.map(({ name }) => name)).toEqual(["part0.png", "part1.png", "part2.png", "part4.png", "part5.png", "part6.png", "part7.png", "part8.png"]);
		expect(imports.every((call) => call.processed)).toBe(true);
		expect(reads).toHaveLength(8);
		// Every read was used: none is left to stop or give back.
		expect(readSignals.every((signal) => signal.aborted)).toBe(true);
		expect(release).not.toHaveBeenCalled();
	} finally {
		loading.mockRestore();
		dismiss.mockRestore();
		release.mockRestore();
	}
});

test("a timeline drop that fails part way stops the reads ahead and gives back their URLs (#1637)", async () => {
	const tracks = getHost(fixture()).tracks;
	const files = Array.from({ length: 5 }, (_, index) => new File([String(index)], `part${index}.png`, { type: "image/png" }));
	const readSignals: AbortSignal[] = [];
	const assets: ProcessedMediaAsset[] = [];
	const session = { projectId: "p", signal: new AbortController().signal };
	const config: DragDropConfig = {
		dragSource: new TimelineDragSource(), zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => null,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), startMediaImport: () => session, getSceneId: () => "main",
		getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [],
		readMediaFile: async ({ file, signal }) => {
			readSignals.push(signal);
			const asset = { name: file.name, type: "image", file, url: `blob:${file.name}`, width: 1, height: 1 } as ProcessedMediaAsset;
			assets.push(asset);
			return asset;
		},
		importMediaFile: async () => {
			throw new Error("saving failed");
		},
		executeCommand: () => undefined, insertElement: () => undefined, addClipEffect: () => {},
	};
	const loading = spyOn(toast, "loading").mockImplementation(() => "drop");
	const error = spyOn(toast, "error").mockImplementation(() => "drop");
	const release = spyOn(urlRelease, "releaseMediaAssetUrls").mockImplementation(() => {});
	try {
		const controller = new DragDropController({ configRef: { current: config } });
		const dropping = (controller as unknown as { executeFileDrop: (args: object) => Promise<void> })
			.executeFileDrop({ session, sceneId: "main", files, mouseX: 0, mouseY: 0 });
		await expect(dropping).rejects.toThrow("saving failed");
		await until(() => release.mock.calls.length === 4);
		// The first was handed to the failed save; the four read ahead are stopped and given back.
		expect(readSignals).toHaveLength(5);
		expect(readSignals.every((signal) => signal.aborted)).toBe(true);
		expect(release.mock.calls.map(([asset]) => asset.url).sort()).toEqual(["blob:part1.png", "blob:part2.png", "blob:part3.png", "blob:part4.png"]);
	} finally {
		loading.mockRestore();
		error.mockRestore();
		release.mockRestore();
	}
});

test("dropped parts of one recording are placed as the one file they were joined into; a drop called off places nothing (#1623)", async () => {
	const tracks = getHost(fixture()).tracks;
	const files = ["cam.mov", "cam (1).mov"].map((name) => new File([name], name, { type: "video/quicktime" }));
	const joined = new File(["joined"], "cam joined.mp4", { type: "video/mp4" });
	const asset = { id: "joined", name: joined.name, type: "video", file: joined, url: "blob:joined", duration: 2 } as MediaAsset;
	const session = { projectId: "p", signal: new AbortController().signal };
	const imports: string[] = [];
	const placed: unknown[] = [];
	let answer: File[] | null = [joined];
	const asked: File[][] = [];
	const config: DragDropConfig = {
		dragSource: new TimelineDragSource(), zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => null,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), startMediaImport: () => session, getSceneId: () => "main",
		getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [asset],
		joinSplitFiles: async ({ files: given }) => {
			// Nothing is read or imported while the person is asked.
			expect(imports).toEqual([]);
			asked.push(given);
			return answer;
		},
		importMediaFile: async ({ file }) => {
			imports.push(file.name);
			return asset;
		},
		executeCommand: (command) => placed.push(command), insertElement: (args) => placed.push(args), addClipEffect: () => {},
	};
	const loading = spyOn(toast, "loading").mockImplementation(() => "drop");
	const success = spyOn(toast, "success").mockImplementation(() => "drop");
	try {
		const controller = new DragDropController({ configRef: { current: config } });
		const drop = () => (controller as unknown as { executeFileDrop: (args: object) => Promise<void> })
			.executeFileDrop({ session, sceneId: "main", files, mouseX: 0, mouseY: 0 });
		await drop();
		expect([asked, imports, placed.length]).toEqual([[files], ["cam joined.mp4"], 1]);
		answer = null;
		imports.length = 0;
		await drop();
		expect([imports.length, placed.length, loading.mock.calls.length]).toEqual([0, 1, 1]);
	} finally {
		loading.mockRestore();
		success.mockRestore();
	}
});
