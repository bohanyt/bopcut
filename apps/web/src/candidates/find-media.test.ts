import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findMedia, type MediaProbe, pathWords } from "./find-media";

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "find-media-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

/** Writes files under the root with modified times in the given order (the first is the oldest). */
async function files(...names: string[]) {
	for (const [index, name] of names.entries()) {
		const file = path.join(root, ...name.split("/"));
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, "x");
		const time = new Date(Date.UTC(2026, 0, 1, 0, 0, index));
		await fs.utimes(file, time, time);
	}
}

/** Lengths without reading the files: each video is 12.5 s and 1080 × 1920, each sound 3 s. */
const probe: MediaProbe = async (_file, type) => type === "video" ? { duration: 12.5, width: 1080, height: 1920 } : type === "audio" ? { duration: 3 } : {};

test("path words are lower case, without accents, split at punctuation, camelCase and digits", () => {
	expect(pathWords("Kerumunan_malam-Jakarta 2024")).toEqual(["kerumunan", "malam", "jakarta", "2024"]);
	// A query is split the same way, so "ep12" still finds episode files named ep12.
	expect(pathWords("ep12")).toEqual(["ep", "12"]);
	expect(pathWords("crowdNight01")).toEqual(["crowd", "night", "01"]);
	expect(pathWords("Café ÉCLAIR")).toEqual(["cafe", "eclair"]);
	expect(pathWords("a1b2")).toEqual(["a", "1", "b", "2"]);
});

test("a building saved in Minecraft is found, for make_building", async () => {
	await files("schematics/old_house.litematic", "schematics/old_house.schem", "models/old_house.glb");
	const { results } = await findMedia({ filesRoot: root, input: { query: "house", type: "building" } });
	expect(results.map(({ path, type }) => `${type} ${path}`).sort()).toEqual(["building schematics/old_house.litematic", "building schematics/old_house.schem"]);
});

test("files whose name or folders have words starting with the query's words come first, newest first among equals", async () => {
	await files("footage/city/crowd_night.mp4", "footage/crowd/day.mp4", "footage/beach.mov", "sfx/whoosh.wav", "notes.txt", "footage/city/night_crowd2.mp4");
	const { results, found, truncated } = await findMedia({ filesRoot: root, input: { query: "crowd night" }, probe });
	expect([found, truncated]).toEqual([3, false]);
	// Both words in the file name first (the newer one first), then a word in a folder and one in the name.
	expect(results.map(({ path, matched }) => [path, matched])).toEqual([
		["footage/city/night_crowd2.mp4", 2], ["footage/city/crowd_night.mp4", 2], ["footage/crowd/day.mp4", 1],
	]);
	expect(results[0]).toMatchObject({ type: "video", size: 1, duration: 12.5, width: 1080, height: 1920, modified: "2026-01-01T00:00:05.000Z" });
	// A folder is a tag, and a word matches the start of a word ("whoo" finds whoosh).
	expect((await findMedia({ filesRoot: root, input: { query: "whoo" }, probe })).results).toEqual([
		{ path: "sfx/whoosh.wav", type: "audio", size: 1, modified: "2026-01-01T00:00:03.000Z", matched: 1, duration: 3 },
	]);
	expect((await findMedia({ filesRoot: root, input: { query: "city" }, probe })).found).toBe(2);
	expect((await findMedia({ filesRoot: root, input: { query: "mountain" }, probe })).results).toEqual([]);
});

test("without a query the newest media come first; type, folder and limit narrow the search", async () => {
	await files("a.png", "clips/b.mp4", "clips/c.mp3", "clips/deep/d.mp4", "e.mp4");
	const newest = await findMedia({ filesRoot: root, input: { limit: 3 }, probe });
	expect(newest.results.map(({ path }) => path)).toEqual(["e.mp4", "clips/deep/d.mp4", "clips/c.mp3"]);
	expect(newest.found).toBe(5);
	expect(newest.results[0].matched).toBeUndefined();
	expect((await findMedia({ filesRoot: root, input: { type: "video", folder: "clips" }, probe })).results.map(({ path }) => path)).toEqual(["clips/deep/d.mp4", "clips/b.mp4"]);
	expect((await findMedia({ filesRoot: root, input: { type: "image" }, probe })).results).toEqual([{ path: "a.png", type: "image", size: 1, modified: "2026-01-01T00:00:00.000Z" }]);
	await expect(findMedia({ filesRoot: root, input: { folder: "../elsewhere" }, probe })).rejects.toThrow("not under AGENT_FILES_ROOT");
	await expect(findMedia({ filesRoot: root, input: { folder: "missing" }, probe })).rejects.toThrow("No folder missing");
});

test("a folder given as a link is searched only when it leads to a folder under the root", async () => {
	await files("clips/b.mp4");
	const outside = await fs.mkdtemp(path.join(os.tmpdir(), "find-media-outside-"));
	await fs.writeFile(path.join(outside, "c.mp4"), "x");
	const out = path.join(root, "out");
	const alias = path.join(root, "alias");
	await fs.symlink(outside, out, "junction");
	await fs.symlink(path.join(root, "clips"), alias, "junction");
	try {
		await expect(findMedia({ filesRoot: root, input: { folder: "out" }, probe })).rejects.toThrow("The folder out is not under AGENT_FILES_ROOT.");
		expect((await findMedia({ filesRoot: root, input: { folder: "alias" }, probe })).results.map(({ path }) => path)).toEqual(["clips/b.mp4"]);
		// A folder whose name starts with two dots is still under the root.
		await files("..cache/d.mp4");
		expect((await findMedia({ filesRoot: root, input: { folder: "..cache" }, probe })).results.map(({ path }) => path)).toEqual(["..cache/d.mp4"]);
	} finally {
		// The links go first, so removing the root never walks into the folders they lead to.
		await fs.unlink(out).catch(() => fs.rmdir(out)).catch(() => {});
		await fs.unlink(alias).catch(() => fs.rmdir(alias)).catch(() => {});
		await fs.rm(outside, { recursive: true, force: true });
	}
});

