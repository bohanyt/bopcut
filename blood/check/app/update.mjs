// The packed editor updates itself, as a person sees it, in a real browser. It runs already, from `first` of
// update-make.mjs:
//   PLAYWRIGHT=…/index.mjs node check/app/update.mjs http://127.0.0.1:4870 PROGRAM DATA RELEASES PICTURES
//   PROGRAM      its folder, with `app` and `versions`
//   DATA         the folder of its data
//   EXPORT       set where the page can draw: the update waits for a real export
//   CHROME_ARGS  what the browser is started with
// It ends with the third version running and the second one before it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openSite } from "./update-site.mjs";

const [, , at, program, data, releases, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
mkdirSync(pictures, { recursive: true });
const versions = join(program, "versions");
const root = join(data, "projects");
const idOf = (name) => JSON.parse(readFileSync(join(releases, name, "newest.json"), "utf8")).id;
const [second, third, broken] = ["second", "third", "broken"].map(idOf);
const current = () => JSON.parse(readFileSync(join(versions, "current.json"), "utf8"));
const first = current().now;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, what, limit = 60000) {
	for (const end = Date.now() + limit; ; await sleep(200)) {
		const got = await check();
		if (got) return got;
		if (Date.now() > end) throw Error(`waited too long for ${what}. ${JSON.stringify(await state().catch(String))} ${JSON.stringify(current())}`);
	}
}
const step = (what) => console.log(`ok    ${what}`);

const state = async () => (await fetch(`${at}/updates`, { signal: AbortSignal.timeout(2000) })).json();
const say = async (said) => (await fetch(`${at}/updates`, { method: "POST", headers: { origin: at }, body: JSON.stringify(said) })).json();
/** The version that answers, once it is the one that stays. */
const runs = (id) => until(async () => (await state().catch(() => null))?.id === id && current().now === id && current().good, `version ${id}`);

let calls = 0;
const call = (name, args) => JSON.stringify({ jsonrpc: "2.0", id: (calls += 1), method: "tools/call", params: { name, arguments: args } });
const AGENT = { "content-type": "application/json", accept: "application/json, text/event-stream" };
async function agent(name, args) {
	const said = await (await fetch(`${at}/agent/mcp`, { method: "POST", headers: AGENT, body: call(name, args) })).json();
	assert.ok(said.result && !said.result.isError, JSON.stringify(said));
	return said.result.content[0].text;
}
/** The same, but the last half of it is sent when `goOn()` is called. */
function slowAgent(name, args) {
	const body = Buffer.from(call(name, args));
	const request = http.request(`${at}/agent/mcp`, { method: "POST", headers: { ...AGENT, "content-length": body.length } });
	const answered = new Promise((done, fail) => request.on("response", (response) => (response.resume(), response.on("end", () => done(response.statusCode)))).on("error", fail));
	request.write(body.subarray(0, 20));
	return { goOn: () => (request.end(body.subarray(20)), answered) };
}

/** Every file of the projects `ids` with its sum. A lock is written by who opens one. */
const sums = (...ids) =>
	Object.fromEntries(
		ids.flatMap((id) =>
			readdirSync(join(root, id), { recursive: true, withFileTypes: true })
				.filter((one) => one.isFile() && !one.name.startsWith("lock-"))
				.map((one) => join(one.parentPath, one.name))
				.map((path) => [path.slice(root.length), createHash("sha256").update(readFileSync(path)).digest("hex")]),
		),
	);
const make = async (name) => /project=([\w-]+)/.exec(await agent("do", { ops: [{ do: "new", name }] }))[1];

