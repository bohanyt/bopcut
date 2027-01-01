// Somebody pastes sentences as they are, without codes, and records them: in two sittings with a reload between, now with
// "Keep and next" and now with "Done", one of them after a long failed try, one again at the end, and one that is written
// later. Each has its tick and its name, and they lie in the order of the script, without a hole and never two at once.
import { equal } from "../lib/checks.mjs";
import { inOneRow, reader } from "../lib/reader.mjs";
import { allTheSame } from "../lib/same.mjs";

export const seconds = 200;

const SAYS = ["Good morning.", "This is the second one, and a little longer.", "Here somebody stumbles.", "1984 was a year.", "The fifth.", "After the reload.", "The last."];

export default async function (first, check, { steps }) {
	const somebody = await reader(first, steps, "sentences", "en-US", SAYS.join("\n\n"));
	const { id, page, tab, spoken, is, idle, enter, due, say, countIn, button, lie, keep, pick } = somebody;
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
		await say(1300);
		await keep("A06");
		await inOrder("A01 A02 A03 A04 A05");
	});

	await check("after a reload the script goes on behind the last line", async () => {
		await page.settled();
		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		if (!(await tab.locator("#script").isVisible())) await page.press("Script", "#bar");
		await tab.locator("#script .record").waitFor({ timeout: 5000 });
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
		await tab.locator("#script .edit").filter({ hasText: /^Edit$/ }).click();
		const field = tab.locator("#script textarea");
		const text = await field.inputValue();
		await field.fill(text.replace("A04. 1984 was a year.", "One more.\n\nA04. 1984 was a good year."));
		await tab.locator("#script .go").click();
		await tab.locator("#script .record").waitFor({ timeout: 5000 });
		await page.until(() => document.querySelectorAll("#script li.said").length === 6, "the six ticks", 4000);
		await pick("A03B");
		await say(1500);
		await keep("A04");
		await inOrder("A01 A02 A03 A03B A04 A05 A06");
		await page.look("one-more");
	});

	await check("the server has all of it, and the script with its codes", async () => {
		await page.settled();
		await allTheSame(page, steps, id);
		const kept = await tab.evaluate(async (id) => (await (await fetch(`/script/${id}`)).json()).text, id);
		if (!kept.startsWith("A01. Good morning.\n\nA02. ") || !kept.includes("A03b. One more.")) throw Error(`the script: ${kept}`);
		equal(order(await spoken()), "A01 A02 A03 A03B A04 A05 A06", "the lines");
	});
	await check("no errors in the page of the sentences", () => page.noErrors());
	await page.close();
}
