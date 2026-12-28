// The projects and pictures the first editor made (beside-old.mjs), drawn again by the new one: how far apart the two are.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node beside-run.mjs FROM
//
// SCRATCH/sources/beside/<case>.png has the first one's picture, the new one's and four times their difference.

import fs from "node:fs";
import path from "node:path";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { FILES, cases } from "./beside-scenes.mjs";

const from = process.argv[2];
const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
for (const name of fs.readdirSync(from)) if (!name.endsWith(".json")) fs.copyFileSync(path.join(from, name), path.join(media, name));
const sizes = { "corners.png": { width: 160, height: 90 }, "place.png": { width: 512, height: 256 }, "where.png": { width: 64, height: 64 } };
const files = Object.values(FILES).map((id) => ({ id, silent: true, ...(id.endsWith(".glb") ? { model: true } : sizes[id]) }));

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const told = [];
try {
	fs.mkdirSync(path.join(scratch, "sources", "beside"), { recursive: true });
	for (const { name, times = [0], mean = 1.5, share = 0.03, isOpen = false } of cases) {
		const project = path.join(from, `${name}.json`);
		if (!fs.existsSync(project)) {
			t.fail(`${name}: the first editor made no project`);
			continue;
		}
		try {
			for (const [i, seconds] of times.entries()) {
				const { notes } = await ask("scene", { name: "new", text: fs.readFileSync(project, "utf8"), files, seconds });
				await ask("load", { name: "old", file: `${name}-${i}.png` });
				const far = await ask("apart", { a: "old", b: "new" });
				if (far.problem) throw Error(far.problem);
				keep("beside", `${name}-${i}.png`, await ask("beside", { names: ["old", "new"] }));
				told.push({ name, seconds, ...far });
				const isAlike = !notes.length && far.mean <= mean && far.share <= share;
				const what = `${name} at ${seconds} s is as in the first editor`;
				const numbers = `mean ${far.mean.toFixed(3)}, most ${far.most} of 255; ${(far.share * 100).toFixed(2)} % of the points differ by more than 8${notes.length ? `; ${JSON.stringify(notes)}` : ""}`;
				// An open one is only told.
				if (isOpen && !isAlike) console.log(`open   ${what}: ${numbers}`);
				else t.check(isAlike, what, numbers);
			}
		} catch (e) {
			t.fail(`${name}: ${String(e?.stack ?? e).slice(0, 700)}`);
		}
	}
	fs.writeFileSync(path.join(scratch, "sources", "beside", "far.json"), `${JSON.stringify(told, null, "\t")}\n`);
} finally {
	if (t.failed) console.log(said.slice(-20).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