const site = await openSite(releases);
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean) });
const context = await chrome.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
// The file is asked for in a window of the system otherwise.
await context.addInitScript(() => delete window.showSaveFilePicker);
const page = await context.newPage();
const home = await context.newPage();
const wrong = [];
const heard = [];
for (const [name, one] of [["editor", page], ["list", home]]) {
	one.on("pageerror", (error) => wrong.push(`${name}: ${error}`));
	one.on("console", (line) => heard.push(`${name} ${line.type()}: ${line.text()}`.slice(0, 400)));
}
const text = () => page.evaluate(() => window.editor.projectText());
const ready = (what) => page.waitForFunction((what) => !window.isLeaving && window.editor?.seat?.()?.online && window.editor.projectText().includes(what), what, { timeout: 60000 });
/** From here on `ready` means the page that comes after this one, which has the same texts. */
const leaving = () => page.evaluate(() => void (window.isLeaving = true));
/** For who looks at the check afterwards: without one it goes on. */
async function picture(name, one = home) {
	await one.bringToFront();
	await one.screenshot({ path: `${pictures}/update-${name}.png`, timeout: 10000 }).catch((error) => console.log(`no picture "${name}": ${error.message.split("\n")[0]}`));
}
/** The list as it is once its person looks at it again: of the version `id`, with the button for the newer one. */
async function lookAtList(id) {
	await home.bringToFront();
	// It may be loading itself again just now.
	await home.evaluate(() => window.dispatchEvent(new Event("focus"))).catch(() => {});
	await home.waitForFunction((number) => document.getElementById("edition")?.textContent.includes(`Version ${number}`) && !document.getElementById("newer").hidden && !document.getElementById("line").textContent.startsWith("Updating"), id.split("-")[0]);
}

