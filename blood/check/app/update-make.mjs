// Makes versions of the packed editor for update.mjs, and what an editor fetches of them:
//   node check/app/update-make.mjs --packed OUT/bopcut-next --out FOLDER
// FOLDER gets `first/bopcut-next`, the program that looks for newer versions at ADDRESS, and `releases/NAME` for each of
// the others. They are the same editor with a few bytes more, so that each has modules of its own; one writes a newer
// format of projects, and one does not start. The key is made here and nobody keeps it.
import { createHash, generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { madeIn } from "../../app/shelf.js";
import { ADDRESS } from "./update-site.mjs";

const { values: asked } = parseArgs({ options: { packed: { type: "string" }, out: { type: "string" } } });
const from = JSON.parse(readFileSync(join(asked.packed, "versions", "current.json"), "utf8")).now;
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const key = publicKey.export({ format: "der", type: "spki" }).toString("base64");
rmSync(asked.out, { recursive: true, force: true });
mkdirSync(asked.out, { recursive: true });

const sumOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** A module with a section that says nothing: it does the same and has another sum. */
const marked = (bytes, name) => {
	const text = Buffer.from(name);
	return Buffer.concat([bytes, Buffer.from([0, text.length + 1, text.length]), text]);
};
const replaced = (path, from, to) => (bytes) => {
	const text = bytes.toString("utf8");
	if (!text.includes(from)) throw Error(`"${from}" is not in ${path}`);
	return Buffer.from(text.replace(from, to));
};
const EACH = { "blood/core.wasm": marked, "blood/web/editor.wasm": marked };
/** The window of another version: a program does the same with some bytes behind its end. */
const WINDOW = { "window/bopcut.exe": (bytes, name) => Buffer.concat([bytes, Buffer.from(name)]) };
const NEWER = { "blood/server/format.js": replaced("format.js", "FORMAT = 1", "FORMAT = 2") };
const VERSIONS = {
	first: { number: 900001, change: {} },
	second: { number: 900002, change: WINDOW },
	third: { number: 900003, format: 2, change: NEWER },
	broken: { number: 900004, format: 2, change: { ...NEWER, "blood/app/app.js": () => Buffer.from("throw Error('This one does not start');\n") } },
};

const pem = join(asked.out, "key.pem");
writeFileSync(pem, privateKey.export({ format: "pem", type: "pkcs8" }));
try {
	for (const [name, { number, format = 1, change }] of Object.entries(VERSIONS)) {
		const home = join(asked.out, name, "bopcut-next");
		cpSync(asked.packed, home, { recursive: true });
		const folder = join(home, "versions", from);
		const { files } = madeIn(folder);
		const now = { ...files };
		const put = (path, bytes) => {
			rmSync(join(folder, path), { force: true });
			writeFileSync(join(folder, path), bytes);
			now[path] = [bytes.length, sumOf(bytes)];
		};
		for (const [path, make] of Object.entries({ ...EACH, ...change })) if (files[path]) put(path, make(readFileSync(join(folder, path)), name));
		put("blood/updates.json", Buffer.from(JSON.stringify({ url: `${ADDRESS}/newest.json`, key })));
		const list = Object.fromEntries(Object.entries(now).sort(([a], [b]) => (a < b ? -1 : 1)));
		const id = `${number}-${sumOf(JSON.stringify(list)).slice(0, 12)}`;
		writeFileSync(join(folder, "made.json"), JSON.stringify({ v: 1, id, format, files: list }));
		renameSync(folder, join(home, "versions", id));
		writeFileSync(join(home, "versions", "current.json"), JSON.stringify({ now: id, before: null, good: true }));
		if (name !== "first") {
			const news = join(asked.out, "news.json");
			writeFileSync(news, JSON.stringify({ en: [`This is the ${name} one.`], id: [`Ini versi ${number}.`] }));
			const release = fileURLToPath(new URL("../../app/release.mjs", import.meta.url));
			console.log(execFileSync(process.execPath, [release, "--packed", home, "--key", pem, "--news", news, "--out", join(asked.out, "releases", name)], { encoding: "utf8" }));
			rmSync(join(asked.out, name), { recursive: true });
		}
		console.log(`${name}: ${id}`);
	}
} finally {
	rmSync(pem);
}
if (!existsSync(join(asked.out, "first"))) throw Error("there is no first one");
