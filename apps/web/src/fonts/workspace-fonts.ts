import { lstatSync, promises as fs } from "node:fs";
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
import { packFolder, packFolders, packSubfolder } from "@/packs/folders";
import { nameOrder } from "@/utils/string";

const inflateAsync = promisify(inflate);

/** The workspace's font files: `AGENT_WORKSPACE/fonts`. */
export const workspaceFontDirectory = () =>
	path.join(
		path.resolve(process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace")),
		"fonts",
	);

/** What each file said about itself, kept while the file is unchanged (the list is read on each open). */
const known = new Map<string, { stamp: string; font: CustomFont | null }>();

/** What a font file says about itself: its family (else the one its name suggests), weight and style. */
async function describeFont(file: string, format: FontFileFormat, read: ReadAt): Promise<Pick<CustomFont, "family" | "weight" | "style"> | null> {
	const info = await readFontFileInfo(read, (data) => inflateAsync(data));
	return info && info.format === format
		? { family: info.family ?? familyFromFileName(file), weight: info.weight, style: info.italic ? "italic" : "normal" }
		: null;
}

/** The same of a file that is not saved yet, under the name it would get. */
export async function describeFontBytes(file: string, bytes: Uint8Array) {
	const format = fontFileFormatOfName(file);
	return format ? describeFont(file, format, async (offset, length) => bytes.subarray(offset, offset + Math.max(0, length))) : null;
}

async function describe(directory: string, file: string, format: FontFileFormat, followLinks: boolean): Promise<CustomFont | null> {
	const full = path.join(directory, file);
	// A linked file is not a file here when links are not followed (a pack's fonts).
	const stat = await (followLinks ? fs.stat(full) : fs.lstat(full));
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
		const described = await describeFont(file, format, read);
		const font: CustomFont | null = described && { ...described, file, version: Math.round(stat.mtimeMs) };
		known.set(full, { stamp, font });
		return font;
	} finally {
		await handle.close();
	}
}

/** A pack's font as the editor names it: `pack~<pack id>~<file>` (a pack id has no `~`). */
const PACK_FONT = /^pack~([^~]+)~(.+)$/;
export const packFontFile = (packId: string, file: string) => `pack~${packId}~${file}`;

/** The fonts of one folder (its files only), each named by `label`; linked files only with `followLinks`. */
async function fontsIn(directory: string, label: (file: string) => string, followLinks = true): Promise<CustomFont[]> {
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
			const font = await describe(directory, file, format, followLinks).catch(() => null);
			return font && { ...font, file: label(file) };
		}),
	);
	return fonts.filter((font): font is CustomFont => font !== null);
}

/**
 * The workspace's font files that are fonts, then the fonts in each pack's `fonts/` folder (#429), by
 * family and then weight.
 */
export async function listWorkspaceFonts(): Promise<CustomFont[]> {
	const fonts = [
		...await fontsIn(workspaceFontDirectory(), (file) => file),
		...(await Promise.all(packFolders().map((pack) => {
			const fonts = packSubfolder(pack, "fonts");
			return fonts ? fontsIn(fonts, (file) => packFontFile(pack.id, file), false) : [];
		}))).flat(),
	];
	return fonts
		.sort((a, b) => nameOrder.compare(a.family, b.family) || a.family.localeCompare(b.family) || a.weight - b.weight || a.style.localeCompare(b.style) || a.file.localeCompare(b.file));
}

/**
 * Where a listed font file is on disk: the workspace's fonts folder, or `fonts/` of the pack a
 * `pack~<id>~<file>` name points at. Null for a name that is not a font file of either, also of a
 * folder that is not a listed pack.
 */
export function fontFilePath(file: string): string | null {
	const pack = PACK_FONT.exec(file);
	const name = pack ? pack[2] : file;
	if (!fontFileFormatOfName(name) || name !== path.basename(name) || name.startsWith(".") || name.includes("\\")) return null;
	if (!pack) return path.join(workspaceFontDirectory(), name);
	// Only a pack the font list reads from: a folder without a valid pack.json, or a linked one, is not a
	// pack; nor are its fonts in a linked folder, or a linked file (see packSubfolder).
	const folder = packFolder(pack[1]);
	const fonts = folder && packSubfolder(folder, "fonts");
	if (!fonts) return null;
	const full = path.join(fonts, name);
	try {
		return lstatSync(full).isFile() ? full : null;
	} catch {
		return null;
	}
}
