// The files of the free characters that are not drawn by code. On the server only.
import fs from "node:fs/promises";
import path from "node:path";
import type { FreeCharacterName } from "./free-characters";

export const freeCharacterFile = async (name: FreeCharacterName, kind: "glb" | "png"): Promise<Uint8Array> => new Uint8Array(await fs.readFile(path.join(process.cwd(), "public", "characters", `${name}.${kind}`)));
