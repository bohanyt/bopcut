import { expect, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TScene } from "@/timeline/types";
import { keptFramesKey } from "./kept-key";

const file = (name: string, lastModified = 1) => ({ name, size: 10, lastModified, type: "video/mp4" });
const asset = (id: string, changes: object = {}) => ({ id, name: id, type: "video", width: 16, height: 16, duration: 5, file: file(`${id}.mp4`), ...changes }) as unknown as MediaAsset;
const scene = (changes: object = {}) => ({
	id: "main", name: "Main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t", type: "video", name: "Main", muted: false, hidden: false, elements: [{ id: "clip", type: "video", mediaId: "used", name: "Clip", params: {} }] }, overlay: [], audio: [] },
	...changes,
}) as unknown as TScene;
const base = { projectId: "p", sceneId: "main", scenes: [scene()], assets: [asset("used")], settings: { fps: 30, quality: "high" } };

test("the same picture has the same key, also after a note, a later save or an import it does not use", async () => {
	const key = await keptFramesKey(base);
	expect(key).toMatch(/^[0-9a-f]{32}$/);
	expect(await keptFramesKey({ ...base, scenes: [scene({ updatedAt: new Date(5), bookmarks: [{ time: 1 }] })], assets: [asset("used"), asset("other")] })).toBe(key);
});

test("anything the picture is made from changes the key", async () => {
	const keys = await Promise.all([
		base,
		{ ...base, projectId: "q" },
		{ ...base, sceneId: "mix" },
		{ ...base, settings: { fps: 25, quality: "high" } },
		{ ...base, scenes: [scene({ space: "3d" })] },
		{ ...base, assets: [asset("used", { file: file("used.mp4", 2) })] },
		// Missing media, exported without.
		{ ...base, assets: [] },
	].map(keptFramesKey));
	expect(new Set(keys).size).toBe(keys.length);
});
