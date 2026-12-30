// Puts the editor into a folder that a person can start on a computer that has nothing for it:
//
//   node app/pack.mjs --system windows|linux --core core.wasm --reel reel.wasm --editor editor.wasm
//                     --packages node_modules --node FOLDER --out OUT
//
// `--node` has the program of Node.js for that system (node.exe or node) and its LICENSE. Makes OUT/bopcut-next and
// says how large it is, with its ten largest parts.

import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { blood, filesIn, isLoaded, NOTICES, put, takePackages, tellSize, withImports } from "./pack-parts.mjs";

const { values: asked } = parseArgs({ options: Object.fromEntries(["system", "core", "reel", "editor", "packages", "node", "out"].map((name) => [name, { type: "string" }])) });
for (const name of ["system", "core", "reel", "editor", "packages", "node", "out"]) if (!asked[name]) throw Error(`--${name} is missing`);
const windows = asked.system === "windows";

const top = join(asked.out, "bopcut-next");
const program = join(top, "app", "blood");
rmSync(top, { recursive: true, force: true });

for (const part of ["app", "server", "web"]) cpSync(join(blood, part), join(program, part), { recursive: true, filter: isLoaded });
writeFileSync(join(program, "package.json"), '{ "private": true, "type": "module" }\n');
// The library that hears speech is fetched, each file by its sum: it is not in the repository.
const speech = join(blood, "web", "speech", "lib");
if (!existsSync(join(speech, "transformers.min.js"))) throw Error("web/speech/lib is empty: node blood/web/speech/get.mjs");
for (const name of readdirSync(speech)) {
	if (name.endsWith(".LICENSE")) put(join(speech, name), join(top, "app", "notices", `${name.slice(0, -8)}-LICENSE.txt`));
	else put(join(speech, name), join(program, "web", "speech", "lib", name));
}
put(asked.core, join(program, "core.wasm"));
put(asked.reel, join(program, "reel.wasm"));
put(asked.editor, join(program, "web", "editor.wasm"));

// What a feature package tells agents, and what it wants of the server.
for (const { name } of readdirSync(blood, { withFileTypes: true }).filter((one) => one.isDirectory())) {
	if (!existsSync(join(blood, name, "guides.txt")) && !existsSync(join(blood, name, "wants.txt"))) continue;
	for (const file of ["guides.txt", "wants.txt", "README.md"]) if (existsSync(join(blood, name, file))) put(join(blood, name, file), join(program, name, file));
}

// The packages the page asks for by name: only the files it reaches.
const notices = join(top, "app", "notices");
const { imports, used } = takePackages({ web: join(program, "web"), packages: asked.packages, to: join(program, "node_modules") });
for (const { pack, version, licence } of used) {
	// With this the server finds the same files by the same name.
	put(join(asked.packages, pack, "package.json"), join(program, "node_modules", pack, "package.json"));
	put(licence, join(notices, `${pack.replace("/", "-")}-${version}-LICENSE.txt`));
}
const page = join(program, "web", "index.html");
writeFileSync(page, withImports(readFileSync(page, "utf8"), Object.fromEntries(Object.entries(imports).map(([name, file]) => [name, `../node_modules/${file}`]))));

// Whose the parts are.
for (const [name, from] of NOTICES) put(from, join(notices, name));
put(join(asked.node, "LICENSE"), join(notices, "node-LICENSE.txt"));
put(join(blood, "app", "onnxruntime-LICENSE.txt"), join(notices, "onnxruntime-LICENSE.txt"));

const node = windows ? "node.exe" : "node";
put(join(asked.node, node), join(top, "app", node));
put(join(blood, "app", "README.txt"), join(top, "README.txt"));
if (windows) {
	writeFileSync(join(top, "Open the editor.cmd"), readFileSync(join(blood, "app", "start.cmd"), "utf8").replace(/\r?\n/g, "\r\n"));
} else {
	for (const [from, to] of [["start.sh", "open-the-editor.sh"], ["remove.sh", "remove-the-editor.sh"]]) {
		put(join(blood, "app", from), join(top, to));
		chmodSync(join(top, to), 0o755);
	}
	chmodSync(join(top, "app", node), 0o755);
}

tellSize(filesIn(top));
