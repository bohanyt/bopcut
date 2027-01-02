// Looks into the window of the editor (window.ps1) through the port WebView2 opens for that:
//   PLAYWRIGHT=…/index.mjs node check/app/window.mjs WHAT PORT PICTURES
//   open      the first page is there            may       what the page may do without a question
//   again     the first project is opened again
//   project   a new project is opened            listen    hears the keys that are pressed from now on
//   sound     a sound is on the timeline        export    its sound is exported, up to the window to save in
//   filmed    the film is ready to be downloaded, and press-now presses it and looks away
//   large     a large file is downloaded; large-zip, large-film, large-stays and large-served are the kinds of window.ps1
//   lost      one that can't come is downloaded
//   given     the project gets a large file      going     what the page says goes on
//   film      the whole film is, in the project from before
//   picked    what the window says then          without   it is ready where the page has no such window, and press presses it
//   refusing  or has one that refuses           downloaded  what the window says then
//   full      the preview takes the whole screen  small     and gives it back
//   link      goes to another site              dropped   a file came out of the Explorer
//   slow      works on behind, as fast as before
//   online    the page has its editor again     record    a voice is being recorded
//   keys      says which were heard              busy-…    says from now on that this goes on: busy-export, busy-steps, busy-
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { tone, wav } from "../lib/sounds.mjs";

const [, , what, port, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Opens the window for an export, for a sound alone or for the film, up to its button. */
async function prepares(page, as = "wav") {
	// After an export it shows what was made, and begins anew when it is opened again.
	if (await page.isVisible("#export")) {
		await page.keyboard.press("Escape");
		await page.waitForSelector("#export", { state: "hidden", timeout: 5000 });
	}
	await page.locator("#head").getByRole("button", { name: "Export", exact: true }).click();
	await page.selectOption('#export select[aria-label="Format"]', as);
	await page.waitForFunction(() => /^About/.test(document.querySelector("#export footer .line").textContent) && !document.querySelector("#export .go").disabled, null, { timeout: 30000 }).catch(async (error) => {
		throw Error(`the export says "${await page.textContent("#export footer .line")}": ${error.message}`);
	});
}
async function exports(page, as) {
	await prepares(page, as);
	await page.click("#export .go");
}
/** Does something in the page while no program that drives it is there: one that is keeps downloads for itself. */
async function doAlone(expression, wait) {
	const [{ webSocketDebuggerUrl }] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(({ type, url }) => type === "page" && /^http:\/\/127\.0\.0\.1:\d+\//.test(url));
	const line = new WebSocket(webSocketDebuggerUrl);
	await new Promise((done, fail) => Object.assign(line, { onopen: done, onerror: fail }));
	line.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, userGesture: true, awaitPromise: true } }));
	const { data } = await new Promise((done) => (line.onmessage = done));
	assert.ok(!JSON.parse(data).result?.exceptionDetails, data);
	await sleep(wait);
	line.close();
}
const exported = async (page) => {
	await page.waitForFunction(() => /^Done/.test(document.querySelector("#export footer .line").textContent), null, { timeout: 30000 }).catch(() => {});
	const line = await page.textContent("#export footer .line");
	console.log(`the export says "${line}"`);
	assert.match(line, /^Done/);
	return line;
};

/** The page of the window, when it is there. */
async function inWindow() {
	for (let tries = 0; ; tries += 1) {
		try {
			const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 });
			const page = browser.contexts().flatMap((one) => one.pages()).find((one) => /^http:\/\/127\.0\.0\.1:\d+\//.test(one.url()));
			if (page) return { browser, page };
			await browser.close();
		} catch (error) {
			if (tries > 80) throw error;
		}
		assert.ok(tries <= 80, "the window shows no page of the editor");
		await sleep(500);
	}
}

