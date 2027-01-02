// What somebody who never saw the editor does in its window on their first evening, for newcomer.ps1, which installs it,
// opens and closes that window, and removes it again:
//   node check/app/newcomer.mjs PART PICTURES FILES [RELEASES]
//   PART         first: a project, a video dropped in, a link pasted, a line recorded, an export
//                leaves: an export goes on when it ends
//                typing: words are typed and nobody left the field when it ends
//                again: all of that is there
//                speaks: a line is being recorded when it ends
//                offered: that recording is offered again
//                update: a newer version comes, is taken, and the one before is taken back
//   FILES        a folder with film.mp4, and where exports go
//   PLAYWRIGHT   where playwright-core is
//   PORT         the debugging port of the window
//   PLACE        where the editor is installed, for the window an update brings
//   FFPROBE      the program that looks at a finished film
// It goes through the debugging port, so the window is the one the person has, with the page as it is. A step that fails
// does not stop the ones after it. It presses, types, drops and pastes; what the page knows is only read.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [, , part, pictures, files, releases] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const S = 120_000;
const WORDS = "Nobody left this field";
/** A small film that anybody may use, on a page of the open internet. */
const REAL = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
mkdirSync(pictures, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** What the parts tell each other. */
const notes = join(files, "evening.json");
const told = existsSync(notes) ? JSON.parse(readFileSync(notes, "utf8")) : {};
const tell = (more) => writeFileSync(notes, JSON.stringify(Object.assign(told, more)));

let browser;
for (const end = Date.now() + 30000; !browser; await sleep(300))
	browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.PORT}`).catch((error) => {
		if (Date.now() > end) throw error;
	});
const context = browser.contexts()[0];
const isOurs = (one) => /^http:\/\/127\.0\.0\.1:48\d\d\//.test(one.url());
let page;
for (const end = Date.now() + 30000; !page; await sleep(200)) {
	page = context.pages().find(isOurs);
	if (!page && Date.now() > end) throw Error(`the window shows ${context.pages().map((one) => one.url()).join(", ") || "nothing"}`);
}
page.setDefaultTimeout(20000);
const at = new URL(page.url()).origin;
const wrong = [];
page.on("pageerror", (error) => wrong.push(String(error)));
page.on("console", (line) => line.type() === "error" && wrong.push(line.text().slice(0, 300)));
// A finished film goes to the made-up folder of downloads. Windows' own window to save in is looked at by window.ps1.
const own = await browser.newBrowserCDPSession();
await own.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: resolve(files), eventsEnabled: true }).catch((error) => console.log(`        downloads stay where they are: ${error.message.split("\n")[0]}`));
const noDialog = () => void (window.showSaveFilePicker = window.bopcutWindow = undefined);

const key = (name) => page.keyboard.press(name);
const until = (condition, given = null, timeout = 20000) => page.waitForFunction(condition, given, { timeout });
const report = () => page.evaluate(() => window.editor.report());
// A page that hangs answers nothing at all.
const note = () => Promise.race([page.evaluate(() => document.querySelector("#note:not([hidden]), #line:not(:empty)")?.textContent ?? "").catch(() => ""), sleep(3000).then(() => "(no answer)")]);
const text = () => page.evaluate(() => window.editor.projectText());
const isOpen = () => until(() => window.editor?.seat?.()?.online && window.editor.report(), null, 60000);
const button = (name, inside = "body") => page.locator(inside).getByRole("button", { name, exact: true }).first();

let count = 0;
let failed = 0;
/** One thing the person wants. `does` ends when the page shows that it is done; what it answers is told. */
async function step(name, does, limit = 90000) {
	const label = `${part}-${String(++count).padStart(2, "0")}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
	const began = Date.now();
	let said = "";
	let why = "";
	let timer;
	try {
		said = (await Promise.race([does(), new Promise((_, fail) => (timer = setTimeout(() => fail(Error(`took more than ${limit / 1000} s`)), limit)))])) ?? "";
	} catch (error) {
		why = String(error?.message ?? error).split("\n")[0];
		failed++;
	}
	clearTimeout(timer);
	await page.screenshot({ path: join(pictures, `${label}.png`), timeout: 10000 }).catch((error) => console.log(`        no picture: ${error.message.split("\n")[0]}`));
	const news = await note();
	console.log(`${why ? "FAIL" : "ok  "}  ${name}  ${((Date.now() - began) / 1000).toFixed(1)} s${said ? `  (${said})` : ""}${why ? `  (${why})` : ""}${news ? `  the page says: "${news}"` : ""}`);
	if (why) for (let i = 0; i < 2; i++) await Promise.race([key("Escape").catch(() => {}), sleep(2000)]);
}

