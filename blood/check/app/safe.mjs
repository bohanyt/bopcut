// Nobody loses a project: the packed editor as people get it, on Windows, and everything goes wrong that can.
//   PLAYWRIGHT=…/index.mjs node check/app/safe.mjs PART HOME WORK [RELEASES]
//   HOME      the folder bopcut-next of the package        WORK   an empty folder for what is made
//   kill      the program is ended hard, again and again, while somebody edits; and how long a step takes to be kept
//   broken    one file after the other of a project is damaged, as a power cut or a bad disk leaves it
//   stick     the same on a disk with exFAT, which knows no second names of a file
//   full      the disk is full: an edit, a file, a recording, an export
//   together  two tabs, a copy of a tab, the window and an AI edit one project at once
//   sleep     everything stands still for a while and the clock is ahead then, as after a laptop slept
//   cut       the browser is ended hard again and again while somebody records, in the editor itself
//   away      the folder can't be written to, the disk is pulled out, the browser forgets, the clock goes back
//   update    it is ended hard while it updates itself (HOME and RELEASES of update-make.mjs)
// A program that is ended is no power cut: Windows still writes what it holds in memory. So "kill" and "update" say nothing
// of files that are not waited for; what a power cut leaves is made by hand in "broken". Each part stands alone. It changes the clock and the disks of the computer: only for a machine that is thrown away.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { adds, ask, browser, Editor, failed, familyOf, fill, fillers, idOfBrowser, inPage, looksWhole, now, openProject, says, sceneOf, sendFile, sleep, textsOf, title, told, tone, until } from "./safe-kit.mjs";

const [, , part, home, work, releases] = process.argv;
mkdirSync(work, { recursive: true });
const PORT = { kill: 4871, broken: 4872, full: 4873, together: 4874, sleep: 4875, away: 4876, update: 4877, stick: 4878, cut: 4879 }[part];
const between = (from, to) => from + Math.random() * (to - from);
const middle = (all) => all.toSorted((a, b) => a - b)[all.length >> 1];
const named = (what, n) => Array.from({ length: n }, (_, i) => `${what} ${String(i + 1).padStart(3, "0")}`);
/** The clips of recorded voices, with how long each is in seconds. */
const voices = (project) => project.scenes.flatMap(({ tracks }) => tracks.audio.flatMap(({ elements }) => elements)).filter(({ params }) => params?.["voice.takes"]?.length).map(({ duration }) => duration / 120000);
const size = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/** Begins to record in a page. */
async function record(page) {
	await page.click('#bar [data-key="record"]');
	await page.waitForSelector("#voice-before", { state: "visible" });
	await page.selectOption("#voice-before select >> nth=-1", "0");
	await page.click("#voice-before .go-record");
	await page.waitForSelector("#voice-during", { state: "visible" });
}
const endRecord = (page) => page.evaluate(() => void import("/web/recording.js").then(({ recordKey }) => recordKey()));
const recorderOf = (page) => page.evaluate(() => import("/web/recording.js").then((one) => one.recordingNow()));
/** What the browser stored of the takes that are not in a project: how long each is, where time jumps in it, how loud its pieces are. */
const storedOf = (page) =>
	page.evaluate(async () => {
		const ask = (request) => new Promise((done, fail) => Object.assign(request, { onsuccess: () => done(request.result), onerror: () => fail(request.error) }));
		const store = await ask(indexedDB.open("bopcut-voice"));
		const pieces = await ask(store.transaction("pieces").objectStore("pieces").getAll());
		store.close();
		return Object.entries(Object.groupBy(pieces, ({ take }) => take)).map(([, all]) => {
			const jumps = all.flatMap(({ ms, frame }, i) => (i && Math.abs(ms - all[i - 1].ms) > 1000 ? [`${Math.round(ms - all[i - 1].ms)} ms and ${frame - all[i - 1].frame} frames before piece ${i}`] : []));
			const loud = all.map(({ samples }) => samples.reduce((most, one) => Math.max(most, Math.abs(one)), 0));
			return `${all.length} pieces, ${loud.filter((one) => one > 100).length} with a voice, ${loud.filter((one) => !one).length} of zeros; jumps: ${jumps.join(", ") || "none"}`;
		});
	});
/**
 * Opens the browser's microphone so many times, without anything of the editor. Answers what was heard of those that gave
 * nothing: in the first half second, two seconds later, and from another one that was opened after it.
 */
const plainMicrophones = (page, many) =>
	page.evaluate(async (many) => {
		const open = async () => {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false } });
			const context = new AudioContext();
			const meter = new AnalyserNode(context, { fftSize: 16384 });
			context.createMediaStreamSource(stream).connect(meter);
			const heard = new Float32Array(meter.fftSize);
			return {
				async loud(ms) {
					await new Promise((done) => setTimeout(done, ms));
					meter.getFloatTimeDomainData(heard);
					return Math.round(heard.reduce((most, one) => Math.max(most, Math.abs(one)), 0) * 1000) / 1000;
				},
				async close() {
					const [track] = stream.getTracks();
					const how = `${track.readyState}${track.muted ? ", muted" : ""}, ${context.state}`;
					track.stop();
					await context.close();
					return how;
				},
			};
		};
		const silent = [];
		for (let i = 0; i < many; i += 1) {
			const one = await open();
			if (await one.loud(450)) {
				await one.close();
				continue;
			}
			const later = await one.loud(2000);
			const how = await one.close();
			const next = await open();
			silent.push(`number ${i + 1} (${how}): ${later} later, ${await next.loud(450)} from the next one`);
			await next.close();
		}
		return silent;
	}, many);
const voiceSays = (page) => page.evaluate(() => [...document.querySelectorAll("#voice-before, #voice-during, #voice-after, #note")].filter((one) => one.checkVisibility()).map((one) => one.textContent).join(" | "));

