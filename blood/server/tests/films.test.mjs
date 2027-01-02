// The film of an agent's export.video (films.js), with a page that is played here; check/subjects/daily-film.mjs has a
// real browser make one.
//   CORE_WASM=core-check.wasm node --test blood/server/tests/films.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { Films, filmsHandler, ownBrowser, shownFilm } from "../films.js";
import { clearHidden, openHidden } from "../hidden.js";
import { makeHost, makeRooms, REAL, sleep, soon, tempRoot } from "./setup.mjs";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const PLAN = { as: "mp4", file: "Trip.mp4", scene: "s", from: 0, to: 4, fps: [30, 1], width: 1080, height: 1920, sound: {} };
const ASKED = { project: "p", scene: "s", plan: PLAN, text: Buffer.from('{"a":"é"}') };

/** A server for films. `page(ask, address)` is what a browser does that opens the address. */
async function site(t, page, options = {}) {
	const root = await tempRoot(t);
	mkdirSync(`${root}/p`);
	const ended = [];
	const films = new Films({
		root,
		browser: ["a browser"],
		open: async (_browser, address) => {
			const url = new URL(address);
			const ask = (body) => fetch(`${films.at}/films/${url.searchParams.get("film")}`, body);
			let fell = () => {};
			const over = new Promise((done) => (fell = done));
			void Promise.resolve(page(ask, url, fell)).catch((error) => fell(error.message));
			return { over, end: async () => void ended.push(address) };
		},
		...options,
	});
	const handle = filmsHandler({ films });
	const server = createServer((request, response) => void handle(request, response).then((took) => took || response.writeHead(404).end()));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	films.at = `http://127.0.0.1:${server.address().port}`;
	return { root, films, ended };
}
const post = (what) => ({ method: "POST", body: JSON.stringify(what) });
/** A page that makes `bytes` and finds `found`. */
const makes = (bytes, found = []) => async (ask) => {
	await ask();
	await ask(post({ part: 0.5 }));
	await ask({ method: "PUT", body: bytes });
	await ask(post({ done: { found, notes: [] } }));
};

test("the browser of the computer: the one that is named, or Chrome before Edge where they lie", () => {
	assert.deepEqual(ownBrowser({ BLOOD_BROWSER: '"/opt/my browser/run" --no-sandbox' }), ["/opt/my browser/run", "--no-sandbox"]);
	const windows = { platform: "win32", isThere: (path) => /msedge\.exe$|Local\\Google/.test(path) };
	assert.deepEqual(ownBrowser({ ProgramFiles: "C:\\Programs", LOCALAPPDATA: "C:\\Local" }, windows), ["C:\\Local\\Google\\Chrome\\Application\\chrome.exe"]);
	assert.deepEqual(ownBrowser({ ProgramFiles: "C:\\Programs" }, windows), ["C:\\Programs\\Microsoft\\Edge\\Application\\msedge.exe"]);
	assert.deepEqual(ownBrowser({ PATH: "" }, { platform: "linux", isThere: () => true }), []);
	assert.deepEqual(ownBrowser({}, { platform: "darwin", isThere: () => false }), []);
});

test("a page gets what to make, and its file goes into the project's folder with a name of its own", async (t) => {
	const seen = [];
	const { films, root, ended } = await site(t, async (ask, url) => {
		const answer = await ask();
		seen.push(url.pathname, url.searchParams.get("shared"), await answer.json(), (await ask()).status);
		await ask(post({ part: 0.5 }));
		await ask({ method: "PUT", body: "the bytes" });
		await ask(post({ done: { found: [{ kind: "black", from: 1, to: 2, text: "From 0:01.0 to 0:02.0 it is black." }], notes: ["a note"] } }));
	});
	const far = [];
	const first = await films.make(ASKED, { told: (one) => far.push(one) });
	assert.deepEqual(seen, ["/web/", "p", { ok: true, project: "p", scene: "s", plan: PLAN, text: '{"a":"é"}' }, 409]);
	assert.equal(far[0].part, 0.5);
	assert.ok(far[0].left >= 0);
	assert.deepEqual(first, { path: `${root}/p/exports/Trip.mp4`, bytes: 9, found: [{ kind: "black", from: 1, to: 2, text: "From 0:01.0 to 0:02.0 it is black." }], notes: ["a note"] });
	assert.equal(readFileSync(first.path, "utf8"), "the bytes");
	// Another of the same name leaves the first as it is, and nothing half done stays.
	assert.equal((await films.make(ASKED)).path, `${root}/p/exports/Trip 2.mp4`);
	assert.deepEqual(readdirSync(`${root}/p/exports`).sort(), ["Trip 2.mp4", "Trip.mp4"]);
	assert.equal(ended.length, 2);
	assert.equal(films.busy, false);
});