/** Lets a file of the computer go over the page, as from a folder. */
async function drop(path, [x, y]) {
	const session = await context.newCDPSession(page);
	const data = { items: [], files: [resolve(path)], dragOperationsMask: 1 };
	for (const type of ["dragEnter", "dragOver", "drop"]) {
		await session.send("Input.dispatchDragEvent", { type, x, y, data });
		await sleep(150);
	}
	await session.detach();
}
/** As somebody copies a link in another program. */
async function paste(link) {
	execFileSync("clip.exe", { input: link, windowsHide: true });
	await page.mouse.click(...(await page.evaluate(() => { const { x, bottom } = document.querySelector("#bar").getBoundingClientRect(); return [x + 400, Math.min(innerHeight - 20, bottom + 200)]; })));
	await key("Control+v");
}

/** Opens the window of the export and chooses a size. */
async function askExport(size) {
	await page.evaluate(noDialog);
	await page.locator('#head [data-key="export"]').click();
	await until(() => /^(About|Sekitar)/.test(document.querySelector("#export footer .line")?.textContent ?? ""), null, 60000);
	await page.locator('#export select[aria-label="Size"]').selectOption(size);
	await sleep(800);
}

/** From the list, when it is not open yet. */
async function openProject() {
	if (/shared=/.test(page.url())) return;
	await page.locator(`a[href*="${told.project}"]`).first().click();
	await isOpen();
}

