import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, MAIN_FLOOR, SECOND, SIDE } from "../lib/page.mjs";

export default async function (page, check) {
	let pixel = await page.look("start");
	const same = async (x) =>
		sameColor(await pixel(x, FILM), await page.filmColor(SECOND, x), `at ${x}`);

	await check("film strips are drawn, none missing", async () => {
		const { pictures, missing, levels } = await page.stats();
		if (!pictures || missing) throw Error(`${missing} of ${pictures} missing`);
		return `${pictures} pictures, ${levels} levels`;
	});
	// The clip goes from 292 to 460.
	await check("a clip shows the pictures of its own file", async () => {
		for (const x of [300, 362, 430]) await same(x);
	});
	await check("pictures stop at the edge of the clip", async () => {
		await same(455);
		sameColor(await pixel(466, FILM), MAIN_FLOOR, "outside");
	});
	await check("the playhead lies over the pictures", async () => {
		await page.seek(5200);
		pixel = await page.look("playhead");
		sameColor(await pixel(381, FILM), [0xff, 0x4d, 0x5e], "playhead", 40);
		await same(390);
	});
	await check("pictures scroll with the clip", async () => {
		await page.tab.mouse.move(600, FILM);
		await page.tab.mouse.wheel(200, 0);
		await page.settle();
		equal((await page.report()).scroll, 5 * 120_000, "scroll");
		pixel = await page.look("scrolled");
		for (const x of [190, 240]) await same(x);
	});
	await check("pictures zoom with the clip", async () => {
		await page.press("Zoom in");
		page.zoom++;
		await page.settle();
		const { scroll } = await page.report();
		pixel = await page.look("zoomed");
		await same(Math.max(page.x(SECOND.at, scroll), SIDE) + 90);
	});
}