const DOES = {
	async open(page) {
		await page.waitForSelector("#new", { timeout: 30000 });
		const said = await page.evaluate(() => ({ title: document.title, lang: document.documentElement.lang, width: innerWidth, height: innerHeight, scale: devicePixelRatio, isolated: crossOriginIsolated, gpu: !!navigator.gpu, agent: navigator.userAgent }));
		console.log(JSON.stringify(said));
	},
	async project(page) {
		await page.click("#new");
		await page.click('[data-mode=""]');
		await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
		console.log(`a project is open at ${new URL(page.url()).search}`);
		await page.screenshot({ path: `${pictures}/page-project.png` });
	},
	async may(page) {
		const got = await page.evaluate(async () => {
			const tries = {
				microphone: async () => (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0].label,
				camera: async () => (await navigator.mediaDevices.getUserMedia({ video: true })).getVideoTracks()[0].label,
				clipboard: async () => (await navigator.clipboard.writeText("from the page"), navigator.clipboard.readText()),
				notifications: () => Notification.requestPermission(),
				graphics: async () => JSON.stringify((({ vendor, architecture, description, isFallbackAdapter }) => ({ vendor, architecture, description, isFallbackAdapter }))((await navigator.gpu.requestAdapter()).info)),
			};
			const out = {};
			for (const [name, does] of Object.entries(tries)) out[name] = await Promise.race([does(), new Promise((done) => setTimeout(done, 8000, "no answer"))]).catch((error) => `${error.name}: ${error.message}`);
			return out;
		});
		console.log(JSON.stringify(got));
		assert.match(got.microphone, /fake/i, "the microphone");
		assert.equal(got.clipboard, "from the page", "the clipboard");
		assert.match(got.camera, /NotAllowedError/, "the camera");
	},
	async sound(page) {
		const at = new URL(page.url()).origin;
		const project = new URL(page.url()).searchParams.get("shared");
		const sent = await (await fetch(`${at}/media/${project}?name=tone.wav&duration=3`, { method: "PUT", body: wav(3, tone(0.3, 440)) })).json();
		assert.equal(sent.ok, true, JSON.stringify(sent));
		const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "do", arguments: { project, ops: [{ do: "place", media: sent.media, duration: 3, id: "tone" }, { do: "text.title", text: "A film", start: 0, duration: 4 }] } } };
		const said = await (await fetch(`${at}/agent/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(call) })).json();
		assert.ok(said.result && !said.result.isError, JSON.stringify(said));
		await page.waitForFunction((media) => window.editor.projectText().includes(`"${media}"`), sent.media, { timeout: 10000 });
	},
	async export(page) {
		assert.deepEqual(await page.evaluate(() => [typeof window.showSaveFilePicker, window.bopcutWindow]), ["function", { saves: true }]);
		await exports(page);
	},
	async again(page) {
		await page.goto(`${new URL(page.url()).origin}/web/?shared=untitled`);
		await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
	},
	async filmed(page) {
		await page.goto(`${new URL(page.url()).origin}/web/?shared=untitled`);
		await page.waitForFunction(() => window.editor?.seat()?.online && window.editor.report().clips > 0, null, { timeout: 60000 });
		await page.evaluate(() => {
			window.bopcutWindow.saves = false;
			window.showSaveFilePicker = undefined;
		});
		await prepares(page, "mp4");
	},
	async film(page) {
		await page.goto(`${new URL(page.url()).origin}/web/?shared=untitled`);
		await page.waitForFunction(() => window.editor?.seat()?.online && window.editor.report().clips > 0, null, { timeout: 60000 });
		await exports(page, "mp4");
	},
	async cancelled(page) {
		await sleep(500);
		const line = await page.textContent("#export footer .line");
		console.log(`after Cancel it says "${line}"`);
		assert.match(line, /^About/);
		assert.equal(await page.isEnabled("#export .go"), true);
	},
	async picked(page) {
		assert.match(await exported(page), /in the folder you chose/);
	},
	async without(page) {
		await page.evaluate(() => {
			window.bopcutWindow.saves = false;
			window.picker ??= window.showSaveFilePicker;
			window.showSaveFilePicker = undefined;
		});
		await prepares(page);
	},
	// One that refuses gives no silent nothing either.
	async refusing(page) {
		await page.evaluate(() => {
			window.bopcutWindow.saves = false;
			window.picker ??= window.showSaveFilePicker;
			window.showSaveFilePicker = async () => { throw new DOMException("not here", "SecurityError"); };
		});
		await prepares(page);
	},
	async downloaded(page) {
		assert.match(await exported(page), /in your downloads/);
		await page.evaluate(() => {
			window.bopcutWindow.saves = true;
			window.showSaveFilePicker = window.picker;
		});
		await page.keyboard.press("Escape");
	},
	async full(page) {
		await page.evaluate(() => document.getElementById("preview").requestFullscreen());
		await sleep(700);
	},
	async small(page) {
		await page.evaluate(() => document.exitFullscreen());
		await sleep(700);
	},
	async link(page) {
		const was = page.url();
		await page.evaluate(() => void window.open("http://127.0.0.2:9/elsewhere", "_blank", "noopener"));
		await page.evaluate(() => Object.assign(document.createElement("a"), { href: "http://127.0.0.2:9/here" }).click());
		await sleep(1500);
		assert.equal(page.url(), was);
		assert.equal(browser.contexts().flatMap((one) => one.pages()).length, 1, "pages");
	},
	async dropped(page) {
		await page.waitForFunction(() => window.editor.projectText().includes("dragged"), null, { timeout: 15000 });
	},
	async slow(page) {
		const told = await page.evaluate(async () => {
			const count = async (wait) => {
				let times = 0;
				for (const end = performance.now() + 2500; performance.now() < end; times += 1) await wait();
				return times;
			};
			return { seen: document.visibilityState, clocks: await count(() => new Promise((done) => setTimeout(done, 10))), work: await count(() => new Promise((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = done; port2.postMessage(0); for (let i = 0; i < 2e5; i += 1); })) };
		});
		console.log(JSON.stringify(told));
		assert.ok(told.clocks > 100, "the clocks of the page are slowed");
	},
	async record(page) {
		await page.keyboard.press("Escape");
		await page.click('#bar [data-key="record"]');
		await page.waitForSelector("#voice-before", { state: "visible", timeout: 10000 });
		await page.selectOption("#voice-before select >> nth=-1", "0");
		await page.click("#voice-before .go-record");
		await page.waitForSelector("#voice-during", { state: "visible", timeout: 15000 });
		await sleep(3000);
		assert.equal(await page.evaluate(() => window.beforeClose()), "recording");
	},
	async online(page) {
		await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 40000 });
		await page.evaluate(() => window.editor.seat().settled());
	},
	// A quiet sound of 250 MB.
	async given(page) {
		const sound = Buffer.alloc(250e6);
		sound.writeDoubleLE(Math.random(), 1000);
		wav(1, () => 0).copy(sound, 0, 0, 44);
		sound.writeUInt32LE(sound.length - 8, 4);
		sound.writeUInt32LE(sound.length - 44, 40);
		const { origin, searchParams } = new URL(page.url());
		const answer = await fetch(`${origin}/media/${searchParams.get("shared")}?name=large.wav&duration=1400`, { method: "PUT", headers: { origin }, body: sound });
		const { ok, why } = await answer.json();
		assert.ok(ok, `the large file was refused: ${why}`);
	},
	async going(page) {
		const said = await Promise.race([page.evaluate(() => `the page says "${window.beforeClose()}" goes on, of "${document.title}"`), sleep(10000).then(() => "the page does not answer")]);
		console.log(said);
	},
	async listen(page) {
		await page.evaluate(() => {
			window.heardKeys = [];
			addEventListener("keydown", ({ key, ctrlKey }) => window.heardKeys.push(`${ctrlKey ? "Ctrl+" : ""}${key}`), true);
		});
	},
	async keys(page) {
		// It would be gone with the page, had one of them loaded it anew.
		const heard = await page.evaluate(() => window.heardKeys);
		console.log(`keys: ${heard?.join(" ")}`);
		for (const key of ["F5", "Ctrl+p", "Ctrl+f"]) assert.ok(heard?.includes(key), `${key} did not reach the page`);
	},
};

/** What is done alone, and how long is looked on: a film is written and handed over meanwhile, or is not done yet. */
// No two are the same: what looks at files for Windows knows one again. Larger ones the browser refuses on the small disk of a runner.
const LARGE = (name) => `import("./save-as.js").then(({ saveAs }) => saveAs(new Blob([crypto.getRandomValues(new Uint8Array(64)), ...Array.from({ length: 5 }, () => new Uint8Array(5e7))]), "${name}"))`;
const SOME = Date.now().toString(36);
const PRESS = 'document.querySelector("#export .go").click()';
const ALONE = {
	press: [PRESS, 4000],
	"press-now": [PRESS, 300],
	// A large file of the page, as it gives all of them to the person: it takes its time to be on the disk.
	large: [LARGE("large.zip"), 0],
	// One that can't come: nothing is at its address any more.
	lost: ['import("./save-as.js").then(({ download }) => { const url = URL.createObjectURL(new Blob(["x"])); URL.revokeObjectURL(url); download(url, "lost.zip"); })', 2000],
	"large-zip": [LARGE(`large ${SOME}.zip`), 0],
	"large-stays": [LARGE(`large ${SOME}.zip`), 0],
	"large-film": [LARGE(`large ${SOME}.mp4`), 0],
	// One that the server sends: the project as one file.
	"large-served": ['import("./save-as.js").then(({ download }) => download(new URL("../projects/" + new URLSearchParams(location.search).get("shared") + "/file", location.href).href))', 0],
};
if (ALONE[what]) {
	await doAlone(...ALONE[what]);
	process.exit(0);
}
const { browser, page } = await inWindow();
if (what.startsWith("busy-")) 
	await page.evaluate((what) => {
		window.ownAnswer ??= window.beforeClose;
		window.beforeClose = what ? () => what : window.ownAnswer;
	}, what.slice(5));
else await DOES[what](page);
await browser.close();
