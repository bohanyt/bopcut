import { afterEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { getMediaTypeFromFile, isModelFile } from "@/media/media-utils";
import { processMediaFile } from "@/media/processing";
import { releaseMediaAssetUrls } from "@/media/url-release";
import { storageService } from "@/services/storage/service";
import { handleBuilding } from "./building-server";
import { NO_MINECRAFT } from "./jar";
import { MADE_GAME, madeHouse, madeJar, madeSchem } from "./made-up";

const undo: (() => unknown)[] = [];
afterEach(async () => { for (const each of undo.splice(0)) await each(); });

/** A computer with a made-up game on it, whose server answers the editor. */
async function computer() {
	const folder = await fs.mkdtemp(path.join(tmpdir(), "made-up-")), game = path.join(folder, "made.jar"), errors = spyOn(toast, "error").mockImplementation(() => "");
	await fs.writeFile(game, madeJar(MADE_GAME));
	const env = { BOPENCUT_MINECRAFT: game }, asked: string[] = [], failures: string[] = [];
	const stubs = [
		errors, spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true } as never),
		spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit) => { asked.push(url); return handleBuilding(new Request(`http://localhost${url}`, init), { env }); }) as never),
	];
	undo.push(() => fs.rm(folder, { recursive: true, force: true }), ...stubs.map((stub) => () => stub.mockRestore()));
	const add = async (file: File) => {
		const asset = await processMediaFile({ file, signal: new AbortController().signal, onFailure: (reason) => failures.push(reason) });
		if (asset) releaseMediaAssetUrls(asset);
		return asset;
	};
	return { env, asked, failures, errors, add };
}
const house = (bytes: Uint8Array = madeHouse()) => new File([bytes as BlobPart], "My house.litematic", { lastModified: 5 });

test("a building dropped into Media becomes a 3D model that remembers its file", async () => {
	const { add, asked, failures } = await computer(), file = house();
	expect(getMediaTypeFromFile({ file })).toBe("image");
	const asset = await add(file);
	expect(asset).toMatchObject({ name: "My house.glb", type: "image", importedFrom: { name: "My house.litematic", size: file.size, lastModified: 5 } });
	expect(isModelFile(asset!.file)).toBe(true);
	expect(new TextDecoder().decode(await (asset!.file as File).slice(0, 4).arrayBuffer())).toBe("glTF");
	expect([asked, failures]).toEqual([["/api/agent/building"], []]);
});

test("why a building does not come in is said: no game here, a damaged or too large file", async () => {
	const { add, env, failures, errors } = await computer();
	expect(await add(house(new Uint8Array([1, 2, 3])))).toBeNull();
	expect(failures.pop()).toContain("This is no building from Minecraft");
	expect((errors.mock.calls.pop() as unknown[])[1]).toEqual({ description: "This building could not be read. Save it again in Minecraft." });
	const small = { size: [2, 1, 1] as [number, number, number], block: () => "minecraft:brick" };
	expect(await add(new File([madeSchem(small, { version: 0 }) as BlobPart], "old.schematic"))).toBeNull();
	expect((errors.mock.calls.pop() as unknown[])[1]).toEqual({ description: "This building is from before Minecraft 1.13. Load it with WorldEdit in a newer Minecraft and save it again." });
	expect((await add(new File([madeSchem(small) as BlobPart], "Hut.schem")))?.name).toBe("Hut.glb");
	failures.splice(0);
	env.BOPENCUT_MINECRAFT = "gone.jar";
	expect(await add(house())).toBeNull();
	expect(failures.pop()).toBe(NO_MINECRAFT);
	expect(((errors.mock.calls.pop() as unknown[])[1] as { description: string }).description).toContain("start the newest version once");
	const huge = new Request("http://localhost/api/agent/building", { method: "POST", body: "x", headers: { "content-length": String(65 * 1024 * 1024) } });
	expect((await handleBuilding(huge, { env })).status).toBe(413);
});