test("hidden folders, node_modules and the workspace's own folders (frames, proxies...) are not searched", async () => {
	await files(".cache/x.mp4", "node_modules/pkg/y.mp4", "ws/frames/f.png", "ws/proxies/p.mp4", "ws/exports/out.mp4", "ws/retrieved/clip.mp4", "ws/music/bed.mp3");
	const { results } = await findMedia({ filesRoot: root, workspace: path.join(root, "ws"), input: {}, probe });
	expect(results.map(({ path }) => path).sort()).toEqual(["ws/music/bed.mp3", "ws/retrieved/clip.mp4"]);
	// Outside a workspace those names are ordinary folders.
	expect((await findMedia({ filesRoot: root, input: { query: "frames" }, probe })).results.map(({ path }) => path)).toEqual(["ws/frames/f.png"]);
});

test("a file that cannot be read still answers, without a length", async () => {
	await files("broken.mp4");
	const { results } = await findMedia({ filesRoot: root, input: {} });
	expect(results).toEqual([{ path: "broken.mp4", type: "video", size: 1, modified: "2026-01-01T00:00:00.000Z" }]);
});

test("LUTs are found by name and by type, without reading them for a length (#1809)", async () => {
	await files("luts/Film Warm.cube", "clips/warm-evening.mp4");
	expect((await findMedia({ filesRoot: root, input: { query: "warm", type: "lut" }, probe })).results).toEqual([
		{ path: "luts/Film Warm.cube", type: "lut", size: 1, modified: "2026-01-01T00:00:00.000Z", matched: 1 },
	]);
	expect((await findMedia({ filesRoot: root, input: { query: "warm" }, probe })).found).toBe(2);
});

test("a 360° photo to light a 3D scene with (.hdr) is found as a picture", async () => {
	await files("places/Street Night.hdr", "places/notes.txt");
	expect((await findMedia({ filesRoot: root, input: { query: "street", type: "image" }, probe })).results).toEqual([
		{ path: "places/Street Night.hdr", type: "image", size: 1, modified: "2026-01-01T00:00:00.000Z", matched: 1 },
	]);
});

/** A GLB with only its description. */
function glb(json: unknown): Uint8Array {
	const text = new TextEncoder().encode(JSON.stringify(json)), bytes = new Uint8Array(20 + text.length), head = new DataView(bytes.buffer);
	[0x46546c67, 2, bytes.length, text.length, 0x4e4f534a].forEach((value, index) => head.setUint32(index * 4, value, true));
	bytes.set(text, 20);
	return bytes;
}

test("3D models are found by their name and by the note beside them, with their parts and animations", async () => {
	await files("props/chair-01.glb", "props/lamp.fbx", "props/broken.glb", "props/chair-01.json", "props/lamp.json", "city.mp4");
	await fs.writeFile(path.join(root, "props/chair-01.glb"), glb({ nodes: [{ name: "Seat" }, { name: "Wheel.L" }, ...Array.from({ length: 40 }, (_, i) => ({ name: `Bolt${i}` }))], animations: [{ name: "Spin" }, {}] }));
	await fs.writeFile(path.join(root, "props/chair-01.json"), JSON.stringify({ name: "Office seat", about: "Swivels on wheels", tags: ["furniture", 3], other: true }));
	await fs.writeFile(path.join(root, "props/lamp.json"), "not json");
	const search = async (input: Parameters<typeof findMedia>[0]["input"]) => (await findMedia({ filesRoot: root, input })).results;
	const [chair] = await search({ query: "furniture" });
	expect(chair).toMatchObject({ path: "props/chair-01.glb", type: "model", matched: 1, title: "Office seat", about: "Swivels on wheels", tags: ["furniture"], animations: ["Spin"], moreParts: 12 });
	expect(chair.parts!.slice(0, 3)).toEqual(["Seat", "WheelL", "Bolt0"]);
	// A note that is no JSON and a file that is no model take nothing from the search.
	expect((await search({ type: "model" })).map(({ path }) => path).sort()).toEqual(["props/broken.glb", "props/chair-01.glb", "props/lamp.fbx"]);
	expect((await search({ query: "lamp" }))[0]).toEqual({ path: "props/lamp.fbx", type: "model", size: 1, modified: expect.any(String), matched: 1 });
	// Who can act is told, and what an animation drew for itself is not found; when no word matches, what there is.
	await files("dad.glb", "animation/dad-0123456789.glb");
	await fs.writeFile(path.join(root, "dad.glb"), glb({ nodes: [{ name: "Head" }, { name: "ArmR" }] }));
	expect(await search({ query: "dad" })).toMatchObject([{ path: "dad.glb", acts: true }]);
	expect(chair.acts).toBeUndefined();
	expect(await findMedia({ filesRoot: root, input: { query: "kursi", type: "model" } })).toEqual({ results: [], found: 0, truncated: false, others: ["dad.glb", expect.any(String), expect.any(String), expect.any(String)] });
	expect((await findMedia({ filesRoot: root, input: { query: "dad" } })).others).toBeUndefined();
});
