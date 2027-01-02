// Sound work by hand: compressor styles, effect order, copy to neighbours, ducking under speech, export the sound alone, and
// what is in that file: no click where a clip was cut, no break where many loud clips play at once.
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
/** A cut where the wave of 440 Hz is at its top. */
const CUT = Math.round((0.5 + 1 / 1760) * S);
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
			track("tone", "One", "audio", [sound("l1", "Loud one", "a3", 13, 1), { ...sound("cut", "Cut", "a4", 15, 1), sourceDuration: 2 * S, trimStart: CUT, trimEnd: S - CUT }]),
			track("tother", "Other", "audio", [sound("l2", "Loud other", "a3", 13, 1)]),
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
		{ id: "a3", name: "loud.wav", kind: "audio", duration: 1, audio: 1, bytes: wav(1, tone(0.9), 48000) },
		{ id: "a4", name: "tone.wav", kind: "audio", duration: 2, audio: 1, bytes: wav(2, tone(0.5), 48000) },
	]);
	// What comes to the loudspeaker is listened to.
	const prepare = () => {
		const { connect } = AudioNode.prototype;
		AudioNode.prototype.connect = function (to, ...more) {
			if (to === this.context.destination && this.context instanceof AudioContext) connect.call(this, (window.atSpeaker ??= new AnalyserNode(this.context, { fftSize: 32768 })));
			return connect.call(this, to, ...more);
		};
	};
	const page = await first.another({ film: true, project: null, prepare });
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
		if (!line || line.y > compBox.y + 4 || line.y < compBox.y - 16) throw Error(`the line where it lands is at ${line?.y}, the heading at ${compBox.y}`);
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

	let samples = null;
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
		samples = new Float32Array(Uint8Array.from(execFileSync("ffmpeg", ["-v", "error", "-i", await file.path(), "-af", "pan=mono|c0=c0", "-f", "f32le", "-ar", "48000", "-"], { maxBuffer: 2 ** 28 })).buffer);
		return `${Number(format.duration).toFixed(2)} s`;
	});

	const part16 = (from, to) => samples.subarray(Math.round(from * 48000), Math.round(to * 48000));
	const highest = (list) => list.reduce((most, x) => Math.max(most, Math.abs(x)), 0);

	await check("a clip that was cut in the middle of a tone begins and ends without a click", () => {
		const around = part16(14.9, 16.1);
		let step = 0;
		for (let i = 1; i < around.length; i++) step = Math.max(step, Math.abs(around[i] - around[i - 1]));
		// The tone's own steps are 0.029.
		if (!(step < 0.035) || Math.abs(highest(around) - 0.5) > 0.01) throw Error(`a step of ${step.toFixed(3)}, as loud as ${highest(around).toFixed(2)}`);
		return `steps up to ${step.toFixed(3)}`;
	});

	await check("two loud clips at once stay below full level, in the file and in the preview", async () => {
		const loud = part16(13, 14);
		const full = loud.filter((x) => Math.abs(x) > 0.98).length;
		if (full || highest(loud) < 0.9) throw Error(`${full} samples at the top, the highest ${highest(loud).toFixed(3)}`);
		await page.go(13);
		await page.wait(300);
		await page.key("Space");
		await page.until(() => editor.report().playhead > 13.7 * 120000, "the film to play", 8000);
		const heard = await tab.evaluate(() => {
			const all = new Float32Array(window.atSpeaker.fftSize);
			window.atSpeaker.getFloatTimeDomainData(all);
			return all.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
		});
		await page.key("Space");
		if (!(heard > 0.9 && heard < 0.98)) throw Error(`the preview goes up to ${heard.toFixed(3)}`);
		return `${highest(loud).toFixed(3)} in the file, ${heard.toFixed(3)} in the preview`;
	});

	await page.noErrors();
	await page.close();
}
