// The free characters that come with the editor (web/characters), for a program that puts one in by its name.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Refusal } from "./refusal.js";

const folder = new URL("../web/characters/", import.meta.url);

/** The model file of one, unpacked. */
export async function characterFile(key) {
	if (!/^[a-z][a-z-]*$/.test(key)) throw new Refusal("call", `There is no character "${key}".`);
	const packed = await readFile(fileURLToPath(new URL(`${key}.glb.gz`, folder))).catch(() => null);
	if (!packed) throw new Refusal("call", `The file of the character "${key}" is not here: this copy of the editor is not complete.`);
	return gunzipSync(packed);
}
