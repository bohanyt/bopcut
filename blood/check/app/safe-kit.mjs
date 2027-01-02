// What the parts of safe.mjs have in common: the packed editor as a person starts it, somebody who edits in it without a
// browser, and a page in a browser.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const windows = process.platform === "win32";
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** The clock of the computer is changed by some checks, and this one goes on. */
export const now = () => performance.now();

export async function until(check, what, limit = 30000) {
	let last;
	for (const end = now() + limit; ; await sleep(100)) {
		const got = await Promise.resolve().then(check).catch((error) => void (last = error));
		if (got) return got;
		if (now() > end) throw Error(`waited too long for ${what}${last ? `: ${last.message}` : ""}`);
	}
}

/** So long may one thing take, in milliseconds: one that waits for ever does not hold up the others. */
const LONGEST = 150_000;
/** What has to hold. One that does not is told, and the others are looked at all the same. */
export const failed = [];
export async function says(what, check) {
	try {
		let late;
		const more = await Promise.race([check(), new Promise((_, fail) => (late = setTimeout(fail, LONGEST, Error("it takes too long"))))]).finally(() => clearTimeout(late));
		console.log(`ok    ${what}${typeof more === "string" ? `: ${more}` : ""}`);
		return true;
	} catch (error) {
		failed.push(what);
		console.log(`FAILED ${what}: ${String(error?.stack ?? error).split("\n").slice(0, 6).join("\n    ")}`);
		return false;
	}
}

const TOOLS = fileURLToPath(new URL("./safe-tools.ps1", import.meta.url));
/** Asks Windows for something: safe-tools.ps1 says what. */
export const ask = (...args) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `& '${TOOLS}' ${args.join(" ")}; exit $LASTEXITCODE`], { encoding: "utf8", windowsHide: true }).trim();
/** All programs that were started by these, and themselves. */
export function familyOf(...ids) {
	const rows = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId)\" }"], { encoding: "utf8", windowsHide: true });
	const all = rows.trim().split(/\r?\n/).map((row) => row.split(" ").map(Number));
	const out = new Set(ids);
	for (let more = true; more; ) {
		more = false;
		for (const [id, parent] of all) if (out.has(parent) && !out.has(id)) more = !!out.add(id);
	}
	return [...out];
}

let calls = 0;
export class Editor {
	constructor(home, data, port) {
		Object.assign(this, { home, data, port, at: `http://127.0.0.1:${port}`, root: join(data, "projects") });
		mkdirSync(data, { recursive: true });
	}

	/** Starts it by the file that a shortcut starts, and waits until it answers. Answers the milliseconds it took. */
	async start() {
		const from = now();
		// This computer has no graphics card: the browser that makes the film of an AI draws with a program in its place.
		const env = { ...process.env, BROWSER: "none", BLOOD_BROWSER: `"${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe" --use-webgpu-adapter=swiftshader --ignore-gpu-blocklist` };
		this.child = spawn(join(this.home, "app", windows ? "node.exe" : "node"), [join(this.home, "app", "start.js"), "--here", "--data", this.data, "--port", String(this.port)], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		this.said = "";
		for (const out of [this.child.stdout, this.child.stderr]) out.on("data", (part) => (this.said += part));
		this.child.on("exit", (code) => (this.ended = code));
		this.ended = undefined;
		this.process = await until(async () => {
			if (this.ended !== undefined) throw Error(`it ended with ${this.ended}: ${this.said}`);
			return (await (await fetch(`${this.at}/alive`, { signal: AbortSignal.timeout(1500) })).json()).process;
		}, "the editor to answer");
		return Math.round(now() - from);
	}

	/**
	 * As somebody ends it in the Task Manager, or it falls over. It is no power cut: what Windows still holds in memory
	 * gets to the disk all the same, so a file that nobody waited for is not noticed here.
	 */
	async kill() {
		process.kill(this.process, "SIGKILL");
		await until(() => this.ended !== undefined, "the editor to be gone");
	}

	folder(project) {
		return join(this.root, project);
	}

	async agent(name, args) {
		const body = JSON.stringify({ jsonrpc: "2.0", id: (calls += 1), method: "tools/call", params: { name, arguments: args } });
		const said = await (await fetch(`${this.at}/agent/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body })).json();
		if (!said.result || said.result.isError) throw Error(JSON.stringify(said.result?.content?.[0]?.text ?? said));
		return said.result.content[0].text;
	}

	async make(name) {
		return /project=([\w-]+)/.exec(await this.agent("do", { ops: [{ do: "new", name }] }))[1];
	}

	/** The project as the server has it. */
	async project(id) {
		const bytes = Buffer.from(await (await fetch(`${this.at}/steps/${id}`)).arrayBuffer());
		const line = bytes.indexOf(10);
		const head = JSON.parse(bytes.toString("utf8", 0, line));
		if (head.ok === false) throw Error(head.why);
		return JSON.parse(bytes.toString("utf8", line + 1));
	}

	async save(id) {
		return JSON.parse((await (await fetch(`${this.at}/steps/${id}/save`, { method: "POST" })).text()).split("\n", 1)[0]);
	}

	/** Somebody at a project of this editor, as a page is, without a browser. */
	async seat(id, writer, onTell = () => {}) {
		const { now: version } = JSON.parse(readFileSync(join(this.home, "versions", "current.json"), "utf8"));
		const blood = join(this.home, "versions", version, "blood");
		const load = (path) => import(pathToFileURL(join(blood, path)).href);
		this.parts ??= Promise.all([load("web/host/host.js"), load("web/host/module.js"), load("web/host/seat.js"), load("web/host/link.js")]).then(async ([{ Host }, { compile }, { Seat }, { httpLink }]) => ({ Host, Seat, httpLink, core: await compile(readFileSync(join(blood, "core.wasm"))) }));
		const { Host, Seat, httpLink, core } = await this.parts;
		const seat = new Seat({ host: new Host(core), link: httpLink(`${this.at}/steps`, id, { build: core.hash }), writer, onTell });
		await seat.join();
		return seat;
	}
}

/** Every text on the timeline of a project, in the order of their names. */
export const textsOf = (project) =>
	project.scenes.flatMap(({ tracks }) => [...tracks.overlay, tracks.main].flatMap(({ elements }) => elements)).filter(({ type }) => type === "text").map(({ params }) => params.content).sort();
export const sceneOf = (project) => project.currentSceneId ?? project.scenes[0].id;

/** One more text on the timeline. Each is a second long and behind the one before. */
export const title = (scene, text, n) => ["text.title", { scene, text, start: n, duration: 0.9 }];

/** The files of a project by what they say, each whole or not. */
export function looksWhole(folder) {
	const text = readFileSync(join(folder, "project.json"), "utf8");
	return JSON.parse(text).scenes.length > 0 && text.length;
}

/** A browser as a person has one, with its own folder. With `mic` somebody speaks: the browser's own made-up microphone is silent for most of a second. */
export async function browser(folder, { args = [], mic = false } = {}) {
	const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
	const draws = ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
	const voice = `${folder}-voice.wav`;
	if (mic) writeFileSync(voice, tone(5, 48000));
	const context = await chromium.launchPersistentContext(folder, {
		channel: "chrome", headless: true, viewport: { width: 1280, height: 800 }, locale: "en-US",
		args: [...draws, ...(mic ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${voice}`] : []), ...args],
	});
	context.setDefaultTimeout(30000);
	context.heard = [];
	context.on("page", (page) => watch(context, page));
	for (const page of context.pages()) watch(context, page);
	return context;
}
function watch(context, page) {
	page.on("console", (line) => context.heard.push(`${line.type()}: ${line.text()}`.slice(0, 300)));
	page.on("pageerror", (error) => context.heard.push(`error: ${error}`));
}
export const idOfBrowser = (folder) => {
	const own = folder.replaceAll("/", "\\");
	const rows = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 24 });
	return familyOf(...rows.split(/\r?\n/).filter((row) => row.includes(own)).map((row) => Number(row.split(" ", 1)[0])));
};

