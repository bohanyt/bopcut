// Finds a function, type or constant that two files of one namespace both declare:
//   node blood/check/names.mjs
//
// The compiler refuses that too, but it takes minutes there and only a moment here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = fs.readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".blood") && !/(^|[\\/])(node_modules|check)[\\/]/.test(name));
const seen = new Map();
let twice = 0;
for (const file of files.sort()) {
	const lines = fs.readFileSync(path.join(root, file), "utf8").split(/\r?\n/);
	const space = lines.find((line) => line.startsWith("namespace "))?.slice(10).trim() ?? "";
	lines.forEach((line, at) => {
		// A method is `fn Type.name`: its name belongs to the type.
		const name = line.match(/^(?:pub |priv )?(?:fn|struct|enum|const|let)\s+(\w+)\b(?!\.)/)?.[1];
		if (!name) return;
		const key = `${path.dirname(file)} ${space} ${name}`;
		const here = `${file.replaceAll("\\", "/")}:${at + 1}`;
		if (seen.has(key)) {
			twice++;
			console.log(`FAIL "${name}" is declared in ${seen.get(key)} and ${here}`);
		} else seen.set(key, here);
	});
}
console.log(`${files.length} files of Blood read, ${twice} names declared twice`);
process.exit(twice ? 1 : 0);
