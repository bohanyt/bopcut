// Uses the packed editor as a person does, in a real browser, and as an agent:
//   PLAYWRIGHT=…/index.mjs node check/app/page.mjs http://127.0.0.1:4870 PICTURES
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { person } from "../space/made-up.mjs";

const [, , at, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
mkdirSync(pictures, { recursive: true });
const chrome = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await chrome.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const wrong = [];
page.on("pageerror", (error) => wrong.push(String(error)));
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

try {
	await page.goto(`${at}/`);
	await page.screenshot({ path: `${pictures}/list.png` });
	const began = Date.now();
	await page.click("#new");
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
	await page.click(`a[href*="${project}"]`);
	await page.waitForFunction(() => window.editor?.projectText?.()?.includes("From the agent"), null, { timeout: 60000 });
	assert.deepEqual(wrong, []);
	console.log("PASS  the page");
} finally {
	await page.screenshot({ path: `${pictures}/last.png` }).catch(() => {});
	if (wrong.length) console.log(wrong.join("\n"));
	await chrome.close();
}
