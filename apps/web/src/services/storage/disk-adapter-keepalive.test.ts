import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { DiskAdapter } from "./disk-adapter";
import type { ProjectNavigation, SerializedProject } from "./types";
import { KEEPALIVE_MAX_BYTES } from "@/utils/keepalive";
import { setSyncSaveHook } from "@/sync/save-hook";
import { ZERO_MEDIA_TIME } from "@/wasm";

const sent: RequestInit[] = [];
/** While set, answers wait for it. */
let held: Promise<void> | null = null;
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
	sent.push(init ?? {});
	if (held) await held;
	return new Response("{}", { status: 200, headers: { etag: "next" } });
}, { preconnect: fetch.preconnect }));
afterEach(() => {
	sent.length = 0;
	held = null;
});
afterAll(() => {
	fetchSpy.mockRestore();
});

/** A stored project whose JSON is about `bytes` long. */
function storedProject(bytes: number): SerializedProject {
	return {
		metadata: { id: "p", name: "x".repeat(bytes), duration: ZERO_MEDIA_TIME, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
		scenes: [], currentSceneId: "", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } }, version: 1,
	};
}

test("a save while the page closes outlives it when it is small enough", async () => {
	const adapter = new DiskAdapter();
	await adapter.set({ key: "p", value: storedProject(1000), saveRevision: { value: "r1" }, keepalive: true });
	await adapter.set({ key: "p", value: storedProject(KEEPALIVE_MAX_BYTES + 1), saveRevision: { value: "r2" }, keepalive: true });
	await adapter.set({ key: "p", value: storedProject(1000), saveRevision: { value: "r3" } });
	expect(sent.map((init) => init.keepalive)).toEqual([true, false, false]);
	expect(fetchSpy).toHaveBeenCalledTimes(3);
});

/** Waits until `count` requests were sent, at most a second. */
async function sentAtLeast(count: number) {
	for (let tries = 0; sent.length < count && tries < 1000; tries++) await Bun.sleep(1);
}

test("saves that outlive the page share the browser's budget: one that does not fit beside those in flight is ordinary", async () => {
	let answer = () => {};
	held = new Promise<void>((resolve) => { answer = resolve; });
	const adapter = new DiskAdapter();
	const first = adapter.set({ key: "a", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	const second = sentAtLeast(1).then(() => adapter.set({ key: "b", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true }));
	try {
		await sentAtLeast(2);
		expect(sent.map((init) => init.keepalive)).toEqual([true, false]);
	} finally {
		// Answered also when an expectation fails, so no claim outlives this test.
		answer();
		await Promise.all([first, second]);
	}
	// Answered: their room is free again.
	await adapter.set({ key: "c", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	expect(sent.map((init) => init.keepalive)).toEqual([true, false, true]);
});

test("the navigation record claims its room too, and gives it back when it fails", async () => {
	let answer = () => {};
	held = new Promise<void>((resolve) => { answer = resolve; });
	const adapter = new DiskAdapter();
	// 20 bytes under the limit: not even a small record fits beside it.
	const nearlyFull = storedProject(KEEPALIVE_MAX_BYTES - JSON.stringify(storedProject(0)).length - 20);
	const save = adapter.set({ key: "n", value: nearlyFull, saveRevision: { value: "r1" }, keepalive: true });
	const navigation: ProjectNavigation = { currentSceneId: "main", timelineViewState: { zoomLevel: 1, scrollLeft: 0, playheadTime: ZERO_MEDIA_TIME } };
	try {
		await sentAtLeast(1);
		// A save near the limit is in flight: the record goes as an ordinary request.
		const record = adapter.saveNavigation("m", navigation);
		await sentAtLeast(2);
		expect(sent.map((init) => init.keepalive)).toEqual([true, false]);
		answer();
		await record;
	} finally {
		answer();
		await save;
	}
	// Nothing else in flight: the record outlives the page, and gives its room back once answered.
	await adapter.saveNavigation("m", navigation);
	expect(sent.at(-1)?.keepalive).toBe(true);
	fetchSpy.mockImplementationOnce(Object.assign(async () => { throw new TypeError("offline"); }, { preconnect: fetch.preconnect }));
	await expect(adapter.saveNavigation("m", navigation)).rejects.toThrow();
	await adapter.set({ key: "o", value: nearlyFull, saveRevision: { value: "r1" }, keepalive: true });
	expect(sent.at(-1)?.keepalive).toBe(true);
});

test("a save that fails gives its room back", async () => {
	const failing = fetchSpy.getMockImplementation();
	fetchSpy.mockImplementationOnce(Object.assign(async () => { throw new TypeError("offline"); }, { preconnect: fetch.preconnect }));
	const adapter = new DiskAdapter();
	await expect(adapter.set({ key: "d", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true })).rejects.toThrow();
	await adapter.set({ key: "e", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	expect(sent.at(-1)?.keepalive).toBe(true);
	expect(fetchSpy.getMockImplementation()).toBe(failing);
});

/** A project with a big timeline (not a big name): its changes alone are small. */
function bigTimeline(name: string): SerializedProject {
	const project = storedProject(0);
	const scene = { id: "main", name: "x".repeat(KEEPALIVE_MAX_BYTES), isMain: true, tracks: { overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] }, bookmarks: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
	return { ...project, metadata: { ...project.metadata, name }, scenes: [scene as never] };
}

test("a save too big to outlive the page whose changes do not fit the stored copy goes whole (#1456)", async () => {
	const adapter = new DiskAdapter();
	const saveRevision = { value: "r1" };
	await adapter.set({ key: "f", value: bigTimeline("a"), saveRevision });
	fetchSpy.mockImplementationOnce(Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
		sent.push(init ?? {});
		return new Response("{}", { status: 409, headers: { etag: "next", "x-patch-conflict": "1" } });
	}, { preconnect: fetch.preconnect }));
	await adapter.set({ key: "f", value: bigTimeline("b"), saveRevision, keepalive: true });
	expect(sent.map((init) => [init.method, init.keepalive])).toEqual([["PUT", false], ["PATCH", true], ["PUT", false]]);
	// No stored copy of that revision (saved elsewhere since): whole, as before.
	await adapter.set({ key: "f", value: bigTimeline("c"), saveRevision: { value: "elsewhere" }, keepalive: true });
	expect(sent.at(-1)).toMatchObject({ method: "PUT", keepalive: false });
});

test("a live-synced save too big to outlive the page goes whole, with its sync headers (#1456)", async () => {
	setSyncSaveHook({ headers: () => ({ "x-sync-base": "1", "x-sync-tab": "t" }), saved: () => {}, reload: () => {} });
	try {
		const adapter = new DiskAdapter();
		const saveRevision = { value: "r1" };
		await adapter.set({ key: "s", value: bigTimeline("a"), saveRevision });
		await adapter.set({ key: "s", value: bigTimeline("b"), saveRevision, keepalive: true });
		expect(sent.map((init) => [init.method, init.keepalive])).toEqual([["PUT", false], ["PUT", false]]);
		expect(sent[1].headers).toMatchObject({ "x-sync-base": "1", "x-sync-tab": "t" });
	} finally {
		setSyncSaveHook(null);
	}
});
