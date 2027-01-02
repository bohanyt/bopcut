// Fetches one public family from the real Google Fonts with the editor's own code (server/fonts.js), into an empty folder:
//   node check/fonts/real.mjs
// It asks a site of others, so only a person starts it: .github/workflows/blood-fonts.yml, "google".
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fontOf } from "../../server/font-file.js";
import { OwnFonts } from "../../server/fonts.js";

// One with a single file.
const FAMILY = "Lobster";
const FACES = [{ weight: 400, italic: false }];
const root = mkdtempSync(join(tmpdir(), "real-")).replaceAll("\\", "/");
const fonts = new OwnFonts({ root, off: false });
try {
	const began = performance.now();
	const bytes = await fonts.get(FAMILY, FACES);
	console.log(`"${FAMILY}" came in ${Math.round(performance.now() - began)} ms, ${bytes} bytes`);
	const all = fonts.fonts();
	for (const { family, weight, italic, path } of all) {
		const said = fontOf(readFileSync(path));
		console.log(`  ${path.split("/").at(-1)}  ${statSync(path).size} bytes, says it is ${JSON.stringify(said)}`);
		assert.deepEqual([said.family, said.weight, said.italic], [family, weight, italic]);
	}
	assert.deepEqual(all.map(({ family, weight, italic }) => [family, weight, italic]), [[FAMILY, 400, false]]);
	assert.ok(fonts.has(FAMILY, FACES));
	const licence = readdirSync(`${fonts.folder}/lobster`).find((name) => /^(OFL|UFL|LICENSE)\.txt$/.test(name));
	assert.ok(licence && existsSync(`${fonts.folder}/lobster/${licence}`), "its licence came along");
	console.log(`  ${licence}  ${statSync(`${fonts.folder}/lobster/${licence}`).size} bytes`);
	assert.equal(await fonts.get(FAMILY, FACES), 0, "a second time nobody is asked");
	console.log("PASS");
} finally {
	fonts.close();
	rmSync(root, { recursive: true, force: true });
}
