// The recorder in Chrome, with the microphone Chrome makes up from a file: what is saved is what the file has, also when
// the page is loaded again in the middle, the server goes away, or the microphone is pulled out.
//   PLAYWRIGHT=<playwright-core's index.mjs> node blood/check/voice/page-run.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, finish, noise, within } from "../sound/lib.mjs";
import { wav } from "../../web/voice/track.js";

const RATE = 48000;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));

// ---- what the made-up microphone plays: ten seconds of low noise in words, which fits itself in one place only

const hiss = noise(1, 3);
const LENGTH = 10 * RATE;
let [smooth, soft] = [0, 0];
const spoken = Int16Array.from({ length: LENGTH }, (_, i) => {
	smooth += 0.08 * (hiss() - smooth);
	soft += 0.08 * (smooth - soft);
	return Math.round(32767 * 2 * soft * (0.55 + 0.45 * Math.sin((2 * Math.PI * 3 * i) / RATE)));
});
/** The same at the rate the browser records at: low enough that a line between two samples is right. */
const spokenAt = new Map();
function spokenIn(rate) {
	if (!spokenAt.has(rate))
		spokenAt.set(
			rate,
			Float64Array.from({ length: (LENGTH * rate) / RATE }, (_, i) => {
				const at = (i * RATE) / rate;
				const [low, share] = [Math.floor(at), at % 1];
				return spoken[low] * (1 - share) + spoken[(low + 1) % LENGTH] * share;
			}),
		);
	return spokenAt.get(rate);
}
const microphone = path.join(folder, "microphone.wav");
fs.writeFileSync(microphone, Buffer.from(await new Blob(wav([{ at: 0, samples: spoken }], RATE, 0, LENGTH)).arrayBuffer()));

