import { expect, test } from "bun:test";
import type { SerializedScene } from "@/services/storage/types";
import { scenesFromStored, scenesToStored } from "./stored-scenes";

const main = { id: "m", name: "Main", type: "video", elements: [], muted: false, hidden: false };
const scene = (tracks: unknown): SerializedScene => ({
	id: "s", name: "Main", isMain: true, bookmarks: [], tracks: tracks as SerializedScene["tracks"],
	createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
});

test("a stored scene without overlay or audio lists reads as empty lists", () => {
	for (const tracks of [{ main }, { main, overlay: [] }, { main, audio: [] }, { main, overlay: null, audio: "x" }]) {
		const [read] = scenesFromStored([scene(tracks)]);
		expect(read.tracks).toEqual({ main, overlay: [], audio: [] } as never);
		// The copy written back (a duplicate or the next save) is complete too.
		expect(scenesToStored([read])[0].tracks).toEqual({ main, overlay: [], audio: [] } as never);
	}
});

test("a 3D scene is stored as one; any other kind of space reads as flat", () => {
	const stored = scene({ main, overlay: [], audio: [] });
	const [deep] = scenesFromStored([{ ...stored, space: "3d" }]);
	expect(deep.space).toBe("3d");
	expect(scenesToStored([deep])[0].space).toBe("3d");
	for (const space of [undefined, "flat", "4d", true]) {
		const [flat] = scenesFromStored([{ ...stored, space: space as never }]);
		expect("space" in flat).toBe(false);
		expect("space" in scenesToStored([flat])[0]).toBe(false);
	}
});

test("complete tracks keep their identity", () => {
	const tracks = { main, overlay: [], audio: [] };
	expect(scenesFromStored([scene(tracks)])[0].tracks).toBe(tracks as never);
});
