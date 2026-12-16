// Server side: where text presets are saved in the workspace `presets/` folder.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readPackPresets } from "@/packs/packs";
import { type TextStylePreset, validateTextPreset } from "./presets";
import { STARTER_PRESETS } from "./starter-presets";

/** The preset that new text and subtitles take, by name (#6). Not a `.json` file: it is not a preset. */
const DEFAULT_PRESET_FILE = "default-text-preset.txt";

export const presetsDirectory = () =>
	path.join(
		path.resolve(
			process.env.AGENT_WORKSPACE ??
				path.join(process.cwd(), "..", "..", "workspace"),
		),
		"presets",
	);

/**
 * The file for a new preset: a readable stem plus a digest of the exact name. "Readable" and "readable"
 * differ in the digest, so they never share a file on case-insensitive file systems.
 */
export function presetFileName(name: string): string {
	const stem =
		name
			.normalize("NFKC")
			.replace(/[^\p{L}\p{N}_-]+/gu, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "preset";
	const digest = createHash("sha256").update(name).digest("hex").slice(0, 10);
	return `${stem}-${digest}.json`;
}

/**
 * Every readable preset file with its declared preset; unreadable or invalid files are skipped. The workspace's own
 * presets come first, then the packs' presets (`pack` set, named `<pack id>: <name>`), which are never written.
 */
export async function readPresets({ seed = true }: { seed?: boolean } = {}): Promise<{ file: string; preset: TextStylePreset; pack?: string }[]> {
	// A workspace without the folder gets the starters first; when they cannot be written it lists none.
	if (seed) await addStarterPresets().catch((error) => console.error("Could not add the starter presets:", error));
	const files = (await fs.readdir(presetsDirectory()).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	}))
		.filter((file) => file.endsWith(".json"))
		.sort();
	const entries = await Promise.all(
		files.map(async (file) => {
			try {
				const preset = validateTextPreset(
					JSON.parse(await fs.readFile(path.join(presetsDirectory(), file), "utf8")),
				);
				return [{ file, preset }];
			} catch {
				return [];
			}
		}),
	);
	return [...entries.flat(), ...(await readPackPresets())];
}

/** The seeding of each presets folder that is running: requests that come together wait for the same one. */
const seeding = new Map<string, Promise<void>>();

/**
 * A new workspace starts with a few caption and title styles (#1738), as ordinary preset files. They are
 * written once, as the presets folder is made, whichever request makes it: a folder that is there already
 * is left alone, so a starter that was deleted never comes back, and a workspace that had presets before
 * gets none. The folder appears with all of them or not at all, so a failed write is tried again next time.
 */
export function addStarterPresets(): Promise<void> {
	const dir = presetsDirectory();
	const running = seeding.get(dir);
	if (running) return running;
	const work = seedPresetsFolder(dir).finally(() => seeding.delete(dir));
	seeding.set(dir, work);
	return work;
}

const isThere = (file: string) => fs.stat(file).then(() => true, () => false);

async function seedPresetsFolder(dir: string): Promise<void> {
	if (await isThere(dir)) return;
	const presets = STARTER_PRESETS.map((preset) => validateTextPreset(preset));
	await fs.mkdir(path.dirname(dir), { recursive: true });
	// Written in a folder beside it, then moved in whole.
	const staging = `${dir}.${crypto.randomUUID()}.tmp`;
	try {
		await fs.mkdir(staging);
		// Every write settles before a failure clears the folder, so none lands in it afterwards.
		const written = await Promise.allSettled(presets.map((preset) =>
			fs.writeFile(path.join(staging, presetFileName(preset.name)), JSON.stringify(preset, null, 2))));
		const failed = written.find((result) => result.status === "rejected");
		if (failed) throw failed.reason;
		await fs.rename(staging, dir);
	} catch (error) {
		await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
		// Another server made the folder in the meantime: what it has stays.
		if (await isThere(dir)) return;
		throw error;
	}
}

/** The preset listed under `name`: the first file that declares it, as the list shows it. */
export async function findPreset(name: string): Promise<TextStylePreset | null> {
	return (await readPresets()).find(({ preset }) => preset.name === name)?.preset ?? null;
}

/** Writes `text` to `file` whole: a reader never sees half of it. */
export async function writeWhole(file: string, text: string): Promise<void> {
	const temporary = `${file}.${crypto.randomUUID()}.tmp`;
	try {
		await fs.writeFile(temporary, text);
		await fs.rename(temporary, file);
	} catch (error) {
		await fs.rm(temporary, { force: true }).catch(() => {});
		throw error;
	}
}

/** The default preset, or null when none is set or its preset is gone. */
export async function readDefaultPreset(): Promise<TextStylePreset | null> {
	let name: string;
	try {
		name = (await fs.readFile(path.join(presetsDirectory(), DEFAULT_PRESET_FILE), "utf8")).trim();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	return name ? findPreset(name) : null;
}

/** Makes the preset named `name` the default, or sets none (null). Throws when there is no such preset. */
export async function writeDefaultPreset(name: string | null): Promise<TextStylePreset | null> {
	const file = path.join(presetsDirectory(), DEFAULT_PRESET_FILE);
	if (name === null) {
		await fs.rm(file, { force: true });
		return null;
	}
	const preset = await findPreset(name);
	if (!preset) throw new Error(`No preset named “${name}”`);
	// A pack's preset can be the default before the workspace has a presets folder.
	await fs.mkdir(presetsDirectory(), { recursive: true });
	await writeWhole(file, preset.name);
	return preset;
}
