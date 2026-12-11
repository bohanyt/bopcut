import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { DiskAdapter } from "./disk-adapter";
import type { SerializedProject } from "./types";
import { KEEPALIVE_MAX_BYTES } from "@/utils/keepalive";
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

test("saves that outlive the page share the browser's budget: one that does not fit beside those in flight is ordinary", async () => {
	let answer = () => {};
	held = new Promise<void>((resolve) => { answer = resolve; });
	const adapter = new DiskAdapter();
	const first = adapter.set({ key: "a", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	while (sent.length < 1) await Bun.sleep(1);
	const second = adapter.set({ key: "b", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	while (sent.length < 2) await Bun.sleep(1);
	expect(sent.map((init) => init.keepalive)).toEqual([true, false]);
	answer();
	await Promise.all([first, second]);
	// Answered: their room is free again.
	await adapter.set({ key: "c", value: storedProject(40 * 1024), saveRevision: { value: "r1" }, keepalive: true });
	expect(sent.map((init) => init.keepalive)).toEqual([true, false, true]);
});
