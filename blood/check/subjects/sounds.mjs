// What a person does with the sounds of several clips: lining up by what was heard, making a multicam clip of recordings,
// the audio tracks of one file, and the beats of a song on the timeline.
import { equal } from "../lib/checks.mjs";
import { MENUS } from "../lib/page.mjs";
import { project, scene, track, video } from "../lib/project.mjs";
import { knocks, talk, wav } from "../lib/sounds.mjs";

export const seconds = 120;

const S = 120_000;
const clip = (id, name, what, at, seconds) => ({
	id, name, ...what, startTime: at * S, duration: seconds * S, sourceDuration: seconds * S, trimStart: 0, trimEnd: 0, params: {},
});
const sound = (mediaId) => ({ type: "audio", sourceType: "upload", mediaId });
const DAY = project("Day", [
	scene(
		"s",
		"Main scene",
		[track("t0", "Side", "video", [clip("side", "Side camera", video("m4"), 14, 4)])],
		track("t1", "Video", "video", [clip("v1", "Opening", video("m1"), 0, 3), clip("v2", "Stream", video("m2"), 3, 3), clip("v3", "Boss", video("m3"), 6, 3)]),
		[
			track("t2", "Song", "audio", [clip("song", "Knocks", sound("a1"), 0, 12), clip("cam", "Camera", sound("a2"), 13, 6)]),
			track("t3", "Voice", "audio", [clip("take", "Take", sound("a4"), 0, 4), clip("mic", "Microphone", sound("a3"), 13, 5)]),
			track("t4", "Street", "audio", [clip("other", "Street", sound("a5"), 13, 6)]),
		],
		{ isMain: true },
	),
]);

