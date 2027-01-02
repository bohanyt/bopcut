// Somebody records a whole script in one go: twelve lines with the one button of its card, one of them misread, one said
// twice, and one said again when all are done. What is on the timeline is read back from the server at the end.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { readable } from "../lib/ink.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { speaker } from "../lib/reader.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 110;

const S = 120_000;
const LINES = 12;
const code = (n) => `A${String(n).padStart(2, "0")}`;
const SCRIPT = `Notes for myself\n\n${Array.from({ length: LINES }, (_, i) => `${code(i + 1)}. This is what line ${i + 1} says.`).join("\n\n")}`;
const bed = { id: "c1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 90 * S, sourceDuration: 90 * S, trimStart: 0, trimEnd: 0, params: {} };
const FILM = () => JSON.stringify(project("Lines", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [track("t2", "Tone", "audio", [bed])], { isMain: true })]));

export default async function (first, check, { steps }) {
	let id = "";
	const start = async (how) => {
		id = `lines-${Date.now().toString(36)}`;
		await steps.make(id, FILM());
		steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 90, bytes: wav(90, tone(0.05), 8000) }]);
		const page = await first.another({ project: null, ...how });
		equal(await page.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		return page;
	};
	const page = await start();
	const { tab } = page;
	await tab.setViewportSize({ width: 1440, height: 900 });
	await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	await page.wait(400);

	const spokenOn = (tab) => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap((row) => row.elements.map((one) => ({ ...one, track: row.id }))).filter(({ id }) => id !== "c1").sort((a, b) => a.startTime - b.startTime));
	const spoken = () => spokenOn(tab);
	const button = (where, name) => tab.locator(where).getByRole("button", { name, exact: true });
	const record = tab.locator("#script .record");
	const shows = (text, on = record) => on.filter({ hasText: text }).waitFor({ timeout: 9000 });
	const due = () => tab.locator("#script li[aria-current] small").textContent();
	const isDue = async (wanted) => {
		for (let i = 0; i < 50 && (await due()) !== wanted; i++) await page.wait(100);
		equal(await due(), wanted, "the line that is due");
	};
	/** A take of this many milliseconds, from the button that stands there to the question whether it is the one. */
	const say = async (long) => {
		await record.click();
		await shows("Stop recording");
		await page.wait(long);
		await record.click();
		await shows("Keep and next");
	};

	await check("the microphone is asked for once, and the countdown can be off", async () => {
		await page.press("Script", "#bar");
		const typed = tab.locator("#script textarea");
		if (!(await typed.isVisible())) await tab.locator("#script .edit").first().click();
		await typed.fill(SCRIPT);
		await button("#script", "Save").click();
		await record.waitFor({ timeout: 5000 });
		await page.key("Shift+R");
		await tab.locator("#voice-before").waitFor({ timeout: 5000 });
		const count = tab.locator("#voice-before select").last();
		equal((await count.locator("option").allTextContents()).join(", "), "None, 1 s, 3 s, 5 s", "the countdowns");
		await count.selectOption("0");
		await tab.keyboard.press("Escape");
		await page.wait(200);
		equal(await tab.locator("#voice-before").isVisible(), false, "the window after Escape");
	});

	await check("twelve lines are recorded with three presses each, and the button never moves", async () => {
		await page.seek(0);
		const { x, y } = await record.boundingBox();
		const took = [];
		for (let line = 1; line <= LINES; line++) {
			await isDue(code(line));
			if (line === 3) {
				// Misread: it begins again in the same place.
				await record.click();
				await shows("Stop recording");
				await page.wait(900);
				await tab.keyboard.press("Backspace");
				await page.wait(700);
				await record.click();
				await shows("Keep and next");
			} else await say(line === 5 ? 1500 : 700);
			if (line === 5) {
				await page.look("script-take");
				// What comes next is read along.
				const high = await tab.locator("#script ol").evaluate((list) => list.clientHeight);
				const { height } = await tab.locator("#script li[aria-current]").boundingBox();
				if (high < 2 * height) throw Error(`the lines have ${high} points of height, and one takes ${height}`);
				// The pointer is on the button, and its words are to be read all the same.
				await readable(record, "Keep and next under the pointer");
				// It is heard with Space, and said once more.
				const { playhead } = await page.report();
				await tab.keyboard.press("Space");
				await page.until((end) => editor.report().playing && editor.report().playhead < end, "the take to play", 4000, playhead);
				await page.until(() => !editor.report().playing, "the take to end", 5000);
				await button("#script", "Retake").click();
				await shows("Stop recording");
				await page.wait(700);
				await record.click();
				await shows("Keep and next");
			}
			const began = Date.now();
			await record.click();
			await shows(line === LINES ? "Record again" : /^Record$/);
			took.push(Date.now() - began);
		}
		const now = await record.boundingBox();
		equal(`${Math.round(now.x)} ${Math.round(now.y)}`, `${Math.round(x)} ${Math.round(y)}`, "where the button stands");
		await page.look("script-read");
		return `kept in ${took[0]} ms at first and in ${took.at(-1)} ms at last`;
	});

	await check("they lie one after another on one track, each under the name of its line", async () => {
		const all = await spoken();
		equal(all.map(({ name }) => name.split(" · ")[1]).join(" "), Array.from({ length: LINES }, (_, i) => code(i + 1)).join(" "), "the lines");
		equal(new Set(all.map(({ track }) => track)).size, 1, "how many tracks they are on");
		for (let i = 1; i < all.length; i++) {
			const gap = (all[i].startTime - all[i - 1].startTime - all[i - 1].duration) / S;
			if (gap < 0 || gap > 0.1) throw Error(`${gap.toFixed(2)} s before ${all[i].name}`);
		}
		// Backspace was for the take alone, and not for the clip that is selected, the line before.
		if (all[2].duration > 1.5 * S) throw Error(`the line that began again is ${all[2].duration / S} s long: what was misread is in it`);
		equal(all[4].params["voice.takes"]?.length, 2, "the takes of the line that was said twice");
		equal(await tab.locator("#script li.said").count(), LINES, "the lines with a mark");
	});

	await check("a line is heard and said again when all are done, and the playhead comes back", async () => {
		const before = await spoken();
		const { playhead } = await page.report();
		await tab.locator("#script li button").nth(1).click();
		await isDue("A02");
		await button("#script", "Listen").click();
		await page.until(() => editor.report().playing, "the line to play", 4000);
		await page.until((was) => !editor.report().playing && Math.abs(editor.report().playhead - was) < 4000, "the playhead to come back", 6000, playhead);
		await shows("Record again");
		await say(600);
		await record.click();
		await isDue("A03");
		const after = await spoken();
		// It was at the end of the last line, and that one moved along with the end of this one.
		const last = after.at(-1);
		await page.until((end) => Math.abs(editor.report().playhead - end) <= 4000, "the playhead to come back after the take", 4000, last.startTime + last.duration);
		equal(after.length, LINES, "clips with a voice");
		const [was, is] = [before, after].map((all) => all.find(({ name }) => name.endsWith("A02")));
		equal(`${is.id} ${is.startTime}`, `${was.id} ${was.startTime}`, "the clip and its place");
		if (is.mediaId === was.mediaId) throw Error("the old take still plays");
	});

	await check("the server has every take, and somebody speaks in each", async () => {
		await page.settled();
		const clips = await spoken();
		const loud = await tab.evaluate(async ([id, files]) => {
			const all = [];
			for (const file of files) {
				const bytes = await (await fetch(`/media/${id}/${file}`)).arrayBuffer();
				all.push(new Int16Array(bytes, 44).reduce((most, one) => Math.max(most, Math.abs(one)), 0) / 32768);
			}
			return all;
		}, [id, clips.map(({ mediaId }) => mediaId)]);
		if (loud.some((one) => one < 0.02)) throw Error(`how loud they are: ${loud.map((one) => one.toFixed(3)).join(" ")}`);
	});
	await check("no errors in the page of the lines", () => page.noErrors());
	await page.close();

	await check("on a phone the script is a sheet under the film, and a line is recorded from it", async () => {
		const phone = await start({ hand: [390, 844], lang: "en-US", sharpness: 2, prepare: speaker });
		const hand = new Hand(phone);
		await hand.press('#bar [data-key="script"]');
		await phone.wait(400);
		await hand.press("#script textarea");
		await phone.tab.keyboard.type("A01. One line.");
		await hand.press("#script .go");
		const record = phone.tab.locator("#script .record");
		await record.waitFor({ timeout: 5000 });
		await phone.look("script-phone");
		await hand.press("#script .record");
		await shows("Stop recording", record);
		await phone.wait(1200);
		await phone.look("script-phone-records");
		// That it is heard is seen where one reads.
		const meter = phone.tab.locator("#script .level");
		if (!((await meter.locator("i").boundingBox()).width > 40)) throw Error("the level under the buttons shows nothing");
		await hand.press("#script .record");
		await shows("Keep and next", record);
		await hand.press("#script .record");
		for (let i = 0; i < 50 && !(await spokenOn(phone.tab)).length; i++) await phone.wait(100);
		equal((await spokenOn(phone.tab)).length, 1, "clips with a voice");
		// Nothing was heard of it: it is tried again from the same button.
		await phone.tab.evaluate(() => speaks(false));
		await hand.press("#script .record");
		await shows("Stop recording", record);
		await phone.wait(900);
		await hand.press("#script .record");
		await shows("Try again", record);
		await phone.tab.locator("#script .edit").filter({ hasText: "Discard" }).waitFor({ timeout: 3000 });
		await phone.look("script-phone-silent");
		await phone.tab.evaluate(() => speaks(true));
		await hand.press("#script .record");
		await shows("Stop recording", record);
		await phone.wait(1000);
		await hand.press("#script .record");
		await shows("Keep and next", record);
		await hand.press("#script .record");
		const [one, ...more] = await spokenOn(phone.tab);
		equal(`${more.length} ${one.params["voice.takes"].length}`, "0 2", "other clips with a voice, and the takes of this one");
		// So softly that nobody would hear it: that is told while it is read and after.
		await phone.tab.evaluate(() => speaks(0.003));
		await hand.press("#script .record");
		await shows("Stop recording", record);
		const told = phone.tab.locator("#script header .told");
		await told.filter({ hasText: "Only very soft sound so far." }).waitFor({ timeout: 8000 });
		await hand.press("#script .record");
		await told.filter({ hasText: "This take is very soft." }).waitFor({ timeout: 8000 });
		await shows("Keep and next", record);
		await hand.press("#script .record");
		await phone.wait(300);
		await hand.press('#script [data-key="close"]');
		await phone.wait(300);
		equal(await phone.tab.locator("#script").isVisible(), false, "the sheet after it was shut");
		phone.noErrors();
		await phone.close();
	});
}
