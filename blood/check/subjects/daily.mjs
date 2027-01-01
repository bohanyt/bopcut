// What a person does daily around the film: a note about a range and about a box of the picture, from note to note by the
// keys, and a voice that is recorded with its pauses closed, and once more.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { TRACKS } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 150;

const S = 120_000;
/** The middle of the marks, at the lower edge of the ruler. */
const MARKS = TRACKS - 5;

/** Runs in the page before anything else: a microphone in which somebody speaks for 0.6 seconds and is silent for 1.2. */
function speaker() {
	const speaks = async () => {
		const context = new AudioContext();
		await context.resume();
		const rate = context.sampleRate;
		const said = context.createBuffer(1, Math.round(1.8 * rate), rate);
		const samples = said.getChannelData(0);
		for (let i = 0; i < 0.6 * rate; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate);
		const from = Object.assign(context.createBufferSource(), { buffer: said, loop: true });
		const stream = context.createMediaStreamDestination();
		from.connect(stream);
		from.start();
		return stream.stream;
	};
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: speaks });
}

export default async function (page, check, { steps }) {
	await notes(page, check);
	await notesByTouch(page, check);
	await voices(page, check, steps);
}

const notesOf = (page) => page.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].bookmarks ?? []);

/** Where the box of a note lies in the picture, in hundredths: "left top width height", or nothing. */
const boxOf = (page) =>
	page.tab.evaluate(() => {
		const box = document.getElementById("note-box")?.getBoundingClientRect();
		const picture = document.getElementById("preview").getBoundingClientRect();
		if (!box?.width) return "";
		return [(box.left - picture.left) / picture.width, (box.top - picture.top) / picture.height, box.width / picture.width, box.height / picture.height].map((part) => Math.round(part * 100)).join(" ");
	});

/** Two points of the picture, in shares of it. */
const inPicture = (page, ...points) =>
	page.tab.evaluate((points) => {
		const { left, top, width, height } = document.getElementById("preview").getBoundingClientRect();
		return points.map(([x, y]) => [left + x * width, top + y * height]);
	}, points);

