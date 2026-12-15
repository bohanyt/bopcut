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
export async function readPresets(): Promise<{ file: string; preset: TextStylePreset; pack?: string }[]> {
	await fs.mkdir(presetsDirectory(), { recursive: true });
	const files = (await fs.readdir(presetsDirectory()))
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

/**
 * A new workspace starts with a few caption and title styles (#1738), as ordinary preset files. They are
 * written once, as the presets folder is made: a folder that is there already is left alone, so a starter
 * that was deleted never comes back, and a workspace that had presets before gets none.
 */
export async function addStarterPresets(): Promise<void> {
	const dir = presetsDirectory();
	const exists = await fs.stat(dir).then(() => true, () => false);
	if (exists) return;
	// Made by this call (another request that got here first finds it made, and writes nothing).
	if ((await fs.mkdir(dir, { recursive: true })) === undefined) return;
	await Promise.all(STARTER_PRESETS.map((preset) => {
		const checked = validateTextPreset(preset);
		return writeWhole(path.join(dir, presetFileName(checked.name)), JSON.stringify(checked, null, 2));
	}));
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
	await writeWhole(file, preset.name);
	return preset;
}