test("what goes wrong is told, with what to do", async (t) => {
	const fails = async (page, options, how) => {
		const { films } = await site(t, page, options);
		return films.make(ASKED, how).then(() => "made", (error) => error.message);
	};
	assert.equal(await fails(async (ask) => (await ask(), ask(post({ failed: "This browser has no WebGPU." })))), "The film could not be made: This browser has no WebGPU.");
	assert.match(await fails(async (_ask, _url, fell) => fell(21)), /^The browser that made the film ended by itself \(21\)\. Send it again, or ask the person/);
	assert.match(await fails(() => {}, { opens: 10 }), /^The browser did not open the project in time/);
	assert.match(await fails((ask) => ask(), { quiet: 10 }), /^The page that made the film stopped answering/);
	assert.match(await fails(() => {}, { browser: [], takes: 10 }), /^No Chrome or Edge was found on this computer, and the project is open in no page\. Ask the person/);
	const { films } = await site(t, () => {}, { browser: [], takes: 10 });
	// Moments to look at are no export, and who closes the window is not told of one.
	const looked = films.shots({ ...ASKED, at: [1], width: 100, height: 200 });
	await sleep(20);
	assert.equal(films.busy, false);
	await assert.rejects(looked, /nobody can draw the film\. Ask the person to open the project in the editor, then send this again\.$/);
	// A server without pages has nobody to make one.
	assert.throws(() => new Films({ root: "x", browser: ["a"] }).make(ASKED), /No page can be opened from here/);
});

test("without a browser an open page makes it, and one that is stopped hears so", async (t) => {
	let films;
	const tell = (project, { e, got }) => {
		assert.deepEqual([project, e], ["p", "asks"]);
		void makes("bytes")((body) => fetch(`${films.at}/films/${got.film}`, body));
	};
	({ films } = await site(t, () => {}, { browser: [], tell }));
	assert.equal((await films.make(ASKED)).bytes, 5);
	const stop = new AbortController();
	let gone = null;
	const other = await site(t, async (ask) => {
		await ask();
		stop.abort(Error("enough"));
		for (;;) if ((gone = (await ask(post({ part: 0.1 }))).status) === 410) return;
	});
	await assert.rejects(other.films.make(ASKED, { signal: stop.signal }), /enough/);
	await soon(new Promise((done) => setTimeout(function look() { gone === 410 ? done() : setTimeout(look, 10); }, 10)), "the page to hear it", 5000);
	// The next one is made all the same.
	assert.equal(existsSync(`${other.root}/p/exports`), false);
});

test("the subtitles lie beside the file under its name", async (t) => {
	const { films, root } = await site(t, makes("bytes"));
	const words = { as: "srt", text: "1\n00:00:00,000 --> 00:00:01,000\nhé\n" };
	assert.equal((await films.make({ ...ASKED, words })).beside, `${root}/p/exports/Trip.srt`);
	const second = await films.make({ ...ASKED, words });
	assert.deepEqual([second.path, second.beside], [`${root}/p/exports/Trip 2.mp4`, `${root}/p/exports/Trip 2.srt`]);
	assert.equal(readFileSync(second.beside, "utf8"), words.text);
	assert.equal(readdirSync(`${root}/p/exports`).length, 4);
	const told = async (film, more) => (await shownFilm({ path: "/x/Trip.mp4", bytes: 1, found: [], notes: [], ...film }, { plan: PLAN, text: "", ...more }, { probe: async () => null, look: async () => null })).answer;
	const with_ = await told({ beside: "/x/Trip.srt" }, { words });
	assert.equal(with_.subtitles, "/x/Trip.srt");
	assert.match(with_.text, /\nIts subtitles are at \/x\/Trip\.srt\.\n/);
	assert.match((await told({}, { words: { why: "No subtitles: the timeline has no captions." } })).text, /\nNo subtitles: the timeline has no captions\.\n/);
});

