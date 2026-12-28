// Writes `web/fonts/list.js`: the fonts that come with the editor, and which letters each file has. The packages that
// name the families are compared with it.
//   node blood/check/fonts/list.mjs          writes it
//   node blood/check/fonts/list.mjs --check  fails when it is not what the files say
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fontOf, tablesOf } from "../../server/font-file.js";

const folder = new URL("../../web/fonts/", import.meta.url);
/** As the families are called. The files are single weights of fonts that have more, and some still say the first of those. */
const NAMES = ["Anton", "Archivo Narrow", "Barlow Condensed", "Bebas Neue", "Chivo Mono", "Hanken Grotesk", "Luckiest Guy", "Montserrat", "Newsreader", "Poppins"];
/** A letter that stands in two files of a face comes from the first of these. */
const ORDER = ["latin", "latin-ext", "vietnamese", "cyrillic", "cyrillic-ext", "devanagari"];

/** The letters of a font, by their numbers. */
function lettersOf(bytes) {
	const cmap = tablesOf(bytes)("cmap");
	const out = new Set();
	for (let i = 0; i < cmap.readUInt16BE(2); i++) {
		const at = cmap.readUInt32BE(4 + i * 8 + 4);
		const format = cmap.readUInt16BE(at);
		if (format === 12) {
			for (let g = 0; g < cmap.readUInt32BE(at + 12); g++) {
				const [from, to] = [0, 4].map((more) => cmap.readUInt32BE(at + 16 + g * 12 + more));
				for (let c = from; c <= to; c++) out.add(c);
			}
		} else if (format === 4) {
			const twice = cmap.readUInt16BE(at + 6);
			for (let s = 0; s < twice; s += 2) {
				const [to, from, delta, way] = [14, 16 + twice, 16 + twice * 2, 16 + twice * 3].map((more) => cmap.readUInt16BE(at + more + s));
				for (let c = from; c <= to && c < 0xffff; c++) {
					const glyph = way ? cmap.readUInt16BE(at + 16 + twice * 3 + s + way + (c - from) * 2) : c;
					if (glyph && (glyph + delta) & 0xffff) out.add(c);
				}
			}
		}
	}
	return out;
}

/** Letters as CSS writes them: "U+20-7E, U+A0". A gap is left open when no letter of `others` stands in it. */
function written(letters, others) {
	const rows = [];
	for (const c of [...letters].sort((a, b) => a - b)) {
		const row = rows.at(-1);
		let isNear = row && c - row[1] <= 64;
		for (let x = (row?.[1] ?? c) + 1; isNear && x < c; x++) if (others.has(x)) isNear = false;
		if (isNear) row[1] = c;
		else rows.push([c, c]);
	}
	const hex = (c) => c.toString(16).toUpperCase();
	return rows.map(([from, to]) => `U+${hex(from)}${to > from ? `-${hex(to)}` : ""}`).join(", ");
}

const faces = new Map();
for (const file of readdirSync(folder).sort()) {
	const [, name, weight, leans, script] = /^([a-z-]+)-(\d+)(i?)-([a-z-]+)\.woff2$/.exec(file) ?? [];
	if (!name) continue;
	const family = NAMES.find((one) => one.toLowerCase().replaceAll(" ", "-") === name);
	const bytes = readFileSync(new URL(file, folder));
	const said = fontOf(bytes);
	if (!family || !said.family.startsWith(family) || said.weight !== Number(weight) || said.italic !== (leans === "i")) throw Error(`${file} is ${JSON.stringify(said)}`);
	const key = `${family}|${weight}|${leans ? "italic" : "normal"}`;
	faces.set(key, [...(faces.get(key) ?? []), { file, script, letters: lettersOf(bytes) }]);
}

const rows = [];
for (const [key, files] of faces) {
	const [family, weight, style] = key.split("|");
	files.sort((a, b) => ORDER.indexOf(a.script) - ORDER.indexOf(b.script));
	const taken = new Set();
	for (const one of files) {
		for (const c of taken) one.letters.delete(c);
		for (const c of one.letters) taken.add(c);
	}
	for (const { file, letters } of files) {
		const others = new Set([...taken].filter((c) => !letters.has(c)));
		rows.push(`\t[${[family, Number(weight), style, file, written(letters, others)].map((x) => JSON.stringify(x)).join(", ")}],`);
	}
}
const text = `// The fonts that come with the editor: family, weight, style, file, and the letters that file has.\n// Written by check/fonts/list.mjs from the files themselves. Whose they are: NOTICES.md.\nexport const SHIPPED = [\n${rows.join("\n")}\n];\n`;

const families = [...new Set([...faces.keys()].map((key) => key.split("|")[0]))];
for (const file of ["text/fonts.blood", "export/places.blood"]) {
	const [, named] = /const SHIPPED: \[str; \d+\] = \[(.*)\]/.exec(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")) ?? [];
	if (named !== families.map((family) => `"${family}"`).join(", ")) throw Error(`${file} does not name the families in web/fonts: ${families.join(", ")}`);
}

const to = new URL("list.js", folder);
if (process.argv.includes("--check")) {
	if (readFileSync(to, "utf8").replaceAll("\r", "") !== text) throw Error("web/fonts/list.js is not what the files say. Run: node blood/check/fonts/list.mjs");
	console.log(`The list has the ${rows.length} files of ${families.length} families.`);
} else {
	writeFileSync(to, text);
	console.log(`${fileURLToPath(to)}: ${rows.length} files, ${text.length} bytes`);
}