/** Opens the export of a film for a file in the browser's own folder, and presses it. */
async function beginExport(page, name = "film.mp4") {
	await page.evaluate((name) => {
		window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
	}, name);
	await page.locator("#head").getByRole("button", { name: "Export", exact: true }).click();
	await page.selectOption('#export select[aria-label="Format"]', "mp4");
	await page.waitForFunction(() => /^About/.test(document.querySelector("#export footer .line").textContent) && !document.querySelector("#export .go").disabled);
	await page.click("#export .go");
	await page.waitForFunction(() => document.querySelector("#export progress")?.value > 0.02, null, { timeout: 90000 });
}
const exportLine = (page) => page.textContent("#export footer .line");
const exportEnds = (page) => page.waitForFunction(() => !/^(\d+%|Getting ready)/.test(document.querySelector("#export footer .line").textContent), null, { timeout: 120000 }).then(() => exportLine(page));
/** What became of the file: its bytes, and its seconds as a browser reads it. */
const exported = (page, name = "film.mp4") =>
	page.evaluate(async (name) => {
		const folder = await navigator.storage.getDirectory();
		const file = await folder.getFileHandle(name).then((one) => one.getFile()).catch(() => null);
		if (!file) return null;
		const video = document.createElement("video");
		const seconds = await new Promise((done) => {
			Object.assign(video, { onloadedmetadata: () => done(video.duration), onerror: () => done(-1), src: URL.createObjectURL(file) });
			setTimeout(done, 8000, -2);
		});
		return { bytes: file.size, seconds };
	}, name);

/** An AI asks for the film of a project, and again as long as it is told to wait. Answers what it is told in the end. */
async function exportByAgent(editor, project) {
	for (let tries = 0; ; tries += 1) {
		const said = await editor.agent("do", { project, ops: [{ do: "export.video" }] }).catch((error) => error.message);
		if (tries > 10 || !/it is not begun twice/.test(said)) return said;
	}
}

