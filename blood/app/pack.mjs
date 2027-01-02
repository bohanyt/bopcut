// Puts the editor into a folder that a person can start on a computer that has nothing for it:
//
//   node app/pack.mjs --system windows|linux --core core.wasm --reel reel.wasm --editor editor.wasm
//                     --packages node_modules --node FOLDER --out OUT [--number 12]
//                     [--window FOLDER] [--updates https://…/newest.json --key KEY]
//
// `--node` has the program of Node.js for that system (node.exe or node) and its LICENSE. `--number` is that of this
// version, and has to grow from one to the next. `--window` is what window/build.sh made, for Windows. `--updates` is where it looks for newer ones and `--key` the public key
// they are signed with (updates.js, release.mjs); without both it never looks. Makes OUT/bopcut-next and says how large it is, with its ten largest
// parts:
//
//   app/                  the starter (starter.js) and Node.js, which an update never changes
//   bopcut.exe            the window of the editor on Windows, with what it needs beside it (window/README.md)
//   versions/12-1a2b3c…/  this version (shelf.js), and versions/current.json, which names it

import { createHash, createPublicKey } from "node:crypto";
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { FORMAT } from "../server/format.js";
import { ID, isId, STARTER } from "./choose.js";
import { isList, NODE_NAMES } from "./shelf.js";
import { blood, filesIn, isLoaded, NOTICES, put, takePackages, tellSize, withImports } from "./pack-parts.mjs";

const { values: asked } = parseArgs({ options: Object.fromEntries(["system", "core", "reel", "editor", "packages", "node", "out", "number", "window", "updates", "key"].map((name) => [name, { type: "string" }])) });
for (const name of ["system", "core", "reel", "editor", "packages", "node", "out"]) if (!asked[name]) throw Error(`--${name} is missing`);
const windows = asked.system === "windows";

const top = join(asked.out, "bopcut-next");
/** This version, until its name is known. */
const version = join(top, "versions", "new");
const program = join(version, "blood");
/** The sources of the window: only what is built of them is packed. */
const sources = join(blood, "app", "window");
rmSync(top, { recursive: true, force: true });

for (const part of ["app", "server", "web"]) cpSync(join(blood, part), join(program, part), { recursive: true, filter: (path) => path !== sources && isLoaded(path) });
writeFileSync(join(program, "package.json"), '{ "private": true, "type": "module" }\n');
// The library that hears speech is fetched, each file by its sum: it is not in the repository.
const speech = join(blood, "web", "speech", "lib");
if (!existsSync(join(speech, "transformers.min.js"))) throw Error("web/speech/lib is empty: node blood/web/speech/get.mjs");
for (const name of readdirSync(speech)) {
	if (name.endsWith(".LICENSE")) put(join(speech, name), join(version, "notices", `${name.slice(0, -8)}-LICENSE.txt`));
	else put(join(speech, name), join(program, "web", "speech", "lib", name));
}
put(asked.core, join(program, "core.wasm"));
put(asked.reel, join(program, "reel.wasm"));
put(asked.editor, join(program, "web", "editor.wasm"));

// Where newer versions come from, and whose word on them counts.
if (!asked.updates !== !asked.key) throw Error("--updates and --key belong together");
if (asked.updates) {
	const url = new URL(asked.updates);
	if (url.protocol !== "https:" && url.hostname !== "127.0.0.1") throw Error("--updates has to be an https address");
	if (createPublicKey({ key: Buffer.from(asked.key, "base64"), format: "der", type: "spki" }).asymmetricKeyType !== "ed25519") throw Error("--key is no public key of Ed25519");
	writeFileSync(join(program, "updates.json"), `${JSON.stringify({ url: url.href, key: asked.key })}\n`);
}

// What a feature package tells agents, and what it wants of the server.
for (const { name } of readdirSync(blood, { withFileTypes: true }).filter((one) => one.isDirectory())) {
	if (!existsSync(join(blood, name, "guides.txt")) && !existsSync(join(blood, name, "wants.txt"))) continue;
	for (const file of ["guides.txt", "wants.txt", "README.md"]) if (existsSync(join(blood, name, file))) put(join(blood, name, file), join(program, name, file));
}

// The packages the page asks for by name: only the files it reaches.
const notices = join(version, "notices");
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
if (asked.window) for (const name of readdirSync(join(asked.window, "notices"))) put(join(asked.window, "notices", name), join(notices, name));
put(join(blood, "app", "onnxruntime-LICENSE.txt"), join(notices, "onnxruntime-LICENSE.txt"));

// The window belongs to the version, and the one beside the starter opens it when it is another one (window/Program.cs).
const ofWindow = asked.window ? readdirSync(asked.window, { withFileTypes: true }).filter((one) => one.isFile()).map(({ name }) => name) : [];
for (const name of ofWindow) put(join(asked.window, name), join(version, "window", name));

const node = NODE_NAMES[windows ? "windows" : "linux"];

// What it is made of, by which an update and a deletion go. Node.js counts as a part of it, and lies with the starter.
const sumOf = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const files = Object.fromEntries([...filesIn(version).map(([name, size]) => [name, [size, sumOf(join(version, name))]]), [node, [statSync(join(asked.node, node)).size, sumOf(join(asked.node, node))]]].sort(([a], [b]) => (a < b ? -1 : 1)));
if (!isList(files)) throw Error("A file has a name that no version may have");
const number = Number(asked.number ?? 0);
const id = `${number}-${createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12)}`;
if (!isId(id)) throw Error(`--number is wrong: ${asked.number} makes "${id}", and it has to be as ${ID}`);
writeFileSync(join(version, "made.json"), `${JSON.stringify({ v: 1, id, format: FORMAT, files })}\n`);
renameSync(version, join(top, "versions", id));
writeFileSync(join(top, "versions", "current.json"), `${JSON.stringify({ now: id, before: null, good: true })}\n`);
console.log(`version ${id}`);

// The starter, which hardly ever changes.
put(join(blood, "app", "starter.js"), join(top, "app", "start.js"));
for (const name of ["choose.js", "shelf.js", "place.js", "bopcut.ico"]) put(join(blood, "app", name), join(top, "app", name));
writeFileSync(join(top, "app", "package.json"), `{ "private": true, "type": "module", "starter": ${STARTER} }\n`);
put(join(asked.node, node), join(top, "app", node));
put(join(blood, "app", "README.txt"), join(top, "README.txt"));
if (windows) {
	for (const name of ofWindow) put(join(asked.window, name), join(top, name));
	writeFileSync(join(top, "Open the editor.cmd"), readFileSync(join(blood, "app", "start.cmd"), "utf8").replace(/\r?\n/g, "\r\n"));
} else {
	for (const [from, to] of [["start.sh", "open-the-editor.sh"], ["remove.sh", "remove-the-editor.sh"]]) {
		put(join(blood, "app", from), join(top, to));
		chmodSync(join(top, to), 0o755);
	}
	chmodSync(join(top, "app", node), 0o755);
}

tellSize(filesIn(top));
