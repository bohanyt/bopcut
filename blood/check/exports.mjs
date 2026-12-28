// Checks that the built module has every function the page calls, and needs nothing from the page:
//   node blood/check/exports.mjs [file.wasm]
//
// The compiler silently leaves out an exported function that nothing in the module reaches, and the
// page would only find out when it calls it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "../web");
const file = process.argv[2] ?? path.join(web, "editor.wasm");
/** Every file that calls the module, and the name the module has in it. */
const CALLERS = [
	["bridge.js", "wasm"],
	["bridge.js", "exports"],
	["ui/window.js", "e"],
	["ui/trap.js", "exports"],
	["host/module.js", "exports"],
];
/** The toolkit asks whether these are there before it uses them. */
const OPTIONAL = ["__wasm_call_ctors", "__blood_last_trap"];

const used = new Set();
for (const [caller, name] of CALLERS) {
	const source = fs.readFileSync(path.join(web, caller), "utf8");
	for (const [, word] of source.matchAll(
		new RegExp(`\\b${name}\\.(\\w+)`, "g"),
	))
		used.add(word);
}
// The host of the project is told the names of its two calls as texts.
for (const [, word] of fs
	.readFileSync(path.join(web, "bridge.js"), "utf8")
	.matchAll(/"(\w+_surface)"/g))
	used.add(word);
const module = new WebAssembly.Module(fs.readFileSync(file));
const has = new Set(WebAssembly.Module.exports(module).map(({ name }) => name));
const missing = [...used].filter(
	(name) => !has.has(name) && !OPTIONAL.includes(name),
);
const needs = WebAssembly.Module.imports(module).map(({ name }) => name);
if (used.size < 20)
	fail(`found only ${used.size} calls in the page: ${[...used]}`);
if (missing.length) fail(`the module has no ${missing.join(", ")}`);
if (needs.length) fail(`the module asks the page for ${needs.join(", ")}`);
console.log(
	`the module has all ${used.size} names the page uses, and imports nothing`,
);

function fail(why) {
	console.log(`FAIL ${why}`);
	process.exit(1);
}
