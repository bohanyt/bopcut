import { afterEach, expect, spyOn, test } from "bun:test";
import { DiskAdapter } from "./disk-adapter";
import type { SerializedProject } from "./types";
import { KEEPALIVE_MAX_BYTES } from "@/utils/keepalive";
import { ZERO_MEDIA_TIME } from "@/wasm";

const sent: RequestInit[] = [];
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
	sent.push(init ?? {});
	return new Response("{}", { status: 200, headers: { etag: "next" } });
}, { preconnect: fetch.preconnect }));
afterEach(() => {
	sent.length = 0;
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
	fetchSpy.mockRestore();
});
