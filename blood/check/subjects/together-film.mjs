// A person and an agent in one project at once, with the film itself: it plays, or is exported, while the agent sends
// its operations. together.mjs has the rest. It needs WebGPU and the video in FILM, see blood.yml.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal, sameColor } from "../lib/checks.mjs";
import { project, scene, track, video } from "../lib/project.mjs";
import { allTheSame } from "../lib/same.mjs";
import { wav } from "../lib/sounds.mjs";

export const seconds = 90;

const S = 120_000;
const [RED, GREEN, BLUE] = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
const clip = (id, name, what, start, length) => ({ id, name, ...what, startTime: start * S, duration: length * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: (6 - length) * S, params: {} });
const words = (id, content, start, length) => ({ id, name: content, type: "text", startTime: start * S, duration: length * S, trimStart: 0, trimEnd: 0, params: { content, fontSize: 5 } });
const tone = { type: "audio", sourceType: "upload", mediaId: "a1" };
/** Red, green and blue for two seconds each, twice, and another cut that is only blue. */
const FILM = project("Together", [
	scene(
		"s",
		"Main scene",
		[track("t1", "Words", "text", [words("x1", "First", 0, 1), words("x2", "Last", 9, 2)])],
		track("t2", "Video", "video", [clip("c1", "Colors", video("v1"), 0, 6), clip("c2", "Again", video("v1"), 6, 6)]),
		[track("t3", "Tone", "audio", [clip("a", "Tone", tone, 0, 6), clip("b", "Tone two", tone, 6, 6)])],
		{ isMain: true },
	),
	scene("blue", "Blue", [], track("b2", "Video", "video", [{ ...clip("only", "Only blue", video("v1"), 0, 2), trimStart: 4 * S, trimEnd: 0 }]), []),
]);

