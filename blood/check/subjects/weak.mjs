// A computer without a graphics card and with a slow processor. Nothing here goes by the clock of this machine: it counts how
// often the costly things are done, and looks that what stands still is what it always was.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 120;

const S = 120_000;
const TEXT = { id: "x1", name: "Hello", type: "text", startTime: 0, duration: 6 * S, trimStart: 0, trimEnd: 0, params: { content: "Hello there", fontSize: 20, fontWeight: "bold", color: "#ffffff" } };
const FILM = { id: "c1", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
const TONE = { id: "a1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "s1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
const MADE = project("Weak", [scene("s", "Main scene", [track("t2", "Texts", "text", [TEXT])], track("m", "Video", "video", [FILM]), [track("t3", "Sound", "audio", [TONE])], { isMain: true })]);

/** Runs in the page before anything else. */
const counts = () => {
	window.sent = [];
	window.told = [];
	const copy = GPUQueue.prototype.copyExternalImageToTexture;
	GPUQueue.prototype.copyExternalImageToTexture = function (from, ...rest) {
		const { source } = from;
		const attributes = source.getContext?.("2d")?.getContextAttributes?.();
		window.sent.push(source instanceof VideoFrame ? "frame" : attributes ? (attributes.willReadFrequently ? "quick canvas" : "canvas") : "other");
		return copy.call(this, from, ...rest);
	};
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
		await clear();
		await page.key("Space");
		await page.until(() => editor.report().playhead > 1.5 * 120000, "the film to play", 20000);
		const playing = await sentNow();
		await clear();
		await page.key("Space");
		await page.wait(1200);
		const resting = await sentNow();
		equal([playing.frame ?? 0, playing.canvas ?? 0].join(), "0,0", "frames and canvases that take long, while it plays");
		// What stands still is made as an export is.
		if (!(resting.frame >= 1 && resting.canvas >= 1)) throw Error(`at rest it got ${JSON.stringify(resting)}`);
		return `playing ${JSON.stringify(playing)}, at rest ${JSON.stringify(resting)}`;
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
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
