// A computer without a graphics card and with a slow processor. Nothing here goes by the clock of this machine: it counts how
// often the costly things are done, and looks that what stands still is what it always was.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { compound, project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 120;

const S = 120_000;
const TEXT = { id: "x1", name: "Hello", type: "text", startTime: 0, duration: 6 * S, trimStart: 0, trimEnd: 0, params: { content: "Hello there", fontSize: 20, fontWeight: "bold", color: "#ffffff" } };
const FILM = { id: "c1", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
const TONE = { id: "a1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "s1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
const MADE = project("Weak", [scene("s", "Main scene", [track("t2", "Texts", "text", [TEXT])], track("m", "Video", "video", [FILM]), [track("t3", "Sound", "audio", [TONE])], { isMain: true })]);

/** How long the large one is, in seconds. */
const LONG = 60;
/** A large one, upright as a phone records it: red, then green. */
function large() {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "weak-"));
	try {
		const of = (color) => ["-f", "lavfi", "-i", `color=${color}:s=1080x1920:r=10:d=${LONG / 2}`];
		execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...of("red"), ...of("lime"), "-filter_complex", "concat=n=2,format=yuv420p", "-c:v", "libx264", "-preset", "ultrafast", `${folder}/tall.mp4`]);
		return fs.readFileSync(`${folder}/tall.mp4`);
	} finally {
		fs.rmSync(folder, { recursive: true });
	}
}

/** Runs in the page before anything else. */
const counts = () => {
	// What the page stands still for: a large video that is painted onto a canvas. And what is made while the film plays.
	window.painted = 0;
	window.seeks = [];
	const draw = CanvasRenderingContext2D.prototype.drawImage;
	CanvasRenderingContext2D.prototype.drawImage = function (image, ...rest) {
		if (image instanceof HTMLVideoElement && image.videoHeight > 1000) window.painted++;
		return draw.call(this, image, ...rest);
	};
	const { set, get } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
	Object.defineProperty(HTMLMediaElement.prototype, "currentTime", { get, set(at) {
		window.seeks.push(!!window.editor?.report()?.playing);
		set.call(this, at);
	} });
	window.sent = [];
	window.told = [];
	const copy = GPUQueue.prototype.copyExternalImageToTexture;
	GPUQueue.prototype.copyExternalImageToTexture = function (from, ...rest) {
		const { source } = from;
		const attributes = source.getContext?.("2d")?.getContextAttributes?.();
		window.sent.push(source instanceof VideoFrame ? "frame" : attributes ? (attributes.willReadFrequently ? "quick canvas" : "canvas") : "other");
		return copy.call(this, from, ...rest);
	};
	// Who draws pictures of a film beside the preview has a canvas of its own.
	window.drawers = 0;
	const context = OffscreenCanvas.prototype.getContext;
	OffscreenCanvas.prototype.getContext = function (kind, ...rest) {
		if (kind === "webgpu" && this.width > 8) window.drawers++;
		return context.call(this, kind, ...rest);
	};
	// What was begun before the preview had its first picture: seeks for strips, sounds that are heard, drawers.
	window.early = null;
	const look = () => {
		const { left } = window.editor?.picture?.() ?? {};
		if (editor.report?.()?.clips > 0 && left && left.sources + left.spaces === 0) window.early = { heard: editor.waves.heard, drawers: window.drawers };
		else setTimeout(look, 5);
	};
	const begins = setInterval(() => window.editor && (clearInterval(begins), look()), 5);
	// Every picture takes so long, when it is asked for: then the computer is behind.
	window.drag = 0;
	const texture = GPUCanvasContext.prototype.getCurrentTexture;
	GPUCanvasContext.prototype.getCurrentTexture = function () {
		for (const end = performance.now() + window.drag; performance.now() < end; );
		window.pictures = (window.pictures ?? 0) + 1;
		return texture.call(this);
	};
};

