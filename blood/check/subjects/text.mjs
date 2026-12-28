import { TEXT, clip, simple, track } from "../lib/project.mjs";

export default async function (page, check) {
	await check("no text is wider than its box", () => page.noTextTooWide());
	await check("also in every other zoom", async () => {
		for (let i = 0; i < 4; i++) {
			await page.press("Zoom out");
			await page.noTextTooWide();
		}
		for (let i = 0; i < 9; i++) await page.press("Zoom in");
		await page.noTextTooWide();
		await page.look("large-zoom");
	});
	await check("also with long names and letters from everywhere", async () => {
		const names = [
			"A name that goes on and on and on, long after its clip has ended",
			"字幕字幕字幕字幕字幕",
			"👩‍👩‍👧 wow 🎬🎬🎬",
			"ممتاز جدا",
			"two\nlines",
		];
		const clips = names.map((name, i) =>
			clip(`c${i}`, name, TEXT, i * 3000, 2500),
		);
		await page.openProject(
			simple(
				[],
				[track("t", "A track with a really quite long name", "text", clips)],
			),
		);
		await page.look("letters");
		await page.noTextTooWide();
		await page.click(300, 392);
		await page.noTextTooWide();
		for (let i = 0; i < 3; i++) await page.press("Zoom out");
		return page.noTextTooWide();
	});
}
