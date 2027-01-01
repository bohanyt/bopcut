// Somebody pastes sentences as they are, without codes, and records them: in two sittings with a reload between, now with
// "Keep and next" and now with "Done", one of them after a long failed try, one again at the end, and one that is written
// later. The text comes again without codes, and two lines change places. Each has its tick and its name, and they
// lie in the order of the script, without a hole and never two at once.
import { equal } from "../lib/checks.mjs";
import { inOneRow, reader } from "../lib/reader.mjs";
import { allTheSame } from "../lib/same.mjs";

export const seconds = 300;

const SAYS = ["Good morning.", "This is the second one, and a little longer.", "Here somebody stumbles.", "1984 was a year.", "The fifth.", "After the reload.", "The last."];

export default async function (first, check, { steps }) {
	const somebody = await reader(first, steps, "sentences", "en-US", SAYS.join("\n\n"));
	const { id, page, tab, record, spoken, is, idle, enter, due, say, countIn, button, lie, keep, pick } = somebody;
	const ticks = () => tab.locator("#script li.said small").allTextContents();
	/** The lines on the timeline, as they follow each other. */
	const order = (all) => all.map(({ name }) => name.split(" · ")[1]).join(" ");
	/** They lie in this order, in one row, and each has a tick. */
	const inOrder = async (codes) => {
		const all = await lie(codes.split(" ").length);
		equal(order(all), codes, "the lines on the timeline");
		inOneRow(all, 0.05);
		await page.until((count) => document.querySelectorAll("#script li.said").length === count, `${codes} with a tick`, 4000, all.length);
		equal((await ticks()).join(" "), codes, "the lines with a tick");
		return all;
	};
	const done = async () => {
		await button("#voice-during", "Done").click();
		await idle();
	};

	await check("sentences without codes get some of their own, and a take has the name of its line", async () => {
		await countIn(0);
		equal((await tab.locator("#script li button").allTextContents()).join("|"), SAYS.map((text, i) => `A0${i + 1}${text}`).join("|"), "the lines in the card");
		await say(1400);
		await keep("A02");
		await inOrder("A01");
	});

	await check("after Done, and with the playhead in the middle of a line, the next one begins where the last one ends", async () => {
		await say(2600);
		await done();
		await due("A02");
		await pick("A03");
		await say(1700);
		await done();
		await inOrder("A01 A02 A03");
		// The film played from its beginning and was stopped somewhere.
		await page.go(0.7);
		await pick("A04");
		await say(3200);
		await keep("A05");
		await inOrder("A01 A02 A03 A04");
		// One from earlier is to be said again, and then it is not. What is recorded after that by the window is at its end.
		await countIn(3);
		await pick("A02");
		await enter();
		await is("count");
		await tab.keyboard.press("Escape");
		await idle();
		await countIn(0);
		await pick("A05");
		await page.key("Shift+R");
		await button("#voice-before", "Record").click();
		await is("recording");
		await page.wait(1300);
		await record.click();
		await is("review");
		await done();
		const last = (await lie(5))[4];
		const { playhead } = await page.report();
		if (Math.abs(playhead - last.startTime - last.duration) > 4000) throw Error(`the playhead is at ${playhead / 120_000} s, and the line ends at ${(last.startTime + last.duration) / 120_000} s`);
		await inOrder("A01 A02 A03 A04 A05");
	});

	/** The project opened again in this tab, with the card of the script. */
	const reload = async () => {
		await page.settled();
		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		if (!(await tab.locator("#script").isVisible())) await page.press("Script", "#bar");
		await tab.locator("#script .record").waitFor({ timeout: 5000 });
	};
	/** Puts this text in place of the script. */
	const write = async (change) => {
		await tab.locator("#script .edit").filter({ hasText: /^Edit$/ }).click();
		const field = tab.locator("#script textarea");
		await field.fill(change(await field.inputValue()));
		await tab.locator("#script .go").click();
		await tab.locator("#script .record").waitFor({ timeout: 5000 });
	};
	const scriptKept = () => tab.evaluate(async (id) => (await (await fetch(`/script/${id}`)).json()).text, id);

	await check("the same text once more without codes, by the person and by somebody else, keeps the ticks, also after a reload", async () => {
		const coded = await scriptKept();
		await write(() => SAYS.join("\n\n"));
		await inOrder("A01 A02 A03 A04 A05");
		equal(await scriptKept(), coded, "the script");
		await tab.evaluate(([id, text]) => fetch(`/script/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }), [id, SAYS.join("\n\n")]);
		for (let i = 0; i < 40 && (await scriptKept()) !== coded; i++) await page.wait(100);
		equal(await scriptKept(), coded, "the script with the codes that the page gave it");
		await reload();
		await inOrder("A01 A02 A03 A04 A05");
	});

	await check("after a reload the script goes on behind the last line", async () => {
		await pick("A06");
		await say(1900);
		await keep("A07");
		await inOrder("A01 A02 A03 A04 A05 A06");
		await page.look("again");
	});

	await check("a line that is said again at the end stays in its place, and the lines after it follow a shorter and a longer one", async () => {
		await pick("A03");
		await say(1300);
		await keep("A04");
		const all = await inOrder("A01 A02 A03 A04 A05 A06");
		equal(all[2].params["voice.takes"].length, 2, "its takes");
	});

	await check("after ten seconds of a failed try, Retake and two seconds leave no hole", async () => {
		await pick("A02");
		await say(10000);
		await button("#script", "Retake").click();
		await is("recording");
		await page.wait(2000);
		await enter();
		await is("review");
		await done();
		const all = await inOrder("A01 A02 A03 A04 A05 A06");
		const end = all.at(-1).startTime + all.at(-1).duration;
		const { playhead } = await page.report();
		if (playhead < end || playhead > end + 4000) throw Error(`the playhead is at ${playhead / 120_000} s, and the last line ends at ${end / 120_000} s`);
	});

	await check("a line that is written later keeps the ticks of the others, and is recorded between them", async () => {
		await write((text) => text.replace("A04. 1984 was a year.", "One more.\n\nA04. 1984 was a good year."));
		await page.until(() => document.querySelectorAll("#script li.said").length === 6, "the six ticks", 4000);
		await pick("A03B");
		await say(1500);
		await keep("A04");
		await inOrder("A01 A02 A03 A03B A04 A05 A06");
		await page.look("one-more");
	});

	await check("titles that were put to the lines stay with them when one is said again, longer and shorter", async () => {
		const row = await lie(7);
		const from = (one) => one.startTime / 120_000;
		await steps.edit(id, row.map((one, i) => ({ do: "place", text: `LINE ${i + 1}`, start: from(one), duration: (row[i + 1] ? from(row[i + 1]) : from(one) + one.duration / 120_000) - from(one), id: `over-${i}`, ...(i === 0 && { track: "new" }) })));
		const titles = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).filter((one) => one.id.startsWith("over-")).sort((a, b) => a.startTime - b.startTime));
		await page.until(() => editor.projectText().includes('"over-6"'), "the titles", 8000);
		/** Each title begins with its line and ends where the next one begins. Two frames are allowed for. */
		const together = async () => {
			const [lines, over] = [await lie(7), await titles()];
			equal(over.map((one) => one.id).join(" "), row.map((_, i) => `over-${i}`).join(" "), "the titles");
			for (const [i, one] of lines.entries()) {
				const end = lines[i + 1]?.startTime ?? one.startTime + one.duration;
				const off = Math.max(Math.abs(over[i].startTime - one.startTime), Math.abs(over[i].startTime + over[i].duration - end)) / 120_000;
				if (off > 0.07) throw Error(`the title over ${one.name} is ${off.toFixed(3)} s beside it`);
			}
			return lines;
		};
		await together();
		const places = async () => (await titles()).map(({ startTime, duration }) => `${startTime} ${duration}`).join(", ");
		const before = await places();
		await pick("A02");
		await say(3900);
		const long = await together();
		if (long[2].startTime < row[2].startTime + 120_000) throw Error("the lines did not move");
		await page.look("titles");
		equal(await tab.evaluate(() => document.querySelector("#note")?.textContent.includes("could not move") ?? false), false, "a note about something that stays");
		await button("#script", "Retake").click();
		await is("recording");
		await page.wait(1200);
		await enter();
		await is("review");
		await done();
		await together();
		for (let i = 0; i < 2; i++) await tab.keyboard.press("Control+z");
		for (let i = 0; i < 40 && (await places()) !== before; i++) await page.wait(100);
		equal(await places(), before, "the titles after two undos");
		await together();
	});

	await check("after two lines changed places in the script, the next one goes behind both", async () => {
		await write((text) => text.replace("A05. The fifth.\n\nA06. After the reload.", "A06. After the reload.\n\nA05. The fifth."));
		await pick("A07");
		await say(1400);
		await done();
		const all = await lie(8);
		equal(order(all), "A01 A02 A03 A03B A04 A05 A06 A07", "the lines on the timeline");
		inOneRow(all, 0.05);
		await page.until(() => document.querySelectorAll("#script li.said").length === 8, "the eight ticks", 4000);
		equal((await ticks()).join(" "), "A01 A02 A03 A03B A04 A06 A05 A07", "the lines with a tick");
	});

	await check("one take of two lines is said again from the first of them on", async () => {
		await write((text) => `${text}\n\nA08. Two in one.\n\nA09. And on.`);
		await pick("A08");
		await enter();
		await is("recording");
		await page.wait(1000);
		await tab.keyboard.press("ArrowDown");
		await page.wait(900);
		await enter();
		await is("review");
		await done();
		const both = (await lie(9)).at(-1);
		equal(both.name.split(" · ")[1], "A08–A09", "the lines of the take");
		if (both.duration < 1.7 * 120_000) throw Error(`the take is ${both.duration / 120_000} s long: the arrow ended it`);
		await pick("A09");
		await enter();
		await is("recording");
		await due("A08");
		await page.wait(800);
		// The same keys when nothing in the card has the focus.
		await tab.evaluate(() => document.activeElement.blur());
		await tab.keyboard.press("ArrowDown");
		await due("A09");
		await page.wait(900);
		await enter();
		await is("review");
		await done();
		const last = (await lie(9)).at(-1);
		equal(`${last.name.split(" · ")[1]} ${last.params["voice.takes"].length}`, "A08–A09 2", "the lines of the take, and how many takes it has");
	});

	await check("the server has all of it, and the script with its codes", async () => {
		await page.settled();
		await allTheSame(page, steps, id);
		const kept = await scriptKept();
		if (!kept.startsWith("A01. Good morning.\n\nA02. ") || !kept.includes("A03b. One more.")) throw Error(`the script: ${kept}`);
		equal(order(await spoken()), "A01 A02 A03 A03B A04 A05 A06 A07 A08–A09", "the lines");
	});
	await check("no errors in the page of the sentences", () => page.noErrors());
	await page.close();
}