export default async function (first, check, { steps }) {
	if (!steps || !process.env.FILM) {
		await check("the server of the steps runs, and a test film is set", () => {
			throw Error("CORE_WASM or FILM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `weak-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(MADE));
	steps.fill(id, [
		{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
		{ id: "s1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, tone(0.2)) },
	]);
	const page = await first.another({ film: true, project: null, prepare: counts });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	await tab.locator("#surface").focus();
	const whole = () => page.until(() => {
		const { left } = editor.picture() ?? {};
		return left && left.sources + left.spaces === 0;
	}, "the picture", 15000);
	const clear = () => tab.evaluate(() => void (sent.length = 0));
	const sentNow = () => tab.evaluate(() => sent.reduce((all, kind) => ({ ...all, [kind]: (all[kind] ?? 0) + 1 }), {}));
	const isProgram = await tab.evaluate(async () => !!(await navigator.gpu.requestAdapter())?.info?.isFallbackAdapter);

	await whole();
	await page.wait(600);
	await check("without a graphics card what plays goes to the one that stands in for it by its bytes", async () => {
		if (!isProgram) return "this computer has a card";
		const all = [];
		// A press that stops it also says where the playhead is, at times before the first picture that stands still.
		for (let nth = 1; nth <= 3; nth++) {
			await clear();
			await page.key("Space");
			await page.until((at) => editor.report().playhead > at * 120000, "the film to play", 20000, nth * 1.2);
			const playing = await sentNow();
			await clear();
			await page.key("Space");
			await page.wait(1200);
			const resting = await sentNow();
			equal([playing.frame ?? 0, playing.canvas ?? 0].join(), "0,0", "frames and canvases that take long, while it plays");
			// What stands still is made as an export is.
			if (!(resting.frame >= 1 && resting.canvas >= 1)) throw Error(`at rest ${nth} it got ${JSON.stringify(resting)}`);
			all.push(`playing ${JSON.stringify(playing)}, at rest ${JSON.stringify(resting)}`);
		}
		return all.join("; ");
	});

	await check("a film that is behind has the timeline move seldom, and a press still counts where the film is", async () => {
		await page.go(0);
		await whole();
		await page.wait(500);
		const steps = (play) => tab.evaluate((play) => {
			window.moves = new Set();
			window.look ??= setInterval(() => window.moves?.add(editor.report().playhead), 4);
			window.pictures = 0;
			window.drag = play;
		}, play);
		const count = () => tab.evaluate(() => [pictures, moves.size]);
		await steps(70);
		await page.key("Space");
		// It has to see first that it is behind.
		await page.until(() => editor.report().playhead > 2 * 120000, "the film to play", 20000);
		await steps(70);
		await page.wait(1500);
		const [pictures, moves] = await count();
		if (!(pictures > moves * 1.5)) throw Error(`${pictures} pictures, and the playhead moved ${moves} times`);
		const clock = await tab.evaluate(() => editor.picture().seconds);
		await page.key("s");
		await page.key("Space");
		await tab.evaluate(() => void (window.drag = 0));
		await page.wait(400);
		const cut = JSON.parse(await tab.evaluate(() => editor.projectText())).scenes[0].tracks.main.elements[0].duration / S;
		if (!(cut >= clock - 0.02 && cut < clock + 0.5)) throw Error(`the film was at ${clock} s and the cut is at ${cut} s`);
		return `${pictures} pictures, ${moves} moves, cut at ${cut.toFixed(2)} s with the film at ${clock.toFixed(2)} s`;
	});
	await check("the strip of a large video is made beside the page, and not while the film plays", async () => {
		const other = `${id}-tall`;
		const tall = { ...FILM, mediaId: "v2", duration: LONG * S, sourceDuration: LONG * S };
		await steps.make(other, JSON.stringify(project("Tall", [scene("s", "Main scene", [], track("m", "Video", "video", [tall]), [track("t3", "Sound", "audio", [TONE])], { isMain: true })])));
		steps.fill(other, [
			{ id: "v2", name: "tall.mp4", kind: "video", duration: LONG, width: 1080, height: 1920, audio: 0, bytes: large() },
			{ id: "s1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, tone(0.2)) },
		]);
		await tab.evaluate(() => void ((window.painted = 0), (seeks.length = 0)));
		equal(await tab.evaluate((id) => editor.openShared(id), other), true, "opened");
		await page.settle();
		await whole();
		const made = await tab.evaluate(() => seeks.length);
		equal(await tab.evaluate(() => painted), 0, "how often a large video was painted in the page");
		// Closer, the strip wants pictures it does not have. They come once the film stands.
		await tab.locator("#surface").focus();
		await page.key("Space");
		await page.until(() => editor.report().playhead > 0.3 * 120000, "the film to play", 20000);
		await tab.evaluate(() => void (seeks.length = 0));
		for (let i = 0; i < 3; i++) await page.press("Zoom in");
		await page.wait(900);
		const during = await tab.evaluate(() => seeks.filter(Boolean).length);
		await page.key("Space");
		await page.settle();
		const after = await tab.evaluate(() => seeks.length);
		if (during > 1 || !(after > during)) throw Error(`${during} pictures while it played, ${after} in all`);
		return `${made} pictures at first, ${during} while it played, ${after - during} after that`;
	});
	await check("the preview has its picture before the sounds are heard and a compound clip is drawn, and one drawer makes all pictures of that clip", async () => {
		const other = `${id}-in`;
		const group = { id: "g1", name: "Group", ...compound("in"), startTime: 0, duration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
		await steps.make(other, JSON.stringify(project("Inside", [scene("s", "Main scene", [track("t1", "Group", "video", [group])], track("m", "Video", "video", [FILM]), [track("t3", "Sound", "audio", [TONE])], { isMain: true }), scene("in", "Group", [], track("i1", "Words", "video", [{ ...TEXT, id: "x2" }]), [], { kind: "compound" })])));
		steps.fill(other, [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
			{ id: "s1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, tone(0.21)) },
		]);
		await tab.goto(`${tab.url().split("?")[0]}?shared=${other}`);
		await page.until(() => window.early, "the picture", 30000);
		const early = await tab.evaluate(() => window.early);
		equal(JSON.stringify(early), '{"heard":0,"drawers":0}', "what was begun before the first picture");
		const ready = () => tab.evaluate(() => editor.insidesReady() && window.drawers > 0);
		for (let i = 0; i < 150 && !(await ready()); i++) await page.wait(100);
		const drawers = await tab.evaluate(() => window.drawers);
		// One more may have made the small picture of the project.
		if (!(drawers >= 1 && drawers <= 3)) throw Error(`${drawers} drawers`);
		await page.look("inside");
		return `${drawers} drawers`;
	});
	await check("while the editor is on its way the page says so in the person's language, and when it can't come too", async () => {
		const address = tab.url().split("?")[0];
		const said = [];
		for (const [lang, stops] of [["en-US", false], ["id-ID", false], ["id-ID", true]]) {
			const context = await tab.context().browser().newContext({ locale: lang, viewport: { width: 1366, height: 768 } });
			try {
				const slow = await context.newPage();
				await slow.route("**/editor.wasm", async (route) => {
					await new Promise((done) => setTimeout(done, 2500));
					await route.continue().catch(() => {});
				});
				if (stops) await slow.route("**/film.js", (route) => route.abort());
				if (stops) await slow.clock.install();
				await slow.goto(address, { waitUntil: "commit" });
				await slow.waitForTimeout(stops ? 2500 : 1500);
				const line = slow.locator("#starting");
				// It tries again by itself first.
				if (stops) await line.filter({ hasText: "Muat ulang" }).waitFor({ timeout: 20000 });
				if (!(await line.isVisible())) throw Error("the page is empty");
				said.push(await line.textContent());
				await slow.screenshot({ path: `${page.picture}-starting-${said.length}.png` });
				// A long while later it still doesn't say that it is coming.
				if (stops) {
					await slow.clock.fastForward(20000);
					said.push(await line.textContent());
				} else await line.waitFor({ state: "detached", timeout: 15000 });
			} finally {
				await context.close();
			}
		}
		equal(said.join("|"), "Starting the editor…|Menyiapkan editor…|Editornya tidak bisa dimuat. Muat ulang halamannya.|Editornya tidak bisa dimuat. Muat ulang halamannya.", "what it says");
	});
	await check("when the editor is ended while a page loads, the page says so, and goes on by itself when it is there again", async () => {
		const address = tab.url().split("?")[0];
		const context = await tab.context().browser().newContext({ locale: "en-US" });
		try {
			for (const file of ["film.js", "editor.wasm"]) {
				const one = await context.newPage();
				let isAway = true;
				// The page itself came before, and now nobody answers.
				await one.route("**/*", (route) => (isAway && (route.request().url().endsWith(file) || one.hasFallen) ? ((one.hasFallen = true), route.abort()) : route.continue()));
				await one.goto(address, { waitUntil: "commit" });
				await one.locator("#starting", { hasText: "This page goes on when it does." }).waitFor({ timeout: 15000 });
				await one.waitForTimeout(1500);
				isAway = false;
				await one.waitForFunction(() => window.editor?.report() && !document.getElementById("starting"), null, { timeout: 20000 });
				await one.close();
			}
		} finally {
			await context.close();
		}
	});
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
