// The projects of the editor before this one on the first page, in the editor as it is started (app/app.js): a place of
// their own, one press that brings one here and opens it, a line on one that changed there since, and where its folder is.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "../../app/app.js";
import { Tools } from "../../app/tools.js";
import { everything, keepVersions, presentIn } from "../../server/tests/older-kit.mjs";
import { equal } from "../lib/checks.mjs";

const program = fileURLToPath(new URL("../../", import.meta.url));
export const seconds = 120;

export default async function (page, check) {
	if (!process.env.CORE_WASM) {
		await check("the editor starts", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "older-")).replaceAll("\\", "/");
	const [data, there, film] = [`${folder}/new`, `${folder}/their files`, process.env.FILM || `${folder}/film.mp4`];
	if (!process.env.FILM) execFileSync(process.env.BLOOD_FFMPEG ?? "ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=2", "-pix_fmt", "yuv420p", film]);
	const NAMES = ["Harbour walk", "Cat on the piano", "Birthday", "A very long name for a small film about a garden in the rain", "Old test"];
	const day = (n) => new Date(Date.UTC(2026, 2, 20 - n, 12));
	for (const [n, name] of NAMES.entries()) {
		const made = await presentIn(there, (project) => Object.assign(project.metadata, { name, duration: (70 + n * 31) * 120000 }), `film-${n}`);
		fs.copyFileSync(film, `${there}/projects/film-${n}/media/${made.file}.mp4`);
		fs.utimesSync(`${there}/projects/film-${n}/project.json`, day(n), day(n));
	}
	const before = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = there;
	// No question for a tool stands over the page.
	const tools = new Tools({ data, get: {}, say() {} });
	const core = process.env.CORE_WASM;
	const begin = () => start({ data, tools, port: 0, program, modules: { core, editor: path.join(program, "web/editor.wasm") }, packages: path.join(program, "web/node_modules") });
	let editor = await begin();
	let home = `${editor.at}/`;
	const rows = tab.locator("#older li button");
	const inEditor = () => page.until(() => window.editor?.seat?.()?.online, "the editor", 30000);
	const speak = (lang) => tab.evaluate((lang) => localStorage.setItem("editor.settings", JSON.stringify({ style: "", upper: 0, bin: 0, settings: 0, given: [], taken: [], lang })), lang);
	const fits = () => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

	try {
		await check("they stand in a place of their own, the newest first, and a press on its head folds it", async () => {
			const seen = await everything(there, true);
			await tab.goto(home);
			await speak("en");
			await tab.reload();
			await rows.first().waitFor();
			equal(await tab.locator("#older h2").textContent(), "Still in the older editor", "its head");
			equal((await rows.locator("b").allTextContents()).join("|"), NAMES.slice(0, 4).join("|"), "the first four");
			equal(await tab.locator("#list li").count(), 0, "projects in the list");
			equal(await fits(), true, "nothing is wider than the page");
			await page.look("there");
			await tab.getByRole("button", { name: "Show all (5)" }).click();
			equal(await rows.count(), 5, "all of them");
			await tab.locator("#older summary").click();
			equal(await rows.first().isVisible(), false, "folded");
			await tab.reload();
			await tab.locator("#older summary").waitFor();
			equal(await rows.first().isVisible(), false, "still folded");
			await tab.locator("#older summary").press("Enter");
			equal(JSON.stringify(await everything(there, true)) === JSON.stringify(seen), true, "their folder is as it was");
		});

		await check("one press brings one here with its video and opens it, and it is no longer among them", async () => {
			const seen = await everything(there, true);
			await rows.first().click();
			await tab.waitForURL(/shared=film-0/, { timeout: 20000 });
			await inEditor();
			await page.until(() => editor.report().clips > 0, "its clips", 15000);
			const files = await (await fetch(`${editor.at}/media/film-0`)).json();
			equal(files.files.map(({ name, missing }) => `${name} ${!!missing}`).join(), "My film_ part 1.mp4 false", "its files");
			equal(JSON.stringify(await everything(there, true)) === JSON.stringify(seen), true, "their folder is as it was");
			await tab.goto(home);
			await tab.locator('#list [data-id="film-0"]').waitFor();
			await rows.first().waitFor();
			equal(await rows.locator("b").first().textContent(), NAMES[1], "the next one is first");
		});

		const change = (name) => {
			const at = `${there}/projects/film-0/project.json`;
			fs.writeFileSync(`${at}.tmp`, fs.readFileSync(at, "utf8").replace(/"name":"Harbour[^"]*"/, `"name":"${name}"`));
			fs.renameSync(`${at}.tmp`, at);
		};
		const line = tab.locator('#list [data-id="film-0"] .changed');
		await check("one that changed there says so, and its press puts the newer one in its place", async () => {
			change("Harbour walk, longer");
			await tab.goto(home);
			await line.waitFor();
			equal((await line.locator("*").allTextContents()).join("|"), "Newer in the older editor|Update", "the line");
			await page.look("changed");
			await line.getByRole("button").click();
			await tab.locator("#list .name", { hasText: "Harbour walk, longer" }).waitFor();
			equal(await line.count(), 0, "the line");
			equal(await tab.locator("#list li").count(), 1, "projects");
		});

		await check("one that was edited here stays, and the button says that the newer one comes beside it", async () => {
			await fetch(`${editor.at}/projects/film-0`, { method: "POST", headers: { origin: editor.at }, body: JSON.stringify({ name: "Mine" }) });
			change("Harbour walk, the end");
			await speak("id");
			await tab.setViewportSize({ width: 390, height: 844 });
			await tab.goto(home);
			await line.waitFor();
			equal((await line.locator("*").allTextContents()).join("|"), "Ada yang lebih baru di editor lama|Tambah di sampingnya", "the line");
			equal(await tab.locator("#older h2").textContent(), "Masih di editor lama", "its head");
			equal(await fits(), true, "nothing is wider than the phone");
			await page.look("phone");
			await line.getByRole("button").click();
			await tab.locator('#list [data-id="film-0-again"]').waitFor();
			equal((await tab.locator("#list .name").allTextContents()).includes("Mine"), true, "the one that was edited");
			equal(await line.count(), 0, "the line");
		});

		await check("Setup names the folder and how many lie there", async () => {
			await tab.setViewportSize({ width: 1280, height: 720 });
			await speak("en");
			await tab.goto(`${home}?tab=setup`);
			const box = tab.locator("#cards .card", { hasText: "The older editor" });
			await box.waitFor();
			equal(await box.locator("b").first().textContent(), there, "where it is");
			equal(await box.locator("small").first().textContent(), "Projects: 5", "how many");
			await box.scrollIntoViewIfNeeded();
			await page.look("setup");
		});

		await check("Setup does not wait for a folder that answers late", async () => {
			let go;
			const late = new Promise((done) => (go = done));
			await tab.route("**/older", (route) => late.then(() => route.continue()));
			await tab.goto(`${home}?tab=setup`);
			await tab.locator("#cards .card", { hasText: "On this computer" }).waitFor();
			const box = tab.locator("#cards .card", { hasText: "The older editor" });
			equal(await box.count(), 0, "its card");
			go();
			await box.waitFor();
			await tab.unroute("**/older");
		});

		await check("a damaged one says so and what of it comes, and those that were archived there are one press away", async () => {
			const at = (n) => `${there}/projects/film-${n}`;
			await keepVersions(at(4), [{ name: NAMES[4], at: Date.UTC(2026, 1, 3, 12) }]);
			fs.writeFileSync(`${at(3)}/summary.json`, JSON.stringify({ summary: { metadata: { name: NAMES[3] } } }));
			for (const n of [3, 4]) {
				fs.truncateSync(`${at(n)}/project.json`, 3000);
				fs.utimesSync(`${at(n)}/project.json`, day(n), day(n));
			}
			fs.writeFileSync(`${there}/archived-projects.json`, JSON.stringify({ ids: ["film-2"] }));
			const seen = await everything(there, true);
			await tab.goto(home);
			const row = (name) => tab.locator("#older li", { hasText: name });
			await row(NAMES[4]).waitFor();
			equal(/^Damaged there\. Its version of .*3.* comes · /.test(await row(NAMES[4]).locator("small").textContent()), true, "the line of one with a version");
			equal(await row(NAMES[3]).locator("small").textContent(), "Damaged there, with no earlier version", "the line of one without");
			equal(await row(NAMES[3]).getByRole("button").count(), 0, "a press that could do nothing");
			equal(await row(NAMES[2]).count(), 0, "the archived one");
			await page.look("damaged");
			await tab.getByRole("button", { name: "Show archived (1)" }).press("Enter");
			equal(await row(NAMES[2]).getByRole("button").evaluate((one) => one === document.activeElement), true, "the archived one has the focus");
			await speak("id");
			await tab.setViewportSize({ width: 390, height: 844 });
			await tab.reload();
			await tab.getByRole("button", { name: "Lihat arsip (1)" }).waitFor();
			equal(await fits(), true, "nothing is wider than the phone");
			await page.look("damaged-phone");
			await row(NAMES[4]).getByRole("button").click();
			await tab.waitForURL(/shared=film-4/, { timeout: 20000 });
			await inEditor();
			await page.until(() => editor.report().clips > 0, "its clips", 15000);
			equal(JSON.stringify(await everything(there, true)) === JSON.stringify(seen), true, "their folder is as it was");
			await tab.setViewportSize({ width: 1280, height: 720 });
			await tab.goto(home);
			await speak("en");
		});

		// As when the other editor lies on another disk: its files are played where they are.
		const isApart = async (id) => {
			await editor.stop();
			const [bin, own] = [`${data}/projects/${id}/kept/media.json`, `${data}/projects/${id}/media`];
			const { files } = JSON.parse(fs.readFileSync(bin, "utf8"));
			fs.writeFileSync(bin, JSON.stringify({ files: files.map(({ copied: _, ...file }) => ({ ...file, path: `${there}/projects/${id}/media/${file.id}.mp4` })) }));
			fs.rmSync(own, { recursive: true });
			const kept = `${data}/projects/.older.json`;
			fs.writeFileSync(kept, JSON.stringify({ ...(fs.existsSync(kept) && JSON.parse(fs.readFileSync(kept, "utf8"))), used: [`${there}/projects/${id}/media`] }));
			editor = await begin();
			home = `${editor.at}/`;
			await tab.goto(home);
			await speak("en");
		};
		const apart = tab.locator('#list [data-id="film-1"] .changed');
		await check("a project that plays files from another disk says so, and copies them here with one press", async () => {
			await fetch(`${editor.at}/older`, { method: "POST", headers: { origin: editor.at }, body: JSON.stringify({ take: "film-1" }) });
			await isApart("film-1");
			const seen = await everything(there, true);
			await tab.goto(home);
			await apart.waitFor();
			equal(/^On another disk: [\d.]+ (KB|MB)\|Copy the files here$/.test((await apart.locator("*").allTextContents()).join("|")), true, "the line");
			equal(await tab.locator('#list [data-id="film-0"] .changed').count(), 0, "lines of the others");
			await page.look("apart");
			// How far it is, as of a large one.
			const far = { files: 9, bytes: 1000, done: 3, copied: 347 };
			await tab.route("**/elsewhere", (route) => (route.request().method() === "POST" ? route.fulfill({ json: { ok: true, files: 9, bytes: 1000, copying: far } }) : route.continue()));
			await tab.route("**/elsewhere?follow=*", () => {});
			await apart.getByRole("button").click();
			await apart.getByText("Copying… 34%").waitFor();
			equal(await apart.getByRole("button").textContent(), "Stop", "its button");
			await page.look("copying");
			await tab.unroute("**/elsewhere");
			await tab.unroute("**/elsewhere?follow=*");
			await tab.goto(home);
			await apart.getByRole("button").click();
			await tab.getByText(`${NAMES[1]}: all its files are here now.`).waitFor();
			equal(await apart.count(), 0, "the line");
			const { files } = JSON.parse(fs.readFileSync(`${data}/projects/film-1/kept/media.json`, "utf8"));
			equal(files.every(({ path, copied }) => copied && fs.existsSync(path) && !path.startsWith(there)), true, "they are here");
			equal(JSON.stringify(await everything(there, true)) === JSON.stringify(seen), true, "their folder is as it was");
		});

		await check("many projects that are copied leave the page its way to the editor", async () => {
			// The browser has six connections to an address. What is followed keeps one as long as it is copied, and with
			// all of them kept nothing else comes: no list, and no project that is opened.
			const ids = ["film-0", "film-0-again", "film-1", "film-4", "film-1-copy", "film-1-copy-2"];
			for (const id of ids.slice(4)) {
				const made = await (await fetch(`${editor.at}/projects/film-1`, { method: "POST", headers: { origin: editor.at }, body: '{"copy":true}' })).json();
				equal(made.id, id, "a project more");
			}
			const copying = new Set(ids);
			const held = new Map();
			let most = 0;
			const far = (id) => ({ files: 1, bytes: 1000, done: 0, copied: id === [...copying][0] ? 500 : 0, ...(id !== [...copying][0] && { waits: true }) });
			const [own] = editor.server.listeners("request");
			editor.server.removeAllListeners("request");
			editor.server.on("request", (request, response) => {
				const { pathname, searchParams } = new URL(request.url, "http://editor");
				if (pathname !== "/elsewhere") return own(request, response);
				const [follow, project] = ["follow", "project"].map((key) => searchParams.get(key));
				if (follow) {
					response.writeHead(200).write(`${JSON.stringify(far(follow))}\n`);
					held.set(follow, response);
					request.socket.once("close", () => held.delete(follow));
					most = Math.max(most, held.size);
					return;
				}
				const of = (id) => (copying.has(id) ? { files: 1, bytes: 1000, came: true, copying: far(id) } : { files: 0, bytes: 0 });
				response.end(JSON.stringify({ ok: true, ...(project ? of(project) : { projects: Object.fromEntries([...copying].reverse().map((id) => [id, of(id)])) }) }));
			});
			await tab.goto(home);
			const line = (id) => tab.locator(`#list [data-id="${id}"] .changed`);
			for (const id of ids) {
				await line(id).getByText("Copying… 50%").waitFor({ timeout: 5000 });
				await page.until((n) => document.querySelectorAll("#list .changed").length === n, "the lines", 5000, copying.size);
				equal(await tab.evaluate(() => fetch("projects?names=1", { signal: AbortSignal.timeout(3000) }).then(({ ok }) => ok, () => false)), true, "the page gets what it asks for");
				equal([...held.keys()].join(), id, "what is followed is what is copied");
				copying.delete(id);
				held.get(id).end(`${JSON.stringify({ ok: true, files: 0, bytes: 0 })}\n`);
				held.delete(id);
				await line(id).waitFor({ state: "detached", timeout: 5000 });
			}
			equal(most, 1, "connections that are kept");
			editor.server.removeAllListeners("request");
			editor.server.on("request", own);
		});

		await check("the files of an open project say it too, and its press copies them while the film stays", async () => {
			await isApart("film-1");
			await tab.goto(`${home}web/?shared=film-1`);
			await inEditor();
			await page.until(() => editor.report().clips > 0, "its clips", 15000);
			const button = '#bin [data-key="copy here"]';
			await tab.locator(button).waitFor({ state: "attached", timeout: 10000 });
			equal(await tab.locator(button).textContent(), "Copy the files here", "its button");
			await page.look("apart-bin");
			await tab.evaluate((button) => document.querySelector(button).click(), button);
			await tab.locator(button).waitFor({ state: "detached", timeout: 15000 });
			equal((await (await fetch(`${editor.at}/elsewhere?project=film-1`)).json()).files, 0, "files that lie there still");
			equal(await tab.evaluate(() => editor.report().clips > 0), true, "its clips");
		});
	} finally {
		if (before === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = before;
		await tab.goto("about:blank");
		await editor.stop();
		fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}
