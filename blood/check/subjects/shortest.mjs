// The shortest good way from a recording to a short, for an AI that has only what the editor's tools tell it: two
// guides, two lists of operations, a look and a file. It is sent over the protocol as an outside program does it, and
// what it reads is counted. Then a person changes things by hand, and the AI goes on without touching them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownBrowser } from "../../server/films.js";
import { equal } from "../lib/checks.mjs";

export const seconds = 240;

/** What an agent may need up to the first look: calls, and bytes of text. */
const [MOST_CALLS, MOST_READ] = [4, 6000];
/** The face of the recording, a red box in its corner: left, top, width, height as shares. */
const FACE = [0.02, 0.65, 0.25, 0.32];
const LINES = [[0.5, 2, "okay chat look"], [4, 6, "wait what is that"], [7, 8.5, "it just exploded"], [10, 12, "nine thousand points"], [15, 17, "I did not touch it"]];

/** A game that is green all over, with the face in a corner, and its subtitles beside it. */
function recording() {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "recording-"));
	try {
		const [x, y, w, h] = FACE.map((share, i) => Math.round(share * (i % 2 ? 360 : 640)));
		execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=0x20a040:s=640x360:r=30:d=20", "-f", "lavfi", "-i", "sine=300:d=20", "-vf", `drawbox=${x}:${y}:${w}:${h}:0xe02020:fill`, "-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", `${folder}/a.mp4`]);
		return fs.readFileSync(`${folder}/a.mp4`);
	} finally {
		fs.rmSync(folder, { recursive: true, force: true });
	}
}
const clock = (second) => `00:00:${String(Math.floor(second)).padStart(2, "0")},${String(Math.round((second % 1) * 1000)).padStart(3, "0")}`;
const subtitles = LINES.map(([from, to, text], i) => `${i + 1}\n${clock(from)} --> ${clock(to)}\n${text}\n`).join("\n");