async function notes(page, check) {
	const { tab } = page;
	await check("a note goes on for a range, and its end is dragged", async () => {
		await page.seek(3000);
		await page.key("m");
		await page.press("Range", "#details");
		equal((await notesOf(page))[0].duration, 2 * S, "how long the note is");
		await page.look("range");
		const end = page.x(5000);
		await page.drag([end - 3, MARKS], [end - 3 + page.x(1000) - page.x(0), MARKS]);
		const [note] = await notesOf(page);
		equal(`${note.time / S} ${Math.round((note.duration / S) * 10) / 10}`, "3 3", "the note after its end was dragged");
		await page.look("range-dragged");
	});
	await check("a box is drawn in the picture for the note, seen with it, and taken away", async () => {
		await page.press("Box", "#details");
		await page.drag(...(await inPicture(page, [0.75, 0.75], [0.25, 0.25])));
		equal(await boxOf(page), "25 25 50 50", "the box");
		await page.look("box");
		// It belongs to its time, and to a note that is selected.
		await page.seek(8000);
		equal(await boxOf(page), "", "the box at another time");
		await page.click(page.x(3000) + 4, MARKS);
		equal(await boxOf(page), "25 25 50 50", "the box after a press on the mark");
		await page.press("Box", "#details");
		equal(await boxOf(page), "", "the box, taken away");
		equal((await notesOf(page))[0].box, undefined, "the box in the project");
	});
	await check("a note put on a clip moves with it, and stays when it is taken off", async () => {
		const at = async () => (await notesOf(page)).map(({ time }) => time / S).join(" ");
		const meme = async () => page.clip("Meme");
		const pressed = () => tab.getByRole("button", { name: "With clip" }).first().getAttribute("aria-pressed");
		let box = await meme();
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
		await page.seek(6500); // beside the end of the other note, which has a handle
		await page.key("m");
		equal(`${await at()} ${await pressed()}`, "3 6.5 true", "the notes, and the switch of the new one");
		await page.look("note-on-clip");
		const move = async () => {
			box = await meme();
			const middle = [box.x + box.width / 2, box.y + box.height / 2];
			await page.drag(middle, [middle[0] + page.x(2500) - page.x(0), middle[1]]);
		};
		await move();
		equal(await at(), "3 9", "the notes after the clip moved");
		await page.look("note-moved-along");
		await page.key("Control+z");
		equal(await at(), "3 6.5", "the notes after Undo");
		await page.click(page.x(6500) + 4, MARKS);
		await page.press("With clip", "#details");
		equal(await pressed(), "false", "the switch");
		await move();
		equal(await at(), "3 6.5", "the notes after the clip moved without them");
		await page.key("Control+z");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await at(), "3", "the notes at the end");
		// Chosen again, as the next check has it.
		await page.click(page.x(3000) + 4, MARKS);
	});
	await check("from note to note by the keys: what it says is there to read", async () => {
		await tab.locator('input[aria-label="Note text"]').fill("Too dark");
		await page.key("Escape");
		await page.seek(9000);
		await page.key("m");
		await tab.locator('input[aria-label="Note text"]').fill("Louder");
		await page.key("Escape");
		await page.seek(500);
		const says = () => tab.locator('input[aria-label="Note text"]').inputValue({ timeout: 2000 });
		await page.key("Shift+M");
		equal(await says(), "Too dark", "the first note");
		await page.key("Shift+M");
		equal(`${await says()} ${(await page.report()).playhead / S}`, "Louder 9", "the next note");
		await page.key("Control+Shift+M");
		equal(await says(), "Too dark", "the one before");
		await page.look("from-note-to-note");
	});
}

async function notesByTouch(first, check) {
	const page = await first.another({ hand: [390, 844] });
	const hand = new Hand(page);
	try {
		await check("by touch: a note on a range, with a box of the picture", async () => {
			await hand.press('#bar [data-key="note"]');
			await hand.press('#bar [data-key="range"]');
			equal((await notesOf(page))[0]?.duration, 2 * S, "how long the note is");
			await hand.press('#bar [data-key="box"]');
			await page.wait(200);
			await hand.drag(...(await inPicture(page, [0.2, 0.2], [0.6, 0.7])));
			await page.wait(300);
			equal(await boxOf(page), "20 20 40 50", "the box");
			await page.look("touch-box");
			await hand.press('#bar [data-key="tie"]');
			equal((await notesOf(page))[0]?.elementIds?.length, 1, "the clips of the note");
			await page.look("touch-tie");
		});
		await check("by touch: no errors in the page", () => page.noErrors());
	} finally {
		await page.close();
	}
}

