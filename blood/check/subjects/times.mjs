// Times on the timeline: roll, slip and slide, gaps on the main track, the words of captions, and the zoom.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { clip, simple, track, video, TEXT, project, scene } from "../lib/project.mjs";

const TICKS = 120;
const FRAME = 4000;
const S = TICKS * 1000;

const THREE = simple(
	[
		clip("a", "One", video("m1"), 0, 6000),
		clip("b", "Two", video("m2"), 6000, 6000),
		clip("c", "Three", video("m3"), 12000, 6000),
	],
	[
		track("tc", "Captions", "text", [
			clip("cap", "Line", TEXT, 6000, 2000, {
				trimStart: 0,
				trimEnd: 0,
				params: { content: "Snap here" },
				caption: {
					words: [
						{ text: "Snap", start: 0, end: 0.5 },
						{ text: "here", start: 0.5, end: 1 },
					],
				},
			}),
		]),
	],
);

const CAPTION = project("Snap", [
	scene(
		"s",
		"Main scene",
		[
			track("t", "Captions", "text", [
				clip(
					"k",
					"Hello there",
					TEXT,
					2000,
					2000,
					{
						trimStart: 0,
						trimEnd: 0,
						params: { content: "Hello there" },
						caption: {
							words: [
								{ text: "Hello", start: 0, end: 0.5 },
								{ text: "there", start: 0.5, end: 1 },
							],
						},
					},
				),
			]),
		],
		track("m", "Video", "video", [clip("v", "Talk", video("m1"), 0, 8000)]),
		[],
		{ isMain: true },
	),
]);

const withRipple = (on) => ({
	...THREE,
	settings: { ...THREE.settings, ripplesMain: on },
});

export const seconds = 180;

export default async function (page, check) {
	const { tab } = page;
	const span = async (name) =>
		(await page.clip(name)).says.slice(name.length + 2);
	const main = () =>
		tab.evaluate(() => {
			const { elements } = JSON.parse(editor.projectText()).scenes[0].tracks.main;
			return elements.map(({ id, name, startTime, duration, trimStart, trimEnd }) => ({
				id,
				name,
				start: startTime,
				duration,
				trimStart,
				trimEnd,
			}));
		});
	const byName = async () => Object.fromEntries((await main()).map((one) => [one.name, one]));
	const pull = async (name, x, by) => {
		const box = await page.clip(name);
		const at = box.x + (x < 0 ? box.width + x : x);
		const y = box.y + box.height / 2;
		await page.drag([at, y], [at + by, y]);
	};
	const wholeFrames = (ticks) => ticks !== 0 && ticks % FRAME === 0;

	await check("roll moves the cut between touching clips by whole frames", async () => {
		await page.openProject(THREE);
		await page.setStyle("premiere-pro", "en");
		const before = await byName();
		await page.key("n");
		await pull("One", -2, 24);
		const after = await byName();
		const moved = after.Two.start - before.Two.start;
		if (!wholeFrames(moved)) throw Error(`the cut moved by ${moved / FRAME} frames, not whole ones`);
		equal(after.One.duration, before.One.duration + moved, "the first clip grows");
		equal(after.Two.duration, before.Two.duration - moved, "the middle clip shortens");
		equal(after.Three.start, before.Three.start, "the last clip stays");
		await page.key("Control+z");
		equal(JSON.stringify(await byName()), JSON.stringify(before), "after one undo");
		await page.key("v");
	});

	await check("slip moves the footage inside a clip and leaves its place", async () => {
		const before = await byName();
		await page.key("y");
		await pull("Two", 40, 24);
		const after = await byName();
		const slipped = after.Two.trimStart - before.Two.trimStart;
		equal(after.Two.start, before.Two.start, "where the clip starts");
		equal(after.Two.duration, before.Two.duration, "how long the clip is");
		if (!wholeFrames(slipped) || slipped === 0) throw Error(`the footage moved by ${slipped / FRAME} frames`);
		await page.key("Control+z");
		equal((await byName()).Two.trimStart, before.Two.trimStart, "after undo");
		await page.key("v");
	});

	await check("slide moves a clip and pulls its neighbour", async () => {
		const before = await byName();
		await page.key("u");
		await pull("Two", 40, -24);
		const after = await byName();
		const moved = before.Two.start - after.Two.start;
		if (!wholeFrames(moved) || moved === 0) throw Error(`the clip slid ${moved / FRAME} frames`);
		equal(after.One.duration, before.One.duration - moved, "the neighbour shortens");
		equal(after.Three.start, before.Three.start - moved, "the next clip comes earlier");
		await page.key("Control+z");
		equal(JSON.stringify(await byName()), JSON.stringify(before), "after undo");
		await page.key("v");
	});

	await check("with gaps closing on, deleting a middle clip pulls the rest", async () => {
		await page.openProject(withRipple(true));
		if (!(await tab.evaluate(() => JSON.parse(editor.projectText()).settings.ripplesMain)))
			throw Error("ripplesMain did not open as true");
		const before = await byName();
		await page.click((await page.clip("Two")).x + 10, FILM);
		await page.key("Delete");
		const after = await byName();
		equal(after.One.start, before.One.start, "the first clip");
		equal(after.Three.start, before.One.duration, "the last starts where the gap closed");
		await page.key("Control+z");
		equal(JSON.stringify(await byName()), JSON.stringify(before), "after undo");
	});

	await check("with gaps closing off, deleting leaves empty time", async () => {
		await page.openProject(withRipple(false));
		const before = await byName();
		await page.click((await page.clip("Two")).x + 10, FILM);
		await page.key("Delete");
		const after = await byName();
		equal(after.Three.start, before.Three.start, "the last clip stays");
		if (after.Three.start - after.One.duration > FRAME)
			return `gap ${((after.Three.start - after.One.duration) / S).toFixed(1)} s`;
		throw Error("the gap closed though ripples are off");
	});

	await check("a trim stops at the start of a caption word", async () => {
		await page.openProject(CAPTION);
		await page.setStyle("bopcut", "en");
		const wordStart = 2000 * TICKS + 0.5 * S;
		const talk = await page.clip("Talk");
		await page.click(talk.x + talk.width / 2, FILM);
		const { scroll } = await page.report();
		const y = talk.y + talk.height / 2;
		// Let go a few points beside the word.
		const toX = page.x(wordStart / TICKS, scroll) + 4;
		await page.drag([talk.x + talk.width - 4, y], [toX, y]);
		const snapped = (await byName()).Talk;
		equal(snapped.start + snapped.duration, wordStart, "the end of the clip");
		await page.key("Control+z");
	});

	await check("equals and minus zoom the timeline and Shift+z fits it", async () => {
		await page.openProject(THREE);
		await page.readZoom();
		const start = page.zoom;
		await page.key("=");
		await page.readZoom();
		const inZoom = page.zoom;
		if (!(inZoom > start)) throw Error(`zoom in: ${start} to ${inZoom}`);
		const play = await page.report();
		const at = play.playhead;
		await page.key("-");
		await page.readZoom();
		equal(page.zoom, start, "back after zoom out");
		const mid = await page.report();
		if (Math.abs(mid.playhead - at) > FRAME) throw Error("the playhead moved while zooming");
		await page.key("Shift+z");
		await page.readZoom();
		if (page.zoom >= inZoom) throw Error(`show all did not shrink below ${inZoom}`);
		await page.look("zoom");
	});
}