// Fails when a message of a panel wants something (`wants.txt` of its package) that the page does not tell it
// (editor/wants.blood, web/wants.js):   node check/wants.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWants } from "../server/wants.js";
import { features } from "./features.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The name of a thing as a field of the message, where it is another one. */
const FIELD = { spoken: "words" };

const wants = loadWants(root);
/** Their window asks the server itself (web/rules.js). */
const OWN = new Set(["habits"]);
const asked = [];
for (const name of features()) {
	if (OWN.has(name) || !/"panel"/.test(readFileSync(join(root, name, "messages.blood"), "utf8"))) continue;
	for (const message of ["panel", "press", "typed", "drop"]) {
		const things = [...wants.of(`${name}.${message}`)].map((thing) => FIELD[thing] ?? thing);
		if (things.length) asked.push(`${name}.${message}: ${things.sort().join(", ")}`);
	}
}
/** What the page knows itself, as what the recorder does, is there without being asked for. */
const given = new Map(
	[...readFileSync(join(root, "editor/wants.blood"), "utf8").matchAll(/"(\w+\.\w+)" => \[([^\]]*)\]/g)].map(([, message, fields]) => [message, fields]),
);
const missing = asked.filter((line) => {
	const [message, things] = line.split(": ");
	return !things.split(", ").every((thing) => given.get(message)?.includes(`"${thing}"`));
});
if (missing.length) {
	console.log(`Not so in editor/wants.blood:\n${missing.join("\n")}`);
	process.exit(1);
}
console.log(`what the panels want: the editor gives it to all ${asked.length} messages`);
