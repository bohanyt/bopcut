// Sound work by hand: compressor styles, effect order, copy to neighbours, ducking under speech, export the sound alone.
import { execFileSync } from "node:child_process";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { talk, tone, wav } from "../lib/sounds.mjs";

export const seconds = 90;

const S = 120_000;
const sound = (id, name, mediaId, start, duration) => ({
	id,
	name,
	type: "audio",
	sourceType: "upload",
	mediaId,
	startTime: start * S,
	duration: duration * S,
	sourceDuration: duration * S,
	trimStart: 0,
	trimEnd: 0,
	params: {},
});
const caption = (id, name, startMs, words) => ({
	id,
	name,
	type: "text",
	startTime: startMs * 120,
	duration: 1500 * 120,
	trimStart: 0,
	trimEnd: 0,
	params: { content: words.join(" "), fontFamily: "Arial", fontSize: 5, color: "#ffffff" },
	caption: { approximate: false, words: words.map((text, i) => ({ text, start: i * 0.45, end: (i + 1) * 0.45 })) },
});
const FILM = project("Sound work", [
	scene(
		"s",
		"Main scene",
		[
			track("tc", "Captions", "text", [
				caption("cap1", "Line one here", 500, ["Line", "one", "here"]),
				caption("cap2", "Line two here", 2000, ["Line", "two", "here"]),
			]),
		],
		track("tv", "Video", "video", []),
		[
			track("tvoice", "Voice", "audio", [sound("v1", "Take", "a1", 0, 10)]),
			track("tmusic", "Music", "audio", [sound("m1", "Bed", "a2", 0, 6), sound("m2", "Later bed", "a2", 7, 5)]),
		],
		{ isMain: true },
	),
]);

