import { equal, sameColor } from "../lib/checks.mjs";
import { RULER } from "../lib/page.mjs";

export default async function (page, check) {
	const { tab } = page;
	const box = () =>
		tab.evaluate(() => {
			const { x, y, width, height } = document
				.getElementById("preview")
				.getBoundingClientRect();
			return [x, y, width, height].map(Math.round).join();
		});
	/** The colour the made-up video under the playhead has in its corner. */
	const madeUpColor = () =>
		tab.evaluate(() => {
			const { media, sourceTime } = editor.report();
			const ink = new OffscreenCanvas(160, 90).getContext("2d");
			editor.media.get(media).paint(ink, 160, 90, sourceTime);
			return [...ink.getImageData(4, 4, 1, 1).data.slice(0, 3)];
		});

	await check(
		"it sits where the interface puts it, also after a resize",
		async () => {
			equal(await box(), "340,0,420,236", "box");
			await tab.setViewportSize({ width: 900, height: 720 });
			await page.wait(300);
			equal(await box(), "240,0,420,236", "box at 900");
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.wait(300);
		},
	);
	await check("it follows the playhead while that is dragged", async () => {
		const see = async (name) => (await page.look(name))(350, 10);
		const at = async () => {
			const { media, sourceTime } = await page.report();
			return `${media} ${sourceTime}`;
		};
		await tab.mouse.move(page.x(4000), RULER);
		await tab.mouse.down();
		await page.wait();
		equal(await at(), "2 3000", "file and time");
		const first = await see("first");
		sameColor(first, await madeUpColor(), "first picture");
		await tab.mouse.move(page.x(7000), RULER, { steps: 4 });
		await page.wait();
		equal(await at(), "2 6000", "file and time");
		const second = await see("second");
		sameColor(second, await madeUpColor(), "second picture");
		if (String(first) === String(second))
			throw Error("the picture did not change");
		await tab.mouse.move(page.x(7600), RULER);
		await page.wait();
		sameColor(await see("gap"), [0, 0, 0], "between two clips");
		await tab.mouse.up();
	});
	await check("Space plays and pauses", async () => {
		await page.seek(3500);
		const { playhead: from } = await page.report();
		const started = Date.now();
		await tab.keyboard.press("Space");
		await page.wait(800);
		const running = await page.report();
		const took = Date.now() - started;
		await page.key("Space");
		const paused = await page.report();
		await page.wait(250);
		equal(running.playing, true, "playing");
		equal(paused.playing, false, "playing after the second Space");
		equal(
			(await page.report()).playhead,
			paused.playhead,
			"playhead after pausing",
		);
		const moved = running.playhead - from;
		if (moved < took * 0.6 || moved > took * 1.2)
			throw Error(`moved ${moved} ms in ${took} ms`);
		return `${moved} ms in ${took} ms`;
	});
}
