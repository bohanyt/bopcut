import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, FLOOR, SECOND, SIDE } from "../lib/page.mjs";

export default async function (page, check) {
	let pixel = await page.look("start");
	await check("film strips are drawn, none missing", async () => {
		const { pictures, missing, levels } = await page.stats();
		if (!pictures || missing) throw Error(`${missing} of ${pictures} missing`);
		return `${pictures} pictures, ${levels} levels`;
	});
	await check("a clip shows the pictures of its own file", async () => {
		for (const x of [200, 262, 330])
			sameColor(
				await pixel(x, FILM),
				await page.filmColor(SECOND, x),
				`at ${x}`,
			);
	});
	await check("pictures stop at the edge of the clip", async () => {
		sameColor(
			await pixel(355, FILM),
			await page.filmColor(SECOND, 355),
			"inside",
		);
		sameColor(await pixel(366, FILM), FLOOR, "outside");
	});
	await check("the playhead lies over the pictures", async () => {
		await page.seek(5200);
		pixel = await page.look("playhead");
		sameColor(await pixel(281, FILM), [0xff, 0x4d, 0x5e], "playhead", 40);
		sameColor(
			await pixel(290, FILM),
			await page.filmColor(SECOND, 290),
			"beside",
		);
	});
	await check("pictures scroll with the clip", async () => {
		await page.tab.mouse.move(600, FILM);
		await page.tab.mouse.wheel(0, 200);
		await page.wait(250);
		equal((await page.report()).scroll, 5000, "scroll");
		pixel = await page.look("scrolled");
		for (const x of [90, 140])
			sameColor(
				await pixel(x, FILM),
				await page.filmColor(SECOND, x),
				`at ${x}`,
			);
	});
	await check("pictures zoom with the clip", async () => {
		await page.press("Zoom in");
		page.zoom = 3;
		const { scroll } = await page.report();
		pixel = await page.look("zoomed");
		const x = Math.max(page.x(SECOND.at, scroll), SIDE) + 90;
		sameColor(await pixel(x, FILM), await page.filmColor(SECOND, x), `at ${x}`);
	});
}
