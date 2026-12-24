import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { drawnInstead } from "./make";

test("a character in the files is told about when one was drawn in its place (L050)", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawn-")), look = { shirt: "red" } as const, character = buildBlockyCharacter(drawSkin({}));
	try {
		await fs.mkdir(path.join(root, "animation"));
		await fs.mkdir(path.join(root, "people"));
		for (const file of ["people/uncle-joe.glb", "animation/ann-0123456789.glb"]) await fs.writeFile(path.join(root, file), character);
		await fs.writeFile(path.join(root, "ben.glb"), "no model");
		const told = (...characters: { name: string; look?: typeof look; skin?: string }[]) => drawnInstead(characters, { filesRoot: root, workspace: root });
		expect(await told({ name: "Joe", look })).toEqual(['Joe is a drawn, blocky character without fingers, and the files have people/uncle-joe.glb. Send {"name":"Joe","skin":"people/uncle-joe.glb"} in characters']);
		// Its own file, another name, a model that cannot act, and what an earlier version drew.
		expect(await told({ name: "Joe", skin: "people/uncle-joe.glb" }, { name: "AuntJoe" }, { name: "Ben" }, { name: "Ann" })).toEqual([]);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});
