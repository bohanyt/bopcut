import { equal, sameColor } from "../lib/checks.mjs";
import { RULER } from "../lib/page.mjs";
import { TEXT, clip, simple, sound, track, video } from "../lib/project.mjs";

/** The corner of the picture: right of the bin, under the header. */
const LEFT = 340;
const TOP = 40;

export default async function (page, check) {
	const { tab } = page;
	const box = () =>
		tab.evaluate(() => {
			const { x, y, width, height } = document
				.getElementById("preview")
				.getBoundingClientRect();
			return [x, y, width, height].map(Math.round).join();
		});
	/** The colour the made-up video has at this second in its corner. */
	const madeUpColor = (id, seconds) =>
		tab.evaluate(
			([id, seconds]) => {
				const ink = new OffscreenCanvas(160, 90).getContext("2d");
				madeUp[id].paint(ink, 160, 90, seconds);
				return [...ink.getImageData(4, 4, 1, 1).data.slice(0, 3)];
			},
			[id, seconds],
		);
	const shown = async () => {
		const picture = await tab.evaluate(() => editor.picture());
		return picture && `${picture.media} ${picture.seconds.toFixed(2)}`;
	};

	await check(
		"it sits where the interface puts it, also after a resize",
		async () => {
			equal(await box(), "340,40,453,254", "box");
			await tab.setViewportSize({ width: 900, height: 720 });
			await page.wait(300);
			// Narrower than the picture was, so that is smaller: still whole, and in the middle of what is left.
			const { left, right, shape } = await tab.evaluate(() => {
				const [bin, preview, settings] = ["bin", "preview", "settings"].map((id) => document.getElementById(id).getBoundingClientRect());
				return { left: preview.left - bin.right, right: settings.left - preview.right, shape: preview.width / preview.height };
			});
			if (left < 0 || right < 0 || Math.abs(left - right) > 2) throw Error(`at 900 it is ${left} from the bin and ${right} from the settings`);
			if (Math.abs(shape - 16 / 9) > 0.02) throw Error(`at 900 its shape is ${shape}`);
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.wait(300);
		},
	);
	await check("it follows the playhead while that is dragged", async () => {
		const see = async (name) => (await page.look(name))(LEFT + 10, TOP + 12);
		await tab.mouse.move(page.x(4000), RULER);
		await tab.mouse.down();
		await page.wait();
		equal(await shown(), "m2 3.00", "file and second");
		const first = await see("first");
		sameColor(first, await madeUpColor("m2", 3), "first picture");
		await tab.mouse.move(page.x(7000), RULER, { steps: 4 });
		await page.wait();
		equal(await shown(), "m2 6.00", "file and second");
		const second = await see("second");
		sameColor(second, await madeUpColor("m2", 6), "second picture");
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
		const moved = Math.round((running.playhead - from) / 120);
		if (moved < took * 0.6 || moved > took * 1.2)
			throw Error(`moved ${moved} ms in ${took} ms`);
		return `${moved} ms in ${took} ms`;
	});
	await check("sounds play in time and as loud as they should", async () => {
		// The music is 20 decibels down, a tenth.
		await page.seek(1000);
		await tab.keyboard.press("Space");
		await page.until(
			() => editor.sounds().some(({ seconds }) => seconds > 3.3),
			"the music",
		);
		const [{ sounds }, { playhead }] = await tab.evaluate(() => [
			{ sounds: editor.sounds() },
			editor.report(),
		]);
		await page.key("Space");
		equal(sounds.length, 1, "sounds");
		equal(sounds[0].media, "s1", "file");
		equal(sounds[0].gain.toFixed(3), "0.100", "loudness");
		const off = sounds[0].seconds - (playhead / 120_000 + 2);
		if (Math.abs(off) > 0.3) throw Error(`${off.toFixed(2)} s off`);
		equal(
			(await tab.evaluate(() => editor.sounds())).length,
			0,
			"sounds after pausing",
		);
		return `${(off * 1000).toFixed(0)} ms off`;
	});
	await check("playing stops when the page is hidden", async () => {
		await page.seek(1000);
		await tab.keyboard.press("Space");
		await page.until(() => editor.sounds().length > 0, "a sound");
		await tab.evaluate(() => {
			Object.defineProperty(document, "hidden", {
				configurable: true,
				get: () => true,
			});
			document.dispatchEvent(new Event("visibilitychange"));
			delete document.hidden;
		});
		equal((await tab.evaluate(() => editor.sounds())).length, 0, "sounds");
		await page.wait();
		equal((await page.report()).playing, false, "playing");
	});
	await check("the sound of a muted track doesn't play", async () => {
		await page.openProject(
			simple(
				[clip("a", "Film", video("m1"), 0, 4000)],
				[track("t", "", "text", [clip("t", "Words", TEXT, 0, 1000)])],
				[
					track("s", "Loud", "audio", [
						clip("b", "One", sound("s1"), 0, 4000, { params: { volume: 6 } }),
					]),
					track(
						"u",
						"Quiet",
						"audio",
						[clip("c", "Two", sound("s2"), 0, 4000)],
						{
							muted: true,
						},
					),
				],
			),
		);
		await tab.keyboard.press("Space");
		await page.until(() => editor.sounds().length > 0, "a sound");
		const sounds = await tab.evaluate(() => editor.sounds());
		await page.key("Space");
		equal(sounds.map((one) => one.media).join(), "s1", "files");
		equal(sounds[0].gain.toFixed(2), "2.00", "loudness"); // 6 decibels up
	});
}
