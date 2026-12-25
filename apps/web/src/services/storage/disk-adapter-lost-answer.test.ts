import { afterAll, expect, spyOn, test } from "bun:test";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { DiskAdapter, ProjectSaveConflict } from "./disk-adapter";
import type { SerializedProject } from "./types";

/** The server: one stored project with its revision, and whether the next write's answer gets lost. */
const server = { stored: "", revision: 1, lose: false };
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
	const etag = () => ({ headers: { etag: `r${server.revision}` } });
	if (init?.method !== "PUT") return new Response(server.stored, etag());
	if (new Headers(init.headers).get("If-Match") !== `r${server.revision}`) return new Response("{}", { status: 409, ...etag() });
	// As the server stores it: the view apart, the thumbnail as a link of its own.
	const { navigation: _navigation, ...project } = JSON.parse(String(init.body));
	server.stored = JSON.stringify({ ...project, metadata: { ...project.metadata, thumbnail: "/thumbnail" } });
	server.revision++;
	if (server.lose) {
		server.lose = false;
		throw new TypeError("Failed to fetch");
	}
	return new Response("{}", etag());
}, { preconnect: fetch.preconnect }));
afterAll(() => { fetchSpy.mockRestore(); });

const project = (name: string): SerializedProject => ({
	metadata: { id: "p", name, duration: ZERO_MEDIA_TIME, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: `2026-01-01T00:00:00.000Z ${name}` },
	scenes: [], currentSceneId: "", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } }, version: 1,
	navigation: { currentSceneId: name } as never,
});
const name = () => JSON.parse(server.stored).metadata.name;

test("a save that was written though its answer got lost is no conflict: the next one goes on from it", async () => {
	const adapter = new DiskAdapter();
	const saveRevision = { value: "r1" };
	server.lose = true;
	await expect(adapter.set({ key: "p", value: project("one"), saveRevision })).rejects.toThrow();
	expect([name(), saveRevision.value]).toEqual(["one", "r1"]);
	await adapter.set({ key: "p", value: project("two"), saveRevision });
	expect([name(), saveRevision.value]).toEqual(["two", "r3"]);
	await adapter.set({ key: "p", value: project("three"), saveRevision });
	expect(name()).toBe("three");
});

test("a change made elsewhere after the lost answer still is one", async () => {
	const adapter = new DiskAdapter();
	const saveRevision = { value: `r${server.revision}` };
	server.lose = true;
	await expect(adapter.set({ key: "p", value: project("mine"), saveRevision })).rejects.toThrow();
	await new DiskAdapter().set({ key: "p", value: project("theirs") });
	await expect(adapter.set({ key: "p", value: project("mine, later"), saveRevision })).rejects.toThrow(ProjectSaveConflict);
	expect(name()).toBe("theirs");
});