test("a project that is deleted while its film is made leaves nothing", async (t) => {
	const { films, root } = await site(t, async (ask) => {
		await ask();
		rmSync(`${root}/p`, { recursive: true });
		const answer = await ask({ method: "PUT", body: "bytes" });
		await ask(post({ failed: (await answer.json()).why }));
	});
	await assert.rejects(films.make(ASKED), /The project was deleted while its film was made\./);
	assert.equal(existsSync(`${root}/p`), false);
});

test("the browser of a server that ended hard is ended by the next one, and nothing that is somebody else's", { timeout: 60000 }, async (t) => {
	const places = await tempRoot(t);
	const isAlive = (pid) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	const holds = async (is, what) => {
		for (const end = Date.now() + 10000; !is(); await new Promise((done) => setTimeout(done, 50))) if (Date.now() > end) assert.fail(`waited for ${what}`);
	};
	// It stays until it is ended, as a browser does, and is called with the same words.
	const stays = [process.execPath, "-e", "setInterval(() => {}, 1000)", "--"];
	const code = `import { openHidden } from ${JSON.stringify(new URL("../hidden.js", import.meta.url).href)};
		await openHidden(${JSON.stringify(stays)}, "http://127.0.0.1:9/", { places: ${JSON.stringify(places)} });
		console.log("open");
		setInterval(() => {}, 1000);`;
	const server = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"], cwd: fileURLToPath(new URL(".", import.meta.url)) });
	await new Promise((done) => server.stdout.once("data", done));
	const [left] = readdirSync(places);
	const { browser, server: by } = JSON.parse(readFileSync(`${places}/${left}/made-by.json`, "utf8"));
	t.after(() => isAlive(browser) && process.kill(browser));
	assert.equal(by, server.pid);
	// Its server goes on: it is not touched.
	assert.equal(await clearHidden({ places }), 0);
	assert.equal(isAlive(browser), true);
	const over = new Promise((done) => server.once("exit", done));
	server.kill("SIGKILL");
	await over;
	// One that says nothing of itself, one of this server, and one whose number is another program's by now.
	mkdirSync(`${places}/film-strange`);
	const now = await openHidden(stays, "http://127.0.0.1:9/", { places });
	t.after(() => now.end());
	mkdirSync(`${places}/film-old`);
	writeFileSync(`${places}/film-old/made-by.json`, JSON.stringify({ by: "export.video", server: server.pid, browser: process.pid }));
	// Windows ends it with its server, and only the folder is left.
	if (process.platform !== "win32") assert.equal(isAlive(browser), true);
	assert.equal(await clearHidden({ places }), 2);
	await holds(() => !isAlive(browser), "the browser to end");
	const there = readdirSync(places);
	assert.deepEqual([there.length, there.includes("film-strange"), there.includes(left)], [2, true, false]);
	await now.end();
	assert.deepEqual(readdirSync(places), ["film-strange"]);
});

test("an agent reads where the file is, what it is, and what is in it that is not on the timeline", async () => {
	const probe = async () => ({ duration: 4, width: 1080, height: 1920, fps: 30, audio: 1 });
	const look = async (items) => ({ image: { type: "image/png", data: "" }, shown: items, skipped: [] });
	const told = async (found, plan = PLAN) => (await shownFilm({ path: "/x/Trip.mp4", bytes: 3 << 20, found, notes: [] }, { plan, text: "" }, { probe, look })).answer;
	const fine = await told([]);
	assert.deepEqual([fine.file, fine.seconds, fine.problems, !!fine.image], ["/x/Trip.mp4", 4, 0, true]);
	assert.equal(fine.text, "The file is at /x/Trip.mp4. Tell the person where.\n1080 x 1920, 30 pictures a second, 4 s, 3 MB.\nLooked through from start to end: nothing in it is black, frozen or silent that is not so on the timeline.\nThe picture shows second 0, 0.8, 1.6, 2.4, 3.2, 3.85 of it.");
	const odd = await told([{ kind: "black", text: "At 0:01.0 it is black." }, { kind: "quiet", text: "From 0:02.0 to 0:03.5 nothing is heard." }]);
	assert.equal(odd.problems, 1);
	assert.match(odd.text, /In the finished file, and not so on the timeline:\nAt 0:01\.0 it is black\.\nSend export\.video again\..*\nSo on the timeline too\. Was it meant\?\nFrom 0:02\.0/);
	assert.equal((await told([], { ...PLAN, as: "wav" })).image, undefined);
});

