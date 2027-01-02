// Whole working days of a person who makes shorts, played in a real browser against the real server:
//   node check/days/run.mjs MEDIA PICTURES
//   MEDIA        what media.sh made; with SHORT=1 what `media.sh MEDIA short` made
//   SEED         which days: it is printed, and the same one plays the same days again
//   DAYS         how many days the same project is worked on (1)
//   SHORT        1: a day of a few minutes, as a check for every round
//   ONLY         names of parts, with spaces: only these, after the cut
//   TONGUE       en or id. The style is that of CapCut: the parts press its keys
//   PROGRAM      the folder with app/app.js (blood/), with core.wasm, reel.wasm and web/editor.wasm in it
//   PLAYWRIGHT, CHROME_ARGS  as for check/run.mjs
// The first day brings the footage in, cuts it and dresses it, in an order the seed chooses. Every day ends with an export
// and the editor closed; the server is killed in the middle of the work. After every part `truth` compares what must
// be true, and a fault never stops the day: the next part begins.
import { spawn } from "node:child_process";
import { copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { playwright } from "../lib/browser.mjs";
import { faultsOf } from "../lib/faults.mjs";
import { startRooms } from "../../server/server.js";
import { wrongIn } from "../random/whole.mjs";
import { parts } from "./day.mjs";
import { filmIs } from "./film.mjs";
import { habits } from "./habits.mjs";
import { apart, clipsOf, hummer, person, S } from "./person.mjs";

const [, , media, pictures] = process.argv;
const seed = Number(process.env.SEED ?? (Date.now() % 100000));
const days = Number(process.env.DAYS ?? 1);
const short = !!process.env.SHORT;
const only = process.env.ONLY?.split(" ").filter(Boolean);
const tongue = process.env.TONGUE ?? (seed % 2 ? "id" : "en");
const program = process.env.PROGRAM ?? fileURLToPath(new URL("../../", import.meta.url));
mkdirSync(pictures, { recursive: true });

let turn = (seed * 7919 + 17) % 2147483647 || 1;
const chance = () => ((turn = (turn * 48271) % 2147483647) / 2147483647);
const shuffled = (list) => {
	const out = [...list];
	for (let i = out.length - 1; i > 0; i--) {
		const k = Math.floor(chance() * (i + 1));
		[out[i], out[k]] = [out[k], out[i]];
	}
	return out;
};
console.log(`SEED=${seed} DAYS=${days}${short ? " SHORT=1" : ""} TONGUE=${tongue}`);

// The server ---------------------------------------------------------------------------------------

const data = mkdtempSync(join(tmpdir(), "days-"));
const log = createWriteStream(`${pictures}/server.txt`);
let said = "";
let server = null;
let at = "";
async function startServer() {
	const from = said.length;
	server = spawn(process.execPath, ["--no-warnings", join(program, "app/app.js"), "--data", data, ...(at ? ["--port", new URL(at).port] : [])], { env: { ...process.env, BROWSER: "none" }, stdio: ["ignore", "pipe", "pipe"] });
	for (const out of [server.stdout, server.stderr]) out.on("data", (bytes) => (log.write(bytes), (said += bytes)));
	for (const end = Date.now() + 30000; ; await new Promise((next) => setTimeout(next, 50))) {
		at = /The editor is at (http:\/\/[\d.:]+)\//.exec(said.slice(from))?.[1] ?? at;
		if (said.slice(from).includes("The editor is at")) return;
		if (Date.now() > end) throw Error(`the server does not start: ${said.slice(from)}`);
	}
}
const killServer = () =>
	new Promise((gone) => {
		server.once("exit", gone);
		server.kill("SIGKILL");
	});
const memoryOf = (pid) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;

// The browser --------------------------------------------------------------------------------------

await startServer();
const { chromium } = await playwright();
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)] });
/** A browser of a person, as large as `how` says. */
async function browserOf(how = {}) {
	const made = await chrome.newContext({ viewport: { width: 1440, height: 900 }, locale: tongue === "id" ? "id-ID" : "en-US", colorScheme: "dark", acceptDownloads: true, ...how });
	await made.addInitScript(hummer);
	await made.addInitScript(() => {
		if (!localStorage.getItem("editor.settings")) localStorage.setItem("editor.settings", JSON.stringify({ style: "capcut", lang: navigator.language.startsWith("id") ? "id" : "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	});
	return made;
}
const context = await browserOf();
/** What the pages said that is an error. While the server is away they may say that they can't reach it. */
let wrong = [];
let isAway = false;
/** The browser may tell of a read that was cut off when the server is back already. */
let backSince = 0;
const AWAY = /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED|ERR_CONTENT_LENGTH_MISMATCH|ERR_SOCKET_NOT_CONNECTED|ERR_ABORTED|WebSocket connection|Failed to fetch|NetworkError/;
function listenTo(page) {
	page.on("pageerror", (error) => (isAway && AWAY.test(String(error))) || wrong.push(String(error.stack ?? error).split("\n").slice(0, 3).join(" ")));
	page.on("console", (line) => {
		// Without a card nothing is drawn, and no picture of such a day proves anything.
		if (line.text().startsWith("No other graphics card")) wrong.push(line.text());
		const text = `${line.text()} ${line.location().url ?? ""}`.slice(0, 300);
		if (line.type() === "error" && !((isAway || Date.now() - backSince < 5000) && AWAY.test(text))) wrong.push(text);
	});
	page.on("crash", () => wrong.push("the page crashed"));
}

const day = { chance, media, short, id: "", files: readdirSync(media).filter((name) => !name.endsWith(".json")).sort(), at: () => at, ids: new Set() };
/** What an AI sends with its tool "do". */
day.agent = async (ops) => {
	const answer = await (await fetch(`${at}/agent/do?agent=helper`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: day.id, ops, one: true }) })).json();
	if (!answer.ok) throw Error(`the AI is refused: ${answer.why ?? answer.text}`);
	return answer.text;
};

/** The words of every file that has none yet are given: what hears them is another program's work, and not this check's. */
day.hear = async () => {
	const { files } = await (await fetch(`${at}/media/${day.id}`)).json();
	for (const file of files.filter(({ kind, heard }) => (kind === "video" || kind === "audio") && !heard)) {
		const words = file.name === "recording.mp4" ? JSON.parse(readFileSync(`${media}/recording.json`, "utf8")) : [];
		const kept = await (await fetch(`${at}/media/${day.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "words", media: file.id, words, heard: [[0, Math.ceil(file.duration)]] }) })).json();
		if (!kept.ok) throw Error(`${file.name}: ${kept.why}`);
	}
};

let p = null;
let does = null;
async function openPage(where) {
	const page = await context.newPage();
	listenTo(page);
	page.setDefaultTimeout(10000);
	await page.goto(where, { timeout: 60000 });
	p = person(page, { tongue, pictures });
	day.p = p;
	does = { ...parts(day), ...habits(day) };
	return page;
}
const isOpen = () => p.until(() => window.editor?.seat()?.online && window.editor.report() && !document.querySelector("#opening[open]"), null, 60000);
const address = () => `${at}/web/?shared=${day.id}`;

// What must be true --------------------------------------------------------------------------------

/**
 * Without what is no work of a person: when something was changed last, how long the film is, which is worked out, and in
 * which order the fields of a record stand. A server that read a clip from its file writes a field that came later last.
 */
const plain = (text) =>
	JSON.stringify(JSON.parse(text), (name, value) => {
		if (name === "metadata") return { ...value, duration: 0, updatedAt: 0 };
		// A note that comes back where another writer put one meanwhile stands behind that in the list, and where it was in the film.
		if (name === "bookmarks") value = value?.toSorted((a, b) => a.time - b.time || String(a.id).localeCompare(String(b.id)));
		// The same of the clips on a track.
		if (name === "elements") value = value?.toSorted((a, b) => a.startTime - b.startTime || String(a.id).localeCompare(String(b.id)));
		if (!value || typeof value !== "object" || Array.isArray(value)) return value;
		return Object.fromEntries(Object.keys(value).sort().filter((key) => !(key === "animations" && !Object.keys(value[key] ?? {}).length)).map((key) => [key, value[key]]));
	});
function differenceOf(a, b, place = "") {
	if (a === b) return "";
	if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${place}: ${JSON.stringify(a)?.slice(0, 90)} was, ${JSON.stringify(b)?.slice(0, 90)} is`;
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => differenceOf(a[key], b[key], `${place}.${key}`)).filter(Boolean).slice(0, 4).join("; ");
}
function same(before, now, what) {
	const [a, b] = [plain(before), plain(now)];
	if (a !== b) throw Error(`${what}: ${differenceOf(JSON.parse(a), JSON.parse(b))}`);
}
/**
 * The project as it would be there if the computer lost its power now: a copy of its folder, opened by a server of its own.
 * The file alone may be behind: with the log of the steps beside it, it has every one that was answered.
 */
const elsewhere = mkdtempSync(join(tmpdir(), "days-copy-"));
const reading = await startRooms({ wasm: readFileSync(join(program, "core.wasm")), root: elsewhere.replaceAll("\\", "/") });
let copies = 0;
async function onDisk() {
	const id = `copy-${++copies}`;
	mkdirSync(`${elsewhere}/${id}`);
	// Only what the project is made of: the log first, because a save replaces it last.
	for (const name of ["steps.log", "project.json", "owner.json"]) if (existsSync(`${data}/projects/${day.id}/${name}`)) copyFileSync(`${data}/projects/${day.id}/${name}`, `${elsewhere}/${id}/${name}`);
	const room = await reading.open(id);
	const { text } = await room.load();
	const read = new TextDecoder().decode(text);
	await room.close();
	return read;
}

// What the habits need of this program.
Object.assign(day, {
	same,
	plain,
	pictures,
	isOpen,
	label: () => String(steps).padStart(2, "0"),
	/** The keys go to the timeline. */
	focus: () => p.page.evaluate(() => document.getElementById("surface").focus()),
	/** What the page said that a part wanted to hear. */
	expected: (words) => (wrong = wrong.filter((text) => !words.test(text))),
	/** Undo has nothing from before: the page was opened anew. */
	forget: () => (trail = []),
	/** The project in one more tab, or with `how` in a browser of its own. */
	async another(how) {
		const own = how ? await browserOf(how) : context;
		const page = await own.newPage();
		listenTo(page);
		page.setDefaultTimeout(10000);
		await page.goto(address(), { timeout: 60000 });
		await page.waitForFunction(() => window.editor?.seat()?.online && window.editor.report() && !document.querySelector("#opening[open]"), null, { timeout: 60000, polling: 50 });
		return person(page, { tongue, pictures });
	},
	/** The first page in one more tab. */
	async fresh() {
		const page = await context.newPage();
		listenTo(page);
		page.setDefaultTimeout(10000);
		await page.goto(`${at}/`);
		return person(page, { tongue, pictures });
	},
	server: {
		async away() {
			isAway = true;
			await killServer();
		},
		async back() {
			await startServer();
			await p.until(() => window.editor.seat().online, null, 30000);
			await p.page.evaluate(() => window.editor.seat().settled());
			await p.wait(300);
			isAway = false;
			backSince = Date.now();
		},
	},
});

const knownFaults = new Set();
async function truth() {
	const out = [];
	const text = await p.text();
	// The server has every step, and the disk has the project a moment later.
	await p.page.evaluate(() => Promise.race([window.editor.seat().settled(), new Promise((_, fail) => setTimeout(() => fail(Error("the server does not answer the steps")), 10000))])).catch((error) => out.push(error.message));
	let stored = "";
	for (const end = Date.now() + 10000; Date.now() < end; await p.wait(150)) {
		stored = await onDisk().catch(() => "{}");
		if (plain(stored) === plain(await p.text())) break;
		stored = "";
	}
	if (!stored) {
		cpSync(`${data}/projects/${day.id}`, `${pictures}/disk-${String(steps).padStart(2, "0")}`, { recursive: true });
		const now = await p.text();
		out.push(`the disk has another project: ${differenceOf(JSON.parse(plain(now)), JSON.parse(plain(await onDisk())))}`);
	}
	const project = JSON.parse(text);
	out.push(...wrongIn(project).slice(0, 5));
	const { files } = await (await fetch(`${at}/media/${day.id}`)).json();
	const there = new Map(files.map((file) => [file.id, file]));
	for (const scene of project.scenes)
		for (const clip of clipsOf(scene)) {
			const file = clip.mediaId && !clip.mediaId.includes(":") && !clip.libraryId ? there.get(clip.mediaId) : true;
			if (!file || file.missing) out.push(`${clip.name} (${clip.id}) plays ${clip.mediaId}, which is ${file ? "gone" : "not among the files"}`);
		}
	for (const fault of await faultsOf(p.page, tongue).catch(() => [])) {
		if (knownFaults.has(fault)) continue;
		knownFaults.add(fault);
		console.log(`        seen: ${fault}`);
	}
	if (tongue === "id") {
		const english = await p.page.evaluate(() => [...document.querySelectorAll("#access button")].map((one) => one.ariaLabel).find((text) => /\d to \d|, (hidden|locked|missing)\b/.test(text)));
		if (english) out.push(`English: "${english}"`);
	}
	out.push(...[...new Set(wrong)].slice(0, 5).map((one) => `the page said: ${one}`));
	wrong = [];
	return out;
}

const rows = [];
let steps = 0;
/** The project after each part, since the page was opened: what undo has to come by again. */
let trail = [];
async function part(name, run) {
	const label = `${String(++steps).padStart(2, "0")}-${name}`;
	const began = Date.now();
	const faults = [];
	let told = "";
	try {
		told = (await run()) ?? "";
	} catch (error) {
		faults.push(String(error?.message ?? error).split("\n")[0]);
	}
	const took = Date.now() - began;
	await p.wait(250);
	await p.page.screenshot({ path: `${pictures}/${label}.png` }).catch(() => {});
	faults.push(...(await truth().catch((error) => [`nothing can be compared: ${error.message.split("\n")[0]}`])));
	trail.push({ label, text: await p.text().catch(() => "") });
	rows.push({ label, took, faults });
	console.log(`${faults.length ? "FAIL" : "ok  "}  ${label}  ${(took / 1000).toFixed(1)} s${told ? `  (${told})` : ""}  news: "${await p.note().catch(() => "")}"`);
	for (const fault of faults) console.log(`      ${fault.slice(0, 500)}`);
	if (faults.length) {
		writeFileSync(`${pictures}/${label}.json`, trail.at(-1).text);
		// The next part begins with nothing open.
		await p.page.mouse.up().catch(() => {});
		for (let i = 0; i < 2; i++) await p.key("Escape").catch(() => {});
	}
	return !faults.length;
}

// What the days have beside the parts ---------------------------------------------------------------

/** How long it takes from a key until the project has a marker and the frame after it, and how much the page and the server hold. */
async function measure() {
	const clip = (await p.main()).at(-1);
	await p.pick(clip);
	const took = [];
	for (let i = 0; i < 9; i++) {
		took.push(
			await p.page.evaluate(async () => {
				const was = window.editor.projectText().length;
				const began = performance.now();
				document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "m", code: "KeyM", bubbles: true }));
				while (window.editor.projectText().length === was && performance.now() - began < 5000) await new Promise(requestAnimationFrame);
				return performance.now() - began;
			}),
		);
		await p.key("Escape");
		await p.key("Control+z");
		await p.wait(60);
	}
	took.sort((a, b) => a - b);
	const session = await context.newCDPSession(p.page);
	await session.send("HeapProfiler.collectGarbage").catch(() => {});
	const heap = await p.page.evaluate(() => performance.memory.usedJSHeapSize / 2 ** 20);
	await session.detach();
	return { press: took[4], heap, page: await pageMemory(), server: memoryOf(server.pid) };
}
/** What the processes of the browser hold, in MB. */
async function pageMemory() {
	const session = await chrome.newBrowserCDPSession();
	const { processInfo } = await session.send("SystemInfo.getProcessInfo");
	await session.detach();
	const sum = (type) => processInfo.filter((one) => one.type === type).reduce((all, { id }) => all + (existsSync(`/proc/${id}`) ? memoryOf(id) : 0), 0);
	return { page: sum("renderer"), card: sum("GPU") };
}
const show = ({ press, heap, page, server }) => `a press ${press.toFixed(0)} ms, the page ${page.page.toFixed(0)} MB (${heap.toFixed(0)} in scripts), the card ${page.card.toFixed(0)} MB, the server ${server.toFixed(0)} MB`;

const steady = async () => {
	// What a picture needs first, such as a small copy or a font, is there.
	await p.key("Escape");
	await p.whole();
	await p.wait(200);
};
/** Ten moments of the film, always the same for one film, on a whole frame, and none on a cut. */
async function momentsOf() {
	const long = (await p.report()).length / S;
	const cuts = (await p.clips()).flatMap(({ startTime, duration }) => [startTime / S, (startTime + duration) / S]);
	const out = [];
	for (let i = 0; out.length < (short ? 6 : 10) && i < 400; i++) {
		const second = Math.floor(((i * 0.618) % 1) * long * 30) / 30;
		if (second < long - 0.2 && cuts.every((cut) => Math.abs(cut - second) > 0.08)) out.push(second);
	}
	return out.sort((a, b) => a - b);
}
async function stillsAt(moments, name) {
	const out = [];
	await steady();
	for (const [i, second] of moments.entries()) {
		await p.go(second);
		await p.wait(60);
		out.push(await p.still(`${name}-${i}`));
	}
	return out;
}
function samePictures(before, now, moments, what, most = 1) {
	const off = moments.map((second, i) => ({ second, ...apart(before[i], now[i]) })).filter(({ off, average }) => off > most || average > most * 2);
	if (off.length) throw Error(`${what}: ${off.map(({ second, average, off }) => `${second.toFixed(2)} s is off by ${average.toFixed(1)} and ${off.toFixed(1)} %`).join(", ")}`);
}

/** Undo so many times and redo them: each project on the way back is the one of the way there, and those after each part are met. */
async function undone(times, least = 0) {
	const before = await p.text();
	const back = [before];
	// What the server says of the steps meanwhile.
	await p.page.evaluate(() => {
		const seat = window.editor.seat();
		window.told = [];
		const hears = seat.onTell;
		seat.onTell = (one) => (window.told.push({ ...one, at: Date.now() }), hears?.(one));
	});
	/** Presses, and answers the project once it is another one, or after a while. The page works in its next frame. */
	const pressed = async (keys) => {
		const was = plain(await p.text());
		await p.key(keys);
		for (let i = 0; i < 20; i++) {
			await p.wait(30);
			const now = await p.text();
			if (plain(now) !== was) return now;
		}
		return p.text();
	};
	for (let i = 0; i < times; i++) {
		const now = await pressed("Control+z");
		if (plain(now) === plain(back.at(-1))) break;
		back.push(now);
	}
	const reached = back.length - 1;
	// It comes by the project as it was after each part: when one of them is met, so are all that were after it.
	const met = trail.map(({ label, text }) => ({ label, at: text ? back.findIndex((one) => plain(one) === plain(text)) : -1 }));
	const oldest = met.findIndex(({ at }) => at >= 0);
	const passed = oldest < 0 ? [] : met.slice(oldest).filter(({ at }) => at < 0);
	// At least as many as there were other projects since the page was opened.
	const others = new Set(trail.filter(({ text }) => text).map(({ text }) => plain(text))).size - 1;
	if (reached < Math.max(least, Math.min(times, others))) throw Error(`only ${reached} steps went back. The page says "${await p.note()}"`);
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-undone.png` });
	for (let i = reached - 1; i >= 0; i--) {
		const now = await pressed("Control+Shift+z");
		if (plain(back[i]) !== plain(now)) {
			writeFileSync(`${pictures}/${String(steps).padStart(2, "0")}-undone.json`, JSON.stringify({ redone: reached - i, now, back, told: await p.page.evaluate(() => window.told) }));
			cpSync(`${data}/projects/${day.id}`, `${pictures}/undone-${String(steps).padStart(2, "0")}`, { recursive: true });
			same(back[i], now, `redo ${reached - i} of ${reached} does not give what was there`);
		}
	}
	if (passed.length) throw Error(`undo does not come by the project as it was after ${passed.map(({ label }) => label).join(", ")}`);
	return `${reached} steps back and again, past ${met.filter(({ at }) => at > 0).length} parts`;
}

/** Thirty steps. A page that was just opened has none behind it: there some are made first. */
async function longUndone() {
	const last = (await p.report()).length / S;
	for (let i = 0; i < 12; i++) {
		const was = await p.text();
		await p.go(Math.round(last * ((i + 0.3 + 0.4 * chance()) / 12) * 30) / 30);
		await p.key("m");
		for (let k = 0; k < 20 && (await p.text()) === was; k++) await p.wait(30);
		await p.key("Escape");
	}
	return undone(30, 12);
}

/** The editor is gone in the middle of the work, and comes back. */
async function killed() {
	const list = await p.main();
	const last = (list.at(-1).startTime + list.at(-1).duration) / S;
	await p.go(last * 0.4);
	isAway = true;
	// Presses go on while it dies.
	const presses = (async () => {
		for (let i = 0; i < 6; i++) {
			await p.go(last * (0.15 + 0.1 * i) + 0.11);
			await p.key("Control+Shift+b");
			await p.wait(40);
		}
	})();
	await p.wait(150 + chance() * 300);
	await killServer();
	await presses;
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-server-gone.png` });
	const says = await p.page.evaluate(() => document.querySelector("#link")?.textContent ?? "");
	const english = (await faultsOf(p.page, tongue)).filter((one) => one.startsWith("English:"));
	const while_ = await p.text();
	await startServer();
	await p.until(() => window.editor.seat().online, null, 30000).catch(() => {
		throw Error("the page does not find the server again");
	});
	await p.page.evaluate(() => window.editor.seat().settled());
	await p.wait(300);
	// A read that was cut off goes on by itself: the picture at another place gets whole again.
	await p.go(last * 0.9);
	await p.whole();
	isAway = false;
	backSince = Date.now();
	same(while_, await p.text(), "after the server came back");
	if (!says) throw Error("nothing says that the server is gone");
	if (english.length) throw Error(english.join("; "));
	// The server knows the project from its file now, and the page as it was made: undo has to fit all the same.
	return `the page said "${says}"; ${await undone(12)}`;
}

