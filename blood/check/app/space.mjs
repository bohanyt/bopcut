// Opens a project with a 3D scene in the packed editor, and compares the preview with the picture beside this file. A
// file of three.js that is not in the package is seen here: its address answers 404, and the scene stays empty.
//   PLAYWRIGHT=…/index.mjs node check/app/space.mjs http://127.0.0.1:4870 PICTURES
//   CHROME_ARGS  what the browser is started with, as the way to draw without a graphics card
// PICTURES gets the picture of the preview as space.png, and as it is compared as space-small.png. When a change is
// meant to look different, look at both and put the small one in the place of blood/check/app/space.png.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dice, person } from "../space/made-up.mjs";

const [, , at, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const KEPT = fileURLToPath(new URL("./space.png", import.meta.url));
/** How far the two pictures may be apart, of 255 on average: another version of the browser smooths edges differently. */
const APART = 4;
const [WIDE, HIGH] = [128, 72];
mkdirSync(pictures, { recursive: true });
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean) });
const page = await (await chrome.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" })).newPage();
const wrong = [];
page.on("pageerror", (error) => wrong.push(String(error)));
page.on("response", (answer) => answer.status() >= 400 && wrong.push(`${answer.status()} ${answer.url()}`));

async function agent(project, ops) {
	const answer = await fetch(`${at}/agent/mcp`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "do", arguments: { project, one: true, ops } } }),
	});
	const said = await answer.json();
	assert.ok(said.result && !said.result.isError, JSON.stringify(said));
	return said.result.content[0].text;
}

const ffmpeg = (input, ...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...input, ...args, "pipe:1"], { windowsHide: true, maxBuffer: 1 << 26 });
const pointsOf = (path) => ffmpeg(["-i", path], "-f", "rawvideo", "-pix_fmt", "rgb24");

/**
 * The picture under the playhead, small, as a file and its points. The drawer is asked for it: a program in place of a
 * card shows nothing on the canvas in the window.
 */
async function shown() {
	const png = await page.evaluate(async () => {
		const bitmap = await window.editor.still({ width: 640, height: 360 });
		const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
		canvas.getContext("2d").drawImage(bitmap, 0, 0);
		return canvas.toDataURL().split(",")[1];
	});
	writeFileSync(`${pictures}/space.png`, Buffer.from(png, "base64"));
	writeFileSync(`${pictures}/space-small.png`, ffmpeg(["-i", `${pictures}/space.png`], "-vf", `scale=${WIDE}:${HIGH}:flags=area`, "-f", "image2pipe", "-c:v", "png"));
	return pointsOf(`${pictures}/space-small.png`);
}

try {
	await page.goto(`${at}/`);
	await page.click("#new");
	await page.click('[data-mode=""]');
	await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
	const project = new URL(page.url()).searchParams.get("shared");
	const bring = async (name, body) => {
		const sent = await (await fetch(`${at}/media/${project}?name=${name}`, { method: "PUT", body })).json();
		assert.equal(sent.ok, true, JSON.stringify(sent));
		return sent.media;
	};
	const [ann, cube] = [await bring("ann.glb", person()), await bring("dice.glb", dice())];
	// Somebody, a thing and letters of metal, which mirror a room that comes with three.js, on a wet floor in the evening.
	console.log(
		await agent(project, [
			{ do: "model.add", media: ann, start: 0, duration: 3, id: "ann" },
			{ do: "text.title", text: "GOLD", start: 0, duration: 3, id: "gold" },
			{ do: "model.scene", clips: ["ann", "gold"], name: "Stage", id: "stage", ground: "#404a5a", wet: 0.8 },
			{ do: "model.add", scene: "stage", media: cube, id: "dice", x: -420, turn: 30, size: 0.6 },
			{ do: "model.letters", clip: "gold", look: "gold", depth: 45 },
			{ do: "model.light", scene: "stage", preset: "sunset" },
		]),
	);
	// As a person who comes back to it: everything loads anew.
	await page.waitForFunction(() => window.editor.projectText().includes("dice"), null, { timeout: 20000 });
	await page.reload();
	await page.waitForFunction(() => window.editor?.seat()?.online && window.editor.projectText().includes("dice"), null, { timeout: 60000 });
	await page.waitForFunction(() => "left" in (window.editor.picture() ?? {}), null, { timeout: 30000 });
	const kept = existsSync(KEPT) ? pointsOf(KEPT) : null;
	let apart = 255;
	let before = Buffer.alloc(0);
	for (let tries = 0; tries < 10 && wrong.length === 0; tries += 1) {
		await page.waitForTimeout(500);
		const now = await shown();
		if (kept) {
			assert.equal(now.length, kept.length);
			apart = now.reduce((sum, value, i) => sum + Math.abs(value - kept[i]), 0) / now.length;
			if (apart <= APART) break;
		} else if (now.equals(before)) break;
		before = now;
	}
	assert.deepEqual(wrong, []);
	assert.ok(kept, "there is no picture to compare with yet: look at space-small.png");
	console.log(`a 3D scene in the packed editor: ${apart.toFixed(2)} of 255 from the picture that is kept`);
	assert.ok(apart <= APART, `the 3D scene looks different: ${apart.toFixed(2)} of 255, and ${APART} are fine`);
	console.log("PASS  the 3D scene");
} finally {
	if (wrong.length) console.log(wrong.join("\n"));
	await chrome.close();
}
