import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, TRACKS } from "../lib/page.mjs";

/** The colour of a note, from editor/theme.blood. */
const NOTE = [0x4f, 0xc3, 0xa1];
/** The middle of the marks, at the lower edge of the ruler. */
const MARKS = TRACKS - 5;

export default async function (page, check) {
	const { tab } = page;
	const says = () =>
		tab.evaluate(() =>
			[...document.querySelectorAll("#access button")]
				.map((button) => button.ariaLabel)
				.filter((label) => label.startsWith("Note "))
				.join("; "),
		);

	await check(
		"M puts a note at the playhead, and its text is typed in the row below",
		async () => {
			await page.seek(5000);
			await tab.keyboard.press("m");
			await page.wait(250);
			// The keys stay the timeline's, so that M can mark the next moment.
			equal(await tab.evaluate(() => document.activeElement?.ariaLabel === "Note text"), false, "focus in the field");
			await tab.locator('input[aria-label="Note text"]').focus();
			await tab.keyboard.type("look here");
			await page.wait(250);
			equal(await says(), "Note look here, 0:05.0", "note");
		},
	);
	await check("it is a mark on the ruler, which can be dragged", async () => {
		await page.click(page.x(9000), FILM);
		const pixel = await page.look("mark");
		sameColor(await pixel(page.x(5000) + 5, MARKS), NOTE, "mark");
		await page.drag([page.x(5000) + 4, MARKS], [page.x(6000) + 4, MARKS]);
		equal(await says(), "Note look here, 0:06.0", "note after dragging");
		await page.key("Control+z");
		equal(await says(), "Note look here, 0:05.0", "note after undo");
	});
	await check("a press goes to its time; Done and Delete work", async () => {
		await page.seek(2000);
		await page.click(page.x(5000) + 4, MARKS);
		equal((await page.report()).playhead, 600_000, "playhead");
		await page.press("Done");
		equal(await says(), "Note look here, 0:05.0, done", "note");
		await page.look("selected");
		await page.key("Delete");
		equal(await says(), "", "notes");
		equal((await page.report()).clips, 10, "clips");
	});
	await check("M on a note takes it away, and Shift+M goes to the next one", async () => {
		const notes = async () => (await says()).split("; ").filter(Boolean).length;
		await page.seek(3000);
		await page.key("m");
		await page.seek(6000);
		await page.key("m");
		equal(await notes(), 2, "notes");
		await page.key("m");
		equal(await notes(), 1, "notes after M on one");
		await page.seek(1000);
		await page.key("Shift+M");
		equal((await page.report()).playhead, 3000 * 120, "playhead after Shift+M");
		await page.key("Control+z");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await notes(), 0, "notes after undo");
	});
	await check("no text is wider than its box", () => page.noTextTooWide());
}
