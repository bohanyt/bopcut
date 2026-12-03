import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { inflate } from "node:zlib";
import {
	familyFromFileName,
	fontFileFormatOfName,
	readFontFileInfo,
	type FontFileFormat,
	type ReadAt,
} from "./font-file";
import type { CustomFont } from "./custom-font-types";

const inflateAsync = promisify(inflate);

/** The workspace's font files: `AGENT_WORKSPACE/fonts`. */
export const workspaceFontDirectory = () =>
	path.join(
		path.resolve(process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace")),
		"fonts",
	);

/** What each file said about itself, kept while the file is unchanged (the list is read on each open). */
const known = new Map<string, { stamp: string; font: CustomFont | null }>();

async function describe(directory: string, file: string, format: FontFileFormat): Promise<CustomFont | null> {
	const full = path.join(directory, file);
	const stat = await fs.stat(full);
	if (!stat.isFile()) return null;
	const stamp = `${stat.size}:${stat.mtimeMs}`;
	const cached = known.get(full);
	if (cached?.stamp === stamp) return cached.font;
	const handle = await fs.open(full, "r");
	try {
		const read: ReadAt = async (offset, length) => {
			const buffer = new Uint8Array(Math.max(0, Math.min(length, stat.size - offset)));
			if (buffer.length === 0) return buffer;
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
			return buffer.subarray(0, bytesRead);
		};
		const info = await readFontFileInfo(read, (data) => inflateAsync(data));
		const font: CustomFont | null =
			info && info.format === format
				? {
						family: info.family ?? familyFromFileName(file),
						weight: info.weight,
						style: info.italic ? "italic" : "normal",
						file,
						version: Math.round(stat.mtimeMs),
					}
				: null;
		known.set(full, { stamp, font });
		return font;
	} finally {
		await handle.close();
	}
}

/** The workspace's font files that are fonts, by family and then weight. */
export async function listWorkspaceFonts(): Promise<CustomFont[]> {
	const directory = workspaceFontDirectory();
	let files: string[];
	try {
		files = await fs.readdir(directory);
	} catch {
		return [];
	}
	const fonts = await Promise.all(
		files.map(async (file) => {
			const format = fontFileFormatOfName(file);
			if (!format || file.startsWith(".")) return null;
			return describe(directory, file, format).catch(() => null);
		}),
	);
	return fonts
		.filter((font): font is CustomFont => font !== null)
		.sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight || a.style.localeCompare(b.style) || a.file.localeCompare(b.file));
}
