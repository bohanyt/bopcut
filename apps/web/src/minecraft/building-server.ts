// `POST /api/agent/building`: a building saved with the Litematica mod as a GLB, for one that is dropped into Media.
// The looks come from the game on this computer (see jar). The MCP tool make_building does the same for an agent.
import { promises as fs } from "node:fs";
import { bodyReader, UPLOAD_IDLE_MS, UploadStalled } from "@/media/gif-server";
import { type Building, readLitematic } from "./building";
import { buildingGlb } from "./building-glb";
import { findMinecraft, type Looks, looksOf, NO_MINECRAFT, readPack } from "./jar";

export const MAX_BUILDING_BYTES = 64 * 1024 * 1024;

/** A building's blocks, and how the game on this computer draws them. Throws why it cannot be shown. */
export async function dressBuilding(bytes: Uint8Array, env: Record<string, string | undefined> = process.env): Promise<{ building: Building & { name: string; mobs: number }; looks: Looks }> {
	const building = readLitematic(bytes), game = await findMinecraft({ env });
	if (!game) throw new Error(NO_MINECRAFT);
	return { building, looks: looksOf(`Minecraft ${game.version}`, [readPack(new Uint8Array(await fs.readFile(game.file)))]) };
}

export async function handleBuilding(request: Request, { env = process.env, uploadIdleMs = UPLOAD_IDLE_MS }: { env?: Record<string, string | undefined>; uploadIdleMs?: number } = {}): Promise<Response> {
	const refused = (error: string, status = 422) => Response.json({ error }, { status });
	const tooLarge = () => refused(`the file is larger than ${MAX_BUILDING_BYTES / 1024 / 1024} MB`, 413);
	if (Number(request.headers.get("content-length") ?? 0) > MAX_BUILDING_BYTES) return tooLarge();
	const parts: Uint8Array[] = [];
	try {
		const body = request.body && bodyReader(request.body, uploadIdleMs);
		for (let size = 0, part = await body?.read(); part; part = await body?.read()) {
			size += part.byteLength;
			if (size > MAX_BUILDING_BYTES) { await body?.stop(); return tooLarge(); }
			parts.push(part);
		}
	} catch (error) {
		if (error instanceof UploadStalled) return refused(error.message, 408);
		throw error;
	}
	try {
		const { building, looks } = await dressBuilding(new Uint8Array(Buffer.concat(parts)), env);
		return new Response(new Uint8Array(buildingGlb(building, looks).glb), { headers: { "Content-Type": "model/gltf-binary" } });
	} catch (error) {
		const reason = error instanceof Error ? error.message : "The building could not be read";
		return refused(reason, reason === NO_MINECRAFT ? 503 : 422);
	}
}
