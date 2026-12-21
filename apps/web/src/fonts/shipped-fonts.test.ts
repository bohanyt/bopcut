import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { coverLineParams } from "@/cover/layout";
import { buildTemplate } from "@/templates/build";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import { presetFonts } from "@/text/presets";
import { STARTER_PRESETS } from "@/text/starter-presets";
import type { TimelineElement } from "@/timeline";
import { getFontsForElements } from "@/timeline/element-utils";
import { clearFontAtlasCache, fontFaces, forgetLoadedFonts, loadFontsChecked, loadFullFont } from "./google-fonts";
import { SHIPPED_FACES } from "./shipped-fonts";
import { SYSTEM_FONTS } from "./system-fonts";
import type { FontAtlas, FontUse } from "./types";

const PUBLIC = path.join(import.meta.dir, "../../public/fonts");
const atlas = JSON.parse(readFileSync(path.join(PUBLIC, "font-atlas.json"), "utf8")) as FontAtlas;

/** The files read and the requests to Google Fonts, in place of a browser's. */
let files: string[] = [];
let links: string[] = [];
let added: { family: string; weight: string; style: string }[] = [];
let online = true;
let broken = false;
class FakeFontFace {
	readonly weight: string;
	readonly style: string;
	constructor(readonly family: string, private readonly source: string, { weight, style }: { weight: string; style: string }) {
		this.weight = weight;
		this.style = style;
	}
	async load() {
		if (broken) throw new Error("no such file");
		files.push(/url\("(.*?)"\)/.exec(this.source)![1]);
	}
}
class FakeLink extends EventTarget {
	rel = "";
	href = "";
	remove() {}
}
const names = ["document", "FontFace", "fetch"] as const;
const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);

beforeEach(() => {
	[files, links, added, online, broken] = [[], [], [], true, false];
	clearFontAtlasCache();
	forgetLoadedFonts();
	const values = {
		document: {
			createElement: () => new FakeLink(),
			head: { appendChild: (link: FakeLink) => {
				links.push(link.href);
				setTimeout(() => link.dispatchEvent(new Event(online ? "load" : "error")), 0);
			} },
			fonts: { load: async () => [], add: (face: FakeFontFace) => added.push(face) },
		},
		FontFace: FakeFontFace,
		fetch: async () => Response.json(atlas),
	};
	for (const name of names) Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
});
afterEach(() => {
	clearFontAtlasCache();
	forgetLoadedFonts();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	}
});

/** The fonts of every built-in template, text style and cover. */
function designFonts(): FontUse[] {
	const frame = { width: 1920, height: 1080 };
	const templates = BUILT_IN_TEMPLATES.flatMap((definition) => {
		const { tracks } = buildTemplate({ definition, frame, locale: "en" }).scene;
		return getFontsForElements([...tracks.overlay, tracks.main, ...tracks.audio].flatMap(({ elements }) => elements as TimelineElement[]));
	});
	return [...templates, ...STARTER_PRESETS.flatMap(({ style }) => presetFonts(style)), ...coverLineParams(frame).flatMap(presetFonts)]
		.filter(({ family }) => !SYSTEM_FONTS.has(family));
}

describe("the fonts of the built-in designs come with bopcut", () => {
	test("each face a design is drawn in is shipped, with its files (else add it to script/ship-fonts.mjs)", () => {
		const fonts = designFonts();
		expect(new Set(fonts.map(({ family }) => family)).size).toBeGreaterThan(5);
		const missing = fonts.flatMap(({ family, bold, italic }) => fontFaces({ family, faces: [{ weight: bold ? 700 : 400, italic }], atlas })
			.filter((face) => !SHIPPED_FACES.some((shipped) => shipped.family === family && shipped.weight === face.weight && shipped.italic === face.italic))
			.map(({ weight, italic }) => `${family} ${weight}${italic ? "i" : ""}`));
		expect(missing).toEqual([]);
	});

	test("the folder holds those files, a licence for each family, and nothing else; it stays small", () => {
		const folder = path.join(PUBLIC, "text");
		const listed = SHIPPED_FACES.flatMap((face) => face.files.map(({ name }) => name));
		const licences = [...new Set(SHIPPED_FACES.map(({ family }) => family.toLowerCase().replaceAll(" ", "-")))]
			.map((slug) => [`${slug}-OFL.txt`, `${slug}-LICENSE.txt`].find((name) => existsSync(path.join(folder, name))) ?? `${slug} has no licence`);
		expect(readdirSync(folder).sort()).toEqual([...listed, ...licences].sort());
		expect(listed.reduce((sum, name) => sum + statSync(path.join(folder, name)).size, 0)).toBeLessThan(1_000_000);
	});

	test("with no internet, the fonts of every design are in", async () => {
		online = false;
		expect(await loadFontsChecked({ fonts: designFonts() })).toBe(true);
		expect(links).toEqual([]);
		expect(files).toContain("/fonts/text/anton-400-latin.woff2");
		expect(files).toContain("/fonts/text/newsreader-400i-latin-ext.woff2");
		expect(added.some(({ family, weight, style }) => family === "Newsreader" && weight === "400" && style === "italic")).toBe(true);
		// A bold or slanted Anton is the browser's own: the family has one face.
		expect(await loadFontsChecked({ fonts: [{ family: "Anton", bold: true, italic: true }] })).toBe(true);
	});

	test("only the faces that are not shipped are asked of Google Fonts, and the shipped ones stay when it does not answer", async () => {
		await loadFullFont({ family: "Montserrat" });
		expect(links).toEqual([expect.stringContaining("family=Montserrat:ital,wght@0,400;1,400;1,700&")]);
		forgetLoadedFonts();
		online = false;
		expect(await loadFontsChecked({ fonts: [{ family: "Montserrat", bold: true, italic: false }, { family: "Montserrat", bold: false, italic: false }] })).toBe(false);
		expect(await loadFontsChecked({ fonts: [{ family: "Montserrat", bold: true, italic: false }] })).toBe(true);
	});

	test("a shipped file that cannot be read is asked of Google Fonts", async () => {
		broken = true;
		expect(await loadFontsChecked({ fonts: [{ family: "Anton", bold: false, italic: false }] })).toBe(true);
		expect(links).toEqual([expect.stringContaining("family=Anton:wght@400&")]);
		expect(added).toEqual([]);
	});
});
