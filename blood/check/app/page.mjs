// Uses the packed editor as a person does, in a real browser, and as an agent:
//   PLAYWRIGHT=…/index.mjs node check/app/page.mjs http://127.0.0.1:4870 PICTURES
//   FILM         a video: it is put into a project of its own and played, and its picture has to move
//   CHROME_ARGS  what the browser is started with, as the way to draw without a graphics card
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { person } from "../space/made-up.mjs";

const [, , at, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
mkdirSync(pictures, { recursive: true });
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean) });
const page = await (await chrome.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" })).newPage();
const wrong = [];
page.on("pageerror", (error) => wrong.push(String(error)));
/** What the browser and the page say by themselves: told when something is wrong. */
const heard = [];
page.on("console", (line) => heard.push(`${line.type()}: ${line.text()}`.slice(0, 600)));
page.on("crash", () => heard.push("the page crashed"));
page.on("response", (answer) => answer.status() >= 400 && wrong.push(`${answer.status()} ${answer.url()}`));

let calls = 0;
async function agent(name, args) {
	const answer = await fetch(`${at}/agent/mcp`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: (calls += 1), method: "tools/call", params: { name, arguments: args } }),
	});
	const said = await answer.json();
	assert.ok(said.result && !said.result.isError, JSON.stringify(said));
	return said.result.content[0].text;
}

/** Two seconds of a tone, as a file. */
function tone() {
	const rate = 8000;
	const wav = Buffer.alloc(44 + rate * 4);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(wav.length - 44, 40);
	for (let i = 0; i < rate * 2; i += 1) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 5)), 44 + i * 2);
	return wav;
}

/** What the preview shows now, as 64x36 points, and the whole window beside it as a picture. */
async function shown(name) {
	const place = await page.evaluate(() => {
		const { x, y, width, height } = document.getElementById("preview").getBoundingClientRect();
		return { x, y, width, height };
	});
	const whole = await page.screenshot({ path: `${pictures}/${name}.png` });
	if (!(place.width > 0)) return Buffer.alloc(0);
	const cut = `crop=${Math.floor(place.width)}:${Math.floor(place.height)}:${Math.ceil(place.x)}:${Math.ceil(place.y)},scale=64:36:flags=area`;
	return execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "png_pipe", "-i", "pipe:0", "-vf", cut, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: whole, windowsHide: true });
}

/** How many clearly different colours there are: a black preview has one. */
const coloursOf = (points) => new Set(Array.from({ length: points.length / 3 }, (_, i) => [0, 1, 2].map((c) => points[i * 3 + c] >> 6).join())).size;

async function playFilm(film) {
	await page.goto(`${at}/`);
	await page.click("#new");
	await page.click('[data-mode=""]');
	await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
	const project = new URL(page.url()).searchParams.get("shared");
	const sent = await (await fetch(`${at}/media/${project}?name=film.mp4`, { method: "PUT", body: film })).json();
	assert.equal(sent.ok, true, JSON.stringify(sent));
	console.log(await agent("do", { project, one: true, ops: [{ do: "place", media: sent.media, duration: sent.duration, id: "film" }] }));
	await page.waitForFunction((media) => window.editor.projectText().includes(`"${media}"`), sent.media, { timeout: 10000 });
	// As a person who comes back to the project: it is opened anew, with its file.
	await page.reload();
	await page.waitForFunction((media) => window.editor?.seat()?.online && window.editor.projectText().includes(`"${media}"`), sent.media, { timeout: 60000 });
	let still;
	for (let tries = 0; ; tries++) {
		still = await shown("film-still");
		if (coloursOf(still) >= 8) break;
		assert.ok(tries < 40, `the preview stays empty: ${coloursOf(still)} colours`);
		await page.waitForTimeout(500);
	}
	const head = () => page.evaluate(() => ({ playing: Boolean(window.editor.report().playing), playhead: window.editor.report().playhead }));
	const before = await head();
	await page.keyboard.press("Space");
	await page.waitForFunction((from) => window.editor.report().playing && window.editor.report().playhead > from, before.playhead, { timeout: 20000 });
	await page.waitForTimeout(1200);
	const playing = await shown("film-playing");
	const now = await head();
	const moved = playing.reduce((sum, value, i) => sum + Math.abs(value - still[i]), 0) / playing.length;
	console.log(`a film plays in the preview: ${coloursOf(playing)} colours, ${moved.toFixed(1)} of 255 changed since it stood still, playhead ${before.playhead} to ${now.playhead}`);
	assert.ok(now.playing && coloursOf(playing) >= 8 && moved > 2);
}

