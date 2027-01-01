// What a clip on the timeline shows of itself: what is in a compound clip, the look of a shape, a sign for its effects,
// a button for its keyframes, and stripes on the part of a transition.
import { equal } from "../lib/checks.mjs";
import { clip, compound, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 150;

const TICKS = 120_000;
const shape = (kind) => ({ type: "graphic", definitionId: kind });
const look = (fill, scale = 0.4) => ({ params: { fill, stroke: fill, "transform.scaleX": scale, "transform.scaleY": scale } });
const blur = { id: "e1", type: "blur", params: { intensity: 20 }, enabled: true };
const fades = { opacity: { keys: [{ id: "k1", time: 0, value: 0, segmentToNext: "linear", tangentMode: "flat" }, { id: "k2", time: TICKS, value: 1, segmentToNext: "linear", tangentMode: "flat" }] } };
const SHOW = project("Marks", [
	scene(
		"s",
		"Main scene",
		[
			track("g", "Shapes", "graphic", [clip("g1", "Star", shape("star"), 0, 2500, look("#ffe000")), clip("g2", "Flash", shape("rectangle"), 3800, 400, { ...look("#ffffff"), transitionOf: "b" }), clip("g3", "Arrow", shape("arrow"), 5000, 2500, look("#00ff40"))]),
		],
		track("m", "Main track", "video", [clip("a", "Opening", video("m1"), 0, 4000, { effects: [blur], animations: fades }), clip("b", "Intro card", compound("inner"), 4000, 6000)]),
		[],
		{ isMain: true },
	),
	scene(
		"inner",
		"Intro card",
		[track("t2", "", "graphic", [clip("c", "Square", shape("rectangle"), 0, 5000, look("#ff0000", 3))])],
		track("t1", "", "video", [clip("d", "Film", video("m2"), 0, 10000, { trimStart: 0, trimEnd: 0 })]),
		[],
		{ kind: "compound" },
	),
]);

export default async function (first, check) {
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	/** How many points of a clip have a color between these two. */
	const colored = async (name, { x, y, width, height }, low, high) => {
		await page.look(name, { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
		return page.eye.evaluate(([name, low, high]) => {
			const { data } = window.seen[name];
			let found = 0;
			for (let i = 0; i < data.length; i += 4) if ([0, 1, 2].every((k) => data[i + k] >= low[k] && data[i + k] <= high[k])) found++;
			return found;
		}, [name, low, high]);
	};
	const red = async (name) => colored(name, await page.clip("Intro card"), [190, 0, 0], [255, 70, 70]);
	const ready = () => page.until(() => editor.insidesReady(), "the pictures of the compound clip", 40_000);

	await check("a compound clip shows what is in it once the page rests", async () => {
		await page.openProject(SHOW);
		await ready();
		await page.wait(200);
		await page.look("plain");
		const found = await red("compound");
		if (found < 100) throw Error(`only ${found} points are red, as what is in it`);
	});

	await check("a shape has its own look on it, in its color", async () => {
		const star = await colored("star", await page.clip("Star"), [200, 170, 0], [255, 255, 90]);
		const arrow = await colored("arrow", await page.clip("Arrow"), [0, 190, 0], [100, 255, 130]);
		if (star < 8 || arrow < 4) throw Error(`the star has ${star} yellow points and the arrow ${arrow} green ones`);
	});

	await check("the sign of its effects opens them, and the keyframes have their button", async () => {
		equal(await page.offers("Show keyframes"), true, "the button for the keyframes");
		const { x, y } = await page.clip("Opening");
		await tab.mouse.move(x + 12, y + 10, { steps: 3 });
		await tab.waitForFunction(() => !document.querySelector("#tip").hidden, null, { timeout: 4000 });
		equal(await tab.evaluate(() => document.querySelector("#tip").textContent), "Show effects", "the tip of the sign");
		await page.click(x + 12, y + 10);
		equal((await page.report()).selected, 1, "selected clips");
		await tab.locator("#settings", { hasText: "Blur" }).waitFor({ timeout: 5000 });
		await page.look("effects");
		await page.noTextTooWide();
	});

	await check("after a change in it the compound clip shows that", async () => {
		await tab.evaluate(async () => (await import("./projects.js")).post("animation.keys", { scene: "inner", clip: "c", set: "opacity", keys: [[0, 0]] }));
		await page.wait(400);
		await ready();
		await page.wait(200);
		equal(await red("changed"), 0, "red points, without what was red in it");
	});

	await check("who goes into a compound clip and comes back finds its pictures", async () => {
		const box = await page.clip("Intro card");
		await tab.mouse.dblclick(box.x + 120, box.y + box.height / 2);
		await page.wait(300);
		equal((await page.report()).path, 2, "scenes on the way");
		await page.press("Back to Main scene");
		await page.wait(200);
		equal(await tab.evaluate(() => editor.insidesReady()), true, "nothing has to be drawn again");
	});

	await check("a style with the name on the pictures has them all too", async () => {
		await page.setStyle("bopcut", "en");
		await ready();
		await page.wait(300);
		await page.look("own");
		const { x, y } = await page.clip("Opening");
		await page.click(x + 200, y + 40);
		await page.click(x + 14, y + 11);
		await tab.locator("#settings", { hasText: "Blur" }).waitFor({ timeout: 5000 });
		await page.setStyle("capcut", "en");
		await ready();
		await page.wait(300);
		await page.look("capcut");
		await page.setStyle("plain", "en");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