test("export.video in a list of operations: how far it is, then the file, and it is begun once", { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	let begun = 0;
	let goOn = () => {};
	const waits = new Promise((done) => (goOn = done));
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const { films } = await site(t, async (ask) => {
		begun += 1;
		await ask();
		await ask(post({ part: 0.5 }));
		await waits;
		await ask({ method: "PUT", body: "bytes" });
		await ask(post({ done: { found: [], notes: [] } }));
	}, { root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, films, patience: 1500 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const first = await agents.tool("do", { ops: [{ do: "new", name: "Trip" }, { do: "place", text: "HELLO", duration: 2, id: "hook" }, { do: "export.video", size: 720 }] });
	assert.equal(first.ok, false);
	assert.match(first.text, /The file is still being made \(50 %, about \d+ s left\)\. Send only \{"do":"export\.video","size":720\} again to wait on: it is not begun twice\./);
	// What came before it is done.
	assert.match((await agents.tool("read")).text, /hook text 0-2 "HELLO"/);
	await agents.tool("do", { ops: [{ do: "text", clip: "hook", text: "BYE" }] });
	goOn();
	// A busy computer takes longer than one call waits: then it is sent again, as the answer says.
	let then;
	do then = await agents.tool("do", { ops: [{ do: "export.video", size: 720 }] });
	while (/still being made/.test(then.text));
	assert.equal(then.ok, true, then.text);
	assert.match(then.text, /The file is at .*\/trip\/exports\/Trip 720p\.mp4\. Tell the person where\.[^]*The timeline has changed since this file was begun/);
	assert.equal(begun, 1);
	// What can't be planned is refused before a browser opens.
	const wrong = await agents.tool("do", { ops: [{ do: "export.video", size: 5 }] });
	assert.equal(wrong.ok, false);
	assert.equal(begun, 1);
});

test("view with seconds shows the film as it is then, and a part of it as sharp as the whole", { timeout: 120000, skip: !REAL ? "needs the real module: set CORE_WASM" : hasFfmpeg ? false : "needs FFmpeg" }, async (t) => {
	const plans = [];
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	let notes = [];
	const { films } = await site(t, async (ask) => {
		const { plan } = await (await ask()).json();
		plans.push(plan);
		const png = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=red:s=${plan.width}x${plan.height}`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"]);
		await ask(post({ done: { pictures: plan.at.map(() => png.toString("base64")), notes } }));
	}, { root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, films });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const seen = await agents.tool("do", { ops: [{ do: "new", name: "Trip", shape: "tall" }, { do: "place", text: "HELLO", duration: 2, id: "hook" }, { do: "view", at: [0, 1.5] }] });
	assert.equal(seen.ok, true, seen.text);
	assert.match(seen.text, /3 view: ok\n1: 0 s, hook "HELLO"\n2: 1\.5 s, hook "HELLO"$/);
	assert.equal(seen.results[2].image.type, "image/png");
	assert.deepEqual(plans, [{ as: "shots", at: [0, 1.5], width: 394, height: 700 }]);
	// The same again is not drawn again, and after a change it is.
	await agents.tool("do", { ops: [{ do: "view", at: [0, 1.5] }] });
	assert.equal(plans.length, 1);
	notes = ["take.mp4: it can't be read"];
	const other = await agents.tool("do", { ops: [{ do: "text", clip: "hook", text: "BYE" }, { do: "view", at: 1, area: [0, 0, 0.5, 0.25], grid: true }] });
	assert.match(other.text, /1: 1 s, hook "BYE"\ntake\.mp4: it can't be read$/);
	assert.deepEqual(plans[1], { as: "shots", at: [1], width: 1080, height: 1920 });
	for (const [op, says] of [[{ at: [9] }, /There is nothing at 9 s: the timeline goes from 0 to 2\./], [{ at: 1, area: [0.5, 0, 1, 1] }, /"area" is the part to see/]]) {
		const wrong = await agents.tool("do", { ops: [{ do: "view", ...op }] });
		assert.equal(wrong.ok, false);
		assert.match(wrong.text, says);
	}
	assert.equal(plans.length, 2);
});
