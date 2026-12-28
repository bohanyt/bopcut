// Puts the editor into a folder that a person can start on a computer that has nothing for it:
//
//   node app/pack.mjs --system windows|linux --core core.wasm --reel reel.wasm --editor editor.wasm
//                     --packages node_modules --node FOLDER --out OUT
//
// `--node` has the program of Node.js for that system (node.exe or node) and its LICENSE. Makes OUT/bopcut-next and
// says how large it is, with its ten largest parts.

import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const blood = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values: asked } = parseArgs({ options: Object.fromEntries(["system", "core", "reel", "editor", "packages", "node", "out"].map((name) => [name, { type: "string" }])) });
for (const name of ["system", "core", "reel", "editor", "packages", "node", "out"]) if (!asked[name]) throw Error(`--${name} is missing`);
const windows = asked.system === "windows";

const top = join(asked.out, "bopcut-next");
const program = join(top, "app", "blood");
rmSync(top, { recursive: true, force: true });
const put = (from, to) => {
	mkdirSync(dirname(to), { recursive: true });
	copyFileSync(from, to);
};

/** What the browser and the server load. The rest of a folder is for who works on it. */
const LOADED = new Set([".js", ".css", ".html", ".wgsl", ".wasm", ".ps1", ".vbs"]);
const isLoaded = (path) => statSync(path).isDirectory() ? !["tests", "node_modules"].includes(basename(path)) : LOADED.has(extname(path)) || basename(path) === "LICENSE";
for (const part of ["app", "server", "web"]) cpSync(join(blood, part), join(program, part), { recursive: true, filter: isLoaded });
for (const name of ["start.vbs", "remove.vbs"]) rmSync(join(program, "app", name));
writeFileSync(join(program, "package.json"), '{ "private": true, "type": "module" }\n');
// The library that hears speech is fetched, each file by its sum: it is not in the repository.
const speech = join(blood, "web", "speech", "lib");
if (!existsSync(join(speech, "transformers.min.js"))) throw Error("web/speech/lib is empty: node blood/web/speech/get.mjs");
for (const name of readdirSync(speech)) {
	if (name.endsWith(".LICENSE")) put(join(speech, name), join(top, "app", "notices", `${name.slice(0, -8)}-LICENSE.txt`));
	else put(join(speech, name), join(program, "web", "speech", "lib", name));
}
// The same for the one that makes cutouts. Its licence is that of the speech one's runtime.
const cutout = join(blood, "web", "cutout", "lib");
if (!existsSync(join(cutout, "ort.webgpu.min.mjs"))) throw Error("web/cutout/lib is empty: node blood/web/cutout/get.mjs");
for (const name of readdirSync(cutout)) put(join(cutout, name), join(program, "web", "cutout", "lib", name));
put(asked.core, join(program, "core.wasm"));
put(asked.reel, join(program, "reel.wasm"));
put(asked.editor, join(program, "web", "editor.wasm"));

// What a feature package tells agents, and what it wants of the server.
for (const { name } of readdirSync(blood, { withFileTypes: true }).filter((one) => one.isDirectory())) {
	if (!existsSync(join(blood, name, "guides.txt")) && !existsSync(join(blood, name, "wants.txt"))) continue;
	for (const file of ["guides.txt", "wants.txt", "README.md"]) if (existsSync(join(blood, name, file))) put(join(blood, name, file), join(program, name, file));
}

// The packages the page asks for by name: only the files it reaches.
const FROM = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;
const wanted = new Set();
/** The packages the page's folders pin. A file with all of a package in one is one request instead of many. */
const pinned = new Set();
const WHOLE = { mediabunny: "dist/bundles/mediabunny.mjs" };
const look = (folder) => {
	for (const one of readdirSync(folder, { withFileTypes: true })) {
		const path = join(folder, one.name);
		if (one.isDirectory()) look(path);
		else if (one.name.endsWith(".js")) for (const [, name] of readFileSync(path, "utf8").matchAll(FROM)) if (pinned.has(name.split("/")[0])) wanted.add(name);
	}
};
for (const { name } of readdirSync(join(blood, "web"), { withFileTypes: true }).filter((one) => one.isDirectory())) {
	const about = join(blood, "web", name, "package.json");
	if (existsSync(about)) for (const pack of Object.keys(JSON.parse(readFileSync(about, "utf8")).dependencies ?? {})) pinned.add(pack);
}
look(join(program, "web"));
const imports = {};
for (const name of [...wanted].sort()) {
	const pack = name.split("/")[0];
	const about = JSON.parse(readFileSync(join(asked.packages, pack, "package.json"), "utf8"));
	const inside = `.${name.slice(pack.length)}`;
	const entry = (inside === "." && WHOLE[pack]) || (entryOf(about.exports, inside) ?? (inside === "." ? (about.module ?? about.main) : inside));
	const file = join(asked.packages, pack, entry);
	if (!existsSync(file)) throw Error(`The page asks for "${name}", and there is no ${entry} in ${pack}`);
	imports[name] = `../node_modules/${relative(asked.packages, file).replaceAll("\\", "/")}`;
	reach(file);
	// With this the server finds the same files by the same name.
	put(join(asked.packages, pack, "package.json"), join(program, "node_modules", pack, "package.json"));
	for (const licence of ["LICENSE", "LICENSE.md"]) if (existsSync(join(asked.packages, pack, licence))) put(join(asked.packages, pack, licence), join(top, "app", "notices", `${pack}-${about.version}-LICENSE.txt`));
}

