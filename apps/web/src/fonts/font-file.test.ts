import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import {
	familyFromFileName,
	familyFromNameTable,
	fontFileFormat,
	fontFileFormatOfName,
	fontFileName,
	readFontFileInfo,
} from "./font-file";
import { garisBoldItalic, nameTable, os2Table, sfnt } from "./font-file-fixture";

const reader = (bytes: Uint8Array) => async (offset: number, length: number) => bytes.slice(offset, offset + length);
const read = (bytes: Uint8Array) => readFontFileInfo(reader(bytes), (data) => inflateSync(data));

test("a TrueType face names its family, weight and slant", async () => {
	expect(await read(garisBoldItalic().ttf)).toEqual({ format: "ttf", family: "Garis", weight: 700, italic: true });
});

test("a WOFF face is read from its compressed tables", async () => {
	expect(await read(garisBoldItalic().woff)).toEqual({ format: "woff", family: "Garis", weight: 700, italic: true });
});

test("without a typographic family the legacy family is used, Windows names first", () => {
	const table = nameTable([
		{ platform: 1, id: 1, text: "From Mac" },
		{ platform: 3, language: 0x407, id: 1, text: "Deutsch" },
		{ platform: 3, id: 1, text: "English" },
	]);
	expect(familyFromNameTable(table)).toBe("English");
	expect(familyFromNameTable(nameTable([{ platform: 1, id: 1, text: "From Mac" }]))).toBe("From Mac");
	expect(familyFromNameTable(nameTable([{ platform: 3, id: 4, text: "Full name only" }]))).toBeNull();
});

test("a narrow face keeps its own family, so text can tell it from the normal width", async () => {
	const narrow = sfnt({
		name: nameTable([
			{ platform: 3, id: 1, text: "Garis Narrow" },
			{ platform: 3, id: 16, text: "Garis" },
		]),
		"OS/2": os2Table({ weight: 400, italic: false, width: 3 }),
	});
	expect((await read(narrow))?.family).toBe("Garis Narrow");
});

test("an OpenType face with no OS/2 table is a regular upright face; WOFF2 names come from the file", async () => {
	const otf = sfnt({ name: nameTable([{ platform: 3, id: 1, text: "Plain" }]) }, "OTTO");
	expect(await read(otf)).toEqual({ format: "otf", family: "Plain", weight: 400, italic: false });
	expect(await read(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0]))).toEqual({ format: "woff2", family: null, weight: 400, italic: false });
	expect(familyFromFileName("Garis_Bold.woff2")).toBe("Garis Bold");
});

test("files that are not single fonts are refused, and broken tables keep the defaults", async () => {
	expect(await read(new TextEncoder().encode("<html>not a font</html>"))).toBeNull();
	expect(fontFileFormat(new TextEncoder().encode("ttcf"))).toBeNull();
	// A table said to lie past the end of the file.
	const broken = sfnt({ "OS/2": os2Table({ weight: 300, italic: false }) });
	new DataView(broken.buffer).setUint32(12 + 8, 1_000_000);
	expect(await read(broken)).toEqual({ format: "ttf", family: null, weight: 400, italic: false });
});

test("an uploaded file keeps a safe version of its name and the extension of what it is", () => {
	expect(fontFileName("../../Garis Bold.TTF", "ttf")).toBe("Garis Bold.ttf");
	expect(fontFileName("C:\\fonts\\my:font?.otf", "otf")).toBe("my-font-.otf");
	expect(fontFileName(".hidden.ttf", "ttf")).toBe("hidden.ttf");
	expect(fontFileName("renamed.png", "woff2")).toBe("renamed.woff2");
	expect(fontFileName("", "woff")).toBe("font.woff");
	expect(fontFileFormatOfName("A.WOFF2")).toBe("woff2");
	expect(fontFileFormatOfName("notes.txt")).toBeNull();
});