const PARTS = {
	async kill(editor) {
		const id = await editor.make("Film");
		const scene = sceneOf(await editor.project(id));
		const lost = [];
		const starts = [];
		let count = 0;
		const sure = [];
		await says("the program is ended hard 25 times (no power cut) while somebody edits: the file is whole each time", async () => {
			for (let round = 0; round < 25; round += 1) {
				const seat = await editor.seat(id, `killed-${round}`);
				const made = [];
				let isOn = true;
				const edits = (async () => {
					for (; isOn; await sleep(25)) {
						count += 1;
						const text = `Edit ${String(count).padStart(5, "0")}`;
						assert.ok(seat.message(...title(scene, text, count)).ok);
						made.push([text, now()]);
					}
				})();
				await sleep(between(150, 2600));
				const at = now();
				await editor.kill();
				isOn = false;
				await edits;
				seat.leave();
				looksWhole(editor.folder(id));
				starts.push(await editor.start());
				const there = new Set(textsOf(await editor.project(id)));
				for (const text of sure) assert.ok(there.has(text), `"${text}" of a round before is gone`);
				const before = made.filter(([, when]) => when <= at);
				const gone = before.filter(([text]) => !there.has(text));
				assert.ok(gone.every(([text]) => before.slice(-gone.length).some(([one]) => one === text)), "one in the middle is gone");
				lost.push(gone.length ? at - gone[0][1] : 0);
				sure.push(...made.map(([text]) => text).filter((text) => there.has(text)));
			}
			return `${sure.length} edits are there. Lost: at most ${Math.round(Math.max(...lost))} ms of work, in the middle ${Math.round(middle(lost))} ms. It starts in ${middle(starts)} ms`;
		});
		await says("no more than the last second is lost", () => assert.ok(Math.max(...lost) < 1000, `${Math.max(...lost)} ms`));
		await says("a page that stays open loses nothing while the editor is ended 6 times", async () => {
			const chrome = await browser(join(work, "browser"));
			try {
				const project = await editor.make("Page");
				const page = await openProject(chrome, editor, project);
				await page.evaluate(() => {
					let n = 0;
					window.made = [];
					window.editing = setInterval(() => {
						n += 1;
						const text = `Here ${String(n).padStart(4, "0")}`;
						if (window.editor.seat().message("text.title", { scene: window.editor.where().scene, text, start: n, duration: 0.9 }).ok) window.made.push(text);
					}, 120);
				});
				for (let round = 0; round < 6; round += 1) {
					await sleep(between(300, 1800));
					await editor.kill();
					looksWhole(editor.folder(project));
					await sleep(between(0, 800));
					await editor.start();
				}
				await sleep(1000);
				const made = await page.evaluate(() => (clearInterval(window.editing), window.made));
				await page.evaluate(() => window.editor.seat().settled());
				assert.deepEqual(textsOf(await editor.project(project)), made.toSorted());
				assert.equal((await editor.save(project)).ok, true);
				assert.deepEqual(textsOf(JSON.parse(readFileSync(join(editor.folder(project), "project.json"), "utf8"))), made.toSorted());
				return `${made.length} edits, and it says "${(await told(page)).saved}"`;
			} finally {
				await chrome.close();
			}
		});
		await says("how long a step takes to be kept, in a project of hundreds of clips", async () => {
			const project = await editor.make("Large");
			const scene = sceneOf(await editor.project(project));
			const seat = await editor.seat(project, "fast");
			for (const [i, text] of named("Clip", 400).entries()) assert.ok(seat.message(...title(scene, text, i)).ok);
			await seat.settled();
			const steps = [];
			const saves = [];
			for (let i = 0; i < 80; i += 1) {
				const from = now();
				seat.message(...title(scene, `More ${i}`, 400 + i));
				await seat.settled();
				steps.push(now() - from);
				if (i % 8) continue;
				const begun = now();
				assert.equal((await editor.save(project)).ok, true);
				saves.push(now() - begun);
			}
			seat.leave();
			const bytes = looksWhole(editor.folder(project));
			return `480 clips, ${size(bytes)}: a step ${middle(steps).toFixed(1)} ms (longest ${Math.max(...steps).toFixed(0)}), a save ${middle(saves).toFixed(1)} ms (longest ${Math.max(...saves).toFixed(0)})`;
		});
	},

	async broken(editor) {
		const id = await editor.make("Whole");
		const scene = sceneOf(await editor.project(id));
		const sent = await sendFile(editor, id, "tone.wav", tone(2), "&duration=2");
		assert.ok(sent.ok, JSON.stringify(sent));
		await editor.agent("do", { project: id, ops: [{ do: "place", media: sent.media, duration: 2, id: "tone" }] });
		// An AI's list: the project is kept as it was before it.
		await editor.agent("do", { project: id, ops: [{ do: "text.title", text: "Edit 01", start: 1, duration: 0.9 }] });
		const seat = await editor.seat(id, "somebody");
		for (let i = 2; i <= 6; i += 1) seat.message(...title(scene, `Edit 0${i}`, i));
		await seat.settled();
		assert.equal((await editor.save(id)).ok, true);
		for (let i = 7; i <= 9; i += 1) seat.message(...title(scene, `Edit 0${i}`, i));
		await seat.settled();
		assert.equal((await editor.save(id)).ok, true);
		// These are in the log of steps only.
		for (let i = 10; i <= 12; i += 1) seat.message(...title(scene, `Edit ${i}`, i));
		await seat.settled();
		await editor.kill();
		seat.leave();
		const all = Array.from({ length: 12 }, (_, i) => `Edit ${String(i + 1).padStart(2, "0")}`);
		console.log(`its folder: ${readdirSync(editor.folder(id), { recursive: true }).join(", ")}`);
		const half = (name) => (folder) => truncateSync(join(folder, name), Math.floor(readFileSync(join(folder, name)).length / 2));
		const empty = (name) => (folder) => truncateSync(join(folder, name), 0);
		// What a power cut leaves of a file whose length was written and whose bytes were not.
		const zeros = (name) => (folder) => writeFileSync(join(folder, name), Buffer.alloc(readFileSync(join(folder, name)).length));
		const both = (...of) => (folder) => of.forEach((one) => one(folder));
		const CASES = {
			"nothing is wrong": [() => {}, 12],
			"half of project.json": [half("project.json"), 12],
			"project.json is zeros": [zeros("project.json"), 12],
			"project.json is empty": [empty("project.json"), 12],
			"project.json is gone": [(folder) => rmSync(join(folder, "project.json")), 12],
			"steps.log is zeros": [zeros("steps.log"), 9],
			"steps.log is empty": [empty("steps.log"), 9],
			"half of steps.log": [half("steps.log"), 9],
			"steps.log is gone": [(folder) => rmSync(join(folder, "steps.log")), 9],
			"project.json and steps.log are zeros": [both(zeros("project.json"), zeros("steps.log")), 9],
			"owner.json is zeros": [zeros("owner.json"), 12],
			"half of the bin": [half("kept/media.json"), 12],
			"the bin is zeros": [zeros("kept/media.json"), 12],
			"the bin is zeros, and its copy is from before the file came": [(folder) => { zeros("kept/media.json")(folder); writeFileSync(join(folder, "kept/media.json.copy"), '{"files":[]}'); utimesSync(join(folder, "kept/media.json.copy"), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000)); }, 12],
			"the bin is gone": [(folder) => rmSync(join(folder, "kept/media.json")), 12],
			"the list of versions is zeros": [zeros("versions/list.json"), 12],
			"the list of versions is gone": [(folder) => rmSync(join(folder, "versions/list.json")), 12],
		};
		const ids = Object.keys(CASES).map((name) => name.replace(/\W+/g, "-"));
		for (const [i, [harm]] of Object.values(CASES).entries()) {
			cpSync(editor.folder(id), editor.folder(ids[i]), { recursive: true });
			harm(editor.folder(ids[i]));
		}
		// The program's own small files too.
		for (const name of ["port", "updates.json"]) writeFileSync(join(editor.data, name), Buffer.alloc(8));
		await editor.start();
		for (const [i, [name, [, least]]] of Object.entries(CASES).entries()) {
			const one = ids[i];
			await says(name, async () => {
				const tells = [];
				const seat = await editor.seat(one, "looks", ({ kind, why }) => why && tells.push(`${kind}: ${why}`));
				const there = textsOf(await editor.project(one));
				const { files } = await (await fetch(`${editor.at}/media/${one}`)).json();
				const versions = await (await fetch(`${editor.at}/versions/${one}`)).json().catch(() => null);
				const kept = (versions?.versions ?? versions?.got?.versions ?? []).length;
				const said = `${there.length} of 12 edits, ${files.length} of 1 file, ${kept} earlier versions, told: ${tells.join(" / ") || "nothing"}`;
				assert.deepEqual(there, all.slice(0, there.length), said);
				assert.ok(there.length >= least, said);
				assert.ok(there.length === 12 || tells.length, `it is not told. ${said}`);
				assert.ok(files.length === 1 && !files[0].missing, said);
				assert.ok(readdirSync(join(editor.folder(one), "versions")).some((file) => /^v\d/.test(file)), said);
				// And work goes on.
				assert.ok(seat.message(...title(scene, "Edit 99", 99)).ok);
				await seat.settled();
				await editor.agent("do", { project: one, ops: [{ do: "text.title", text: "Edit 98", start: 98, duration: 0.9 }] });
				assert.equal((await editor.save(one)).ok, true);
				assert.equal(textsOf(JSON.parse(readFileSync(join(editor.folder(one), "project.json"), "utf8"))).length, there.length + 2);
				assert.ok(existsSync(join(editor.folder(one), "versions", "v1.json")), `the earlier version is gone. ${said}`);
				seat.leave();
				return said;
			});
		}
		await editor.kill();
		await says("a spare copy that can't get its name holds nothing up, and leaves nothing", async () => {
			const { now: version } = JSON.parse(readFileSync(join(editor.home, "versions", "current.json"), "utf8"));
			const { disk } = await import(pathToFileURL(join(editor.home, "versions", version, "blood/server/disk.js")).href);
			const [text, spare] = [join(editor.data, "text"), join(editor.data, "spare")];
			writeFileSync(text, "text");
			// Windows says the same of a folder there as of a file that a virus scanner reads.
			mkdirSync(join(spare, "in it"), { recursive: true });
			// One that waits for the name takes 1.6 s each time. A stick that is slow to write, by chance, is not slow three times.
			const took = [];
			for (let i = 0; i < 3; i++) {
				const from = now();
				await assert.rejects(disk.keepAs(text, spare));
				took.push(now() - from);
				assert.equal(existsSync(`${spare}.new`), false);
			}
			const all = `${took.map((one) => one.toFixed(0)).join(", ")} ms`;
			assert.ok(Math.min(...took) < 300, all);
			return all;
		});
		await says("the file that says which version starts is zeros", async () => {
			const at = join(editor.home, "versions", "current.json");
			writeFileSync(at, Buffer.alloc(readFileSync(at).length));
			await editor.start();
			return `it starts ${JSON.parse(readFileSync(at, "utf8")).now}`;
		});
	},

	async full(editor, disk) {
		const id = await editor.make("Full");
		const free = () => { const { bavail, bsize } = statfsSync(disk); return bavail * bsize; };
		const filler = join(disk, "filler");
		const room = () => fillers(disk).forEach((name) => rmSync(join(disk, name)));
		const chrome = await browser(join(work, "browser"), { mic: true });
		// So that a check can cut the connection to the server.
		await chrome.addInitScript(() => {
			window.sockets = [];
			window.WebSocket = class extends WebSocket {
				constructor(...all) {
					super(...all);
					window.sockets.push(this);
				}
			};
		});
		try {
			const page = await openProject(chrome, editor, id);
			for (const [i, text] of named("Before", 5).entries()) await adds(page, text, i);
			await page.evaluate(() => window.editor.seat().settled());
			assert.equal((await editor.save(id)).ok, true);
			const long = looksWhole(editor.folder(id));
			await says("an edit on a full disk: nothing is cut short, and the page says so", async () => {
				fill(filler, free(), 0);
				for (const [i, text] of named("Full", 30).entries()) await adds(page, text, 10 + i);
				await sleep(2500);
				const said = await told(page);
				assert.ok(looksWhole(editor.folder(id)) >= long, "project.json is shorter");
				assert.match(said.saved, /Not saved/, JSON.stringify(said));
				assert.match(said.stays, /disk is full/i, JSON.stringify(said));
				return `${free()} bytes free, "${said.saved}", "${said.stays}"`;
			});
			await says("the connection is lost and found while the disk is full: the page still says that it is full", async () => {
				await page.evaluate(() => window.sockets.forEach((one) => one.close()));
				await sleep(3000);
				await page.waitForFunction(() => window.editor.seat().online, null, { timeout: 20000 });
				await sleep(1000);
				const said = await told(page);
				assert.match(said.stays, /disk is full/i, JSON.stringify(said));
				assert.match(said.saved, /Not saved/, JSON.stringify(said));
			});
			await says("a start on a full disk", async () => {
				await editor.kill();
				await editor.start();
				await sleep(3000);
				assert.ok(looksWhole(editor.folder(id)) >= long, "project.json is shorter");
				const said = await told(page);
				assert.match(said.stays, /disk is full/i, JSON.stringify(said));
				return said.stays;
			});
			await says("with room again all of it is kept by itself", async () => {
				room();
				const from = now();
				await page.waitForFunction(() => document.querySelector(".saved").textContent === "Saved" && !document.getElementById("link"), null, { timeout: 20000 });
				const took = Math.round(now() - from);
				await page.evaluate(() => window.editor.seat().settled());
				assert.equal((await editor.save(id)).ok, true);
				assert.equal(textsOf(JSON.parse(readFileSync(join(editor.folder(id), "project.json"), "utf8"))).length, 35);
				return `after ${took} ms`;
			});
			await says("a file is brought to a nearly full disk", async () => {
				fill(filler, free(), 60e6);
				const sent = await sendFile(editor, id, "tone.wav", tone(4), "&duration=4");
				assert.equal(sent.ok, false);
				assert.match(sent.why, /disk/);
				const folder = join(editor.folder(id), "media");
				const left = existsSync(folder) ? readdirSync(folder) : [];
				assert.deepEqual(left, [], "something of it stays");
				return sent.why;
			});
			await says("a recording on a full disk waits, and comes into the project by itself", async () => {
				await record(page);
				await sleep(3000);
				await endRecord(page);
				await sleep(2500);
				const said = await voiceSays(page);
				assert.equal(await recorderOf(page), "recovery");
				assert.match(said, /disk/i, said);
				room();
				await until(async () => voices(await editor.project(id)).length === 1, "the take in the project", 20000);
				return `"${said}", then ${voices(await editor.project(id))[0].toFixed(1)} s of it`;
			});
			await says("an AI's export on a full disk", async () => {
				room();
				fill(filler, free(), 60e6);
				const said = await exportByAgent(editor, id);
				assert.match(said, /room on the disk|disk is full/i, said);
				const folder = join(editor.folder(id), "exports");
				assert.deepEqual(existsSync(folder) ? readdirSync(folder) : [], [], "something of it stays");
				room();
				return said.slice(0, 200);
			});
		} finally {
			console.log(chrome.heard.slice(-12).join("\n"));
			await chrome.close();
			room();
		}
		await says("an export of the page on a disk that fills up leaves no half file", async () => {
			const own = await browser(join(disk, "browser"));
			try {
				const page = await openProject(own, editor, id);
				await beginExport(page);
				fill(filler, free(), 0);
				const line = await exportEnds(page);
				const file = await exported(page);
				assert.ok(!/^Done/.test(line) || file?.seconds > 30, `"${line}", ${JSON.stringify(file)}`);
				if (!/^Done/.test(line)) assert.equal(file?.bytes ?? 0, 0, "a half film stays");
				assert.match(line, /^Done|disk|room/i, `"${line}"`);
				return `"${line}", ${JSON.stringify(file)}`;
			} finally {
				await own.close().catch(() => {});
				room();
			}
		});
	},

	async together(editor) {
		const id = await editor.make("Together");
		const chrome = await browser(join(work, "browser"));
		const windowed = { port: 9334, process: null };
		try {
			const one = await openProject(chrome, editor, id);
			const two = await openProject(chrome, editor, id);
			// A tab that was duplicated has all that the first one remembers.
			const remembered = await one.evaluate(() => JSON.stringify(sessionStorage));
			const copy = await chrome.newPage();
			await copy.addInitScript((all) => { if (!window.name) for (const [key, value] of Object.entries(JSON.parse(all))) sessionStorage.setItem(key, value); window.name = "copied"; }, remembered);
			await copy.goto(one.url());
			await copy.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 60000 });
			const pages = { One: one, Two: two, Copy: copy };
			if (existsSync(join(editor.home, "bopcut.exe"))) {
				const env = { ...process.env, BOPCUT_NEXT_DATA: editor.data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${windowed.port}` };
				windowed.process = spawn(join(editor.home, "bopcut.exe"), [], { env, stdio: "ignore" });
				const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
				windowed.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${windowed.port}`, { timeout: 3000 }), "the window", 40000);
				const page = await until(() => windowed.browser.contexts().flatMap((context) => context.pages()).find((page) => page.url().startsWith(editor.at)), "the page of the window");
				await page.goto(one.url());
				await page.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 60000 });
				pages.Window = page;
			}
			await says(`${Object.keys(pages).join(", ")} and an AI edit at once: nobody's edit is swallowed`, async () => {
				const names = await Promise.all(Object.values(pages).map((page) => page.evaluate(() => window.editor.seat().writer)));
				const edits = 20;
				// What each page tells of a step that did not stay.
				for (const page of Object.values(pages)) await page.evaluate(() => { const seat = window.editor.seat(); const tell = seat.onTell; window.back = []; seat.onTell = (told) => { if (["refused", "setAside", "dropped"].includes(told.kind)) window.back.push(told.why); tell(told); }; });
				await Promise.all([
					...Object.entries(pages).map(async ([name, page], at) => {
						for (const [i, text] of named(name, edits).entries()) {
							await adds(page, text, 100 * at + i);
							await sleep(between(0, 60));
						}
					}),
					(async () => {
						// It is told when somebody was first, and sends the same again.
						for (const [i, text] of named("AI", 8).entries())
							for (let tries = 0; ; tries += 1)
								try {
									await editor.agent("do", { project: id, ops: [{ do: "text.title", text, start: 500 + i, duration: 0.9 }] });
									break;
								} catch (error) {
									if (tries > 20 || !/send it again/.test(error.message)) throw error;
								}
					})(),
				]);
				await Promise.all(Object.values(pages).map((page) => page.evaluate(() => Promise.race([window.editor.seat().settled(), new Promise((done) => setTimeout(done, 8000))]))));
				await sleep(500);
				const want = [...Object.keys(pages).flatMap((name) => named(name, edits)), ...named("AI", 8)].sort();
				const there = textsOf(await editor.project(id));
				const gone = want.filter((text) => !there.includes(text));
				const back = Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([name, page]) => [name, await page.evaluate(() => window.back)])));
				const line = `${there.length} of ${want.length} edits; the writers are ${names.join(", ")}; taken back and told: ${Object.entries(back).map(([name, all]) => `${name} ${all.length}`).join(", ")}`;
				for (const name of Object.keys(pages)) assert.equal(gone.filter((text) => text.startsWith(name)).length, back[name].length, `${name} lost some in silence. ${line}; gone: ${gone.join(", ")}`);
				assert.deepEqual(gone, [], line);
				for (const [name, page] of Object.entries(pages)) assert.deepEqual(await inPage(page), there, `${name} shows something else. ${line}`);
				return line;
			});
			await says("one of two deletes what the other changes: it is told, or both hold", async () => {
				const scene = await one.evaluate(() => window.editor.where().scene);
				const clip = await one.evaluate(() => JSON.parse(window.editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).find(({ params }) => params.content?.startsWith("One ")).id);
				await Promise.all([
					one.evaluate(([scene, clip]) => window.editor.seat().run("Delete", [{ do: "removeClip", scene, id: clip }]), [scene, clip]),
					two.evaluate(([scene, clip]) => window.editor.seat().run("Rename", [{ do: "setClip", scene, id: clip, set: "name", to: "Another name" }]), [scene, clip]),
				]).catch(() => {});
				await sleep(1500);
				assert.deepEqual(await inPage(one), await inPage(two));
				return `in both the same; told: "${(await told(two)).note}"`;
			});
			await says("a tab that is loaded again keeps its name and its undo", async () => {
				const before = await one.evaluate(() => window.editor.seat().writer);
				await one.reload();
				await one.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 60000 });
				assert.equal(await one.evaluate(() => window.editor.seat().writer), before);
				const many = (await inPage(one)).length;
				assert.ok(await one.evaluate(() => window.editor.seat().undo().ok));
				await one.evaluate(() => window.editor.seat().settled());
				assert.notEqual((await inPage(one)).length, many);
			});
		} finally {
			await windowed.browser?.close().catch(() => {});
			if (windowed.process) for (const id of familyOf(windowed.process.pid)) try { process.kill(id, "SIGKILL"); } catch {}
			await chrome.close();
		}
	},

	async sleep(editor) {
		const folder = join(work, "browser");
		const chrome = await browser(folder, { mic: true });
		const everybody = () => [...new Set([...familyOf(editor.process), ...idOfBrowser(folder)])];
		try {
			const id = await editor.make("Sleep");
			const page = await openProject(chrome, editor, id);
			for (let i = 0; i < 20; i += 1) await adds(page, `Text ${i}`, i);
			await page.evaluate(() => window.editor.seat().settled());
			await says("asleep while it is saved", async () => {
				// A fast computer makes more of them: close together, so that the film they are exported in below stays short.
				await page.evaluate(() => {
					let n = 0;
					window.editing = setInterval(() => window.editor.seat().message("text.title", { scene: window.editor.where().scene, text: `Night ${(n += 1)}`, start: 20 + n / 5, duration: 0.16 }), 60);
				});
				await sleep(700);
				const still = ask("-Freeze", everybody().join(","), "-Seconds 4 -Ahead 600");
				await sleep(700);
				const made = await page.evaluate(() => (clearInterval(window.editing), window.editor.seat().settled().then(() => window.editor.projectText())));
				assert.deepEqual(textsOf(await editor.project(id)), textsOf(JSON.parse(made)));
				ask("-Ahead -600");
				return `${still}, ${textsOf(JSON.parse(made)).length} texts`;
			});
			// Once is luck: what hangs after a sleep hangs only sometimes. ROUNDS of the workflow looks more often.
			const rounds = Number(process.env.ROUNDS) || 4;
			for (let begin = 0; begin < rounds; begin += 4) await says(`asleep during a recording${rounds > 4 ? `, from round ${begin + 1}` : ""}: what was said until then is kept, and no hour of silence`, async () => {
				const all = [];
				for (let round = begin; round < Math.min(rounds, begin + 4); round += 1) {
					const other = await editor.make(`Sleep ${round}`);
					const page = await openProject(chrome, editor, other);
					await record(page);
					await sleep(2500);
					ask("-Freeze", everybody().join(","), "-Seconds 5 -Ahead 600");
					await sleep(3000);
					const said = await voiceSays(page);
					ask("-Ahead -600");
					await until(async () => voices(await editor.project(other)).length === 1, "the take").catch(async (error) => {
						throw Error(`${error.message}, round ${round + 1}. The recorder: ${await recorderOf(page)}, "${await voiceSays(page)}", ${JSON.stringify(await told(page))}. Stored: ${(await storedOf(page)).join("; ")}`);
					});
					const [long] = voices(await editor.project(other));
					assert.match(said, /computer slept/, said);
					assert.ok(long > 2 && long < 20, `it is ${long} s long`);
					all.push(long.toFixed(1));
					await page.close();
				}
				return `${all.join(", ")} s`;
			});
			// Whether it is the made-up microphone of this check that gives nothing now and then.
			for (let some = 0; rounds > 4 && some < 4; some += 1) await says(`the browser's own microphone, opened 100 times (${some + 1})`, async () => {
				const plain = await chrome.newPage();
				await plain.goto(`${editor.at}/alive`);
				// A page that nobody touched makes no sound, and hears none.
				await plain.mouse.click(5, 5);
				const silent = await plainMicrophones(plain, 100);
				await plain.close();
				return `${silent.length} gave nothing. ${silent.join("; ")}`;
			});
			await says("the clock goes back during a recording", async () => {
				const other = await editor.make("Clock");
				const page = await openProject(chrome, editor, other);
				await record(page);
				await sleep(2000);
				ask("-Ahead -3600");
				await sleep(2000);
				await endRecord(page);
				await until(async () => voices(await editor.project(other)).length === 1, "the take").finally(() => ask("-Ahead 3600"));
				const [long] = voices(await editor.project(other));
				assert.ok(long > 3 && long < 20, `it is ${long} s long`);
				await page.close();
				return `${long.toFixed(1)} s`;
			});
			await says("asleep during an export: it goes on, or says that it must begin again", async () => {
				const page = await openProject(chrome, editor, id);
				await beginExport(page);
				const at = await exportLine(page);
				ask("-Freeze", everybody().join(","), "-Seconds 15 -Ahead 600");
				const line = await exportEnds(page);
				ask("-Ahead -600");
				const file = await exported(page);
				if (/^Done/.test(line)) assert.ok(file.seconds > 19, JSON.stringify(file));
				else assert.equal(file?.bytes ?? 0, 0, `"${line}", and a half film stays`);
				await page.close();
				return `asleep at ${at}, then "${line.slice(0, 120)}", ${JSON.stringify(file)}`;
			});
			await says("asleep while an AI exports", async () => {
				const before = new Set(familyOf(editor.process));
				const made = exportByAgent(editor, id);
				await until(() => familyOf(editor.process).filter((one) => !before.has(one)).length > 3, "its browser");
				await sleep(5000);
				ask("-Freeze", familyOf(editor.process).join(","), "-Seconds 5 -Ahead 900");
				const said = await made;
				ask("-Ahead -900");
				assert.match(said, /The file is at/, said);
				return said.split("\n").filter((line) => /file is at| s, /.test(line)).join(" ");
			});
		} finally {
			console.log(chrome.heard.slice(-12).join("\n"));
			await chrome.close();
		}
	},

	async cut(editor) {
		const folder = join(work, "browser");
		for (const half of ["", ", and 5 times more"]) await says(`the browser is ended hard 5 times while somebody records: at most a tenth of a second is lost${half}`, async () => {
			const lost = [];
			const before = [];
			for (let round = 0; round < 5; round += 1) {
				const id = await editor.make(`Cut ${round}`);
				const first = await browser(folder, { mic: true });
				const page = await openProject(first, editor, id);
				await record(page);
				const all = idOfBrowser(folder);
				await sleep(between(300, 1300));
				const at = Date.now();
				for (const one of all) try { process.kill(one, "SIGKILL"); } catch {}
				await first.close().catch(() => {});
				await sleep(500);
				const second = await browser(folder, { mic: true });
				const again = await second.newPage();
				// What the pieces alone would give, before the page takes them.
				await again.goto(`${editor.at}/alive`);
				const { play, late, end } = await again.evaluate(async () => {
					const ask = (request) => new Promise((done, fail) => Object.assign(request, { onsuccess: () => done(request.result), onerror: () => fail(request.error) }));
					const store = await ask(indexedDB.open("bopcut-voice"));
					const takes = await ask(store.transaction("takes").objectStore("takes").getAll());
					const pieces = await ask(store.transaction("pieces").objectStore("pieces").getAll());
					store.close();
					const last = pieces.at(-1);
					// The one from before may still be there: a browser that is shut right after it was kept forgets it the next time.
					const { play, late, rate } = takes.find(({ id }) => id === last.take);
					return { play, late, end: last.ms + (last.samples.length / rate) * 1000 };
				});
				const opened = await openProject(second, editor, id);
				await until(async () => (await recorderOf(opened)) === "recovery", "the take to be found");
				await opened.evaluate(() => import("/web/recording.js").then(({ tryAgain }) => tryAgain()));
				await until(async () => voices(await editor.project(id)).length === 1, "the take in the project");
				lost.push(at - play - late * 1000 - voices(await editor.project(id))[0] * 1000);
				before.push(at - end);
				await second.close();
			}
			const told = (all) => all.map((ms) => Math.round(ms)).sort((a, b) => a - b).join(" ");
			const line = `lost ${told(lost)} ms; the pieces alone would have lost ${told(before)} ms`;
			assert.ok(Math.max(...lost) <= 100, line);
			return line;
		});
	},

	async away(editor, disk) {
		const chrome = await browser(join(work, "browser"));
		try {
			const id = await editor.make("Away");
			const page = await openProject(chrome, editor, id);
			await adds(page, "At first", 0);
			await page.evaluate(() => window.editor.seat().settled());
			assert.equal((await editor.save(id)).ok, true);
			const folder = editor.folder(id);
			await says("the project's folder can't be written to", async () => {
				execFileSync("icacls", [folder, "/deny", "*S-1-1-0:(OI)(CI)(W,D,DC)"], { windowsHide: true, stdio: "ignore" });
				await adds(page, "Read only", 1);
				await sleep(2500);
				const said = await told(page);
				assert.match(said.stays, /can't be written to/, JSON.stringify(said));
				assert.match(said.saved, /Not saved/);
				return `"${said.stays}"`;
			});
			await says("and it is opened anew then", async () => {
				await editor.kill();
				await editor.start();
				const line = await (await fetch(`${editor.at}/steps/${id}`)).text().then((text) => text.split("\n", 1)[0]);
				assert.match(line, /can't be written to/, line.slice(0, 300));
				await sleep(3000);
				return `"${(await told(page)).stays}"`;
			});
			await says("with the right to write again it is kept by itself", async () => {
				execFileSync("icacls", [folder, "/remove:d", "*S-1-1-0"], { windowsHide: true, stdio: "ignore" });
				await page.waitForFunction(() => document.querySelector(".saved").textContent === "Saved" && !document.getElementById("link"), null, { timeout: 20000 });
				assert.deepEqual(textsOf(await editor.project(id)), ["At first", "Read only"]);
			});
			await says("the disk with the projects is pulled out, and put in again", async () => {
				ask("-Out", disk);
				await adds(page, "Without a disk", 2);
				await sleep(3000);
				const said = await told(page);
				ask("-In", disk);
				assert.match(said.saved, /Not saved/, JSON.stringify(said));
				assert.ok(said.stays && !/E[A-Z]{3,}|UNKNOWN/.test(said.stays), `no plain word: ${said.stays}`);
				await page.waitForFunction(() => document.querySelector(".saved").textContent === "Saved" && !document.getElementById("link"), null, { timeout: 30000 });
				assert.deepEqual(textsOf(await editor.project(id)), ["At first", "Read only", "Without a disk"]);
				return `"${said.stays}"`;
			});
			await says("the browser forgets everything while the project is open", async () => {
				const line = await chrome.newCDPSession(page);
				await line.send("Storage.clearDataForOrigin", { origin: editor.at, storageTypes: "all" });
				await adds(page, "After that", 3);
				await page.evaluate(() => window.editor.seat().settled());
				await page.reload();
				await page.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 60000 });
				assert.deepEqual(await inPage(page), ["After that", "At first", "Read only", "Without a disk"]);
			});
			await says("the clock goes back an hour while it is edited", async () => {
				await editor.agent("do", { project: id, ops: [{ do: "text.title", text: "AI before", start: 5, duration: 0.9 }] });
				ask("-Ahead -3600");
				try {
					await adds(page, "An hour ago", 4);
					await editor.agent("do", { project: id, label: "Another list", ops: [{ do: "text.title", text: "AI after", start: 6, duration: 0.9 }] });
					await page.evaluate(() => window.editor.seat().settled());
					assert.equal((await editor.save(id)).ok, true);
					await editor.kill();
					await editor.start();
					assert.equal(textsOf(await editor.project(id)).length, 7);
					const list = JSON.parse(readFileSync(join(folder, "versions", "list.json"), "utf8"));
					assert.deepEqual(list.map(({ at }) => at), list.map(({ at }) => at).toSorted().reverse(), "the order of the versions");
					await until(async () => (await told(page)).saved === "Saved", "the page");
					return `${list.length} earlier versions in their order`;
				} finally {
					ask("-Ahead 3600");
				}
			});
		} finally {
			console.log(chrome.heard.slice(-12).join("\n"));
			await chrome.close();
		}
	},

	async update(editor) {
		const { openSite } = await import("./update-site.mjs");
		const site = await openSite(releases);
		const state = async () => (await fetch(`${editor.at}/updates`, { signal: AbortSignal.timeout(2000) })).json();
		const say = async (said) => (await fetch(`${editor.at}/updates`, { method: "POST", headers: { origin: editor.at }, body: JSON.stringify(said) })).json();
		const chrome = await browser(join(work, "browser"), { mic: true });
		try {
			const id = await editor.make("Updated");
			const page = await openProject(chrome, editor, id);
			await adds(page, "Before", 0);
			await page.evaluate(() => window.editor.seat().settled());
			const { id: first } = await state();
			site.now = "second";
			const names = [];
			const versions = join(editor.home, "versions");
			await says("the program is ended hard 8 times (no power cut) while it fetches and unpacks a version: it starts each time, with the project", async () => {
				for (let round = 0; round < 8; round += 1) {
					void say({ look: true }).catch(() => {});
					// As soon as something of it is there, and a moment of chance later.
					await until(() => readdirSync(versions).some((name) => name.startsWith(".")) || readdirSync(versions).length > 2, "the fetching to begin");
					await sleep(between(0, 250));
					await editor.kill();
					names.push(readdirSync(versions).filter((name) => name.startsWith(".")).length);
					// One that came all the same goes, for the next round.
					for (const name of readdirSync(versions)) if (/^900002-/.test(name)) rmSync(join(versions, name), { recursive: true });
					await editor.start();
					assert.deepEqual(textsOf(await editor.project(id)), ["Before"]);
					assert.equal((await state()).id, first);
				}
				assert.ok(names.filter(Boolean).length > 2, `something was under way only ${names.filter(Boolean).length} times`);
				return `something was under way ${names.filter(Boolean).length} times`;
			});
			await says("a recording that is not in the project yet lives through the change", async () => {
				await page.waitForFunction(() => window.editor.seat().online);
				await record(page);
				await sleep(2500);
				await page.route("**/media/**", (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
				await endRecord(page);
				await until(async () => (await recorderOf(page)) === "recovery", "the take to wait");
				await until(async () => (await say({ look: true })).waits, "the version", 60000);
				const { waits } = await state();
				const was = editor.process;
				await say({ take: waits.id });
				await sleep(1000);
				const held = (await state()).taking?.waits;
				// The person goes on without waiting: the page is loaded anew, and the recording is there.
				await page.unroute("**/media/**");
				await page.reload().catch(() => {});
				editor.process = await until(async () => {
					const { process } = await (await fetch(`${editor.at}/alive`, { signal: AbortSignal.timeout(1500) })).json();
					return process !== was && (await state()).id === waits.id && process;
				}, "the new version", 60000);
				// The page may be loaded once more for the new version: the person presses "Keep it" where it offers the take.
				await until(async () => {
					if ((await page.evaluate(() => window.editor?.seat?.()?.online)) && (await recorderOf(page)) === "recovery") await page.evaluate(() => import("/web/recording.js").then(({ tryAgain }) => tryAgain()));
					return voices(await editor.project(id)).length === 1;
				}, "the take in the project", 40000);
				return `it waited for ${held}; then ${voices(await editor.project(id))[0].toFixed(1)} s are in the project`;
			});
			await says("the program is ended hard (no power cut) in the moment of the change: one of the two starts, with every edit", async () => {
				const { back } = await state();
				await adds(page, "After", 1);
				await page.evaluate(() => window.editor.seat().settled());
				for (let round = 0; round < 4; round += 1) {
					const to = (await state()).back?.id ?? back.id;
					await say({ take: to }).catch(() => {});
					await sleep(between(200, 1500));
					for (const one of familyOf(editor.child.pid).reverse()) try { process.kill(one, "SIGKILL"); } catch {}
					await until(() => editor.ended !== undefined, "the editor to be gone");
					await editor.start();
					assert.deepEqual(textsOf(await editor.project(id)), ["After", "Before"]);
				}
				return `${JSON.stringify(JSON.parse(readFileSync(join(editor.home, "versions", "current.json"), "utf8")))}`;
			});
		} finally {
			console.log(chrome.heard.slice(-12).join("\n"));
			await chrome.close();
			await site.close();
		}
	},
};

PARTS.stick = PARTS.broken;

const image = join(work, "disk.vhdx");
const needsDisk = ["full", "away", "stick"].includes(part);
if (needsDisk) ask("-Disk", image, "-Size 1500", part === "stick" ? "-Kind exfat" : "");
const editor = new Editor(home, needsDisk ? "S:\\data" : join(work, "data"), PORT);
try {
	console.log(`it starts in ${await editor.start()} ms`);
	await PARTS[part](editor, part === "full" ? "S:\\" : image);
} catch (error) {
	failed.push(part);
	console.log(`FAILED ${part} stopped: ${error.stack}`);
} finally {
	await editor.kill().catch(() => {});
	console.log(`the editor said:\n${editor.said.slice(-3000)}`);
	if (needsDisk) ask("-Out", image);
}
console.log(failed.length ? `\n${failed.length} FAILED:\n  ${failed.join("\n  ")}` : "\nPASS");
process.exit(failed.length ? 1 : 0);