/** The colours of a beat and of one that begins a bar: `BEAT_INK` and `BAR_INK` in editor/heard.blood. */
const BEATS = [[0xff, 0xe4, 0x9a], [0xff, 0xae, 0x1a]];

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `day-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(DAY));
	steps.fill(id, [
		{ id: "a1", name: "knocks.wav", kind: "audio", duration: 12, audio: 1, bytes: wav(12, knocks) },
		{ id: "a2", name: "camera.wav", kind: "audio", duration: 6, audio: 1, bytes: wav(6, talk()) },
		// It was started this much later than the camera.
		{ id: "a3", name: "microphone.wav", kind: "audio", duration: 5, audio: 1, bytes: wav(5, talk(0.75)) },
		// The file says that it has two; for what is checked here one is enough.
		{ id: "a4", name: "take.wav", kind: "audio", duration: 4, audio: 2, bytes: wav(4, talk(3)) },
		{ id: "a5", name: "street.wav", kind: "audio", duration: 6, audio: 1, bytes: wav(6, talk(0, 91)) },
	]);
	const page = await first.another({ project: null });
	const { tab } = page;
	await page.openShared(id);
	const rows = async () => {
		const { overlay, main, audio } = JSON.parse(await tab.evaluate(() => editor.projectText())).scenes[0].tracks;
		return [...overlay, main, ...audio].flatMap((row) => row.elements);
	};
	const one = async (id) => (await rows()).find((clip) => clip.id === id);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const middle = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		return [x + width / 2, y + height / 2];
	};
	const select = async (...names) => {
		for (const [i, name] of names.entries()) {
			if (i) await tab.keyboard.down("Control");
			await page.click(...(await middle(name)));
			if (i) await tab.keyboard.up("Control");
		}
	};
	/** Waits until `find` answers something, and says what stands in the news when it never does. */
	const comes = async (find, what) => {
		for (let i = 0; i < 150; i++) {
			const found = await find();
			if (found) return found;
			await page.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}"`);
	};
	const undo = () => page.key("Control+z");

	await check("a right click lines two recordings up by what they heard", async () => {
		await select("Camera", "Microphone");
		await page.openMenu(...(await middle("Microphone")));
		await page.look("menu");
		await page.press("Line up by sound", MENUS);
		await comes(async () => (await one("mic")).startTime !== 13 * S || (await one("cam")).startTime !== 13 * S, "nothing moved");
		const apart = ((await one("mic")).startTime - (await one("cam")).startTime) / S;
		if (Math.abs(apart - 0.75) > 0.05) throw Error(`the second one is ${apart} s after the first, not 0.75`);
		await undo();
		return `${apart.toFixed(3)} s apart`;
	});

	await check("one with nothing in common stays, and the page says why", async () => {
		await select("Camera", "Street");
		await tab.locator('#settings [data-key="lineUp"]').click();
		const said = await comes(async () => /no sound in common/.test(await note()) && note(), "no word about it");
		equal([(await one("cam")).startTime, (await one("other")).startTime].join(), [13 * S, 13 * S].join(), "where they are");
		return said;
	});

	await check("recordings that play together become a multicam clip with one press", async () => {
		await select("Side camera", "Camera");
		await page.press("Sound", "#title");
		await tab.locator('#settings [data-key="multicam"]').click();
		const made = await comes(async () => (await rows()).find((clip) => clip.type === "compound"), "no such clip");
		await page.wait(200);
		equal((await page.report()).selected, 1, "selected");
		equal(await one("side"), undefined, "the recording it was made of");
		await page.look("multicam");
		await undo();
		if (!(await one("side"))) throw Error("undo does not bring the recordings back");
		return made.name;
	});

	await check("a clip says which audio track of its file plays, and another one is chosen", async () => {
		const says = async () => (await page.clip("Take")).says;
		if (!(await says()).endsWith("Audio 1/2")) throw Error(`it says "${await says()}"`);
		await select("Take");
		await tab.locator('#settings [data-key="plays"] select').selectOption("2");
		await comes(async () => (await one("take")).params["sound.track"] === 1, "the first one still plays");
		await page.wait(200);
		if (!(await says()).endsWith("Audio 2/2")) throw Error(`after that it says "${await says()}"`);
		await undo();
	});

	await check("one press splits the audio tracks of a recording", async () => {
		await select("Take");
		await page.look("audio-tracks");
		await tab.locator('#settings [data-key="split"]').click();
		const made = await comes(async () => (await rows()).find((clip) => clip.name === "Take (2)"), "no second one");
		equal([made.startTime, made.duration, made.params["sound.track"]].join(), [0, 4 * S, 1].join(), "where it is, how long, and what it plays");
		await page.wait(200);
		equal((await page.report()).selected, 2, "selected");
		equal((await page.clip("Take (2)")).says.endsWith("Audio 2/2"), true, "what it says");
		await page.look("split");
		await undo();
	});

	/** The seconds of the timeline at which the song has beats. */
	let beats = [];
	await check("the beats of a song are seen on its clip", async () => {
		await select("Knocks");
		await tab.locator('#settings [data-key="findBeats"]').click();
		await comes(() => tab.evaluate(() => /^\d+ beats found and marked/.test(document.querySelector("#note")?.textContent ?? "")), "nothing says that they were found");
		const kept = await comes(async () => /"sound\.beats":(\{.*?\})/.exec(JSON.stringify(await rows()) + (await tab.evaluate(() => editor.projectText())))?.[1], "no beats");
		beats = JSON.parse(kept).at;
		await page.wait(300);
		// Nothing is selected: a selected clip has other colours.
		await page.key("Escape");
		const { x, y, width, height } = await page.clip("Knocks");
		const at = await page.look("beats");
		// Dots lie over the sound, in their own colours.
		const count = async (ink) => {
			let dots = 0;
			let was = false;
			for (let i = 0; i < width - 4; i++) {
				let isDot = false;
				for (let up = 4; up < 10 && !isDot; up++) isDot = (await at(x + i, y + height - up)).every((c, k) => Math.abs(c - ink[k]) < 24);
				if (isDot && !was) dots++;
				was = isDot;
			}
			return dots;
		};
		const [plain, bars] = [await count(BEATS[0]), await count(BEATS[1])];
		const dots = plain + bars;
		if (dots < 10 || dots > beats.length + 2 || bars < 2 || bars > plain) throw Error(`${plain} small dots and ${bars} large ones for ${beats.length} beats`);
		return `${plain} small dots and ${bars} large ones for ${beats.length} beats`;
	});

	await check("a drag sticks to a beat", async () => {
		const box = await page.clip("Street");
		const second = box.width / 6;
		const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
		// Beside the beat at 1.5 seconds.
		await page.drag([x, y], [x + (beats.find((beat) => beat > 1.3) - 13) * second + 5, y]);
		const start = (await one("other")).startTime / S;
		const off = Math.min(...beats.map((beat) => Math.abs(beat - start)));
		if (start > 3 || off > 0.02) throw Error(`it begins at ${start} s, ${off} s from the next beat; beats at ${beats.slice(0, 6)}`);
		await undo();
		return `at ${start.toFixed(3)} s`;
	});

	await check("the selected clips are cut to the beats", async () => {
		await select("Opening", "Stream", "Boss");
		await page.press("Sound", "#title");
		await tab.locator('#settings [data-key="cut:2"]').click();
		await comes(async () => (await one("v1")).duration !== 3 * S, "they are as long as before");
		const all = [await one("v1"), await one("v2"), await one("v3")].map((clip) => [clip.startTime / S, (clip.startTime + clip.duration) / S]);
		for (const [i, [start, end]] of all.entries()) {
			const off = Math.min(...beats.map((beat) => Math.abs(beat - end)));
			if (off > 0.04) throw Error(`clip ${i + 1} ends at ${end} s, ${off} s from the next beat`);
			if (i && Math.abs(start - all[i - 1][1]) > 0.001) throw Error(`clip ${i + 1} begins at ${start} s, and the one before ends at ${all[i - 1][1]}`);
		}
		await page.look("cut");
		return all.map(([start, end]) => `${start.toFixed(2)}–${end.toFixed(2)}`).join(", ");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
