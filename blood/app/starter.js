// What a shortcut, "Open the editor.cmd" and open-the-editor.sh run: it chooses a version of the editor (choose.js) and
// starts it. In the packed folder this is app/start.js. An update never changes it: only who installs anew gets another.
//
//   node app/start.js              starts the editor without a window, or opens the browser at the one that runs
//   node app/start.js --here …     starts it here, and ends when it ends; what follows goes to the editor (app.js)
//   node app/start.js --stop       ends the one that runs, and waits until it is gone
//   node app/start.js --takeover … copies projects of the editor before this one (takeover.js)
//   node app/start.js --remove     ends it and deletes its versions, for who removes the editor
//
// After an update it stays until the new version answers. When that does not come up, the one before starts again.

import { spawn, spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { cameUp, choose, fellBack } from "./choose.js";
import { dataFolder, HERE, lastPort } from "./place.js";
import { Shelf } from "./shelf.js";

/** So long may a new version take until it answers, in milliseconds. */
const PATIENCE = Number(process.env.BOPCUT_NEXT_PATIENCE) || 30000;
/** So long has it to stay up then: one that falls in its first moment would fall at every start. */
const STEADY = PATIENCE / 4;
/** The editor ends with this to be started again. */
const AGAIN = 75;

const shelf = new Shelf(dirname(dirname(fileURLToPath(import.meta.url))));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The folder of the projects, when what goes to the editor names one. */
const dataOf = (args) => dataFolder(args.includes("--data") ? args[args.indexOf("--data") + 1] : undefined);

/** What could not be written down, and what stood there instead: a full disk, or a folder that nobody may write to. */
let unwritten = null;
/** What counts: what this starter knows, until somebody else writes something new. */
function current() {
	const there = shelf.current();
	return unwritten && JSON.stringify(there) === unwritten.over ? unwritten.said : there;
}
/** Writes it down, or goes by it without. */
function note(said) {
	try {
		shelf.say(said);
		unwritten = null;
	} catch {
		unwritten = { said, over: JSON.stringify(shelf.current()) };
	}
}

/** The version that starts now. `only`: a look, nothing is written down. */
function chosen({ only = false } = {}) {
	const said = current();
	const got = choose(said, shelf.whole());
	if (!got) throw Error("There is no version of the editor in the folder \"versions\". Install it again.");
	if (!only && JSON.stringify(got.current) !== JSON.stringify(said)) note(got.current);
	return got;
}
const fileOf = (id, name) => shelf.at(id, "blood", "app", name);
/**
 * What the editor is told: that nobody has to read why it did not start, that somebody waits to start it again, and that
 * this is such a start, after which no other tab opens in the browser.
 */
const envOf = (watch, stays, again) => ({ ...process.env, BOPCUT_NEXT_WATCHED: watch ? "1" : "", BOPCUT_NEXT_STAYS: stays ? "1" : "", ...(again && { BOPCUT_NEXT_AGAIN: "1" }) });

/** Starts a version, or answers null when it is watched and the system does not start its program. */
function begin(id, watch, args, options) {
	try {
		return spawn(shelf.nodeOf(id), [fileOf(id, "app.js"), ...args], options);
	} catch (error) {
		if (!watch) throw error;
		return null;
	}
}

/** Whether the editor of `child` answers, has its first page and stays. Null when it did not fall: another one runs, somebody ended it, or it wants to be started again. */
async function comesUp(child, data) {
	let steady = 0;
	for (const until = Date.now() + PATIENCE; steady || Date.now() < until; await sleep(200)) {
		if (child.exitCode !== null || child.signalCode !== null) return child.exitCode === 0 || child.exitCode === AGAIN ? null : false;
		if (steady && Date.now() > steady) return true;
		if (steady) continue;
		try {
			const at = `http://${HERE}:${lastPort(data)}`;
			const ask = (path) => fetch(`${at}${path}`, { signal: AbortSignal.timeout(2000) });
			if ((await (await ask("/alive")).json()).process === child.pid && (await ask("/")).ok) steady = Date.now() + STEADY;
		} catch {}
	}
	return false;
}

/** Looks after a version that starts for the first time. Answers false when the one before has to start in its place. */
async function lookAfter(child, id, data) {
	const up = child ? await comesUp(child, data) : false;
	const now = current();
	if (up === null || now?.now !== id || now.good || now.stopping) return true;
	if (up) note(cameUp(now));
	else {
		child?.kill("SIGKILL");
		note(fellBack(now));
	}
	return up;
}

/** Starts it in this window. */
async function here(args) {
	let child;
	// Ctrl+C goes to both, and the editor ends by itself. One that ends in its first moment did not fall.
	process.on("SIGINT", told);
	process.on("SIGTERM", () => (told(), child?.kill()));
	// The pages are open already when it starts again.
	for (let again = false; ; again = true) {
		const { id, watch } = chosen();
		child = begin(id, watch, args, { stdio: "inherit", env: envOf(watch, true, again) });
		const ended = child && new Promise((done, fail) => child.on("error", fail).on("exit", (code) => done(code ?? 1)));
		ended?.catch(() => {});
		if (watch && !(await lookAfter(child, id, dataOf(args)))) await ended?.catch(() => {});
		else {
			const code = await ended;
			if (code !== AGAIN) return code;
		}
	}
}

/** Starts it by itself. */
async function hidden(args) {
	for (;;) {
		const { id, watch } = chosen();
		const child = begin(id, watch, ["--icon", ...args], { detached: true, windowsHide: true, stdio: "ignore", env: envOf(watch, false) });
		child?.on("error", () => {});
		child?.unref();
		if (!watch || (await lookAfter(child, id, dataOf(args)))) return 0;
	}
}

/** Runs another program of the version that starts. */
function run(name, args) {
	const { id } = chosen({ only: true });
	return spawnSync(shelf.nodeOf(id), [fileOf(id, name), ...args], { stdio: "inherit", windowsHide: true }).status ?? 1;
}

/** Writes down that it was told to end, for who looks after a version that starts for the first time. */
function told() {
	const now = current();
	if (now && !now.good) note({ ...now, stopping: true });
}

function stop() {
	told();
	return run("start.js", ["--stop"]);
}

async function main([what, ...args]) {
	if (what === "--here") return here(args);
	if (what === "--stop") return stop();
	if (what === "--takeover") return run("takeover.js", args);
	if (what !== "--remove") return hidden(what === undefined ? [] : [what, ...args]);
	if (shelf.whole().length) stop();
	shelf.removeAll(console.log);
	return 0;
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
