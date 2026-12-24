// The MCP tool make_building: a building that was saved in Minecraft as a 3D model for a 3D scene, with the looks of the
// game that is on this computer. Saved as AGENT_FILES_ROOT/models/<name>.glb, like the models other tools make.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { readLitematic } from "@/minecraft/building";
import { buildingGlb } from "@/minecraft/building-glb";
import { findMinecraft, looksOf, NO_MINECRAFT, readPack } from "@/minecraft/jar";
import { renameWithRetry } from "@/services/storage/server/files";
import { modelName, modelTarget } from "./model-tool";
import { toolSourceFile } from "./tool-source";

const MAX_FILE_BYTES = 64 * 1024 * 1024;

export async function makeBuilding({ name, replace, file: from }: { name: string; file: string; replace: boolean }, filesRoot: string, env: Record<string, string | undefined> = process.env) {
	if (!modelName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	const { file, label } = await toolSourceFile({ file: from }, filesRoot);
	if ((await fs.stat(file)).size > MAX_FILE_BYTES) throw new Error(`${label} is too large.`);
	const target = await modelTarget({ name, replace, filesRoot }).catch((error: Error) => { throw new Error(error.message.replace("Pass --replace", "Pass replace: true").replace("another --name", "another name")); });
	const building = readLitematic(new Uint8Array(await fs.readFile(file))), game = await findMinecraft({ env });
	if (!game) throw new Error(NO_MINECRAFT);
	const looks = looksOf(game.version, [readPack(new Uint8Array(await fs.readFile(game.file)))]), { glb, faces, lamps, left } = buildingGlb(building, looks);
	const staged = `${target.file}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(staged, glb);
		await renameWithRetry(staged, target.file);
	} finally {
		await fs.rm(staged, { force: true });
	}
	const [wide, high, deep] = building.size, unknown = Object.entries(left).sort((a, b) => b[1] - a[1]);
	return {
		model: target.relative, source: label, looks: `Minecraft ${game.version}`, size: { wide, high, deep }, blocks: building.count, faces, lamps, bytes: glb.length,
		...(unknown.length && { left: unknown.slice(0, 12).map(([block, many]) => `${many} ${block}`).join(", ") }), ...(building.mobs && { entities: `${building.mobs} left out (mobs, pictures and stands are no blocks)` }),
		asset: { path: target.relative, type: "model" as const, name },
	};
}
