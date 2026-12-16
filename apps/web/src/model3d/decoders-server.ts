// Server only: three's decoders for compressed glTF (Draco geometry, KTX2 textures), installed with three,
// and their bytes, for app/api/model3d/decoders. Served by the editor itself, so compressed models draw
// without the internet and no request goes to a CDN (see formats.ts).
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const LIBS = path.join("node_modules", "three", "examples", "jsm", "libs");

/** The files served, by the name the loaders ask for: nothing else under three is reachable. */
export const DECODER_FILES: Readonly<Record<string, { file: string; type: string }>> = {
	"draco_wasm_wrapper.js": { file: path.join("draco", "gltf", "draco_wasm_wrapper.js"), type: "text/javascript; charset=utf-8" },
	"draco_decoder.wasm": { file: path.join("draco", "gltf", "draco_decoder.wasm"), type: "application/wasm" },
	"basis_transcoder.js": { file: path.join("basis", "basis_transcoder.js"), type: "text/javascript; charset=utf-8" },
	"basis_transcoder.wasm": { file: path.join("basis", "basis_transcoder.wasm"), type: "application/wasm" },
};

/** A decoder file in the nearest node_modules from `start` up (the app's own, or the workspace root's). */
export function findDecoder(name: string, start: string, exists: (file: string) => boolean = existsSync): string | null {
	const decoder = Object.hasOwn(DECODER_FILES, name) ? DECODER_FILES[name] : undefined;
	if (!decoder) return null;
	for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
		const file = path.join(dir, LIBS, decoder.file);
		if (exists(file)) return file;
		if (path.dirname(dir) === dir) return null;
	}
}

const cached = new Map<string, { file: string; tag: string; bytes: Uint8Array }>();

/** A decoder's bytes, type and ETag, read again when the file changes; null for another name or when it is not installed. */
export async function modelDecoder(name: string, start = process.cwd()): Promise<{ tag: string; type: string; bytes: Uint8Array } | null> {
	const file = findDecoder(name, start);
	if (!file) return null;
	const info = await stat(file);
	const tag = `"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
	let entry = cached.get(name);
	if (entry?.file !== file || entry.tag !== tag) {
		entry = { file, tag, bytes: new Uint8Array(await readFile(file)) };
		cached.set(name, entry);
	}
	return { tag: entry.tag, type: DECODER_FILES[name].type, bytes: entry.bytes };
}
