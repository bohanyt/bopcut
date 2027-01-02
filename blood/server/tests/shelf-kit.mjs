// Versions of a made-up editor in a folder with the real starter, for the checks of app/shelf.js, app/starter.js and
// app/updates.js.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NODE, Shelf } from "../../app/shelf.js";
import { tempRoot, until } from "./setup.mjs";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const windows = process.platform === "win32";
export const id = (number) => `${number}-abcdef012345`;
export const [A, B, C] = [7, 8, 9].map(id);

export const put = (path, text = "dear") => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};
/** A link to a folder, as anybody may make it. */
export const linkFolder = (to, path) => symlinkSync(to, path, windows ? "junction" : "dir");
export const everything = (folder) => readdirSync(folder, { recursive: true }).map((path) => path.replaceAll("\\", "/")).sort();

/** An editor that has nothing but what the starter goes by: it answers, or does what `BEHAVE` of its version says. */
export const EDITOR = `
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
const data = process.env.BOPCUT_NEXT_DATA;
const id = import.meta.url.split("/versions/")[1].split("/")[0];
const how = readFileSync(new URL("./how.txt", import.meta.url), "utf8");
mkdirSync(data, { recursive: true });
appendFileSync(data + "/log.txt", id + " " + process.argv.slice(2).join(" ") + "\\n");
if (how === "falls") process.exit(1);
if (how === "silent") setInterval(() => {}, 1000);
else {
	const server = http.createServer((request, response) => {
		if (request.url === "/again") process.exit(75);
		if (request.url === "/end") process.exit(0);
		if (request.url === "/" && how === "empty") response.writeHead(503);
		response.end(JSON.stringify({ editor: "bopcut-next", process: process.pid, id }));
	});
	server.listen(0, "127.0.0.1", () => writeFileSync(data + "/port", String(server.address().port)));
	// Up, and then not: after its first page was asked for.
	if (how === "falls later") server.on("request", ({ url }) => url === "/" && setTimeout(() => process.exit(1), 400));
}
`;
export const STOP = `
import { readFileSync } from "node:fs";
const at = "http://127.0.0.1:" + readFileSync(process.env.BOPCUT_NEXT_DATA + "/port", "utf8");
const { process: one } = await (await fetch(at + "/alive")).json();
process.kill(one, "SIGKILL");
`;

/** A version of the made-up editor, with its list. */
export function makeVersion(home, name, { how = "answers", more = {} } = {}) {
	const files = { "blood/app/app.js": EDITOR, "blood/app/start.js": STOP, "blood/app/how.txt": how, "blood/package.json": '{"type":"module"}', "blood/core.wasm": name, ...more };
	const folder = join(home, "versions", name);
	for (const [path, text] of Object.entries(files)) put(join(folder, path), text);
	const list = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, [Buffer.byteLength(text), createHash("sha256").update(text).digest("hex")]]));
	writeFileSync(join(folder, "made.json"), JSON.stringify({ v: 1, id: name, files: list }));
	return folder;
}

/** A program folder with the real starter in it. */
export async function makeHome(root) {
	const home = join(root ?? (await tempRoot()), "a pläce", "bopcut-next");
	for (const [from, to] of [["starter.js", "start.js"], ["choose.js"], ["shelf.js"], ["place.js"]]) {
		mkdirSync(join(home, "app"), { recursive: true });
		copyFileSync(join(app, from), join(home, "app", to ?? from));
	}
	writeFileSync(join(home, "app", "package.json"), '{"type":"module"}');
	return home;
}

/** Runs the starter. */
export async function runner(t) {
	const home = await makeHome();
	const data = join(home, "..", "data");
	const shelf = new Shelf(home);
	const env = { ...process.env, BOPCUT_NEXT_DATA: data, BOPCUT_NEXT_PATIENCE: "4000" };
	const node = join(home, "app", NODE);
	try {
		linkSync(process.execPath, node);
	} catch {
		copyFileSync(process.execPath, node);
	}
	const port = () => (existsSync(join(data, "port")) ? readFileSync(join(data, "port"), "utf8") : 0);
	const ask = async (path) => {
		try {
			return await (await fetch(`http://127.0.0.1:${port()}${path}`, { signal: AbortSignal.timeout(1000) })).json();
		} catch {
			return null;
		}
	};
	const start = (...args) => {
		const child = spawn(node, [join(home, "app", "start.js"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
		let said = "";
		for (const one of [child.stdout, child.stderr]) one.setEncoding("utf8").on("data", (part) => (said += part));
		return { child, ended: new Promise((done) => child.on("close", (code) => done({ code, said }))) };
	};
	t.after(async () => {
		const one = await ask("/alive");
		if (one) process.kill(one.process, "SIGKILL");
	});
	const log = () => (existsSync(join(data, "log.txt")) ? readFileSync(join(data, "log.txt"), "utf8").trim().split("\n") : []);
	return { home, data, shelf, start, ask, log, answers: (name) => until(async () => (await ask("/alive"))?.id === name, `version ${name}`, 20000) };
}

