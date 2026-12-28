export default async function (page, check) {
	await check("no text is wider than its box", () => page.noTextTooWide());
	await check("also in every other zoom", async () => {
		await page.press("Zoom out");
		await page.press("Zoom out");
		await page.noTextTooWide();
		for (let i = 0; i < 5; i++) await page.press("Zoom in");
		await page.noTextTooWide();
		await page.look("largest-zoom");
	});
	await check("also with long names and letters from everywhere", async () => {
		const names = [
			"A name that goes on and on and on",
			"字幕字幕字幕字幕字幕",
			"👩‍👩‍👧 wow 🎬🎬🎬",
			"ممتاز جدا",
		];
		await page.openProject([
			{
				name: "A track with a long name",
				clips: names.map((name, i) => ({
					name,
					type: "title",
					start: i * 3000,
					length: 2500,
				})),
			},
		]);
		for (let i = 0; i < 3; i++) await page.press("Zoom out");
		await page.look("letters");
		return page.noTextTooWide();
	});
}
