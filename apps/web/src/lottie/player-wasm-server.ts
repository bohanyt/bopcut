// Server only: where the Lottie player's WebAssembly is installed (from @lottiefiles/dotlottie-web), and
// its bytes, for app/api/lottie/player.wasm. Served by the editor itself, so Lottie clips draw without
// the internet and no request goes to a CDN (see lottie-player.ts).
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const WASM = path.join("node_modules", "@lottiefiles", "dotlottie-web", "dist", "dotlottie-player.wasm");

/** The file in the nearest node_modules from `start` up (the app's own, or the workspace root's). */
export function findPlayerWasm(start: string, exists: (file: string) => boolean = existsSync): string | null {
	for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
		const file = path.join(dir, WASM);
		if (exists(file)) return file;
		if (path.dirname(dir) === dir) return null;
	}
}

let cached: { file: string; tag: string; bytes: Uint8Array } | undefined;

/** The bytes and an ETag of the installed file, read again when it changes; null when it is not installed. */
export async function playerWasm(start = process.cwd()): Promise<{ tag: string; bytes: Uint8Array } | null> {
	const file = findPlayerWasm(start);
	if (!file) return null;
	const info = await stat(file);
	const tag = `"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
	if (cached?.file !== file || cached.tag !== tag) cached = { file, tag, bytes: new Uint8Array(await readFile(file)) };
	return cached;
}