export default async function (first, check, { steps }) {
	if (!steps) throw Error("CORE_WASM is not set: see check/run.mjs");
	// The film is drawn by a browser nobody sees, also where a subject before this one did without.
	steps.filmedBy([...ownBrowser(), "--no-sandbox", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)]);
	const call = await steps.tools("A small model");
	let [calls, read] = [0, 0];
	const ask = async (tool, given = {}) => {
		const answer = await call(tool, given);
		calls += 1;
		read += Buffer.byteLength(answer.text);
		if (answer.isError) throw Error(`${tool} was refused: ${answer.text.trim().split("\n").slice(-3).join(" / ").slice(0, 600)}`);
		return answer;
	};
	/** What color a point of a picture is, by shares of it. */
	const colorsOf = (of, picture, points) =>
		of.eye.evaluate(async ([base64, points]) => {
			const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
			const ink = new OffscreenCanvas(image.width, image.height).getContext("2d");
			ink.drawImage(image, 0, 0);
			return points.map(([x, y]) => [...ink.getImageData(Math.round(x * image.width), Math.round(y * image.height), 1, 1).data.slice(0, 3)]);
		}, [picture.toString("base64"), points]);
	const isRed = ([r, g, b]) => r > 180 && g < 80 && b < 80;
	const isGreen = ([r, g, b]) => g > 120 && r < 90 && b < 110;
	const project = "game";
	let page = null;

	await check("a person opens a folder, and the first guide names the files in it and the recipe", async () => {
		steps.footage("Stream", { "stream.mp4": recording(), "stream.srt": subtitles });
		// Any project will do to open a folder.
		await steps.make("other", JSON.stringify({ ...(await first.tab.evaluate(() => JSON.parse(editor.projectText()))), id: "other" }));
		page = await first.another({ film: true, project: null });
		await page.tab.evaluate((id) => editor.openShared(id), "other");
		await page.settle();
		await page.press("Media", "#tabs");
		await page.press("Open folder", "#bin");
		await page.tab.locator("#bin .tile", { hasText: "stream.mp4" }).first().waitFor();
		const { text } = await ask("guide");
		if (!/\ngame: with your face\n/.test(text) || !text.includes('"stream.mp4"')) throw Error(`the first guide says ${text}`);
	});

	await check("one recipe and two lists make a short with game, face, captions and a label, and no call is refused", async () => {
		const { text: recipe } = await ask("guide", { topic: "game" });
		for (const name of ["text.hear", "media.look", "place.halves", "text.caption", "text.title", "view"]) if (!recipe.includes(`"do":"${name}"`)) throw Error(`the recipe has no ${name}`);
		const begun = await ask("do", {
			ops: [{ do: "new", name: "Game", shape: "tall" }, { do: "media.add", path: "stream.mp4" }, { do: "media.words", media: "stream", path: "stream.srt" }, { do: "media.said", media: "stream" }, { do: "media.look", media: "stream", at: 5, grid: true }],
		});
		if (!begun.text.includes('"stream.srt" lies beside it')) throw Error("nobody says that its words lie beside it");
		equal(begun.pictures.length, 1, "pictures of the recording");
		const made = await ask("do", {
			project,
			ops: [
				{ do: "place", media: "stream", parts: [[6.9, 8.8], [0.3, 2.2], [3.8, 6.2], [9.8, 11.4]], id: "part" },
				{ do: "freeze", clip: "part-1", at: { after: "exploded" }, duration: 1 },
				{ do: "place.halves", media: "stream", face: FACE },
				{ do: "text.caption", media: "stream", count: 2, size: 6, y: 0 },
				{ do: "text.mark", words: ["thousand"], color: "#ffffff" },
				{ do: "text.title", text: "EARLIER", start: { clip: "part-2" }, duration: 1.5, size: 7, y: -600, id: "label" },
				{ do: "check" },
				{ do: "view", at: [3.5] },
			],
		});
		equal(made.pictures.length, 1, "pictures of the film");
		fs.writeFileSync("check/pictures/shortest.png", made.pictures[0]);
		// The edge of the sheet is 12 points, and its number stands over the picture.
		const [left, right, face, sides] = await colorsOf(page, made.pictures[0], [[0.06, 0.4], [0.94, 0.4], [0.5, 0.8], [0.08, 0.9]]);
		if (!isGreen(left) || !isGreen(right)) throw Error(`the game above is ${left} on the left and ${right} on the right: the face shows in it`);
		if (!isRed(face) || !isRed(sides)) throw Error(`the face below is ${face}, and ${sides} at its edge`);
		if (calls > MOST_CALLS || read > MOST_READ) throw Error(`it took ${calls} calls and ${read} bytes to read, and ${MOST_CALLS} and ${MOST_READ} are enough`);
		return `${calls} calls, ${read} bytes`;
	});

	await check("what a person changes by hand is told to the AI and stays, and the AI goes on beside it", async () => {
		const { tab } = page;
		await tab.evaluate((id) => editor.openShared(id), project);
		await page.settle();
		const box = await page.clip("EARLIER");
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
		const words = tab.locator("#settings textarea").first();
		await words.fill("TWO MINUTES EARLIER");
		await words.press("Tab");
		await page.settled();
		// "This" and "here" of a person who talks to the AI: the page says it once nothing moves.
		await page.wait(1200);
		// The browser nobody sees opens the project as well, and is not where the person is.
		const meanwhile = await ask("do", { project, ops: [{ do: "view", at: [0.5] }] });
		equal(meanwhile.pictures.length, 1, "pictures of the film");
		const { text } = await ask("read", { project });
		if (!/\nThe person is at [\d.]+ s and has selected label: that is "here" and "this"\.$/.test(text)) throw Error(`read does not say what the person selected: ${text.slice(-300)}`);
		if (!/\nThe person changed: text of label\. Leave that as it is\./.test(text)) throw Error(`read does not say what the person changed: ${text.slice(-300)}`);
		const no = await call("do", { project, ops: [{ do: "text.fix", clip: "label", text: "BEFORE" }] });
		if (!no.isError || !/Leave it as it is and go on with the rest\. Only when the person asks/.test(no.text)) throw Error(`the AI is told: ${no.text}`);
		// All that check finds is sent as it says so, and is over then.
		const found = (await ask("check", { project })).text;
		const ops = [...found.matchAll(/\{"do":"trim"[^}]*\}/g)].map(([op]) => JSON.parse(op));
		if (!ops.length) throw Error(`no word is cut off, and "points" was: ${found}`);
		await ask("do", { project, ops: [...ops, { do: "transform", clip: "label", y: -500 }] });
		const left = (await ask("check", { project })).text;
		if (/cut off/.test(left)) throw Error(`after that: ${left}`);
		await page.settled();
		equal(await tab.evaluate(() => [...document.querySelectorAll("#access button")].filter((one) => one.ariaLabel.startsWith("TWO MINUTES EARLIER, ")).length), 1, "labels with the person's words");
	});

	await check("the AI gives the person a file, and looks at it", async () => {
		for (;;) {
			const made = await call("do", { project, ops: [{ do: "export.video", size: 540, from: 0, to: 1 }] });
			if (made.isError && /still being made/.test(made.text)) continue;
			if (made.isError) throw Error(made.text);
			const [, file] = /The file is at (.*\.mp4)\. Tell the person where\./.exec(made.text) ?? [];
			if (!file || !fs.existsSync(file)) throw Error(`there is no file: ${made.text}`);
			equal(made.pictures.length, 1, "pictures of it");
			break;
		}
	});

	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