/** The server is away while the person looks at places that nothing was fetched for yet. Later they look as in a new page. */
async function lookedWhileAway() {
	await reopened();
	const moments = await momentsOf();
	isAway = true;
	await killServer();
	for (const second of moments) {
		await p.go(second);
		await p.wait(250);
	}
	await startServer();
	await p.until(() => window.editor.seat().online, null, 30000);
	await p.wait(500);
	isAway = false;
	backSince = Date.now();
	const number = String(steps).padStart(2, "0");
	const now = await stillsAt(moments, `${number}-back`);
	await reopened();
	samePictures(await stillsAt(moments, `${number}-new`), now, moments, "after the server was away the preview is not the one of a new page");
}

/** A clip is held with the mouse while the server goes and comes back, and is let go of after that. */
async function heldWhileKilled() {
	const list = await p.main();
	const { place } = await p.pick(list[Math.floor(chance() * (list.length - 1))]);
	isAway = true;
	await p.drag(place, [place[0] + 90, place[1]], { drop: false });
	await killServer();
	await p.page.mouse.move(place[0] + 120, place[1], { steps: 3 });
	await startServer();
	await p.until(() => window.editor.seat().online, null, 30000);
	await p.page.mouse.move(place[0] + 150, place[1], { steps: 3 });
	await p.page.mouse.up();
	await p.wait(300);
	isAway = false;
	backSince = Date.now();
	if ((await p.main()).length !== list.length) throw Error(`${(await p.main()).length} pieces after that, and ${list.length} before`);
}