export async function openProject(context, editor, id) {
	const page = await context.newPage();
	await page.goto(`${editor.at}/web/?shared=${id}`);
	await page.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 60000 });
	return page;
}
/** What the page says of the project: whether it is kept, the line that stays, and the last thing it told. */
export const told = (page) =>
	page.evaluate(() => ({ saved: document.querySelector(".saved")?.textContent ?? "", stays: document.getElementById("link")?.textContent ?? "", note: document.getElementById("note")?.textContent ?? "" }));
/** Somebody adds a text in the page. */
export const adds = (page, text, n) =>
	page.evaluate(([text, n]) => window.editor.seat().message("text.title", { scene: window.editor.where().scene, text, start: n, duration: 0.9 }).ok, [text, n]).then((ok) => assert.ok(ok, `"${text}" was not taken`));
export const inPage = async (page) => textsOf(JSON.parse(await page.evaluate(() => window.editor.projectText())));

/** Seconds of a tone, as a file. */
export function tone(seconds, rate = 8000) {
	const wav = Buffer.alloc(44 + rate * 2 * seconds);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write("WAVEfmt ", 8);
	for (const [at, size, value] of [[16, 4, 16], [20, 2, 1], [22, 2, 1], [24, 4, rate], [28, 4, rate * 2], [32, 2, 2], [34, 2, 16]]) size === 4 ? wav.writeUInt32LE(value, at) : wav.writeUInt16LE(value, at);
	wav.write("data", 36);
	wav.writeUInt32LE(wav.length - 44, 40);
	for (let i = 0; i < rate * seconds; i += 1) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 5)), 44 + i * 2);
	return wav;
}
export const sendFile = async (editor, project, name, bytes, more = "") => (await fetch(`${editor.at}/media/${project}?name=${encodeURIComponent(name)}${more}`, { method: "PUT", body: bytes })).json();

/** Fills a disk until `left` bytes are free. The disk takes the name of the file at once, and nothing is written. */
export function fill(file, free, left) {
	for (let tries = 0, now = free; ; tries += 1)
		try {
			execFileSync("fsutil", ["file", "createnew", file, String(Math.max(0, Math.floor(now - left)))], { windowsHide: true });
			break;
		} catch (error) {
			if (tries === 5) throw error;
			// An export that writes there has taken some of it since that was counted.
			const { bavail, bsize } = statfsSync(dirname(file));
			now = bavail * bsize;
		}
	if (left) return;
	// And what is left between the files.
	for (let size = 1 << 20; size >= 512; size >>= 1)
		for (let i = 0; i < 4; i += 1)
			try {
				writeFileSync(`${file}-${size}-${i}`, Buffer.alloc(size, 1));
			} catch {
				break;
			}
}
export const fillers = (folder) => readdirSync(folder).filter((name) => name.startsWith("filler"));
