import { expect, mock, test } from "bun:test";
import { GET } from "@/app/api/model3d/characters/[file]/route";
import { pngSize, skinOfCharacter } from "@/model3d/blocky-character";
import { FREE_CHARACTERS, freeCharacterUrl } from "@/model3d/free-characters";
import { readOwnCharacter } from "@/model3d/own-character";
import { charactersProvider, parseCharacterStickerId } from "../providers/characters";

const get = (file: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ file }) });

test("every free character has a model and a picture, and nothing else is served", async () => {
	for (const [name, character] of Object.entries(FREE_CHARACTERS)) {
		const model = await get(`${name}.glb`), picture = await get(`${name}.png`);
		const glb = new Uint8Array(await model.arrayBuffer()), { joints, missing } = readOwnCharacter(glb);
		// Whatever it looks like, it has the joints a gesture, a word and a blink move.
		expect([missing, joints.has("Eyelids")]).toEqual([[], true]);
		expect(skinOfCharacter(glb) !== null).toBe("look" in character);
		expect([model.headers.get("content-type"), picture.headers.get("content-type")]).toEqual(["model/gltf-binary", "image/png"]);
		expect(pngSize(new Uint8Array(await picture.arrayBuffer()))).toEqual("look" in character ? { width: 96, height: 192 } : { width: 256, height: 384 });
	}
	for (const file of ["nobody.glb", "plain.gltf", "toString.glb", "../plain.glb"]) expect((await get(file)).status).toBe(404);
});

test("they are found by what they are, in both languages", async () => {
	const { sections: [all] } = await charactersProvider.browse({ options: { limit: 4 } });
	expect([all.items.length, all.hasMore]).toEqual([4, true]);
	expect(all.items[1]).toMatchObject({ id: "characters:plain", previewUrl: "/api/model3d/characters/plain.png" });
	const names = async (query: string) => (await charactersProvider.search({ query })).items.map(({ name }) => name);
	expect(await names("minecraft")).toHaveLength(Object.keys(FREE_CHARACTERS).length - 1);
	expect(await names("vtuber")).toEqual(["streamer"]);
	expect(await names("Polos")).toEqual(["plain"]);
	expect(await names("long hair")).toEqual(["long-hair"]);
	expect(parseCharacterStickerId("characters:suit")).toBe("suit");
	expect(parseCharacterStickerId("shapes:suit")).toBeNull();
	expect(parseCharacterStickerId("characters:nobody")).toBeNull();
});

test("adding one puts its model in Media once and a 3D clip on the timeline", async () => {
	const { addFreeCharacter } = await import("../free-character");
	const files: File[] = [], asset = { id: "m1", type: "image" };
	const importFile = mock(async ({ file }: { file: File }) => { files.push(file); return asset; }), insertElement = mock((_: unknown) => {});
	let sceneId = "main";
	const session = { projectId: "p", signal: new AbortController().signal };
	const editor = { media: { startImport: () => session, reuseImportedFile: ({ file }: { file: File }) => (files.some(({ name, size, lastModified }) => name === file.name && size === file.size && lastModified === file.lastModified) ? asset : undefined), importFile }, playback: { getCurrentTime: () => 240 }, scenes: { getActiveSceneOrNull: () => ({ id: sceneId }) }, timeline: { insertElement } } as never;
	const asked: string[] = [], fetchImpl = (async (url: string) => { asked.push(url); return get("plain.glb"); }) as never;
	for (let i = 0; i < 2; i++) expect(await addFreeCharacter({ editor, character: "plain", name: "Polos", fetchImpl })).toBe(true);
	expect(asked).toEqual([freeCharacterUrl("plain", "glb"), freeCharacterUrl("plain", "glb")]);
	expect(files.map(({ name }) => name)).toEqual(["Polos.glb"]);
	expect(insertElement).toHaveBeenCalledTimes(2);
	expect(insertElement.mock.calls[0][0]).toMatchObject({ element: { type: "image", mediaId: "m1", name: "Polos", startTime: 240 } });
	// Another scene was opened while the model was made: it stays in Media.
	expect(await addFreeCharacter({ editor, character: "plain", name: "Polos", fetchImpl: (async () => { sceneId = "other"; return get("plain.glb"); }) as never })).toBe(false);
	expect(insertElement).toHaveBeenCalledTimes(2);
	await expect(addFreeCharacter({ editor, character: "plain", name: "Polos", fetchImpl: (async () => new Response("", { status: 500 })) as never })).rejects.toThrow("500");
});