export default async function (first, check, { steps }) {
	if (!steps || !process.env.FILM) {
		await check("the server of the steps runs, and there is a film", () => {
			throw Error("CORE_WASM or FILM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const where = () => tab.evaluate(() => editor.where());
	const arrived = (text) => page.until((text) => editor.projectText().includes(text), `"${text}" in the page`, 8000, text);
	const open = async (id) => {
		await steps.make(id, JSON.stringify({ ...FILM, metadata: { id, name: "Together" }, settings: { ...FILM.settings, ripplesMain: true } }));
		steps.fill(id, [
			{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
			{ id: "a1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, (at) => 0.05 * Math.sin(at * 220 * 2 * Math.PI)) },
		]);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
	};
	const id = `play-${Date.now().toString(36)}`;

	await check("the film plays on while an agent sends ten operations, and nobody moves the person", async () => {
		await open(id);
		await page.press("Zoom in");
		const box = await page.clip("Again");
		await page.click(box.x + 20, box.y + box.height / 2);
		await page.go(1);
		await page.still("ready");
		await page.key("Space");
		await page.until(() => editor.picture()?.moving && editor.report().playhead > 1.6 * 120_000, "the film to play", 20000);
		const before = await where();
		await tab.evaluate(() => {
			window.went = [];
			const look = () => {
				const { playhead, playing } = editor.report();
				window.went.push([performance.now(), playhead / 120_000, playing]);
				if (window.went.length < 2000) requestAnimationFrame(look);
			};
			look();
		});
		await steps.edit(id, [
			// Before the playhead: all after it comes a second earlier.
			{ do: "trim", clip: "c1", end: 1 },
			{ do: "delete", clip: "a" },
			{ do: "text", clip: "x2", text: "THE END" },
			...["ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX"].map((text, i) => ({ do: "place", text, start: 1 + i, duration: 0.8, ...(i === 0 && { track: "new" }), id: `title-${i}` })),
			{ do: "transform", clip: "c2", opacity: 1, scale: 1.2 },
		]);
		await arrived("SIX");
		const from = (await page.report()).playhead / S;
		const seen = await page.still("while-it-plays");
		const to = (await page.report()).playhead / S;
		const middle = await seen(160, 40);
		await page.until((after) => editor.report().playhead > after * 120_000, "it to go on", 8000, Math.min(to + 0.4, 6.8));
		const now = await where();
		const { playing } = await page.report();
		equal(playing, true, `it plays (${await note()})`);
		equal((await tab.evaluate(() => editor.picture())).moving, true, "the film moves");
		await page.key("Space");
		const { playhead } = await page.report();
		// A pause goes to the nearest frame: only what was while it played counts.
		const went = (await tab.evaluate(() => window.went)).filter(([, , playing]) => playing);
		const jumps = went.slice(1).filter(([, at], i) => at < went[i][1] - 0.001);
		equal(jumps.length, 0, `times the playhead went back, as to ${jumps[0]?.[1]}`);
		for (const [i, [time, at]] of went.slice(1).entries()) if (at - went[i][1] > (time - went[i][0]) / 1000 + 0.5) throw Error(`the playhead jumped from ${went[i][1]} to ${at} s`);
		equal(now.picked.join(), before.picked.join(), "what is selected");
		equal(`${now.scene} ${now.zoom} ${now.scroll} ${now.down}`, `${before.scene} ${before.zoom} ${before.scroll} ${before.down}`, "the view");
		// A second of red, and then the second clip from its start.
		const color = (at) => (at < 3 ? RED : at < 5 ? GREEN : BLUE);
		const off = (one, other) => Math.max(...one.map((v, i) => Math.abs(v - other[i])));
		if (![color(from - 0.1), color(to + 0.1)].some((wanted) => off(middle, wanted) < 30)) throw Error(`rgb ${middle} between ${from} and ${to} s while it played`);
		const at = playhead / S;
		if (Math.min(...[3, 5, 7].map((edge) => Math.abs(at - edge))) > 0.1) {
			await page.until(() => editor.picture().left.sources + editor.picture().left.spaces === 0, "the picture", 15000);
			sameColor(await (await page.still("stopped"))(160, 40), color(at), `at ${at} s after it stopped`, 30);
		}
		return `from ${before.playhead / S} to ${at} s; ${await allTheSame(page, steps, id)}`;
	});

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "together-"));
	/** The color in the upper middle of a file at a second of it. */
	const colorIn = (file, at) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "crop=iw/4:ih/8:iw*3/8:ih/8,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
	const lengthOf = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-of", "csv=p=0", "-show_entries", "format=duration", file]).toString());
	const line = () => tab.textContent("#export footer .line");
	const planned = () => page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
	/** Presses the button of the window and answers the file. */
	const written = async (name, meanwhile) => {
		const coming = tab.waitForEvent("download", { timeout: 60000 });
		coming.catch(() => {});
		await tab.locator("#export .go").click();
		await page.until(() => document.querySelector("#export progress").value > 0, "the first pictures", 30000);
		await meanwhile?.();
		const file = await coming.catch(async () => {
			throw Error(`no file. The window says "${await line()}"`);
		});
		await file.saveAs(`${folder}/${name}.mp4`);
		return `${folder}/${name}.mp4`;
	};
	const openExport = async () => {
		if (await tab.locator("#export").evaluate((dialog) => dialog.open)) await page.key("Escape");
		await page.press("Export", "#head");
	};
	const small = async () => {
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		await tab.locator('#export select[aria-label="FPS"]').selectOption("24");
		await page.wait(300);
		await planned();
	};
	const films = `${id}-export`;

	await check("the film is the edit at the press, and what the agent does while it is written is there afterwards", async () => {
		await open(films);
		await tab.evaluate(() => (window.showSaveFilePicker = undefined));
		await openExport();
		await planned();
		await small();
		// The window is open, and the agent goes on: the end of the film is another one now.
		await steps.edit(films, [{ do: "trim", clip: "c1", end: 1 }, { do: "trim", clip: "c2", end: 4 }, { do: "delete", clip: "b" }, { do: "delete", clip: "x2" }, { do: "trim", clip: "a", end: 3 }]);
		await page.until(() => editor.report().length === 4 * 120_000, "the shorter film");
		await page.wait(300);
		const file = await written("press", async () => {
			await steps.edit(films, [{ do: "delete", clip: "c1", ripple: true }, { do: "place", text: "TOO LATE", start: 0, duration: 3, id: "late" }]);
			await arrived("TOO LATE");
		});
		const long = lengthOf(file);
		if (Math.abs(long - 4) > 0.1) throw Error(`the file is ${long} s long, and the film was 4 s at the press`);
		sameColor(colorIn(file, 0.5), RED, "the file at 0.5 s", 40);
		sameColor(colorIn(file, 2.5), RED, "the file at 2.5 s", 40);
		sameColor(colorIn(file, 3.5), GREEN, "the file at 3.5 s", 40);
		await page.until(() => !/Looking through/.test(document.querySelector("#export footer .line")?.textContent), "the end of the look through the file", 30000);
		await page.key("Escape");
		equal((await page.report()).length, 3 * S, "the film afterwards");
		return `${long} s; ${await allTheSame(page, steps, films)}`;
	});

	await check("a film with the place to save it chosen late is the edit at the press too", async () => {
		await tab.evaluate(() => {
			window.showSaveFilePicker = async () => {
				window.picks = true;
				await new Promise((done) => (window.picked = done));
				return (await navigator.storage.getDirectory()).getFileHandle("late.mp4", { create: true });
			};
		});
		await openExport();
		await planned();
		await small();
		await tab.locator("#export .go").click();
		await page.until(() => window.picks, "the window to choose a place");
		await steps.edit(films, [{ do: "trim", clip: "c2", end: 1 }, { do: "text", clip: "late", text: "EVEN LATER" }]);
		await arrived("EVEN LATER");
		await tab.evaluate(() => window.picked());
		await page.until(() => /^Done/.test(document.querySelector("#export footer .line")?.textContent), "the end of it", 60000).catch(async (error) => {
			throw Error(`${error.message}: the window says "${await line()}"`);
		});
		const bytes = await tab.evaluate(async () => {
			const file = await (await (await navigator.storage.getDirectory()).getFileHandle("late.mp4")).getFile();
			return [...new Uint8Array(await file.arrayBuffer())];
		});
		const file = `${folder}/late.mp4`;
		fs.writeFileSync(file, Buffer.from(bytes));
		const long = lengthOf(file);
		if (Math.abs(long - 3) > 0.1) throw Error(`the file is ${long} s long, and the film was 3 s at the press (${await line()})`);
		sameColor(colorIn(file, 2.5), GREEN, "the file at 2.5 s", 40);
		await tab.evaluate(() => (window.showSaveFilePicker = undefined));
		await page.until(() => !/Looking through/.test(document.querySelector("#export footer .line")?.textContent), "the end of the look through the file", 30000);
		await page.key("Escape");
		return allTheSame(page, steps, films);
	});

	await check("the cut the person sees is exported, also when the agent opened another one", async () => {
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
			editor.send({ kind: "openCut", scene: "blue" });
		});
		await steps.edit(films, [{ do: "scenes.open", scene: "s" }, { do: "text", clip: "x1", text: "IN MAIN" }]);
		await arrived("IN MAIN");
		equal((await where()).scene, "blue", "the cut the person sees");
		await openExport();
		await planned();
		await small();
		const file = await written("cut");
		const long = lengthOf(file);
		if (Math.abs(long - 2) > 0.1) throw Error(`the file is ${long} s long, and the cut 2 s`);
		sameColor(colorIn(file, 0.5), BLUE, "the file at 0.5 s", 40);
		sameColor(colorIn(file, 1.5), BLUE, "the file at 1.5 s", 40);
		await page.key("Escape");
		return allTheSame(page, steps, films);
	});

	await check("no errors in the page of the film", () => page.noErrors());
	fs.rmSync(folder, { recursive: true, force: true });
	await page.close();
}
