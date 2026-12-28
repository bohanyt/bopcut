// The preview with the real drawer and the real sound (web/screen.js): a project of the server with a video
// and a tone, whose bytes come from there. It needs WebGPU, and the video in FILM: see run.mjs.
import fs from "node:fs";
import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, RULER } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";

export const seconds = 120;

const S = 120_000;
const whole = { trimStart: 0, trimEnd: 0, params: {} };
const TALK = project("Colors", [
	scene(
		"s",
		"Main scene",
		[
			track("t1", "Words", "text", [
				{ id: "x1", name: "Words", type: "text", startTime: 4 * S, duration: 2 * S, ...whole, params: { content: "WORDS", fontSize: 30, fontWeight: "bold", color: "#ffffff" } },
			]),
		],
		track("t2", "Video", "video", [
			{ id: "c1", name: "Colors", type: "video", mediaId: "v1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole },
		]),
		[
			track("t3", "Tone", "audio", [
				{ id: "c2", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, ...whole, params: { volume: -20 } },
			]),
		],
		{ isMain: true },
	),
]);

/** Six seconds of a quiet tone as a WAV file. */
function tone() {
	const samples = 6 * 8000;
	const wav = Buffer.alloc(44 + samples);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(8000, 24);
	wav.writeUInt32LE(8000, 28);
	wav.writeUInt16LE(1, 32);
	wav.writeUInt16LE(8, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples, 40);
	for (let i = 0; i < samples; i++) wav[44 + i] = Math.round(128 + 8 * Math.sin((i * 220 * 2 * Math.PI) / 8000));
	return wav;
}

export default async function (first, check, { steps }) {
	const id = "film";
	await steps.make(id, JSON.stringify(TALK));
	steps.fill(id, [
		{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
		{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: tone() },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const film = () => tab.evaluate(() => editor.picture());
	/** Waits until nothing of the picture is missing, and answers the colour at a place of it, in shares. */
	const seen = async (name, x = 0.1, y = 0.1) => {
		await page.wait(200);
		await page.until(
			() => {
				const { left } = editor.picture() ?? {};
				return left && left.sources + left.spaces === 0;
			},
			"the whole picture",
			15000,
		).catch(async (error) => {
			throw Error(`${error.message}: ${JSON.stringify(await film())}`);
		});
		const box = await tab.locator("#preview").boundingBox();
		return (await page.look(name))(box.x + box.width * x, box.y + box.height * y);
	};

	await check("the preview draws the film of the server's project", async () => {
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
		await page.seek(1000);
		sameColor(await seen("red"), [255, 0, 0], "at 1 s", 24);
		await page.seek(3000);
		sameColor(await seen("green"), [0, 255, 0], "at 3 s", 24);
		equal(JSON.stringify((await film()).notes), "[]", "what is not as it should be");
	});

	await check("a text stands in it, and goes with its clip", async () => {
		await page.seek(5000);
		sameColor(await seen("words"), [0, 0, 255], "beside the text", 24);
		const box = await tab.locator("#preview").boundingBox();
		const white = async (name) => {
			await seen(name);
			let count = 0;
			const at = await page.look(name);
			// Letters are white, the video behind them is blue.
			for (let i = 0; i <= 40; i++) {
				const [red] = await at(box.x + box.width * (0.2 + (0.6 * i) / 40), box.y + box.height / 2);
				if (red > 200) count++;
			}
			return count;
		};
		if (!((await white("words-there")) > 4)) throw Error("no letters in the middle");
		const clip = await page.clip("Words");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.key("Delete");
		equal(await white("words-gone"), 0, "letters after the clip was deleted");
		await page.key("Control+z");
		if (!((await white("words-back")) > 4)) throw Error("no letters after undo");
	});

	await check("it plays with the sound as its clock, and stops", async () => {
		await page.seek(1500);
		const began = Date.now();
		await tab.keyboard.press("Space");
		await page.until(() => editor.report().playhead > 2.6 * 120_000, "the playhead at 2.6 s", 15000);
		const took = Date.now() - began;
		await page.look("playing");
		await page.key("Space");
		const { playhead, playing } = await page.report();
		equal(playing, false, "playing after the second Space");
		await page.wait(300);
		equal((await page.report()).playhead, playhead, "the playhead after that");
		equal((await film()).moving, false, "the film moves");
		if (took < 1000) throw Error(`1.1 s of film in ${took} ms`);
		sameColor(await seen("stopped"), playhead < 4 * S ? [0, 255, 0] : [0, 0, 255], "where it stopped", 24);
		return `1.1 s in ${took} ms`;
	});

	await check("it ends at the end of the film", async () => {
		await page.seek(5500);
		await page.key("Space");
		await page.until(() => !editor.report().playing, "the end", 15000);
		equal((await page.report()).playhead, 6 * S, "the playhead");
	});

	await check("a cover takes its picture out of the video", async () => {
		await page.seek(3000);
		await page.press("Scenes", "#tabs");
		await page.press("Make a cover", "#bin");
		const hasPicture = () => JSON.parse(editor.projectText()).scenes.slice(1).flatMap(({ tracks }) => [tracks.main, ...tracks.overlay]).flatMap((row) => row.elements).some((one) => one.type === "image");
		await page.until(hasPicture, "a cut with a picture", 15000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.evaluate(() => document.querySelector("#note")?.textContent)}"`);
		});
		sameColor(await seen("cover", 0.02, 0.02), [0, 255, 0], "the frame at 3 s", 40);
	});

	await check("another project takes the place of this one", async () => {
		const other = JSON.parse(JSON.stringify(TALK));
		other.scenes[0].tracks.overlay = [];
		other.scenes[0].tracks.main.elements[0].trimStart = 4 * S;
		other.scenes[0].tracks.main.elements[0].duration = 2 * S;
		await steps.make(`${id}-2`, JSON.stringify(other));
		steps.fill(`${id}-2`, [{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), `${id}-2`), true, "opened");
		await page.settle();
		await page.click(FILM, RULER);
		await page.key("Home");
		sameColor(await seen("other"), [0, 0, 255], "at the start of the other", 24);
	});

	await page.noErrors();
	await page.close();
}