try {
	await page.goto(`${at}/`);
	await page.screenshot({ path: `${pictures}/list.png` });
	const began = Date.now();
	await page.click("#new");
	await page.click('[data-mode=""]');
	await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
	console.log(`a new project was open after ${((Date.now() - began) / 1000).toFixed(1)} s, at ${new URL(page.url()).search}`);
	const project = new URL(page.url()).searchParams.get("shared");
	assert.equal(await page.evaluate(() => crossOriginIsolated), true);

	// The page asks for these by name when a project needs them.
	const packages = await page.evaluate(async () => {
		const { imports } = JSON.parse(document.querySelector('script[type="importmap"]').textContent);
		const out = {};
		for (const name of Object.keys(imports)) out[name] = Object.keys(await import(name)).length;
		return out;
	});
	console.log(`packages: ${JSON.stringify(packages)}`);
	assert.ok(packages.mediabunny && packages.three && Object.values(packages).every(Boolean));

	// The whole jobs that the first guide names are all there: the packed editor lacked three once.
	const guide = async (topic) => (await (await fetch(`${at}/agent/guide/${topic}`)).json()).text;
	const jobs = [...(await (await fetch(`${at}/agent`)).json()).text.matchAll(/^([a-z]+): /gm)].map(([, name]) => name);
	assert.ok(jobs.length > 15, jobs.join());
	for (const name of jobs) assert.ok((await guide(name)).length > 400, `the guide "${name}" is ${(await guide(name)).length} characters`);
	assert.match(await guide("vlog"), /story\.make/);
	assert.match(await guide("short"), /text\.caption/);
	console.log(`guides: ${jobs.join(", ")}`);

	// What an agent does is seen in the open page.
	console.log(await agent("do", { project, ops: [{ do: "text.title", text: "From the agent", start: 0, duration: 3 }] }));
	await page.waitForFunction(() => window.editor.projectText().includes("From the agent"), null, { timeout: 10000 });
	await page.waitForTimeout(500);
	await page.screenshot({ path: `${pictures}/project.png` });

	// A file of the person: the tools read how long it is.
	const sent = await (await fetch(`${at}/media/${project}?name=tone.wav`, { method: "PUT", body: tone() })).json();
	assert.deepEqual([sent.ok, sent.kind, sent.duration], [true, "audio", 2], JSON.stringify(sent));

	// The page may use several threads (it is isolated from other sites), and its files load all the same.
	const loads = await page.evaluate(async ({ project, sound }) => {
		const canvas = document.createElement("canvas");
		[canvas.width, canvas.height] = [40, 20];
		const blob = await new Promise((done) => canvas.toBlob(done));
		const picture = await (await fetch(`/media/${project}?name=dot.png`, { method: "PUT", body: blob })).json();
		const shown = (element, event, address) =>
			new Promise((done) => {
				element.addEventListener(event, () => done(true));
				element.addEventListener("error", () => done(false));
				element.src = address;
			});
		const script = URL.createObjectURL(new Blob(["onmessage = ({ data }) => { Atomics.add(new Int32Array(data), 0, 7); postMessage(0); }"], { type: "text/javascript" }));
		const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
		await Promise.all([1, 2].map(() => new Promise((done, fail) => {
			const worker = new Worker(script);
			worker.onmessage = done;
			worker.onerror = fail;
			worker.postMessage(memory.buffer);
		})));
		const style = [...document.styleSheets].every((sheet) => sheet.cssRules.length > 0);
		return { picture: await shown(new Image(), "load", `/media/${project}/${picture.media}`), sound: await shown(new Audio(), "loadedmetadata", `/media/${project}/${sound}`), threads: new Int32Array(memory.buffer)[0], style };
	}, { project, sound: sent.media });
	assert.deepEqual(loads, { picture: true, sound: true, threads: 14, style: true });

	// What hears speech: its library is in the package, its models are not, and the sound of a file comes as it hears it.
	const speech = await page.evaluate(async ({ project, sound }) => {
		const { models } = await (await fetch("/models/speech")).json();
		const voice = await fetch(`/voice/${project}/${sound}?from=0&until=1`);
		const parts = Object.keys(await import("/web/speech/lib/transformers.min.js")).length;
		const runtime = await fetch("/web/speech/lib/ort-wasm-simd-threaded.wasm");
		await WebAssembly.compileStreaming(runtime);
		await import("/web/speech/lib/ort-wasm-simd-threaded.mjs");
		return { models: models.map(({ id, bytes, here, ready }) => ({ id, mb: Math.round(bytes / 1e6), here, ready })), voice: [voice.status, (await voice.arrayBuffer()).byteLength], parts };
	}, { project, sound: sent.media });
	console.log(`speech: ${JSON.stringify(speech)}`);
	assert.ok(speech.parts > 100 && speech.models.length && speech.models.every(({ here, ready }) => !here && !ready));
	assert.deepEqual(speech.voice, [200, 32000]);

	// A character waves: the server works out how, with the packages the page has too.
	const ann = await (await fetch(`${at}/media/${project}?name=ann.glb`, { method: "PUT", body: person() })).json();
	assert.equal(ann.ok, true, JSON.stringify(ann));
	const waved = await agent("do", { project, one: true, ops: [{ do: "model.add", media: ann.media, start: 0, duration: 3, id: "ann" }, { do: "model.scene", clips: ["ann"], name: "Stage", id: "stage" }, { do: "model.act", scene: "stage", actions: [{ who: "ann", do: "wave", when: 0.5 }] }] });
	console.log(waved);
	assert.match(waved, /^3 model\.act: ok/m);
	await page.waitForFunction(() => /part\.\w*ArmR/.test(window.editor.projectText()), null, { timeout: 10000 });

	// The list has the project, and it comes back as it was.
	await page.goto(`${at}/`);
	await page.waitForSelector(`a[href*="${project}"] .facts`);
	await page.screenshot({ path: `${pictures}/list-again.png` });
	await page.click(`a[href*="${project}"]`);
	await page.waitForFunction(() => window.editor?.projectText?.()?.includes("From the agent"), null, { timeout: 60000 });
	if (process.env.FILM) await playFilm(readFileSync(process.env.FILM));
	assert.deepEqual(wrong, []);
	console.log("PASS  the page");
} catch (error) {
	console.log(`The browser said:\n${heard.slice(-60).join("\n")}`);
	throw error;
} finally {
	await page.screenshot({ path: `${pictures}/last.png` }).catch(() => {});
	if (wrong.length) console.log(wrong.join("\n"));
	await chrome.close();
}
