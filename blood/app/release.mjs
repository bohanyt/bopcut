// Makes what an editor fetches as a newer version (updates.js), out of a packed folder:
//
//   node app/release.mjs --packed OUT/bopcut-next --key private.pem --out FOLDER [--news news.json] [--system win32-x64]
//
// `--key` is the private key, Ed25519 as PEM. It stays with who releases, and never in the repository. `news.json` has
// one or two lines of what is new: { "en": ["…"], "id": ["…"] }. FOLDER gets newest.json, newest.json.sig and the
// archives, each named by its sum. Put the archives there first and newest.json last, when all of it is published.
//
// Three archives, by how often they change: Node.js; the packages, the fonts, the library that hears speech and the window on Windows; and the
// program. An update brings those that are others.

import { createHash, createPrivateKey, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants } from "node:zlib";
import { readCurrent, STARTER } from "./choose.js";
import { madeIn, NODE_NAMES } from "./shelf.js";

const { values: asked } = parseArgs({ options: Object.fromEntries(["packed", "key", "out", "news", "system"].map((name) => [name, { type: "string" }])) });
for (const name of ["packed", "key", "out"]) if (!asked[name]) throw Error(`--${name} is missing`);
const versions = join(asked.packed, "versions");
const { now: id } = readCurrent(readFileSync(join(versions, "current.json"), "utf8"));
const { files, format } = madeIn(join(versions, id));
const isNode = (path) => Object.values(NODE_NAMES).includes(path);
const pathOf = (path) => (isNode(path) ? join(asked.packed, "app", path) : join(versions, id, path));

const kindOf = (path) => (isNode(path) ? "node" : /^(window|notices|blood\/node_modules|blood\/web\/(fonts|speech\/lib))\//.test(path) ? "parts" : "program");
mkdirSync(asked.out, { recursive: true });
const archives = [];
for (const kind of ["node", "parts", "program"]) {
	const mine = Object.entries(files).filter(([path]) => kindOf(path) === kind).map(([path, [size, sum]]) => [path, size, sum]);
	if (!mine.length) continue;
	const whole = Buffer.concat(mine.map(([path]) => readFileSync(pathOf(path))));
	const packed = brotliCompressSync(whole, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: whole.length } });
	const sha256 = createHash("sha256").update(packed).digest("hex");
	writeFileSync(join(asked.out, `${sha256}.br`), packed);
	archives.push({ bytes: packed.length, sha256, files: mine });
	console.log(`${(packed.length / 1e6).toFixed(1).padStart(6)} MB  ${kind}, ${mine.length} files, ${(whole.length / 1e6).toFixed(1)} MB unpacked`);
}
const system = asked.system ?? (files[NODE_NAMES.windows] ? "win32-x64" : "linux-x64");
const list = Buffer.from(JSON.stringify({ v: 1, id, system, starter: STARTER, format, news: asked.news ? JSON.parse(readFileSync(asked.news, "utf8")) : {}, archives }));
writeFileSync(join(asked.out, "newest.json"), list);
writeFileSync(join(asked.out, "newest.json.sig"), `${sign(null, list, createPrivateKey(readFileSync(asked.key))).toString("base64")}\n`);
console.log(`version ${id} for ${system}`);
