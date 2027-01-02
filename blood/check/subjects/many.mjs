import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, SIDE } from "../lib/page.mjs";
import { big, clip, FILES, simple, sound, track } from "../lib/project.mjs";

/** So often `scroll` turns the wheel. */
export const TURNS = 180;
/** Turns the wheel once per frame, and measures the work per turn and the time between frames. */
export async function scroll([x, y]) {
	const surface = document.getElementById("surface");
	const work = [];
	const between = [];
	let last = 0;
	for (let i = 0; i < 180; i++) {
		const now = await new Promise(requestAnimationFrame);
		if (i) between.push(now - last);
		last = now;
		const started = performance.now();
		const turn = { deltaX: i < 90 ? 37 : -23, clientX: x, clientY: y };
		surface.dispatchEvent(
			new WheelEvent("wheel", { ...turn, bubbles: true, cancelable: true }),
		);
		work.push(performance.now() - started);
	}
	const sum = (list) => {
		list.sort((a, b) => a - b);
		const at = (part) => list[Math.floor((list.length - 1) * part)];
		return [0.5, 0.95, 1].map((part) => at(part).toFixed(1)).join(" / ");
	};
	return `work ${sum(work)} ms, between frames ${sum(between)} ms (middle / 95% / worst)`;
}

/** Zooms in and out once per frame, and measures the same. */
async function zoom() {
	const button = (name) => [...document.querySelectorAll("button")].find((one) => (one.ariaLabel ?? one.textContent) === name);
	const [work, between] = [[], []];
	let last = 0;
	for (let i = 0; i < 60; i++) {
		const now = await new Promise(requestAnimationFrame);
		if (i) between.push(now - last);
		last = now;
		const started = performance.now();
		button(i % 2 ? "Zoom out" : "Zoom in").click();
		work.push(performance.now() - started);
	}
	const sum = (list) => {
		list.sort((a, b) => a - b);
		return [0.5, 0.95, 1].map((part) => list[Math.floor((list.length - 1) * part)].toFixed(1)).join(" / ");
	};
	return `work ${sum(work)} ms, between frames ${sum(between)} ms`;
}

/** Six tracks full of sounds. About 300 of them are in view with 5 points a second. */
const LOUD = simple(
	[],
	[],
	Array.from({ length: 6 }, (_, k) => track(`a${k}`, `Audio ${k + 1}`, "audio", Array.from({ length: 300 }, (_, i) => clip(`a${k}-${i}`, `Sound ${k * 300 + i + 1}`, sound(`s${(i % 3) + 1}`), i * 3200, 3000)))),
);

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	const measure = async () => {
		const result = await tab.evaluate(scroll, [600, FILM]);
		await page.settle();
		if (!(await page.report()).scroll) throw Error("it did not scroll");
		const { pictures, missing } = await page.stats();
		if (!pictures || missing)
			throw Error(`${missing} of ${pictures} pictures missing`);
		return `${result}, ${pictures} pictures`;
	};

	await check("3,000 clips open, and one of them can be deleted", async () => {
		await page.openProject(big(3000));
		equal(await clips(), 3000, "clips");
		// All 1,600 seconds are in view. What is wider than a point is closer by.
		await page.look("all");
		page.zoom = 1;
		for (; page.zoom < 7; page.zoom++) await page.press("Zoom in");
		await page.settle();
		await page.click(SIDE + 30, FILM);
		await page.key("Delete");
		equal(await clips(), 2999, "clips after Delete");
		await page.key("Control+z");
		equal(await clips(), 3000, "clips after undo");
	});
	await check("they scroll", measure);
	await check("they scroll when more of them are in view", async () => {
		for (; page.zoom > 5; page.zoom--) await page.press("Zoom out");
		const result = await measure();
		const pixel = await page.look("zoomed-out");
		const { scroll } = await page.report();
		const i = Math.ceil(scroll / 120 / 1600) + 20;
		const x = Math.floor(page.x(i * 1600, scroll)) + 7;
		const clip = {
			at: i * 1600,
			offset: (i % 5) * 500,
			media: `m${(i % 4) + 1}`,
		};
		sameColor(
			await pixel(x, FILM),
			await page.filmColor(clip, x),
			"film strip",
		);
		return result;
	});
	await check("the buttons for screen readers catch up", async () => {
		// The clips that are in view, out of the time on the ruler.
		const wanted = await page.report();
		await page.wait(250);
		const first = await tab.evaluate(
			() =>
				[...document.querySelectorAll("#access button")].find((b) =>
					b.ariaLabel.startsWith("Video "),
				).ariaLabel,
		);
		const number = Math.floor((wanted.scroll / 120 + 100) / 1600) + 1;
		equal(first.split(",")[0], `Video ${number}`, "first clip in view");
	});
	await check("they scroll when all of them are in view", async () => {
		for (; page.zoom > 1; page.zoom--) await page.press("Zoom out");
		return tab.evaluate(scroll, [600, FILM]);
	});
	for (const [what, isDrawn] of [["without their sound", false], ["with their sound drawn", true]])
		await check(`300 sounds in view, ${what}: they scroll and zoom`, async () => {
			await tab.evaluate(
				([text, files, silent]) => editor.openProject(text, madeUpFiles(files).map((file) => ({ ...file, silent }))),
				[JSON.stringify(LOUD), FILES, !isDrawn],
			);
			await page.settle();
			await page.readZoom();
			for (; page.zoom < 4; page.zoom++) await page.press("Zoom in");
			for (; page.zoom > 4; page.zoom--) await page.press("Zoom out");
			await page.settle();
			await page.look(isDrawn ? "sounds" : "no-sounds");
			const { heard } = await tab.evaluate(() => ({ ...editor.waves }));
			const { pictures, missing } = await page.stats();
			if (isDrawn ? pictures < 250 || missing : pictures) throw Error(`${pictures} pictures, ${missing} missing`);
			await tab.mouse.move(600, FILM);
			const result = await tab.evaluate(scroll, [600, FILM]);
			await page.settle();
			if (!(await page.report()).scroll) throw Error("it did not scroll");
			equal((await page.stats()).missing, 0, "drawings missing after it scrolled");
			const zoomed = await tab.evaluate(zoom);
			await page.settle();
			equal((await page.stats()).missing, 0, "drawings missing after it zoomed");
			equal(await tab.evaluate(() => editor.waves.heard), heard, "files heard");
			return `${pictures} drawings; scroll: ${result}; zoom: ${zoomed}`;
		});
	await check("no text is wider than its box", () => page.noTextTooWide());
}
