// The MCP tool make_building: a building that was saved in Minecraft as a 3D model for a 3D scene, with the looks of the
// game that is on this computer. Saved as AGENT_FILES_ROOT/models/<name>.glb, like the models other tools make.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { type Area, areasOf } from "@/minecraft/areas";
import type { Building } from "@/minecraft/building";
import { buildingGlb } from "@/minecraft/building-glb";
import { dressBuilding, MAX_BUILDING_BYTES } from "@/minecraft/building-server";
import type { Looks } from "@/minecraft/jar";
import { renameWithRetry } from "@/services/storage/server/files";
import { modelName, modelTarget } from "./model-tool";
import { toolSourceFile } from "./tool-source";

type Env = Record<string, string | undefined>;

export type OpenBuilding = { building: Building & { name: string; mobs: number }; looks: Looks; label: string; /** Where people can act in it, in front of it first. */ areas: Area[] };
/** A building with the looks of the game on this computer, or why it cannot be shown. */
export async function openBuilding(from: string, filesRoot: string, env: Env = process.env): Promise<OpenBuilding> {
	const { file, label } = await toolSourceFile({ file: from }, filesRoot);
	if ((await fs.stat(file)).size > MAX_BUILDING_BYTES) throw new Error(`${label} is too large.`);
	const { building, looks } = await dressBuilding(new Uint8Array(await fs.readFile(file)), env);
	return { building, looks, label, areas: areasOf(building, looks) };
}

export async function makeBuilding({ name, replace, file: from }: { name: string; file: string; replace: boolean }, filesRoot: string, env: Env = process.env) {
	if (!modelName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	const target = await modelTarget({ name, replace, filesRoot }).catch((error: Error) => { throw new Error(error.message.replace("Pass --replace", "Pass replace: true").replace("another --name", "another name")); });
	const { building, looks, label, areas } = await openBuilding(from, filesRoot, env), { glb, faces, lamps, left } = buildingGlb(building, looks);
	const staged = `${target.file}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(staged, glb);
		await renameWithRetry(staged, target.file);
	} finally {
		await fs.rm(staged, { force: true });
	}
	const [wide, high, deep] = building.size, unknown = Object.entries(left).sort((a, b) => b[1] - a[1]);
	return {
		model: target.relative, source: label, looks: looks.name, size: { wide, high, deep }, blocks: building.count, faces, lamps, bytes: glb.length,
		...(unknown.length && { left: unknown.slice(0, 12).map(([block, many]) => `${many} ${block}`).join(", ") }), ...(building.mobs && { entities: `${building.mobs} left out (mobs, pictures and stands are no blocks)` }),
		/** Where characters can act in it. */
		areas: Object.fromEntries(areas.map(({ name: area, what, spots }) => [area, `${what}. Spots: ${Object.keys(spots).join(", ")}`])), act: `To let characters act here, give make_animation the scene place ${JSON.stringify(label)} and one of these areas; it needs no model.`,
		asset: { path: target.relative, type: "model" as const, name },
	};
}
