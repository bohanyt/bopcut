// Packs: plain folders that share agent skills, text style presets, templates, fonts and sounds (#429).
// `AGENT_WORKSPACE/packs/<id>/` holds `pack.json`, `skills/<name>/SKILL.md`, `presets/*.json`, `templates/`, `fonts/`, `sfx/` and `music/`.
// Nothing in a pack is ever run: only Markdown, JSON, font and media files are read, and links are not followed.
import { type Dirent, promises as fs } from "node:fs";
import path from "node:path";
import { type TextStylePreset, validateTextPreset } from "@/text/presets";
import { type Env, type PackFolder, type PackManifest, type PackProblem, packFolders, packsDirectory, packSubfolder } from "./folders";

export { packsDirectory } from "./folders";
export type { PackManifest, PackProblem } from "./folders";

const MAX_TEXT_BYTES = 256 * 1024;
const MAX_ENTRIES = 5000;
const MAX_DEPTH = 6;

/** `technique`: a reusable way of editing (a hook, B-roll, punch-ins). `style`: one creator's or channel's look. */
export type SkillKind = "technique" | "style";
export type PackSkill = { name: string; description: string; kind: SkillKind; file: string };
export type Pack = PackManifest & {
	id: string;
	dir: string;
	skills: PackSkill[];
	retiredSkills: { name: string; file: string }[];
	/** Preset names as the editor and drafts use them: `<id>: <name>`. */
	presets: string[];
	/** Ids of its templates as the editor and drafts use them: `<id>:<file name>`. */
	templates: string[];
	sounds: { sfx: number; music: number };
	/** Font files in `fonts/`, which the editor lists with the workspace's fonts. */
	fonts: number;
	/** Files the pack holds that bopcut does not use (code is never run). */
	ignored: PackProblem[];
};
export type PackList = { dir: string; packs: Pack[]; problems: PackProblem[] };

const posix = (file: string) => file.split(path.sep).join("/");

