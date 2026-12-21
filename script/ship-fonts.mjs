// Downloads the fonts of the built-in designs from Google Fonts into apps/web/public/fonts/text, with their licences, and
// writes the list the editor loads them by (apps/web/src/fonts/shipped-fonts.ts). Run it when a design uses another face:
//   node script/ship-fonts.mjs
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The faces the designs use: `styles` are weights, with an `i` for italic. `licence` is the font's folder in github.com/google/fonts. */
const FONTS = [
	{ family: "Anton", styles: ["400"], licence: "ofl/anton" },
	{ family: "Archivo Narrow", styles: ["700"], licence: "ofl/archivonarrow" },
	{ family: "Barlow Condensed", styles: ["700"], licence: "ofl/barlowcondensed" },
	{ family: "Bebas Neue", styles: ["400"], licence: "ofl/bebasneue" },
	{ family: "Chivo Mono", styles: ["700"], licence: "ofl/chivomono" },
	{ family: "Hanken Grotesk", styles: ["700"], licence: "ofl/hankengrotesk" },
	{ family: "Luckiest Guy", styles: ["400"], licence: "apache/luckiestguy" },
	{ family: "Montserrat", styles: ["700"], licence: "ofl/montserrat" },
	{ family: "Newsreader", styles: ["400", "400i"], licence: "ofl/newsreader" },
	{ family: "Poppins", styles: ["700"], licence: "ofl/poppins" },
];

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "apps", "web");
const folder = path.join(web, "public", "fonts", "text");
// Google Fonts answers with WOFF2 files cut by script to browsers that read them.
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

async function get(url) {
	const response = await fetch(url, { headers: { "User-Agent": BROWSER } });
	if (!response.ok) throw new Error(`${url}: ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

const slug = (family) => family.toLowerCase().replaceAll(" ", "-");

await rm(folder, { recursive: true, force: true });
await mkdir(folder, { recursive: true });
let bytes = 0;
const faces = [];
for (const { family, styles, licence } of FONTS) {
	const licenceName = licence.startsWith("apache/") ? "LICENSE.txt" : "OFL.txt";
	await writeFile(path.join(folder, `${slug(family)}-${licenceName}`), await get(`https://raw.githubusercontent.com/google/fonts/main/${licence}/${licenceName}`));
	for (const style of styles) {
		const italic = style.endsWith("i");
		const weight = Number.parseInt(style, 10);
		const css = String(await get(`https://fonts.googleapis.com/css2?family=${family.replaceAll(" ", "+")}:ital,wght@${italic ? 1 : 0},${weight}`));
		const files = [];
		for (const [, script, body] of css.matchAll(/\/\* ([\w-]+) \*\/\s*@font-face \{(.*?)\}/gs)) {
			const name = `${slug(family)}-${style}-${script}.woff2`;
			const data = await get(/url\((.*?)\) format\('woff2'\)/.exec(body)[1]);
			await writeFile(path.join(folder, name), data);
			bytes += data.length;
			files.push({ name, range: /unicode-range: (.*?);/.exec(body)[1].replaceAll(" ", "") });
		}
		if (!files.length) throw new Error(`No files for ${family} ${style}`);
		faces.push({ family, weight, italic, files });
	}
}

const rows = faces.map(({ family, weight, italic, files }) => `	{
		family: ${JSON.stringify(family)}, weight: ${weight}, italic: ${italic},
		files: [
${files.map(({ name, range }) => `			{ name: ${JSON.stringify(name)}, range: ${JSON.stringify(range)} },`).join("\n")}
		],
	},`);
await writeFile(path.join(web, "src", "fonts", "shipped-fonts.ts"), `// Written by script/ship-fonts.mjs: the font files that come with bopcut (public/fonts/text), for its built-in designs.

/** One face of a family. Each file holds the characters of \`range\`, as in CSS's unicode-range. */
export type ShippedFace = { family: string; weight: number; italic: boolean; files: { name: string; range: string }[] };

export const SHIPPED_FACES: ShippedFace[] = [
${rows.join("\n")}
];
`);
console.log(`${faces.length} faces, ${(bytes / 1024).toFixed(0)} KB of fonts`);