/** The page is closed in the middle of an export. */
async function closedWhileExporting() {
	const text = await p.text();
	await p.press(p.t("Export", "Ekspor"), "#head");
	await p.until(() => /\d/.test(document.querySelector("#export footer .line")?.textContent ?? ""), null, 40000);
	const again = p.page.locator("#export").getByRole("button", { name: p.t("Export again", "Ekspor lagi"), exact: true });
	if (await again.isVisible()) await again.click();
	await p.press(p.t("Export", "Ekspor"), "#export footer");
	await p.wait(1500);
	await p.page.evaluate(() => window.editor.seat().settled());
	await reopened();
	same(text, await p.text(), "after an export that was cut off");
	await p.whole();
}

/** The page is closed while somebody speaks: what was said is offered when the project is opened again. */
async function closedWhileRecording() {
	const before = new Set((await p.clips()).map(({ id }) => id));
	await p.key("Escape");
	await p.key("Shift+R");
	await p.page.locator("#voice-before").waitFor({ timeout: 5000 });
	await p.page.locator("#voice-before select").last().selectOption("0");
	await p.page.locator("#voice-before button").last().click();
	await p.page.locator('#voice-during[data-phase="recording"]:not([hidden])').waitFor({ timeout: 12000 });
	await p.wait(1800);
	// What a busy page heard and has not stored yet is lost with it: how much that is depends on the computer, and is told.
	const { stored, behind } = await p.page.evaluate(async () => {
		const answer = (request) => new Promise((done, fail) => Object.assign(request, { onsuccess: () => done(request.result), onerror: () => fail(request.error) }));
		const store = (await answer(indexedDB.open("bopcut-voice", 1))).transaction(["pieces", "takes"]);
		const [pieces, takes] = await Promise.all(["pieces", "takes"].map((name) => answer(store.objectStore(name).getAll())));
		const { id, play } = takes.sort((a, b) => a.started - b.started).at(-1);
		const last = Math.max(play, ...pieces.filter(({ take }) => take === id).map(({ ms }) => ms));
		return { stored: (last - play) / 1000, behind: (Date.now() - last) / 1000 };
	});
	await reopened();
	await p.page.locator("#voice-during:not([hidden])").waitFor({ timeout: 12000 }).catch(() => {
		throw Error("nothing is said of the recording that was cut off");
	});
	await p.wait(300);
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-voice-back.png` });
	await p.page.locator("#voice-during").getByRole("button", { name: p.t("Keep it", "Simpan"), exact: true }).click();
	const scene = await p.becomes("the recording that was cut off", (_, now) => now.length > before.size);
	const { duration } = clipsOf(scene).find(({ id }) => !before.has(id));
	if (duration / S < stored - 0.3) throw Error(`${duration / S} s of it came back, and ${stored.toFixed(2)} were stored`);
	return `${(duration / S).toFixed(1)} s came back, and the page was ${behind.toFixed(1)} s behind with storing`;
}

/** Files come in while the server goes: what came is whole, and the rest can be brought once more. */
async function killedWhileFilesCome() {
	const before = (await (await fetch(`${at}/media/${day.id}`)).json()).files.length;
	await p.openTab("Media");
	const { x, y, width, height } = await p.page.locator("#bin").boundingBox();
	const drop = () => p.dropFiles(["late.mp4", "late.png"].map((name) => `${elsewhere}/${name}`), [x + width / 2, y + height * 0.7]);
	copyFileSync(`${media}/phone-2.mp4`, `${elsewhere}/late.mp4`);
	copyFileSync(`${media}/photo-09.png`, `${elsewhere}/late.png`);
	isAway = true;
	await drop();
	await p.wait(20 + chance() * 60);
	await killServer();
	await p.wait(400);
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-files-cut-off.png` });
	const says = await p.note();
	await startServer();
	await p.until(() => window.editor.seat().online, null, 30000);
	await p.wait(1500);
	isAway = false;
	backSince = Date.now();
	const files = async () => (await (await fetch(`${at}/media/${day.id}`)).json()).files.filter(({ name }) => name.startsWith("late"));
	for (let i = 0; i < 3 && (await files()).length < 2; i++) {
		await drop();
		await p.wait(2500);
	}
	const came = await files();
	if (came.length !== 2) throw Error(`${came.length} of 2 files came, with ${before} before: ${came.map(({ name }) => name).join(", ")}`);
	for (const { id, name } of came) {
		const { byteLength } = await (await fetch(`${at}/media/${day.id}/${id}`)).arrayBuffer();
		const { length } = readFileSync(`${elsewhere}/${name.replace(/ \(\d+\)/, "")}`);
		if (byteLength !== length) throw Error(`${name} has ${byteLength} of ${length} bytes`);
	}
	return says ? `the page said "${says}"` : "";
}