try {
	// What there is before: two projects nobody touches from here on, and one that is open.
	const quiet = [await make("Holiday"), await make("Garden")];
	for (const project of quiet) await agent("do", { project, ops: [{ do: "text.title", text: `Title of ${project}`, start: 0, duration: 3 }] });
	const film = await make("Film");
	await agent("do", { project: film, ops: [{ do: "text.title", text: "The first title", start: 0, duration: 60, id: "title" }] });
	await until(() => [...quiet, film].every((id) => readFileSync(join(root, id, "project.json"), "utf8").includes("itle")), "the projects on the disk");
	// Everybody lets go of them after a while.
	const untouched = sums(...quiet);
	await page.goto(`${at}/web/?shared=${film}`);
	await ready("The first title");

	assert.equal(await page.locator('#head [data-key="update"]').count(), 0, "there is nothing to update to");
	await home.goto(`${at}/?tab=setup`);
	await home.waitForSelector("#edition:not([hidden])");
	assert.match(await home.textContent("#edition"), new RegExp(`Version ${first.split("-")[0]}`));
	assert.equal(await home.locator("#newer").isVisible(), false);
	// What the person sets up once: a browser with logins is picked, kept, and let go of again.
	const logins = home.locator("#login-browser");
	await logins.selectOption("firefox");
	await home.locator(".card .row", { hasText: "Logins for videos" }).getByText("Firefox").waitFor();
	await logins.selectOption("");
	await home.locator(".card .row", { hasText: "Logins for videos" }).getByText("No browser").waitFor();
	assert.equal(await home.locator("#words-key").count(), 1, "the field for a key");
	await picture("nothing");
	const edition = (words) => home.waitForFunction((words) => new RegExp(words).test(document.querySelector("#edition [role=status]").textContent), words);
	await home.click('#edition button:text("Look now")');
	await edition("does not answer now");
	// A switch that can't be kept stands as it was.
	await home.route("**/updates", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 503, json: { ok: false } }) : route.continue()));
	await home.click("#looks");
	await edition("could not be kept");
	assert.equal(await home.isChecked("#looks"), true);
	await home.unroute("**/updates");
	// Another version answers and has no first page: the page waits where it is, until the one before is back.
	const here = await state();
	await home.route("**/updates", (route) => route.fulfill({ json: { ...here, run: "another", id: "900009-000000000000" } }));
	await home.route((url) => url.pathname === "/", (route) => route.fulfill({ status: 503, body: "" }));
	await home.evaluate(() => ((window.stays = true), window.dispatchEvent(new Event("focus"))));
	await home.waitForFunction(() => document.getElementById("line").textContent.startsWith("Updating"));
	await sleep(1500);
	assert.equal(await home.evaluate(() => window.stays), true, "it did not go where nothing is");
	await home.unrouteAll();
	await home.waitForFunction(() => window.stays && !document.getElementById("line").textContent);
	// Who is asked by the browser whether the page may go, and stays, reads what to do.
	await home.route("**/updates", (route) => route.fulfill({ json: { ...here, run: "another", id: "900009-000000000000" } }));
	await home.evaluate(() => addEventListener("beforeunload", (window.asks = (event) => event.preventDefault())));
	const asked = new Promise((done) => home.once("dialog", (one) => one.dismiss().then(done)));
	await home.evaluate(() => window.dispatchEvent(new Event("focus")));
	await asked;
	await home.waitForFunction(() => document.getElementById("line").textContent.startsWith("The editor is another version now"));
	await home.unrouteAll();
	await home.evaluate(() => removeEventListener("beforeunload", window.asks));
	await home.goto("about:blank");
	await home.goto(`${at}/?tab=setup`);
	await home.waitForSelector("#edition:not([hidden])");
	step("what goes wrong is said, and a page does not go to a version without a first page");
	site.now = "second";
	await home.click('#edition button:text("Look now")');
	await home.waitForSelector("#newer:not([hidden])", { timeout: 120000 });
	assert.equal(current().now, first, "nothing changes by itself");
	await page.waitForSelector('#head [data-key="update"]');
	assert.equal(await page.textContent('#head [data-key="update"]'), "Update");
	step(`version ${second} came quietly, and both pages have a button`);

	// It waits, the box that says so is closed, and then it can't begin: the page says why.
	const there = await state();
	let isFull = false;
	await home.route("**/updates", (route) => route.fulfill({ json: { ...there, ...(isFull ? { why: "The disk is full." } : { taking: { id: second, waits: ["export"] } }) } }));
	await home.bringToFront();
	await home.click("#newer");
	await home.click("dialog#update .yes");
	await home.waitForFunction(() => /an export/.test(document.querySelector("dialog#update .line")?.textContent));
	await home.keyboard.press("Escape");
	isFull = true;
	await home.waitForFunction(() => document.getElementById("line").textContent === "The disk is full.");
	await home.unrouteAll();
	await page.bringToFront();
	step("a change that can't begin after all says why");

	// A place in the film, and a step that the server does not get to hear.
	await page.evaluate(() => window.editor.send({ kind: "go", scene: window.editor.where().scene, at: 240000 }));
	let isHeld = true;
	await page.route("**/steps/*/steps*", (route) => (isHeld && route.request().method() === "POST" ? new Promise(() => {}) : route.continue()));
	const sent = await page.evaluate(() => window.editor.seat().message("text.title", { scene: window.editor.where().scene, text: "Not heard yet", start: 1, duration: 2 }));
	assert.ok(sent.ok, JSON.stringify(sent));
	const place = await page.evaluate(() => window.editor.where());
	assert.equal(place.playhead, 240000);
	assert.ok((await page.evaluate(() => window.editor.seat().host.pending.size)) > 0);
	await page.click('#head [data-key="update"]');
	await page.waitForSelector("#update[open]");
	assert.match(await page.textContent("#update"), /This is the second one\./);
	await picture("asks", page);

	// It waits: for an AI's list, and for an export where the page can draw.
	const slow = slowAgent("read", { project: quiet[0] });
	await page.click("#update .yes");
	await page.waitForFunction(() => /an AI's edit/.test(document.querySelector("#update .line")?.textContent));
	await picture("waits", page);
	assert.equal((await state()).id, first);
	await leaving();
	isHeld = false;
	assert.equal(await slow.goOn(), 200, "the list is answered whole");
	await runs(second);
	await ready("Not heard yet");
	assert.equal(new URL(page.url()).searchParams.get("shared"), film);
	assert.deepEqual(await page.evaluate(() => { const { scene, playhead } = window.editor.where(); return { scene, playhead }; }), { scene: place.scene, playhead: place.playhead });
	assert.match(await text(), /The first title/);
	step("it waited for a list of an AI, and the page came back at the same address, project and place, with the step nobody had heard");
	await page.evaluate(() => window.editor.seat().settled());
	await until(() => readFileSync(join(root, film, "project.json"), "utf8").includes("Not heard yet"), "the step at the server");
	await page.evaluate(() => window.editor.seat().undo());
	assert.doesNotMatch(await text(), /Not heard yet/, "what was done before it can be undone");
	await page.evaluate(() => window.editor.seat().redo());
	await page.evaluate(() => window.editor.seat().settled());
	assert.deepEqual(sums(...quiet), untouched);

	// Things in the folder of the versions that are not ours.
	mkdirSync(join(versions, "mine", "deep"), { recursive: true });
	writeFileSync(join(versions, "mine", "deep", "dear.txt"), "dear");
	const far = join(data, "..", "far away");
	mkdirSync(far, { recursive: true });
	writeFileSync(join(far, "made.json"), readFileSync(join(versions, first, "made.json")));
	symlinkSync(far, join(versions, "5-aaaaaaaaaaaa"), process.platform === "win32" ? "junction" : "dir");

	site.now = "third";
	await say({ look: true });
	assert.equal((await state()).waits.id, third);
	// A script that somebody writes and has not saved would be gone with the page: pressed in another one, it waits.
	await page.bringToFront();
	await page.click('#bar [data-key="script"]');
	await page.fill("#script textarea", "Nobody saved this yet.");
	// The page tells the server of it in a moment, and this press comes from outside the browser, sooner than any hand.
	await sleep(1000);
	assert.deepEqual((await say({ take: third })).taking.waits, ["typed"]);
	await sleep(1500);
	assert.equal((await state()).id, second);
	assert.equal(await page.inputValue("#script textarea"), "Nobody saved this yet.");
	assert.equal((await say({ cancel: true })).taking, null);
	await page.click("#script form .go");
	await page.waitForFunction(() => document.querySelector("#script ol")?.textContent.includes("Nobody saved this yet."));
	await page.click('#script [data-key="close"]');
	step("it waits for a script that is not saved yet");
	if (process.env.EXPORT) {
		await page.click('#head [data-key="export"]');
		await page.waitForFunction(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), null, { timeout: 60000 });
		await page.click("#export .go");
		await page.waitForFunction(() => document.querySelector("#export progress").value > 0, null, { timeout: 60000 });
	} else await page.evaluate(async () => void (window.letGo = (await import("/web/updates.js")).holdUpdate("export")));
	// The list has not heard yet that the editor is another one: pressed, it comes along, and has the next button.
	assert.match(await home.textContent("#edition"), new RegExp(`Version ${first.split("-")[0]}`));
	await home.bringToFront();
	await home.click("#newer");
	await home.click("dialog#update .yes");
	await lookAtList(second);
	await home.click("#newer");
	await home.click("dialog#update .yes");
	await home.waitForFunction(() => /an export/.test(document.querySelector("dialog#update .line")?.textContent));
	await picture("waits-export");
	// Not after all, and then again.
	await home.click("dialog#update .later");
	assert.equal((await state()).taking, null);
	assert.deepEqual((await say({ take: third })).taking.waits, ["export"]);
	await sleep(1500);
	assert.equal((await state()).id, second);
	await leaving();
	if (process.env.EXPORT) {
		assert.ok(await page.evaluate(() => document.querySelector("#export progress").value > 0), "the export goes on");
		await page.click("#export .go");
	} else await page.evaluate(() => window.letGo());
	await runs(third);
	await ready("Not heard yet");
	step(`it waited for an export${process.env.EXPORT ? "" : " (as the page tells of one)"}, and went on by itself: version ${third}`);

	// It has another name first, and goes file by file.
	await until(() => !readdirSync(versions).some((name) => name.endsWith(first)), "the oldest version to go", 40000);
	assert.deepEqual(readdirSync(versions).sort(), ["5-aaaaaaaaaaaa", "current.json", "mine", second, third].sort());
	assert.ok(existsSync(join(far, "made.json")) && existsSync(join(versions, "mine", "deep", "dear.txt")));
	assert.deepEqual(sums(...quiet), untouched);
	step("the oldest version went; what is not ours stayed, and so did what lies behind a link");

	// Its first step in the new format.
	await page.evaluate(() => window.editor.seat().message("text.title", { scene: window.editor.where().scene, text: "Only in the third", start: 3, duration: 2 }));
	await page.evaluate(() => window.editor.seat().settled());
	const kept = JSON.parse(readFileSync(join(root, film, "versions", "list.json"), "utf8"));
	assert.equal(kept.filter(({ kind }) => kind === "update").length, 1);

	// One that does not start: twice, and then it is not offered any more.
	site.now = "broken";
	await say({ look: true });
	for (const times of [1, 2]) {
		assert.equal((await state()).waits?.id, broken);
		const { run } = await state();
		await lookAtList(third);
		await home.click("#newer");
		await home.click("dialog#update .yes");
		await until(async () => { const now = await state().catch(() => null); return now && now.run !== run && now.id === third; }, "the one before to be back");
		await home.waitForFunction(() => /did not start/.test(document.getElementById("line").textContent));
		// The note in the project stays too, when that page is connected again.
		await page.waitForFunction(() => /did not start/.test(document.getElementById("note")?.textContent));
		await sleep(700);
		assert.match(await page.textContent("#note"), /did not start/);
		assert.equal(current().failed[broken], times);
	}
	await picture("back-by-itself");
	assert.equal((await state()).waits, null);
	await ready("Only in the third");
	step("a version that does not start gives way to the one before by itself, and is not offered a third time");

	// Back to the version before, with a project that has a newer format by now.
	assert.deepEqual((await state()).back, { id: second, newer: false });
	const isText = ([path]) => !/picture-/.test(path);
	await until(async () => (await (await fetch(`${at}/steps/${film}/save`, { method: "POST" })).text()).includes('"ok":true'), "the project on the disk");
	const newer = Object.fromEntries(Object.entries(sums(film)).filter(isText));
	await home.click('#edition button:text("Go back to the version before")');
	await home.waitForSelector("dialog#update[open]");
	await picture("goes-back");
	await home.click("dialog#update .yes");
	await runs(second);
	await home.waitForSelector("li .shut", { state: "attached" });
	await home.click("#tab-projects");
	await picture("newer-project");
	const theirs = sums(film);
	assert.deepEqual(Object.fromEntries(Object.entries(theirs).filter(isText)), newer);
	await page.waitForFunction(() => /newer version of the editor/.test(document.getElementById("note")?.textContent), null, { timeout: 60000 });
	await assert.rejects(agent("do", { project: film, ops: [{ do: "text.title", text: "No", start: 0, duration: 1 }] }), /newer version of the editor/);
	await home.click('li:has(.shut) button:text("Open what it had before")');
	await home.waitForFunction(() => window.editor?.seat?.()?.online && window.editor.projectText().includes("Not heard yet"), null, { timeout: 60000 });
	assert.doesNotMatch(await home.evaluate(() => window.editor.projectText()), /Only in the third/);
	assert.match(await home.title(), /Film \(before the update\)/);
	await picture("text-before");
	assert.deepEqual(sums(film), theirs);
	assert.deepEqual(sums(...quiet), untouched);
	const back = await state();
	assert.deepEqual([back.waits, back.back], [null, { id: third, newer: true }]);
	step("the version before opens the text from before beside the project of the newer one, which stays byte for byte");

	// And on again.
	await home.goto(`${at}/?tab=setup`);
	await home.click('#edition button:text("Use the newer version again")');
	await home.click("dialog#update .yes");
	await runs(third);
	await home.waitForSelector(`a[href*="shared=${film}"]`, { state: "attached" });
	// The page knows the project from before: it reads the list again.
	await home.waitForFunction(() => !document.querySelector("li .shut"), null, { timeout: 30000 });
	await page.goto(`${at}/web/?shared=${film}`);
	await ready("Only in the third");
	assert.deepEqual(sums(...quiet), untouched);
	step("the newer one opens it as it was, and the projects nobody touched are the same byte for byte");
	assert.deepEqual(wrong, []);

	site.now = "";
	console.log("PASS  updates");
} catch (error) {
	console.log(`The browser said:\n${[...heard.slice(-60), ...wrong].join("\n")}`);
	for (const [name, one] of [["editor", page], ["list", home]]) await picture(`last-${name}`, one).catch(() => {});
	throw error;
} finally {
	await chrome.close();
	await site.close();
}