async function readSmall(file: string): Promise<string> {
	const stat = await fs.lstat(file);
	if (!stat.isFile()) throw new Error("not a file");
	if (stat.size > MAX_TEXT_BYTES) throw new Error("larger than 256 KB");
	return (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
}

/** The `key: value` lines of a Markdown file's front matter. Folded values (`key: >`) join their indented lines. */
export function frontMatter(markdown: string): { fields: Record<string, string>; body: string } {
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
	if (!match) return { fields: {}, body: markdown };
	const fields: Record<string, string> = {};
	const lines = match[1].split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(lines[i]);
		if (!pair) continue;
		let value = pair[2].trim();
		if (/^[>|][+-]?$/.test(value)) {
			const folded: string[] = [];
			while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) folded.push(lines[++i].trim());
			value = folded.join(value.startsWith("|") ? "\n" : " ");
		} else if (/^(["']).*\1$/.test(value) && value.length >= 2) value = value.slice(1, -1);
		fields[pair[1]] = value;
	}
	return { fields, body: markdown.slice(match[0].length) };
}

/** The first paragraph of plain text in a Markdown body (headings, lists and code skipped). */
function firstParagraph(body: string): string {
	for (const block of body.split(/\r?\n\s*\r?\n/)) {
		const line = block.trim();
		if (line && !/^(#|```|[-*+] |\d+\. |>|\||<)/.test(line)) return line.replace(/\s+/g, " ");
	}
	return "";
}

const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

async function readSkills(pack: PackFolder, ignored: PackProblem[]) {
	const skills: PackSkill[] = [];
	const retiredSkills: { name: string; file: string }[] = [];
	const retired = new Set(pack.manifest.retired.map((name) => name.toLowerCase()));
	// A linked skills folder is not read (see packSubfolder).
	const folder = packSubfolder(pack, "skills");
	if (!folder) return { skills, retiredSkills };
	let items: Dirent[] = [];
	try {
		items = await fs.readdir(folder, { withFileTypes: true });
	} catch {
		return { skills, retiredSkills };
	}
	const names = new Set<string>();
	for (const item of items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		if (!item.isDirectory() || item.name.startsWith(".")) continue;
		const file = path.join(pack.dir, "skills", item.name, "SKILL.md");
		const rel = posix(path.relative(pack.dir, file));
		let markdown: string;
		try {
			markdown = await readSmall(file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") ignored.push({ file: rel, problem: `SKILL.md is ${(error as Error).message}` });
			continue;
		}
		const { fields, body } = frontMatter(markdown);
		const name = cut((fields.name || item.name).trim(), 80);
		if (names.has(name.toLowerCase())) {
			ignored.push({ file: rel, problem: `another skill in this pack is already named "${name}"` });
			continue;
		}
		names.add(name.toLowerCase());
		if (retired.has(name.toLowerCase()) || retired.has(item.name.toLowerCase())) {
			retiredSkills.push({ name, file });
			continue;
		}
		const kind: SkillKind = fields.kind?.toLowerCase() === "style" ? "style" : "technique";
		skills.push({ name, description: cut(fields.description || firstParagraph(body), 300), kind, file });
	}
	return { skills, retiredSkills };
}

/** A pack's valid text presets, in file order; invalid files are reported in `ignored`. */
async function readPresetFiles(pack: PackFolder, ignored?: PackProblem[]): Promise<{ file: string; preset: TextStylePreset }[]> {
	// A linked presets folder is not read (see packSubfolder).
	const dir = packSubfolder(pack, "presets");
	if (!dir) return [];
	let files: string[];
	try {
		files = (await fs.readdir(dir)).filter((file) => file.toLowerCase().endsWith(".json")).sort();
	} catch {
		return [];
	}
	const presets: { file: string; preset: TextStylePreset }[] = [];
	const seen = new Set<string>();
	for (const file of files) {
		const full = path.join(dir, file);
		try {
			const preset = validateTextPreset(JSON.parse(await readSmall(full)));
			const name = presetName(pack.id, preset.name);
			if (name.length > 80) {
				ignored?.push({ file: `presets/${file}`, problem: "the preset name and the pack id together are longer than 80 characters" });
				continue;
			}
			if (seen.has(name)) {
				ignored?.push({ file: `presets/${file}`, problem: `another preset in this pack is already named "${preset.name}"` });
				continue;
			}
			seen.add(name);
			presets.push({ file: full, preset: { ...preset, name } });
		} catch (error) {
			ignored?.push({ file: `presets/${file}`, problem: `not a text preset (${(error as Error).message})` });
		}
	}
	return presets;
}

/** How a pack's preset is listed: its pack id, a colon and its own name. */
export const presetName = (packId: string, name: string) => `${packId}: ${name}`;

/** Every pack's text presets, named `<pack id>: <preset name>`, sorted by pack. */
export async function readPackPresets(env: Env = process.env): Promise<{ file: string; pack: string; preset: TextStylePreset }[]> {
	const all = await Promise.all(packFolders(env).map(async (pack) =>
		(await readPresetFiles(pack)).map((entry) => ({ ...entry, pack: pack.id }))));
	return all.flat();
}

const AUDIO = /\.(mp3|wav|m4a|ogg|oga|flac|aac|opus)$/i;
/** A template's file, seen from its pack. */
const TEMPLATE = /^templates\/[^/]+\.bopcut-template\.json$/;
const FONT = /\.(ttf|otf|woff2?)$/i;
const KEPT = /\.(md|txt|json|png|jpe?g|webp|gif|avif|mp4|mov|webm|mp3|wav|m4a|ogg|oga|flac|aac|opus|ttf|otf|woff2?)$/i;
const CODE = /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|py|pyw|sh|bash|zsh|ps1|psm1|bat|cmd|com|exe|dll|so|dylib|msi|scr|vbs|jar|wasm|html?|svg|xml|php|rb|pl|lua|app|apk|deb|rpm)$/i;
const NOTICES = /^(license|licence|notice|copying|authors)(\.[a-z]+)?$/i;

/** Walks a pack: counts its sounds and fonts and lists the files bopcut does not use. */
async function survey(pack: PackFolder, ignored: PackProblem[]) {
	const sounds = { sfx: 0, music: 0 };
	let fonts = 0;
	let seen = 0;
	const walk = async (dir: string, depth: number) => {
		let items: Dirent[];
		try {
			items = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const item of items) {
			if (++seen > MAX_ENTRIES) return;
			if (item.name.startsWith(".")) continue;
			const full = path.join(dir, item.name);
			const rel = posix(path.relative(pack.dir, full));
			if (item.isSymbolicLink()) ignored.push({ file: rel, problem: "links are not followed" });
			else if (item.isDirectory()) {
				if (depth < MAX_DEPTH) await walk(full, depth + 1);
				else ignored.push({ file: rel, problem: `folders deeper than ${MAX_DEPTH} levels are not read` });
			} else if (!item.isFile()) continue;
			else if (CODE.test(item.name)) ignored.push({ file: rel, problem: "code files are never run" });
			else if (!KEPT.test(item.name) && !NOTICES.test(item.name)) ignored.push({ file: rel, problem: "not a file packs use" });
			else if (rel.startsWith("templates/") && /\.json$/i.test(item.name) && !TEMPLATE.test(rel)) ignored.push({ file: rel, problem: "a template is a file <name>.bopcut-template.json in the pack's templates/ folder itself" });
			else if (AUDIO.test(item.name)) {
				const top = rel.split("/")[0];
				if (top === "sfx" || top === "music") sounds[top]++;
			} else if (FONT.test(item.name)) {
				// Fonts are read from fonts/ itself, not from folders inside it.
				if (rel.startsWith("fonts/") && rel.split("/").length === 2) fonts++;
				else ignored.push({ file: rel, problem: "fonts are read from the pack's fonts/ folder only" });
			}
		}
	};
	await walk(pack.dir, 0);
	if (seen > MAX_ENTRIES) ignored.push({ file: ".", problem: `only the first ${MAX_ENTRIES} files were checked` });
	return { sounds, fonts };
}

/** Every pack in the workspace with its skills, presets and sounds, plus folders that are not valid packs. */
export async function listPacks(env: Env = process.env): Promise<PackList> {
	const problems: PackProblem[] = [];
	const folders = packFolders(env, problems);
	// Read here only: it checks templates with the editor's own modules, which the packs' presets do without.
	const { listPackTemplates } = await import("@/templates/template-files");
	const packs = await Promise.all(folders.map(async (pack): Promise<Pack> => {
		const ignored: PackProblem[] = [];
		const { skills, retiredSkills } = await readSkills(pack, ignored);
		const presets = (await readPresetFiles(pack, ignored)).map(({ preset }) => preset.name);
		const { templates, problems: unread } = await listPackTemplates(pack);
		ignored.push(...unread);
		const { sounds, fonts } = await survey(pack, ignored);
		return { id: pack.id, dir: pack.dir, ...pack.manifest, skills, retiredSkills, presets, templates: templates.map(({ id }) => id), sounds, fonts, ignored };
	}));
	return { dir: packsDirectory(env), packs, problems };
}