/** The page is closed while words are typed, and opened anew from the list. */
async function closedWhileTyping() {
	await p.openTab("Text", "Teks");
	await p.go(1);
	const before = (await p.clips()).length;
	// A style would go to a text that is still selected.
	await p.key("Escape");
	await p.pressAt('#bin [data-key="style:Bold"]');
	await p.becomes("a text", (_, now) => now.length === before + 1);
	await p.wait(200);
	const area = p.page.locator("#settings textarea").first();
	await area.click();
	await p.key("Control+a");
	const words = `half a sent ${Math.floor(chance() * 1000)}`;
	await p.page.keyboard.type(words, { delay: 20 });
	await p.wait(100);
	await p.page.close({ runBeforeUnload: true });
	await new Promise((next) => setTimeout(next, 1500));
	const had = (await onDisk()).includes(words);
	await reopened();
	const has = (await p.clips()).some(({ params }) => params.content === words);
	if (!has) throw Error(`the words that were typed are lost; the disk ${had ? "has" : "does not have"} them`);
}
async function reopened() {
	for (const page of context.pages()) await page.close().catch(() => {});
	await openPage(`${at}/`);
	await p.page.locator("ul a").first().waitFor({ timeout: 20000 });
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-list.png` });
	await p.page.locator(`a[href$="shared=${day.id}"]`).first().click();
	await isOpen();
	trail = [];
}

/** A clip goes into a second project, with its file. */
async function second() {
	const clip = (await p.clips()).find(({ name }) => name.startsWith("phone") || name.startsWith("photo")) ?? (await p.main())[0];
	await p.pick(clip);
	await p.key("Control+c");
	await p.wait(200);
	const first = p;
	const other = await openPage(`${at}/web/?shape=tall`);
	const own = { id: day.id, trail };
	try {
		await isOpen();
		day.id = new URL(other.url()).searchParams.get("shared");
		await p.page.evaluate(() => document.getElementById("surface").focus());
		await p.key("Control+v");
		await p.becomes("the clip in the other project", (_, now) => now.some(({ name, type }) => name === clip.name && type === clip.type));
		await p.whole();
		await p.still(`${String(steps).padStart(2, "0")}-pasted`);
		const faults = await truth();
		// The captions of a clip come along with it.
		const there = (await p.clips()).find(({ name, type }) => name === clip.name && type === clip.type);
		const others = (await p.clips()).filter(({ id, captionOf, transitionOf }) => id !== there.id && captionOf !== there.id && transitionOf !== there.id);
		if (others.length) faults.push(`${others.map(({ name }) => name).join(", ")} came too`);
		if (there.duration !== clip.duration) faults.push(`it is ${there.duration / S} s long there, and ${clip.duration / S} here`);
		const settings = differenceOf(clip.params, there.params);
		if (settings) faults.push(`its settings are others there: ${settings}`);
		if (faults.length) throw Error(`in the second project: ${faults.join("; ")}`);
	} finally {
		day.id = own.id;
		await other.close();
		p = first;
		day.p = p;
		does = { ...parts(day), ...habits(day) };
	}
	return clip.name;
}

/** The film as a file, which has to be the one of the preview. */
async function exported(number) {
	const moments = await momentsOf();
	const seen = await stillsAt(moments, `day-${number}-preview`);
	await p.press(p.t("Export", "Ekspor"), "#head");
	await p.wait(500);
	const again = p.page.locator("#export").getByRole("button", { name: p.t("Export again", "Ekspor lagi"), exact: true });
	if (await again.isVisible()) await again.click();
	await p.until(() => /\d/.test(document.querySelector("#export footer .line")?.textContent ?? ""), null, 40000);
	const sizes = p.page.locator('#export [data-key="size"] select, #export select[data-key="size"]').first();
	const names = await sizes.locator("option").allTextContents();
	await sizes.selectOption({ index: Math.max(0, names.findIndex((text) => text.startsWith("540p"))) });
	await p.wait(600);
	const began = Date.now();
	const coming = p.page.waitForEvent("download", { timeout: 1200000 });
	coming.catch(() => {});
	await p.press(p.t("Export", "Ekspor"), "#export footer");
	await p.wait(3000);
	await p.page.screenshot({ path: `${pictures}/${String(steps).padStart(2, "0")}-exporting.png` }).catch(() => {});
	const download = await coming;
	const file = `${pictures}/day-${number}-${download.suggestedFilename()}`;
	await download.saveAs(file);
	const took = (Date.now() - began) / 1000;
	await p.key("Escape");
	const project = await p.project();
	// Where only whole songs go on for three seconds or more, the film ends with what is seen or was said. A sound that the
	// person cut, or that begins after that, is heard to its end.
	const long = (await p.report()).length / S;
	const all = (await p.clips()).map((clip) => ({ ...clip, ends: (clip.startTime + clip.duration) / S }));
	const kept = Math.max(...all.filter(({ type, params }) => type !== "audio" || params?.["voice.takes"]).map(({ ends }) => ends));
	const isWhole = ({ startTime, trimStart, trimEnd }) => startTime / S < kept && !trimStart && !trimEnd;
	const isSong = long - kept >= 3 && all.filter(({ ends }) => ends > kept + 0.04).every(isWhole);
	const told = filmIs({ file, project, long: isSong ? kept : long, moments, seen, pictures, number });
	return `${told}, in ${took.toFixed(0)} s`;
}

// The days -----------------------------------------------------------------------------------------

const DRESS = ["titles", "captions", "zoom", "three", "transition", "music", "photos", "phone", "sounds", "voice", "ai", "pieces", "nudges", "transition", "zoom", "titles"];
const LATER = ["locked", "titles", "zoom", "transition", "photos", "sounds", "voice", "ai", "pieces", "nudges", "pieces", "nudges", "phone", "ai"];
const HABITS = ["branch", "reload", "offline", "tabs", "speed", "freeze", "compound", "carry", "range", "recaption", "sound", "bin", "playing", "shove", "onPhone", "regret", "all", "square", "version", "pauses", "captionsAgain", "aiCut", "heldUndo", "flicker", "apartAgain", "far", "small", "reverse", "oneFile"];
const SHORT_DAY = ["locked", "titles", "captions", "zoom", "transition", "music", "photos", "voice", "ai", "pieces"];
const beside = { undo: longUndone, kill: killed, second, typing: closedWhileTyping, held: heldWhileKilled, away: lookedWhileAway, "cut-export": closedWhileExporting, "cut-files": killedWhileFilesCome, "cut-voice": closedWhileRecording };

await openPage(`${at}/`);
const begun = Date.now();
let first = null;
try {
	await p.page.locator("#new").waitFor();
	await p.press(p.t("New project", "Proyek baru"));
	await p.page.locator("dialog.asks").getByText("9:16").first().click();
	await p.press(p.t("Start without a mode", "Mulai tanpa mode"), "dialog.asks");
	await isOpen();
	day.id = new URL(p.page.url()).searchParams.get("shared");
	await part("bring-in", () => does.bringIn());
	await day.hear();
	await part("cut", () => does.cut());
	if ((await p.main()).length < 4) throw Error("there is no film to work on");
	first = await measure();
	console.log(`        ${show(first)}`);
	for (let number = 1; number <= days; number++) {
		// A long day has all the habits, a short one some of them.
		const own = only ?? [...(number > 1 ? LATER : short ? SHORT_DAY : DRESS), ...(short ? shuffled(HABITS).slice(0, 4) : HABITS)];
		const order = only ? own.filter((name) => name !== "again") : shuffled(own);
		if (!only) for (const name of short ? ["undo", "kill", "second", "typing", "away"] : Object.keys(beside)) order.splice(Math.floor(order.length * (0.4 + 0.6 * chance())), 0, name);
		console.log(`\nDay ${number}: ${order.join(" ")}`);
		for (const name of order) await part(name, beside[name] ?? does[name]);
		const moments = await momentsOf();
		let before = null;
		if (!only?.length || only.includes("again"))
			await part("closed-and-opened", async () => {
				before = await stillsAt(moments, `day-${number}-before`);
				const text = await p.text();
				await p.page.evaluate(() => window.editor.seat().settled());
				if (chance() < 0.5) {
					await p.page.close();
					await new Promise((next) => setTimeout(next, 300));
					await killServer();
					await startServer();
				}
				await reopened();
				same(text, await p.text(), "after it was opened again");
				samePictures(before, await stillsAt(moments, `day-${number}-after`), moments, "the preview is another one after it was opened again");
			});
		if (!process.env.NO_EXPORT) await part("export", () => exported(number));
		const now = await measure();
		const count = (await p.clips()).length;
		console.log(`        ${count} clips, ${(await p.report()).length / S} s. ${show(now)}`);
	}
} catch (error) {
	console.log(`FAIL  the day broke off: ${error.stack}`);
	rows.push({ label: "broke off", took: 0, faults: [error.message] });
}
const failed = rows.filter(({ faults }) => faults.length);
console.log(`\nSEED=${seed}: ${rows.length} parts, ${failed.length} with faults, ${((Date.now() - begun) / 60000).toFixed(1)} minutes`);
for (const { label, faults } of failed) console.log(`  ${label}: ${faults[0].slice(0, 200)}`);
const errors = said.split("\n").filter((line) => /error|refused|trap|fail/i.test(line));
if (errors.length) console.log(`The server said:\n${errors.slice(0, 20).join("\n")}`);
await chrome.close();
await new Promise((gone) => {
	server.once("exit", gone);
	server.kill("SIGTERM");
});
await reading.close();
rmSync(elsewhere, { recursive: true, force: true });
rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed.length ? 1 : 0);