const STYLES = ["podcast voice", "smooth voice-over", "catch sudden shouts", "only peaks"];

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `soundwork-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(FILM));
	steps.fill(id, [
		{ id: "a1", name: "take.wav", kind: "audio", duration: 10, audio: 1, bytes: wav(10, talk()) },
		{ id: "a2", name: "bed.wav", kind: "audio", duration: 12, audio: 1, bytes: wav(12, tone(0.08)) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	await page.openShared(id);
	await page.settle();
	await page.readZoom();
	await tab.evaluate(() => { window.showSaveFilePicker = undefined; });

	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const clipOf = async (name) => {
		const { overlay, main, audio } = (await read()).scenes[0].tracks;
		const clip = [...overlay, main, ...audio].flatMap((row) => row.elements).find((one) => one.name === name);
		if (!clip) throw Error(`no clip ${name}`);
		return clip;
	};
	const timelineSeconds = async () => {
		const { overlay, main, audio } = (await read()).scenes[0].tracks;
		let end = 0;
		for (const clip of [...overlay, main, ...audio].flatMap((row) => row.elements))
			end = Math.max(end, (clip.startTime + clip.duration) / S);
		return end;
	};
	const params = async (name) => (await clipOf(name)).params;
	const chain = async (name) => (await params(name)).audioChain ?? "";
	const part = (key) => tab.locator(`#settings [data-key="${key}"]`);
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const settles = async (passes, what, tries = 80) => {
		for (let i = 0; i < tries; i++) {
			if (await passes()) return;
			await page.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}"`);
	};
	const undo = () => page.key("Control+z");
	const addEffect = async (title) => {
		const pick = tab.locator('#settings select[aria-label="Add an effect"]').first();
		await pick.waitFor({ timeout: 8000 });
		const options = await pick.locator("option").allTextContents();
		const label = options.find((one) => one.toLowerCase() === title.toLowerCase()) ?? options.find((one) => one.toLowerCase().includes(title.toLowerCase()));
		if (!label) throw Error(`no "${title}" among ${options.filter(Boolean).join(", ")}`);
		await pick.selectOption({ label });
		await page.wait(200);
	};
	const volumeHere = () =>
		tab.locator('#settings [data-key="volumeHere"] input').first().inputValue().then((text) => {
			const x = Number(text);
			if (!Number.isFinite(x)) throw Error(`volume at the playhead is "${text}"`);
			return x;
		});


	await settles(async () => !/still starting/i.test(await note()), "the preview", 200);
	await page.until(() => editor.picture(), "the preview", 20000);

	const clearEffects = async () => {
		await select("Take");
		if (await part("clear").count()) {
			await part("clear").click();
			await page.wait(200);
		}
	};

	await check("each compressor style changes the settings, and one undo goes back", async () => {
		await select("Take");
		await addEffect("compressor");
		await part("fx:comp").click();
		await page.wait(150);
		for (const style of STYLES) {
			const before = { ...(await params("Take")) };
			await tab.locator('#settings [data-key="style:comp"] select').selectOption(style);
			await page.wait(200);
			const after = await params("Take");
			if (JSON.stringify(after) === JSON.stringify(before)) throw Error(`style "${style}" changed nothing`);
			await undo();
			equal(JSON.stringify(await params("Take")), JSON.stringify(before), `after undo from "${style}"`);
		}
		await page.look("compressor-styles");
		await undo();
	});

	await check("two effects: the second ends up above the first in the project (Earlier)", async () => {
		await clearEffects();
		await addEffect("compressor");
		await addEffect("reverb");
		equal(await chain("Take"), "comp,rev", "order after add");
		await part("fx:rev").click();
		await part("fx:comp").click();
		await part("up:rev").waitFor({ timeout: 5000 });
		const before = await chain("Take");
		await part("up:rev").click();
		await page.wait(250);
		equal(await chain("Take"), "rev,comp", `order (was ${before})`);
		await clearEffects();
	});

	await check("two effects: drag the second heading above the first", async () => {
		await clearEffects();
		await addEffect("compressor");
		await addEffect("reverb");
		equal(await chain("Take"), "comp,rev", "order after add");
		await part("fx:rev").click();
		await part("fx:comp").click();
		const rev = tab.locator('#settings [data-key="fx:rev"]');
		const comp = tab.locator('#settings [data-key="fx:comp"]');
		const revBox = await rev.boundingBox();
		const compBox = await comp.boundingBox();
		if (!revBox || !compBox) throw Error("effect headings not found for drag");
		await page.wait(150);
		await tab.mouse.move(revBox.x + revBox.width / 2, revBox.y + revBox.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(compBox.x + compBox.width / 2, compBox.y + 2, { steps: 12 });
		const line = await tab.locator("#settings .lands").boundingBox();
		if (!line || Math.abs(line.y - compBox.y) > 4) throw Error(`the line where it lands is at ${line?.y}, the heading at ${compBox.y}`);
		// Escape lets go of it, and the heading is not folded by the click that comes after.
		await tab.keyboard.press("Escape");
		await tab.mouse.up();
		await page.wait(200);
		equal(await chain("Take"), "comp,rev", "order after Escape");
		equal(await tab.locator("#settings .lands").count(), 0, "lines after Escape");
		await tab.mouse.move(revBox.x + revBox.width / 2, revBox.y + revBox.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(compBox.x + compBox.width / 2, compBox.y + 2, { steps: 12 });
		await tab.mouse.up();
		await page.wait(300);
		equal(await chain("Take"), "rev,comp", "order after drag");
		await undo();
		equal(await chain("Take"), "comp,rev", "order after one undo from drag");
		await clearEffects();
	});

	const clearClip = async (name) => {
		await select(name);
		if (await part("clear").count()) {
			await part("clear").click();
			await page.wait(200);
		}
	};

	await check("one press copies this clip's effects to the other clips on its track", async () => {
		await clearClip("Bed");
		await addEffect("compressor");
		await addEffect("robot");
		const onBed = await chain("Bed");
		equal(onBed.includes("comp"), true, "compressor on Bed");
		equal((await chain("Later bed")), "", "Later bed plain");
		const copy = part("copy");
		await copy.waitFor({ timeout: 5000 });
		await copy.click();
		await page.wait(300);
		equal(await chain("Later bed"), onBed, "Later bed matches Bed");
		await undo();
		await clearClip("Bed");
	});

	await check("music goes quieter while somebody speaks and comes back after", async () => {
		await select("Bed");
		await part("duck").click();
		await settles(async () => JSON.stringify((await clipOf("Bed")).animations ?? "").includes("-duck-"), "duck keys");
		const loudnessAt = async (ms) => {
			await page.seek(ms);
			await select("Bed");
			await page.wait(200);
			await settles(async () => (await part("volumeHere").count()) > 0, "volume at the playhead");
			return volumeHere();
		};
		const during = await loudnessAt(1000);
		const after = await loudnessAt(5000);
		if (!(during < after - 2)) throw Error(`during speech ${during} dB, after ${after} dB`);
		await page.look("ducking");
		return `${during.toFixed(1)} dB while speaking, ${after.toFixed(1)} dB between lines`;
	});

	await check("the sound alone is exported as long as the timeline", async () => {
		const end = await timelineSeconds();
		await page.press("Export", "#head");
		const line = () => tab.textContent("#export footer .line");
		await settles(async () => /^About/.test(await line()) && (await tab.locator("#export .go").isEnabled()), "export plan", 400);
		await tab.locator('#export select[aria-label="Format"]').selectOption("wav");
		await page.wait(200);
		await settles(async () => /^About/.test(await line()) && (await tab.locator("#export .go").isEnabled()), "wav plan", 200);
		await page.look("export-wav");
		const download = tab.waitForEvent("download", { timeout: 60000 });
		await tab.locator("#export .go").click();
		const file = await download.catch(async () => {
			throw Error(`no file. The window says "${await line()}"`);
		});
		const { format } = JSON.parse(
			execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "format=duration", await file.path()]),
		);
		if (Math.abs(format.duration - end) > 0.08) throw Error(`file is ${format.duration} s, timeline ${end} s`);
		await page.key("Escape");
		return `${Number(format.duration).toFixed(2)} s`;
	});

	await page.noErrors();
	await page.close();
}
