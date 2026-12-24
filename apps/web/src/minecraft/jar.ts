// The looks of Minecraft's blocks, from the game on this computer: its client file holds every block's shape and
// picture. They are read when they are needed and belong to Mojang, so none of them comes with bopcut.
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { readSkin, type SkinPicture } from "@/model3d/skin-face";

/** Where blocks get their looks: `json` of blockstates/… and models/…, `picture` of textures/…, both without .json and .png. */
export type Looks = { name: string; json: (path: string) => unknown; picture: (path: string) => SkinPicture | null };

const ASSETS = "assets/minecraft/", MAX_ENTRY = 16 * 1024 * 1024;

/** The files under assets/minecraft of a zip (a client file or a resource pack), unpacked one by one. */
export function readPack(file: Uint8Array): (path: string) => Uint8Array | null {
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength), entries = new Map<string, { at: number; size: number; packed: boolean }>(), text = new TextDecoder();
	let end = file.length - 22;
	while (end >= 0 && file.length - end < 70_000 && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error("it is no zip file");
	for (let at = view.getUint32(end + 16, true), left = view.getUint16(end + 10, true); left > 0; left--) {
		if (at + 46 > file.length || view.getUint32(at, true) !== 0x02014b50) break;
		const long = view.getUint16(at + 28, true), name = text.decode(file.subarray(at + 46, at + 46 + long));
		if (name.startsWith(ASSETS)) entries.set(name.slice(ASSETS.length), { at: view.getUint32(at + 42, true), size: view.getUint32(at + 20, true), packed: view.getUint16(at + 10, true) === 8 });
		at += 46 + long + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return (name) => {
		const entry = entries.get(name);
		if (!entry || entry.at + 30 > file.length) return null;
		const from = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true), body = file.subarray(from, from + entry.size);
		return entry.packed ? new Uint8Array(inflateRawSync(body, { maxOutputLength: MAX_ENTRY })) : body;
	};
}

/** Looks from files, the first that has one counting: a resource pack before the game. */
export function looksOf(name: string, packs: readonly ((path: string) => Uint8Array | null)[]): Looks {
	const read = (file: string) => { for (const pack of packs) { const found = pack(file); if (found) return found; } return null; };
	const kept = new Map<string, unknown>(), once = <T,>(key: string, make: () => T): T => { if (!kept.has(key)) kept.set(key, make()); return kept.get(key) as T; };
	return {
		name,
		json: (file) => once(file, () => { const bytes = read(`${file}.json`); try { return bytes && JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } }),
		picture: (file) => once(`${file}.png`, () => { const bytes = read(`textures/${file}.png`); return bytes && readSkin(bytes); }),
	};
}

const RELEASE = /^\d+\.\d+(\.\d+)?$/;
const newer = (a: string, b: string) => { const [one, two] = [a, b].map((each) => each.split(".").map(Number)); return (two[0] - one[0]) || (two[1] - one[1]) || ((two[2] ?? 0) - (one[2] ?? 0)); };

/** Folders that hold one folder a version, as the launchers keep them. Nothing else of theirs is looked at. */
function versionFolders(env: Record<string, string | undefined>, home: string): { folder: string; file: (version: string) => string }[] {
	const data = env.APPDATA ?? path.join(home, "AppData", "Roaming"), support = path.join(home, "Library", "Application Support"), own = (version: string) => `${version}.jar`, library = (version: string) => `minecraft-${version}-client.jar`;
	return [
		...[path.join(data, ".minecraft"), path.join(home, ".minecraft"), path.join(support, "minecraft"), path.join(home, "curseforge", "minecraft", "Install")].map((folder) => ({ folder: path.join(folder, "versions"), file: own })),
		...[path.join(data, "ModrinthApp"), path.join(support, "ModrinthApp"), path.join(home, ".local", "share", "ModrinthApp")].map((folder) => ({ folder: path.join(folder, "meta", "versions"), file: own })),
		...[path.join(data, "PrismLauncher"), path.join(support, "PrismLauncher"), path.join(home, ".local", "share", "PrismLauncher")].map((folder) => ({ folder: path.join(folder, "libraries", "com", "mojang", "minecraft"), file: library })),
	];
}

export const NO_MINECRAFT = "Minecraft: Java Edition was not found on this computer. The looks of the blocks come from it: install it and start the newest version once, or set BOPENCUT_MINECRAFT to a version's .jar file.";

/** The newest release of the game on this computer (or the file BOPENCUT_MINECRAFT names), or null. */
export async function findMinecraft({ env = process.env, home = homedir() }: { env?: Record<string, string | undefined>; home?: string } = {}): Promise<{ version: string; file: string } | null> {
	const named = env.BOPENCUT_MINECRAFT?.trim();
	if (named) return await fs.stat(named).then((stat) => stat.isFile(), () => false) ? { version: path.basename(named, ".jar"), file: named } : null;
	const found: { version: string; file: string }[] = [];
	for (const { folder, file } of versionFolders(env, home)) for (const version of await fs.readdir(folder).catch(() => [])) {
		if (!RELEASE.test(version)) continue;
		const jar = path.join(folder, version, file(version));
		// A version that was only listed, or a mod's, has no file of the game's size.
		if (await fs.stat(jar).then(({ size }) => size > 1_000_000, () => false)) found.push({ version, file: jar });
	}
	return found.sort((a, b) => newer(a.version, b.version))[0] ?? null;
}