/** The file a package names for `inside`, for a browser. */
function entryOf(exports, inside) {
	const pick = (value) => (typeof value === "string" ? value : value && typeof value === "object" ? (pick(value.browser) ?? pick(value.import) ?? pick(value.default)) : undefined);
	if (!exports) return undefined;
	if (inside === "." && !Object.keys(exports).some((key) => key.startsWith("."))) return pick(exports);
	if (exports[inside]) return pick(exports[inside]);
	for (const [key, value] of Object.entries(exports)) {
		const [before, after] = key.split("*");
		if (after !== undefined && inside.startsWith(before) && inside.endsWith(after)) return pick(value)?.replace("*", inside.slice(before.length, inside.length - after.length));
	}
	return undefined;
}

function reach(file) {
	const to = join(program, "node_modules", relative(asked.packages, file));
	if (existsSync(to)) return;
	put(file, to);
	for (const [, name] of readFileSync(file, "utf8").matchAll(FROM)) if (name.startsWith(".") && existsSync(join(dirname(file), name))) reach(join(dirname(file), name));
}

const page = join(program, "web", "index.html");
const html = readFileSync(page, "utf8");
if (html.includes("importmap")) throw Error("web/index.html has names for packages of its own now: change pack.mjs");
const first = html.indexOf("<script");
if (first < 0) throw Error("web/index.html has no script");
writeFileSync(page, `${html.slice(0, first)}<script type="importmap">${JSON.stringify({ imports })}</script>\n${html.slice(first)}`);

// Whose the parts are.
const notices = join(top, "app", "notices");
put(join(blood, "..", "LICENSE"), join(notices, "LICENSE.txt"));
put(join(blood, "NOTICES.md"), join(notices, "NOTICES.md"));
for (const name of ["LICENSE", "UNICODE-LICENSE.txt", "THIRD-PARTY-NOTICES.md"]) put(join(blood, "pkg", name), join(notices, `blood-${name}`));
put(join(blood, "web", "ui", "LICENSE"), join(notices, "blood-ui-LICENSE"));
put(join(asked.node, "LICENSE"), join(notices, "node-LICENSE.txt"));
put(join(blood, "app", "onnxruntime-LICENSE.txt"), join(notices, "onnxruntime-LICENSE.txt"));

const node = windows ? "node.exe" : "node";
put(join(asked.node, node), join(top, "app", node));
put(join(blood, "app", "README.txt"), join(top, "README.txt"));
if (windows) {
	put(join(blood, "app", "start.vbs"), join(top, "Open the editor.vbs"));
	put(join(blood, "app", "remove.vbs"), join(top, "Remove the editor.vbs"));
} else {
	for (const [from, to] of [["start.sh", "open-the-editor.sh"], ["remove.sh", "remove-the-editor.sh"]]) {
		put(join(blood, "app", from), join(top, to));
		chmodSync(join(top, to), 0o755);
	}
	chmodSync(join(top, "app", node), 0o755);
}

const files = [];
(function count(folder) {
	for (const one of readdirSync(folder, { withFileTypes: true })) {
		const path = join(folder, one.name);
		if (one.isDirectory()) count(path);
		else files.push([relative(top, path).replaceAll("\\", "/"), statSync(path).size]);
	}
})(top);
const mb = (bytes) => (bytes / 1e6).toFixed(2).padStart(7);
console.log(`${mb(files.reduce((sum, [, size]) => sum + size, 0))} MB in ${files.length} files. The largest:`);
for (const [name, size] of files.sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${mb(size)} MB  ${name}`);
