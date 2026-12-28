// The lights of one's own that were given once are there from then on, in every project: they are kept in the agent
// workspace, as the moves are.
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";
import { type OwnLight, readLights } from "./lights";

const fileOf = (workspace: string) => path.join(workspace, "lights.json");

/** The lights given before, by name. One that is broken is left out. */
export async function keptLights(workspace: string): Promise<Record<string, OwnLight>> {
	const stored: unknown = await fs.readFile(fileOf(workspace), "utf8").then(JSON.parse).catch(() => null);
	if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
	return Object.assign({}, ...Object.entries(stored as Record<string, OwnLight>).map(([name, light]) => readLights([{ ...light, name }]).lights)) as Record<string, OwnLight>;
}

/** The lights an animation may ask for: those given with it (`input`, and written out with a name in one of `scenes`), and those kept from before. `keep` writes the new ones down and says so. */
export async function lightsFor(input: unknown, workspace: string, scenes?: unknown): Promise<{ lights: Record<string, OwnLight>; problems: string[]; keep: () => Promise<string[]> }> {
	const own = readLights(input, scenes), known = await keptLights(workspace), lights: Record<string, OwnLight> = { ...known, ...own.lights };
	return { lights, problems: own.problems, keep: async () => {
		const fresh = Object.keys(own.lights).filter((name) => JSON.stringify(lights[name]) !== JSON.stringify(known[name]));
		if (!fresh.length) return [];
		await atomicWrite(fileOf(workspace), `${JSON.stringify(lights, null, "\t")}\n`);
		return [`${fresh.join(", ")} ${fresh.length === 1 ? "is" : "are"} kept: from now on a scene asks for ${fresh.length === 1 ? "it" : "them"} by name with light, in any project, without lights.`];
	} };
}
