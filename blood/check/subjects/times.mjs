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
	const pick = async (name) => {
		const { x, y, height } = await page.clip(name);
		await page.click(x + 10, y + height / 2);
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
		await pick("Two");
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
		await pick("Two");
		await page.key("Delete");
		const after = await byName();
		equal(after.Three.start, before.Three.start, "the last clip stays");
		if (after.Three.start - after.One.duration > FRAME)
			return `gap ${((after.Three.start - after.One.duration) / S).toFixed(1)} s`;
		throw Error("the gap closed though ripples are off");
	});

	await check("a trim stops at the start of a caption word", async () => {
		await page.openProject(CAPTION);
		await page.setStyle("plain", "en");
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

	await check("the switch for snapping, by button, by key and with Shift for one drag", async () => {
		await page.openProject(THREE);
		await page.setStyle("plain", "en");
		const snap = tab.locator('#bar button[data-key="snap"]');
		const nearly = async (hold) => {
			// The end of the last clip, let go a few points beside the playhead.
			await page.seek(16000);
			const box = await page.clip("Three");
			const { scroll } = await page.report();
			const [x, y] = [box.x + box.width - 4, box.y + box.height / 2];
			const to = page.x(16000, scroll);
			await tab.mouse.move(x, y);
			await tab.mouse.down();
			if (hold) await tab.keyboard.down("Shift");
			await tab.mouse.move(to, y, { steps: 5 });
			await tab.mouse.up();
			if (hold) await tab.keyboard.up("Shift");
			await page.wait();
			const { Three } = await byName();
			await page.key("Control+z");
			return Three.start + Three.duration === 16000 * TICKS;
		};
		equal(await snap.getAttribute("aria-pressed"), "true", "on at first");
		equal(await nearly(false), true, "it sticks to the playhead");
		equal(await nearly(true), false, "it sticks with Shift");
		await snap.click();
		equal(await snap.getAttribute("aria-pressed"), "false", "after a press");
		equal(await nearly(false), false, "it sticks while snapping is off");
		equal(await tab.evaluate(() => JSON.parse(localStorage.getItem("editor.settings")).snaps), false, "what the browser keeps");
		await page.key("n");
		equal(await snap.getAttribute("aria-pressed"), "true", "after N");
		await page.setStyle("premiere-pro", "en");
		await page.key("s");
		equal(await tab.getAttribute('#bar button[data-key="snap"]', "aria-pressed"), "false", "after S in Premiere's style");
		await page.key("s");
		await page.setStyle("plain", "en");
	});

	await check("nothing sticks to the words of a track that was turned off by a right click", async () => {
		await page.openProject(CAPTION);
		const wordStart = 2000 * TICKS + 0.5 * S;
		const hello = await page.clip("Hello there");
		const empty = [hello.x + hello.width + 60, hello.y + hello.height / 2];
		const words = async () => {
			const talk = await page.clip("Talk");
			const { scroll } = await page.report();
			const y = talk.y + talk.height / 2;
			await page.drag([talk.x + talk.width - 4, y], [page.x(wordStart / TICKS, scroll) + 4, y]);
			const { Talk } = await byName();
			await page.key("Control+z");
			return Talk.start + Talk.duration === wordStart;
		};
		await page.openMenu(...empty);
		await page.look("snap-to-words");
		equal(await tab.getAttribute('#menu button[data-key="words"]', "aria-current"), "true", "on at first");
		await page.press("Snap to its words", "#menu");
		equal(await words(), false, "it sticks to a word");
		await page.chooseInMenu(empty[0], "Snap to its words", empty[1]);
		equal(await words(), true, "it sticks again");
	});

	await check("the switch for closing gaps is one step, in every style and both languages", async () => {
		const closes = () => tab.evaluate(() => JSON.parse(editor.projectText()).settings.ripplesMain === true);
		await page.openProject(withRipple(false));
		for (const style of ["bopcut", "premiere-pro", "after-effects", "davinci-resolve", "filmora", "capcut"])
			for (const lang of ["en", "id"]) {
				await page.setStyle(style, lang);
				const button = tab.locator('button[data-key="close-gaps"]:visible');
				equal(await button.getAttribute("aria-pressed"), "false", `${style} ${lang}: before`);
				await button.click();
				equal(await button.getAttribute("aria-pressed"), "true", `${style} ${lang}: after a press`);
				equal(await closes(), true, "the project after a press");
				await tab.mouse.move(5, 300);
				await button.hover();
				await page.wait(800);
				const tip = await tab.textContent("#tip");
				if (!tip.includes(lang === "id" ? "Celah di track utama" : "Gaps on the main track")) throw Error(`the tip says "${tip}"`);
				await page.look(`switches-${style}-${lang}`);
				await tab.mouse.move(5, 300);
				await page.key("Control+z");
				equal(await closes(), false, "the project after one undo");
			}
		await page.setStyle("plain", "en");
		await page.press("Close gaps", "#bar");
		await pick("Two");
		await page.key("Delete");
		equal((await byName()).Three.start, (await byName()).One.duration, "the last clip after deleting the one before it");
	});

	await check("every piece in view is a clip for a screen reader, and one out of view is not", async () => {
		await page.openProject(
			simple([clip("a", "Long", video("m1"), 0, 9000)], [track("t", "Texts", "text", [clip("x", "Line", TEXT, 3000, 2000, { params: { content: "Line" } })])]),
		);
		await page.key("Shift+z");
		const spans = async (name) => (await page.clips(name)).map((says) => says.slice(name.length + 2)).join(" | ");
		const whole = await spans("Long");
		for (const at of [2500, 5000]) {
			await page.seek(at);
			await page.key("Escape");
			await page.key("s");
			await page.wait();
		}
		const { scroll, down } = await tab.evaluate(() => editor.report());
		const said = await page.clips("Long");
		equal((await main()).length, 3, "pieces in the project");
		if (said.length !== 3) throw Error(`${said.length} pieces: ${said.join(" | ")}; before: ${whole}; scroll ${scroll}, down ${down}`);
		await page.seek(3500);
		equal((await page.clips("Line")).length, 1, "the text at 3 to 5 s, with the playhead at 3.5 s");
		// Closer in, the first piece leaves the window, and the list with it.
		for (let i = 0; i < 12 && (await page.clips("Long")).length === 3; i++) await page.key("=");
		const near = await page.clips("Long");
		await page.look("pieces-near");
		if (near.length >= 3) throw Error("the first piece never left");
		await page.key("Shift+z");
		equal((await page.clips("Long")).length, 3, "pieces with all in view again");
		return `whole: ${said.join(" | ")}; near: ${near.join(" | ")}`;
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