async function voices(first, check, steps) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `voice-${Date.now().toString(36)}`;
	const bed = { id: "c1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 20 * S, sourceDuration: 20 * S, trimStart: 0, trimEnd: 0, params: {} };
	await steps.make(id, JSON.stringify(project("Voice", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [track("t2", "Tone", "audio", [bed])], { isMain: true })])));
	steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 20, bytes: wav(20, tone(0.05)) }]);
	const page = await first.another({ project: null, prepare: speaker });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	const part = (key) => tab.locator(`#bin [data-key="record:${key}"]`);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const spoken = async () => (await tab.evaluate(() => JSON.parse(editor.projectText()))).scenes[0].tracks.audio.flatMap((row) => row.elements).filter((one) => one.id !== "c1");
	const there = (key) => part(key).waitFor({ timeout: 10000 }).catch(async () => {
		await page.look(`no-${key}`);
		throw Error(`no "${key}". The panel shows ${await tab.evaluate(() => [...document.querySelectorAll('#bin [data-key^="record:"]')].map((one) => one.dataset.key).join(" "))}. The page says "${await note()}"`);
	});
	/** Presses Record, and Stop after so many seconds. */
	const record = async (long) => {
		await there("start");
		await page.until(() => !document.querySelector('#bin [data-key="record:start"]').matches(":disabled, [aria-disabled=true]"), "the microphone", 8000);
		await part("start").click();
		await there("stop");
		await page.wait(long * 1000);
		await part("stop").click();
		await there("keep");
	};
	/** The clips with a voice, once there are some that pass. */
	const kept = async (passes, what) => {
		for (let i = 0; i < 100; i++) {
			const all = await spoken();
			if (passes(all)) return all;
			await page.wait(100);
		}
		await page.look("not-kept");
		throw Error(`${what}: ${JSON.stringify((await spoken()).map((one) => [one.startTime / S, one.duration / S]))}. The page says "${await note()}"`);
	};

	await check("a voice is recorded, and its pauses are closed when it is kept", async () => {
		await page.seek(1000);
		await page.key("Shift+R");
		await there("countIn");
		await part("countIn").locator("select").selectOption("none");
		await page.look("voice-ready");
		await record(5);
		const close = part("tighten");
		if (!(await close.count())) throw Error("nothing to close the pauses with");
		await close.click();
		await page.look("voice-pauses");
		await part("keep").click();
		const all = (await kept((all) => all.length > 1, "the parts between the pauses")).sort((a, b) => a.startTime - b.startTime);
		await page.wait(500);
		await page.look("voice-closed");
		// They follow each other: what was silent between them is gone.
		for (let i = 1; i < all.length; i++) {
			const gap = (all[i].startTime - all[i - 1].startTime - all[i - 1].duration) / S;
			if (Math.abs(gap) > 0.05) throw Error(`${gap.toFixed(2)} s between part ${i} and the next`);
		}
		const long = all.reduce((sum, one) => sum + one.duration, 0) / S;
		if (long > 4.2) throw Error(`still ${long.toFixed(1)} s long`);
		return `${all.length} parts, ${long.toFixed(1)} s of 5`;
	});
	await check("the same place is recorded again, and the take before can be chosen again", async () => {
		await page.seek(10000);
		const before = (await spoken()).length;
		await page.key("Shift+R");
		await there("countIn");
		await record(1.5);
		// That pauses go is a choice that stays, and one take can then be two parts.
		await part("tighten").click({ timeout: 1000 }).catch(() => {});
		await part("keep").click();
		const made = (await kept((all) => all.length === before + 1, "the first take")).find((one) => one.startTime > 9 * S);
		await page.wait(500);
		// Somewhere else, with another tab open: it is recorded where it was, and the recorder comes to be seen.
		await page.press("Media", "#tabs");
		await page.seek(15000);
		const take = async () => (await spoken()).find((one) => one.id === made.id)?.mediaId;
		await page.click(page.x(10500), (await page.clip(made.name)).y + 8);
		await tab.locator('#settings [data-key="takeAgain"]').click();
		await record(1.5);
		await part("keep").click();
		for (let i = 0; i < 100 && (await take()) === made.mediaId; i++) await page.wait(100);
		if ((await take()) === made.mediaId) throw Error(`still the first take. The page says "${await note()}"`);
		equal((await spoken()).length, before + 1, "clips with a voice");
		await page.wait(500);
		// It has the name of the take that plays.
		const now = (await spoken()).find((one) => one.id === made.id);
		await page.click(page.x(10500), (await page.clip(now.name)).y + 8);
		await tab.locator('#settings [data-key="take:2"]').waitFor({ timeout: 5000 });
		await page.look("voice-takes");
		await tab.locator('#settings [data-key="take:1"]').click();
		await page.wait(500);
		equal(await take(), made.mediaId, "the take, after a press on the first");
	});
	await check("no errors in the page of the voice", () => page.noErrors());
	await page.close();
}