// ---- the server: the pages, and a bin as /media has one

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const bins = new Map();
/** "": as it should; "cut": the connection ends in the middle; "deaf": the file is taken, but the answer never comes. */
let mood = "";
const server = http.createServer(async (request, response) => {
	const { pathname, searchParams } = new URL(request.url, "http://localhost");
	if (pathname.startsWith("/media/")) {
		const [project, one] = pathname.slice(7).split("/");
		const bin = bins.get(project) ?? [];
		bins.set(project, bin);
		const say = (value) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
		if (request.method === "GET" && !one) return mood === "cut" ? request.socket.destroy() : say({ ok: true, files: bin.map(({ id, name }) => ({ id, name })) });
		const there = bin.find(({ id }) => id === one);
		if (one && request.method === "GET") return there ? response.writeHead(200, { "content-type": "audio/wav" }).end(there.bytes) : response.writeHead(404).end();
		const parts = [];
		for await (const part of request) {
			parts.push(part);
			if (mood === "cut") return request.socket.destroy();
		}
		const file = { id: `v${bin.length + 1}`, name: searchParams.get("name"), duration: Number(searchParams.get("duration")), bytes: Buffer.concat(parts) };
		bin.push(file);
		return mood === "deaf" ? request.socket.destroy() : say({ ok: true, media: file.id, name: file.name });
	}
	const file = path.join(root, pathname);
	const known = TYPES[path.extname(file)];
	if (!known || !file.startsWith(root + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
	// As the editor sends its pages: only such a page shares memory with the thread of the microphone.
	response.writeHead(200, { "content-type": known, "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }).end(fs.readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${server.address().port}/check/voice/page.html`;

/** The samples of a file that was sent. */
const rateOf = ({ bytes }) => bytes.readUInt32LE(24);
const samplesIn = ({ bytes }) => new Int16Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length));

/** Where in the made-up sound a stretch of a take is, and how alike they are: 1 is the same but for its loudness. */
function placeIn(take, rate, from, count = 4800) {
	const all = spokenIn(rate);
	const piece = take.subarray(from, from + count);
	let best = { at: 0, alike: -1 };
	const alikeAt = (at, step) => {
		let [both, there, own] = [0, 0, 0];
		for (let i = 0; i < count; i += step) {
			const x = all[(at + i) % all.length];
			both += x * piece[i];
			there += x * x;
			own += piece[i] * piece[i];
		}
		return both / Math.sqrt(there * own);
	};
	for (let at = 0; at < all.length; at++) {
		const alike = alikeAt(at, 40);
		if (alike > best.alike) best = { at, alike };
	}
	return { at: best.at, alike: alikeAt(best.at, 1) };
}

const driver = process.env.PLAYWRIGHT;
const { chromium } = await import(driver ? pathToFileURL(driver).href : "playwright-core");
const ARGS = ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${microphone}`];
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ARGS });
const context = await chrome.newContext({ permissions: ["microphone"] });

async function open(project) {
	const page = await context.newPage();
	page.on("console", (message) => console.log(`page: ${message.text()}`));
	page.on("pageerror", (error) => check("the page has no fault", false, String(error)));
	await page.goto(`${address}?project=${project}`);
	await page.waitForFunction(() => window.check?.ready, null, { timeout: 10000 });
	const does = (what, value) => page.evaluate(([w, v]) => window.check.do(w, v), [what, value]);
	const until = (phase, ms = 10000) => page.waitForFunction((want) => window.check.state().phase === want, phase, { timeout: ms, polling: 20 }).then(() => page.evaluate(() => window.check.state()));
	return { page, does, until, wait: (ms) => page.waitForTimeout(ms) };
}
/** From the start to the first moment of the take. */
async function begin(one) {
	await one.does("open");
	await one.does("countIn", "0");
	await one.does("start");
	await one.until("recording");
}

const parts = {
	async "a take is what was said"() {
		const one = await open("whole");
		await one.does("open");
		await one.page.waitForFunction(() => window.check.state().told === "good", null, { timeout: 5000 });
		check("it hears the microphone, and knows its name", (await one.page.evaluate(() => window.check.state())).devices.length > 0);
		await begin(one);
		await one.wait(6000);
		await one.does("stop");
		check("a good take", (await one.until("review")).told === "", (await one.page.evaluate(() => window.check.state())).told);
		await one.does("keep");
		await one.until("idle");
		const [file] = bins.get("whole");
		const take = samplesIn(file);
		const rate = rateOf(file);
		console.log(`the browser records at ${rate}`);
		within("as long as it took", take.length / rate, 5.7, 6.8, " s");
		check("and its length was sent", Math.abs(file.duration - take.length / rate) < 1e-6);
		const places = [0.3, 1.5, 3, 4.5, take.length / rate - 0.4].map((s) => ({ s, ...placeIn(take, rate, Math.round(s * rate)) }));
		for (const { s, alike } of places) within(`at ${s.toFixed(1)} s it is the file`, alike, 0.98, 1.001);
		const around = spokenIn(rate).length;
		const late = ({ s, at }) => at - Math.round(s * rate) - places[0].at + Math.round(places[0].s * rate);
		const drift = places.map((one) => ((late(one) % around) + 1.5 * around) % around - around / 2);
		check("nothing is missing and nothing is twice", drift.every((x) => Math.abs(x) <= 2), drift.join(" "));
		await one.page.close();
	},
	async "the page is loaded again in the middle"() {
		const one = await open("again");
		await begin(one);
		await one.wait(3000);
		const second = await open("again");
		check("another page doesn't take a voice that is being recorded", (await second.page.evaluate(() => window.check.state())).phase === "idle");
		await second.page.close();
		const said = await one.page.evaluate(() => {
			const { seconds } = window.check.recorder;
			setTimeout(() => location.reload(), 0);
			return seconds;
		});
		await one.wait(500);
		await one.page.waitForFunction(() => window.check?.ready, null, { timeout: 10000 });
		const state = await one.until("recovery");
		check("it is found again", state.told === "before" && state.retry, JSON.stringify(state));
		await one.does("retry");
		await one.until("review");
		const take = samplesIn(bins.get("again")[0]);
		const rate = rateOf(bins.get("again")[0]);
		within("nothing that was said is lost", take.length / rate, said - 0.1, said + 1.2, " s");
		within("and it is what was said", placeIn(take, rate, take.length - 9600).alike, 0.98, 1.001);
		await one.page.reload();
		await one.page.waitForFunction(() => window.check?.ready, null, { timeout: 10000 });
		check("then it is forgotten", (await one.page.evaluate(() => window.check.state())).phase === "idle");
		await one.page.close();
	},
	async "the page is closed in the middle of a word"() {
		for (const [project, isBusy] of [["closed", false], ["closed-busy", true]]) {
			const one = await open(project);
			check("the page can share memory", await one.page.evaluate(() => crossOriginIsolated));
			await begin(one);
			await one.wait(600);
			await one.page.evaluate((isBusy) => {
				localStorage.removeItem("said");
				if (isBusy) window.check.deaf();
			}, isBusy);
			await one.wait(1400);
			const gone = one.page.waitForEvent("close");
			await one.page.close({ runBeforeUnload: true });
			await gone;
			const again = await open(project);
			const said = Number(await again.page.evaluate(() => localStorage.getItem("said")));
			check("the page was told that it goes", said > 1.9, `${said} s`);
			check("the take is found", (await again.until("recovery")).told === "before");
			await again.does("retry");
			await again.until("review");
			const [file] = bins.get(project);
			const take = samplesIn(file);
			const rate = rateOf(file);
			within(`all ${said.toFixed(2)} s that were said are there`, take.length / rate - said, -0.1, 0.1, " s");
			// The last tenth of a second of it too, in its place after what was said a second before.
			const late = (from) => placeIn(take, rate, from).at - from;
			const around = spokenIn(rate).length;
			const [before, end] = [late(take.length - 4800 - rate), late(take.length - 4800)];
			check("and its end is in its place", Math.abs(((end - before + 1.5 * around) % around) - around / 2) <= 2, `${before} ${end}`);
			await again.page.close();
		}
	},
	async "the browser is ended hard while somebody speaks"() {
		// A browser of its own, with a folder that stays. In every second round its page draws all the time.
		const own = path.join(folder, "profile");
		const lost = { quiet: [], drawing: [] };
		const before = { quiet: [], drawing: [] };
		for (let round = 0; round < 20; round++) {
			const how = round % 2 ? "drawing" : "quiet";
			const project = `killed-${round}`;
			const start = async () => {
				const mine = await chromium.launchPersistentContext(own, { channel: "chrome", headless: true, args: ARGS, permissions: ["microphone"] });
				const page = await mine.newPage();
				await page.goto(`${address}?project=${project}`);
				await page.waitForFunction(() => window.check?.ready, null, { timeout: 15000 });
				return { mine, one: { page, does: (what, value) => page.evaluate(([w, v]) => window.check.do(w, v), [what, value]), until: (phase) => page.waitForFunction((want) => window.check.state().phase === want, phase, { timeout: 15000, polling: 20 }) } };
			};
			const first = await start();
			await begin(first.one);
			const played = await first.one.page.evaluate(() => window.check.played());
			if (how === "drawing") await first.one.page.evaluate(() => window.check.draws());
			await new Promise((done) => setTimeout(done, 900 + Math.random() * 1200));
			const at = Date.now();
			execFileSync("pkill", ["-9", "-f", own]);
			await first.mine.close().catch(() => {});
			const second = await start();
			const { end } = await second.one.page.evaluate(() => window.check.stored());
			await second.one.until("recovery");
			await second.one.does("retry");
			await second.one.until("review");
			const [file] = bins.get(project);
			const take = samplesIn(file);
			lost[how].push(at - played - (take.length / rateOf(file)) * 1000);
			before[how].push(at - end);
			// It is what was said, to its end.
			within(`round ${round + 1}, ${how}: the end is what was said`, placeIn(take, rateOf(file), take.length - 4800).alike, 0.98, 1.001);
			await second.mine.close();
		}
		const told = (all) => all.map((ms) => Math.round(ms)).sort((a, b) => a - b).join(" ");
		for (const how of ["quiet", "drawing"]) console.log(`${how}: lost ${told(lost[how])} ms; the pieces alone would have lost ${told(before[how])} ms`);
		within("at most a tenth of a second is lost", Math.max(...lost.quiet, ...lost.drawing), -50, 100, " ms");
	},
	async "a microphone that lives and gives nothing"() {
		const one = await open("numb");
		await one.page.evaluate(() => window.check.numb(1));
		await begin(one);
		await one.page.waitForFunction(() => window.check.state().told === "woke", null, { timeout: 6000 });
		await one.wait(2500);
		await one.does("stop");
		check("the take goes on, and says that a part is missing", (await one.until("review")).told === "take-gaps");
		const [file] = bins.get("numb");
		const take = samplesIn(file);
		const rate = rateOf(file);
		const heard = take.findIndex((one) => one !== 0);
		within("it was heard again after", heard / rate, 1.3, 3.5, " s");
		within("and from then on it is what was said", placeIn(take, rate, take.length - 9600).alike, 0.98, 1.001);
		// What the thread stored by itself is found after a fall too.
		await one.does("keep");
		await one.until("idle");
		await one.page.evaluate(() => window.check.numb(1));
		await begin(one);
		await one.page.waitForFunction(() => window.check.state().told === "woke", null, { timeout: 6000 });
		await one.wait(1500);
		const until = await one.page.evaluate(async () => (await window.check.stored()).end - Date.now());
		within("the thread goes on storing it", until, -400, 100, " ms");
		await one.does("stop");
		await one.until("review");
		await one.page.close();
	},
	async "the connection ends"() {
		const one = await open("away");
		await begin(one);
		await one.wait(2500);
		mood = "cut";
		await one.does("stop");
		check("in the middle of sending", (await one.until("recovery")).told === "away");
		await one.does("file");
		check("it can be saved as a file meanwhile", await one.page.evaluate(() => window.check.log.at(-1).size > 200000));
		mood = "";
		await one.until("review", 15000);
		check("it goes there by itself when the server is back", bins.get("away").length === 1);
		mood = "deaf";
		await begin(one);
		await one.wait(1500);
		await one.does("stop");
		await one.until("recovery");
		mood = "";
		bins.get("away").shift();
		// The browser itself may have sent it more than once.
		const before = bins.get("away").length;
		await one.does("retry");
		await one.until("review");
		check("a file whose answer got lost is not sent twice", bins.get("away").length === before, `${before}, ${bins.get("away").length}`);
		await one.page.close();
	},
	async "a take that was thrown away"() {
		const one = await open("thrown");
		await begin(one);
		await one.wait(1500);
		mood = "cut";
		await one.does("stop");
		await one.until("recovery");
		await one.does("discard");
		await one.until("idle");
		mood = "";
		await one.page.reload();
		await one.page.waitForFunction(() => window.check?.ready, null, { timeout: 10000 });
		check("is not asked about again", (await one.page.evaluate(() => window.check.state())).phase === "idle");
		const aside = () => one.page.evaluate(() => window.check.recorder.aside().then((all) => all.map(({ id, project }) => ({ id, project }))));
		const [{ id, project }] = await aside();
		check("lies aside, with its project", project === "thrown");
		check("comes back", await one.page.evaluate((id) => window.check.recorder.putBack(id), id));
		await one.until("recovery");
		await one.does("retry");
		await one.until("review");
		within("with all that was said", samplesIn(bins.get("thrown")[0]).length / rateOf(bins.get("thrown")[0]), 1.2, 3, " s");
		check("and lies aside no more", (await aside()).length === 0);
		await one.page.close();
	},
	async "it lies where it was said"() {
		const one = await open("click");
		await one.page.evaluate(() => window.check.wire());
		await one.does("open");
		await one.does("countIn", "0");
		await one.does("start");
		await one.until("recording");
		await one.page.evaluate(() => window.check.click(1));
		await one.wait(2000);
		const clicked = await one.page.evaluate(() => window.check.clicked());
		await one.page.evaluate(() => window.check.unplug());
		check("a microphone that is pulled out ends the take and keeps it", (await one.until("review")).told === "unplugged");
		await one.does("keep");
		await one.until("idle");
		const take = samplesIn(bins.get("click")[0]);
		const found = take.findIndex((x) => Math.abs(x) > 8000) / rateOf(bins.get("click")[0]);
		const wandered = await one.page.evaluate(() => window.check.wandered());
		console.log(`the clocks of the sound wandered by ${wandered.join(" and ")} ms`);
		within("the click", (found - clicked) * 1000, -50, 90, " ms late");
		await one.page.close();
	},
};
for (const [name, part] of Object.entries(parts)) {
	console.log(`-- ${name}`);
	mood = "";
	try {
		await part();
	} catch (error) {
		check(name, false, String(error?.stack ?? error).slice(0, 1200));
	}
}
await chrome.close();
server.close();
finish();
