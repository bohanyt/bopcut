// The sound tools by hand: pitch and voice styles, equalizer, saturation and reverb, ducking and loudness, and the
// effects of a track.
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { talk, tone, wav } from "../lib/sounds.mjs";

export const seconds = 180;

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
const VOICES = project("Voices", [
	scene(
		"s",
		"Main scene",
		[
			track("tc", "Captions", "text", [
				caption("cap1", "Line one here", 500, ["Line", "one", "here"]),
				caption("cap2", "Line two here", 2000, ["Line", "two", "here"]),
				caption("cap3", "Line three", 4500, ["Line", "three"]),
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

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `voices-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(VOICES));
	steps.fill(id, [
		{ id: "a1", name: "take.wav", kind: "audio", duration: 10, audio: 1, bytes: wav(10, talk()) },
		{ id: "a2", name: "bed.wav", kind: "audio", duration: 12, audio: 1, bytes: wav(12, tone(0.08)) },
	]);
	const page = await first.another({ project: null });
	const { tab } = page;
	await page.openShared(id);
	await page.settle();
	await page.readZoom();

	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const rows = async () => {
		const { overlay, main, audio } = (await read()).scenes[0].tracks;
		return [...overlay, main, ...audio];
	};
	const findClip = async (name) => (await rows()).flatMap((row) => row.elements).find((one) => one.name === name);
	const trackOf = async (name) => (await rows()).find((row) => row.name === name);
	const params = async (name) => (await findClip(name)).params;
	const part = (key) => tab.locator(`#settings [data-key="${key}"]`);
	const input = (label) => tab.locator(`#settings input[aria-label="${label}"]`);
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const becomes = async (find, what) => {
		for (let i = 0; i < 120; i++) {
			const got = await find();
			if (got) return got;
			await page.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}"`);
	};
	const undo = () => page.key("Control+z");
	const addEffect = async (value) => {
		await tab.locator('#settings select[aria-label="Add an effect"]').first().evaluate((el, value) => {
			el.value = value;
			el.dispatchEvent(new Event("change", { bubbles: true }));
		}, value);
		await page.wait(250);
	};
	const pitchOf = () => tab.locator('#settings [data-key="pitch"] input').first();

	await check("the pitch of a clip goes up and down", async () => {
		await select("Take");
		await page.look("sound-settings");
		const before = (await params("Take")).pitch ?? 0;
		await pitchOf().fill("3");
		await pitchOf().press("Enter");
		await page.wait(300);
		equal((await params("Take")).pitch ?? 0, 3, `pitch (${await note()})`);
		await undo();
		equal((await params("Take")).pitch ?? 0, before, "pitch after undo");
		return `${before} → 3`;
	});

	await check("one press makes a voice a squirrel's or a monster's, and a second press the recorded one", async () => {
		await select("Take");
		const pitch = async () => (await params("Take")).pitch ?? 0;
		for (const [key, wanted] of [["squirrel", 9], ["monster", -8], ["monster", 0]]) {
			await part(`voice:${key}`).click();
			await becomes(async () => (await pitch()) === wanted, `${key}: the pitch is ${await pitch()}, not ${wanted}`);
		}
		await undo();
		equal(await pitch(), -8, "pitch after one undo");
		await undo();
		await undo();
		equal(await pitch(), 0, "pitch after three");
	});

	await check("robot and radio change how the voice sounds", async () => {
		await select("Take");
		await addEffect("robot");
		await page.wait(200);
		equal((await params("Take")).audioEffect, "robot", `robot (${await note()})`);
		await tab.locator('#settings [data-key="set:fx:kind"] select').evaluate((el) => {
			el.value = "radio";
			el.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await page.wait(200);
		equal((await params("Take")).audioEffect, "radio", `radio (${await note()})`);
		await part("clear").click();
		await page.wait(200);
		equal((await params("Take")).audioChain ?? "", "", "plain again");
	});

	await check("the equalizer moves, a band goes off and on, and undo brings it back", async () => {
		await select("Take");
		await addEffect("equalizer");
		await page.wait(200);
		await part("fx:eq").click();
		await page.wait(200);
		const eqMid = tab.locator('#settings [data-key="set:eq:mid2Db"] input[type="range"]');
		const before = { ...(await params("Take")) };
		// The colors have a graph of their own.
		const graph = tab.locator("#settings .graph.wide");
		if (await graph.count()) {
			await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
			await page.wait(100);
			const box = await graph.boundingBox();
			const down = [box.x + box.width * 0.55, box.y + box.height * 0.45];
			const up = [down[0], box.y + box.height * 0.25];
			await tab.mouse.move(...down);
			await tab.mouse.down();
			await tab.mouse.move(...up, { steps: 8 });
			await tab.mouse.up();
		} else {
			const midField = tab.locator('#settings [data-key="set:eq:mid2Db"] input[type="text"]');
			await midField.fill("6");
			await midField.press("Enter");
		}
		await page.wait(400);
		const midDb = (await params("Take")).eqMid2Db ?? 0;
		if (!(midDb > 0.5)) throw Error(`eqMid2Db is ${midDb}`);
		await page.look("equalizer");
		for (const [style, lang, width, height] of [["bopcut", "id", 1100, 720], ["capcut", "en", 1920, 1080], ["capcut", "id", 1920, 1080]]) {
			await page.setStyle(style, lang);
			await tab.setViewportSize({ width, height });
			await page.wait(300);
			await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
			await page.wait(100);
			await page.look(`equalizer-${style}-${lang}-${width}`);
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await page.setStyle("plain", "en");
		await undo();
		equal((await params("Take")).eqMid2Db ?? 0, before.eqMid2Db ?? 0, "the middle after undo");
		equal((await params("Take")).eqMid2Hz ?? 1000, before.eqMid2Hz ?? 1000, "its pitch after the same undo");
		// To the side is another pitch.
		await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
		await page.wait(100);
		const dot = await tab.locator('#settings .graph [data-band="mid1"]').boundingBox();
		const at = [dot.x + dot.width / 2, dot.y + dot.height / 2];
		await page.drag(at, [at[0] - 20, at[1] + 20]);
		await page.wait(300);
		const low = await params("Take");
		if (!(low.eqMid1Hz < 290 && low.eqMid1Db < -2)) throw Error(`the low middle is at ${low.eqMid1Hz} Hz, ${low.eqMid1Db} dB`);
		equal(await tab.locator('#settings [data-key="set:eq:mid1Hz"] input[type="text"]').inputValue(), String(low.eqMid1Hz), "the number beside the graph");
		await undo();
		equal((await params("Take")).eqMid1Db ?? 0, before.eqMid1Db ?? 0, "the low middle after undo");
		await part("flip:eq:lowCut").click();
		equal((await params("Take")).eqLowCut, true, "low cut on");
		await part("flip:eq:lowCut").click();
		equal((await params("Take")).eqLowCut, false, "low cut off again");
		await undo();
		equal((await params("Take")).eqLowCut, true, "low cut back after undo");
		await part("out:eq").click();
	});

	await check("saturation and reverb are added, changed, and taken out", async () => {
		await select("Take");
		await addEffect("saturation");
		await page.wait(200);
		await part("fx:sat").click();
		const satSlider = tab.locator('#settings [data-key="set:sat:drive"] input[type="range"]');
		const satBox = await satSlider.boundingBox();
		await tab.mouse.move(satBox.x + satBox.width * 0.7, satBox.y + satBox.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(satBox.x + satBox.width * 0.9, satBox.y + satBox.height / 2, { steps: 6 });
		await tab.mouse.up();
		await page.wait(200);
		const driven = (await params("Take")).satDrive;
		if (!(driven > 5)) throw Error(`satDrive is ${driven}`);
		await addEffect("reverb");
		await page.wait(200);
		await part("fx:rev").click();
		const revMix = tab.locator('#settings [data-key="set:rev:mix"] input[type="range"]');
		const revBox = await revMix.boundingBox();
		await tab.mouse.move(revBox.x + revBox.width * 0.35, revBox.y + revBox.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(revBox.x + revBox.width * 0.55, revBox.y + revBox.height / 2, { steps: 6 });
		await tab.mouse.up();
		await page.wait(200);
		const mix = (await params("Take")).revMix;
		if (!(mix > 10)) throw Error(`revMix is ${mix}`);
		await part("out:sat").click();
		await part("out:rev").click();
		await page.wait(200);
		equal((await params("Take")).satOn ?? false, false, "no saturation");
		equal((await params("Take")).revOn ?? false, false, "no reverb");
		await undo();
		await undo();
	});

	await check("music ducks under speech and two clips are evened out", async () => {
		await select("Bed");
		const duck = part("duck");
		await duck.click();
		await becomes(async () => {
			const one = await findClip("Bed");
			const keys = JSON.stringify(one.animations ?? one.params);
			return keys.includes("-duck-") ? one : null;
		}, "duck did nothing");
		await duck.click();
		await page.wait(200);
		await select("Take");
		await page.press("As loud as a voice", "#settings");
		const voiceVol = await becomes(async () => {
			const v = (await params("Take")).volume;
			return v != null && v !== 0 ? v : null;
		}, "voice volume");
		await select("Bed");
		await page.press("As loud as music", "#settings");
		const musicVol = await becomes(async () => {
			const v = (await params("Bed")).volume;
			return v != null && v !== 0 ? v : null;
		}, "music volume");
		await undo();
		await undo();
		await undo();
		return `voice ${voiceVol?.toFixed?.(1) ?? voiceVol} dB, music ${musicVol?.toFixed?.(1) ?? musicVol} dB`;
	});

	await check("effects on a track reach a clip added later", async () => {
		await select("Bed");
		await tab.locator('#settings [data-key="bus:add"] select').selectOption("reverb");
		await page.wait(200);
		const bus = await trackOf("Music");
		if (!bus.audioFx?.revOn) throw Error(`track has no reverb: ${JSON.stringify(bus.audioFx)}`);
		const other = (await trackOf("Music")).elements.find((one) => one.id === "m2");
		if (!other) throw Error("no second music clip");
		equal((await trackOf("Music")).audioFx?.revOn, true, "the track still has reverb");
		equal(other.params.audioChain ?? "", "", "the other clip has no chain of its own");
		await page.look("track-bus");
		await undo();
	});

	await page.noErrors();
	await page.close();
}