// Reads every script of the page as a module, as the browser does:
//   node blood/check/syntax.mjs
//
// `node --check file.js` lets some mistakes through, and one of them keeps the whole page from starting.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "../web");
const scripts = fs.readdirSync(web, { recursive: true }).filter((name) => /\.m?js$/.test(name) && !/^vendor[\\/]/.test(name));
let wrong = 0;
for (const file of scripts) {
	const { status, stderr } = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: fs.readFileSync(path.join(web, file)), encoding: "utf8" });
	if (status === 0) continue;
	wrong++;
	console.log(`FAIL web/${file}\n${stderr.split("\n").slice(0, 5).join("\n")}`);
}
console.log(`${scripts.length} scripts read, ${wrong} wrong`);
process.exit(wrong ? 1 : 0);