const PARTS = {
	async first() {
		await step("the first page says what to do", async () => {
			await page.locator("#new").waitFor();
			return `${await page.title()}: ${(await page.locator("#none, #about").allTextContents()).join(" ").trim().slice(0, 120)}`;
		});
		await step("a new project", async () => {
			await page.locator("#new").click();
			await page.locator('[data-mode=""]').click({ timeout: 5000 }).catch(() => {});
			await isOpen();
			tell({ project: new URL(page.url()).searchParams.get("shared") });
			return told.project;
		});
		await step("a video is dropped onto the timeline", async () => {
			const place = await page.evaluate(() => {
				const { x, bottom } = document.querySelector("#bar").getBoundingClientRect();
				return [x + 300, Math.min(innerHeight - 30, bottom + 110)];
			});
			await drop(join(files, "film.mp4"), place);
			await until(() => window.editor.report().clips >= 1, null, 60000);
			// It is from a phone, and the film stands as it does.
			const { clips, width, height } = await report();
			if (width !== 720 || height !== 1280) throw Error(`the frame is ${width} x ${height}`);
			return `${clips} clips, ${width} x ${height}`;
		});
		await step("it plays", async () => {
			const before = (await report()).playhead;
			await key("Space");
			await until((before) => window.editor.report().playing && window.editor.report().playhead > before + 60000, before, 30000);
			await key("Space");
		});
		await step("a text is added, and its words are typed without a press on the field", async () => {
			const { clips } = await report();
			const add = page.locator("#bin .sample").first();
			for (const tab of await page.locator("#tabs button:visible").all()) {
				await tab.click();
				await sleep(400);
				if (await add.isVisible()) break;
			}
			await add.click();
			await until((clips) => window.editor.report().clips === clips + 1, clips);
			await sleep(300);
			await page.keyboard.type("Some of us saw it", { delay: 40 });
			await until(() => window.editor.projectText().includes("Some of us saw it"));
			if ((await report()).clips !== clips + 1) throw Error("the letters cut the film");
			await key("Escape");
			await page.locator("#tabs button:visible").first().click();
		});
		await step("a link to this computer is refused in plain words", async () => {
			const site = http.createServer((_, response) => createReadStream(join(files, "film.mp4")).pipe(response.writeHead(200, { "content-type": "video/mp4" })));
			await new Promise((done) => site.listen(0, "127.0.0.1", done));
			const { clips } = await report();
			try {
				await paste(`http://127.0.0.1:${site.address().port}/film.mp4`);
				await until(() => /internet|public|publik|can't|tidak bisa/i.test([...document.querySelectorAll("#note:not([hidden]), .coming, dialog[open]")].map((one) => one.textContent).join(" ")), null, 60000);
				if ((await report()).clips !== clips) throw Error("it came in");
				return (await page.evaluate(() => [...document.querySelectorAll("#note:not([hidden]), .coming, dialog[open]")].map((one) => one.textContent.trim()).join(" | "))).slice(0, 200);
			} finally {
				site.closeAllConnections();
				site.close();
				await key("Escape");
			}
		});
		await step("a link of the open internet is pasted", async () => {
			const { clips } = await report();
			await paste(REAL);
			await until((clips) => window.editor.report().clips > clips, clips, 120000);
			return `${(await report()).clips} clips`;
		}, 150000);
		await step("a video of an old camera is converted, and again out of the file on this computer", async () => {
			const kept = () => page.evaluate(async (project) => (await (await fetch(new URL(`../media/${project}`, location.href), { cache: "no-store" })).json()).files.find(({ name }) => name.startsWith("camera")), told.project);
			await drop(join(files, "camera.avi"), [180, 250]);
			const tile = page.locator('#bin .tile[aria-label^="camera"]');
			await tile.waitFor({ timeout: 60000 });
			const first = await kept();
			if (!first.original) throw Error("the editor does not know where it lies");
			await tile.click({ button: "right" });
			await page.getByText("Convert again", { exact: true }).click();
			for (const end = Date.now() + 40000; (await kept()).stamp === first.stamp; await sleep(300)) if (Date.now() > end) throw Error("it is the same file as before");
			// The link that was refused before keeps its line until somebody closes it.
			await until(() => !document.querySelector(".coming:not(.failed)"));
			return `${first.width} x ${first.height}, ${first.duration} s`;
		});
		await step("a line is recorded", async () => {
			await page.locator('#bar [data-key="script"]').click();
			const typed = page.locator("#script textarea");
			await page.locator("#script").waitFor();
			if (!(await typed.isVisible())) await page.locator("#script .edit").first().click();
			await typed.fill("This is my first line.");
			await page.locator("#script .go").click();
			await page.locator("#script .record").click();
			const phase = (name) => page.locator(`#voice-during[data-phase="${name}"]:not([hidden])`).waitFor({ timeout: 20000 });
			await phase("recording");
			await sleep(2500);
			await page.screenshot({ path: join(pictures, "first-recording.png") }).catch(() => {});
			await key("Enter");
			await phase("review");
			await key("Enter");
			await until(() => document.querySelector("#voice-during").hidden && /"voice\.takes"/.test(window.editor.projectText()), null, 20000);
			await page.locator('#bar [data-key="script"]').click();
			return `${(await report()).clips} clips`;
		});
		await page.evaluate(() => window.editor.seat().settled()).catch(() => {});
		tell({ clips: (await report()).clips });
		await step("an export, and its file", async () => {
			const seconds = (await report()).length / S;
			const before = new Set(readdirSync(files));
			await askExport("540");
			await page.locator("#export .go").click();
			let name;
			for (const end = Date.now() + 600000; !name; await sleep(500)) {
				name = readdirSync(files).find((one) => !before.has(one) && /\.(mp4|webm)$/.test(one));
				if (!name && Date.now() > end) throw Error(`no file came. The window says "${await page.evaluate(() => document.querySelector("#export footer .line")?.textContent)}"`);
			}
			for (let size = -1; size !== statSync(join(files, name)).size; await sleep(1000)) ({ size } = statSync(join(files, name)));
			const { format, streams } = JSON.parse(execFileSync(process.env.FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", join(files, name)], { encoding: "utf8", windowsHide: true }));
			const kinds = streams.map((one) => one.codec_type).sort().join();
			const said = `${name}: ${kinds}, ${Number(format.duration).toFixed(1)} s, ${(Number(format.size) / 1e6).toFixed(1)} MB`;
			if (kinds !== "audio,video") throw Error(said);
			if (seconds > 0 && Math.abs(Number(format.duration) - seconds) > 0.5) throw Error(`${said}, and the film has ${seconds.toFixed(1)} s`);
			return said;
		}, 640000);
		await key("Escape");
	},

	async leaves() {
		await step("an export goes on", async () => {
			if (!/shared=/.test(page.url())) {
				await page.locator(`a[href*="${told.project}"]`).first().click();
				await isOpen();
			}
			// A large one: it still goes on when somebody closes the window, or has answered the uninstaller.
			await askExport("1440");
			const again = page.locator("#export").getByRole("button", { name: "Export again", exact: true });
			if (await again.isVisible()) await again.click();
			await page.locator("#export .go").click();
			await until(() => document.querySelector("#export progress")?.value > 0, null, 60000);
			return page.evaluate(() => `${Math.round(document.querySelector("#export progress").value * 100)} %`);
		}, 150000);
	},

	async typing() {
		await step("words are typed, and nobody leaves the field", async () => {
			if (!/shared=/.test(page.url())) {
				await page.locator(`a[href*="${told.project}"]`).first().click();
				await isOpen();
			}
			// Some parts of the bin stand together behind one sign: looked through, as somebody new does.
			const add = button("Add text", "#bin");
			for (const tab of await page.locator("#tabs button:visible").all()) {
				await tab.click();
				await sleep(400);
				const place = page.locator("#bin-places button:visible").filter({ hasText: /^(Text|Teks)$/ }).first();
				if (await place.isVisible()) await place.click();
				await sleep(400);
				if (await add.isVisible()) break;
			}
			await add.click();
			const field = page.locator("#settings textarea").first();
			await field.waitFor();
			await field.click();
			await key("Control+a");
			await page.keyboard.type(WORDS);
			await until((words) => window.editor.projectText().includes(words), WORDS);
		});
	},

	async again() {
		await step("the project is in the list", async () => {
			await page.locator(`a[href*="${told.project}"]`).first().waitFor({ timeout: 30000 });
			return `${await page.locator("#list > li").count()} in the list`;
		});
		await step("it opens with all that was in it", async () => {
			await page.locator(`a[href*="${told.project}"]`).first().click();
			await isOpen();
			await until((clips) => window.editor.report().clips >= clips, told.clips ?? 1, 30000);
			return `${(await report()).clips} clips, and there were ${told.clips}`;
		});
		await step("also the words that were being typed", async () => {
			if (!(await text()).includes(WORDS)) throw Error("they are not there");
		});
	},

	async speaks() {
		await step("somebody speaks, and the program falls", async () => {
			await openProject();
			if (!(await page.locator("#script").isVisible())) await page.locator('#bar [data-key="script"]').click();
			await page.locator("#script .record").click();
			await page.locator('#voice-during[data-phase="recording"]:not([hidden])').waitFor({ timeout: 20000 });
			await sleep(5000);
			tell({ clips: (await report()).clips });
		});
	},

	async offered() {
		await step("what was said is offered again, and goes into the project", async () => {
			await openProject();
			const again = page.locator("#voice-during, #script").getByRole("button", { name: /^(Keep it|Try again)$/ }).first();
			await again.waitFor({ timeout: 30000 });
			await page.screenshot({ path: join(pictures, "offered-again.png") }).catch(() => {});
			const before = await text();
			await again.click();
			await until((before) => window.editor.projectText() !== before, before, 30000);
			return `${(await report()).clips} clips, and there were ${told.clips}`;
		});
		await page.evaluate(() => window.editor.seat().settled()).catch(() => {});
	},

	async update() {
		const { openSite } = await import("./update-site.mjs");
		const site = await openSite(releases);
		const idOf = (name) => JSON.parse(readFileSync(join(releases, name, "newest.json"), "utf8")).id;
		const state = async () => (await (await fetch(`${at}/updates`, { signal: AbortSignal.timeout(2000) })).json().catch(() => null));
		const runs = async (id) => {
			for (const end = Date.now() + 90000; (await state().catch(() => null))?.id !== id; await sleep(300)) if (Date.now() > end) throw Error(`version ${id} does not run`);
		};
		/** The window that lies beside the starter is the one this version brought. */
		const hasWindow = async (id) => {
			const [, sum] = JSON.parse(readFileSync(join(process.env.PLACE, "versions", id, "made.json"), "utf8")).files["window/bopcut.exe"];
			const now = () => createHash("sha256").update(readFileSync(join(process.env.PLACE, "bopcut.exe"))).digest("hex");
			for (const end = Date.now() + 60000; now() !== sum; await sleep(500)) if (Date.now() > end) throw Error("bopcut.exe is not that of this version");
			return `${sum.slice(0, 8)}; beside it ${readdirSync(process.env.PLACE).join(", ")}`;
		};
		const first = (await state())?.id;
		const second = idOf("second");
		try {
			await step("a newer version comes by itself, and there is one button", async () => {
				if (!/shared=/.test(page.url())) {
					await page.locator(`a[href*="${told.project}"]`).first().click();
					await isOpen();
				}
				site.now = "second";
				// It looks some minutes after a start. Nobody waits for that here.
				await page.evaluate(() => fetch("/updates", { method: "POST", body: JSON.stringify({ look: true }) }));
				await page.locator('#head [data-key="update"]').waitFor({ timeout: 120000 });
				return page.locator('#head [data-key="update"]').textContent();
			}, 150000);
			await step("what is new, in a line", async () => {
				await page.locator('#head [data-key="update"]').click();
				await page.locator("#update[open]").waitFor();
				return (await page.locator("#update").textContent()).slice(0, 200);
			});
			await step("the editor comes back with the same project", async () => {
				const address = page.url();
				await page.evaluate(() => void (window.isLeaving = true));
				await page.locator("#update .yes").click();
				await sleep(1500);
				await page.screenshot({ path: join(pictures, "update-meanwhile.png"), timeout: 5000 }).catch(() => {});
				await runs(second);
				await until(() => !window.isLeaving && window.editor?.seat?.()?.online, null, 90000);
				if (page.url() !== address) throw Error(`it is at ${page.url()}, and was at ${address}`);
				await until((clips) => window.editor.report().clips >= clips, told.clips ?? 1, 30000);
				return `version ${second}`;
			}, 200000);
			await step("its window is in its place, while the one before is open", () => hasWindow(second));
			await step("the version before is where one finds it, and comes back", async () => {
				await page.goto(`${at}/?tab=setup`);
				await page.locator('#edition button:text("Go back to the version before")').click();
				await page.locator("dialog#update[open]").waitFor();
				await page.screenshot({ path: join(pictures, "update-back.png") }).catch(() => {});
				await page.locator("dialog#update .yes").click();
				await runs(first);
				return `version ${first}`;
			}, 120000);
			await step("and its window too", () => hasWindow(first));
			await step("its projects are there", async () => {
				await page.goto(`${at}/`);
				await page.locator(`a[href*="${told.project}"]`).first().waitFor({ timeout: 30000 });
			});
		} finally {
			site.now = "";
			await site.close();
		}
	},
};

setTimeout(() => {
	console.log(`FAIL  ${part} took more than 15 minutes`);
	process.exit(1);
}, 900000).unref();
try {
	await PARTS[part]();
} finally {
	if (wrong.length) console.log(`        errors in the page:\n${[...new Set(wrong)].slice(0, 12).map((one) => `          ${one}`).join("\n")}`);
}
console.log(failed ? `${failed} of ${count} failed` : `PASS  ${part}`);
// The window stays: only this end of the line goes.
process.exit(failed ? 1 : 0);
