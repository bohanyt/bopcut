import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, MENU } from "../lib/page.mjs";

/** Pictures of the window with and without a graphics card may differ this much, in percent. */
const MOST_AVERAGE = 0.5;
const MOST_OFF = 1;

/** Loses the graphics card until the page draws without it, and compares the two. */
async function looksTheSame(page) {
	await page.look("with-card");
	const { losses } = await page.stats();
	for (let i = losses + 1; i <= 2; i++) await page.loseGraphics(i);
	equal((await page.stats()).kind, "Canvas 2D", "drawing with");
	await page.look("without-card");
	const { average, off } = await page.difference("with-card", "without-card");
	const text = `average ${average.toFixed(2)}%, ${off.toFixed(2)}% clearly off`;
	if (average > MOST_AVERAGE || off > MOST_OFF) throw Error(text);
	return text;
}

export default async function (page, check) {
	const { tab } = page;
	const drawn = async () => (await page.stats()).drawn;

	await check("a frame that looks like the last one is not drawn", async () => {
		// Below the tracks.
		await tab.mouse.move(600, 600);
		await page.wait();
		const before = await page.stats();
		await tab.mouse.move(640, 620, { steps: 10 });
		await page.wait();
		const after = await page.stats();
		equal(after.drawn, before.drawn, "frames drawn");
		if (after.skipped === before.skipped) throw Error("no frame was asked for");
		await page.seek(5000);
		if ((await drawn()) === after.drawn) throw Error("a change was not drawn");
	});
	await check("a move to a finer screen keeps it sharp", async () => {
		const width = () =>
			tab.evaluate(() => document.getElementById("back").width);
		await page.setSharpness(2);
		await tab.mouse.move(500, 600);
		await page.wait();
		equal(await width(), 2200, "pixels across");
		await page.setSharpness(1);
		await tab.mouse.move(600, 600);
		await page.wait();
		equal(await width(), 1100, "pixels across");
	});
	await check("only the places that changed are drawn again", async () => {
		if ((await page.stats()).kind !== "Canvas 2D")
			return "the graphics card draws every frame whole";
		/** Keeps the pixels of the canvas, or says where they differ from the kept ones. */
		const pixels = (compare) =>
			tab.evaluate((compare) => {
				const back = document.getElementById("back");
				const { width, height } = back;
				const { data } = back.getContext("2d").getImageData(0, 0, width, height);
				if (!compare) {
					window.keptPixels = data;
					return null;
				}
				const kept = window.keptPixels;
				const box = [width, height, 0, 0];
				let count = 0;
				let most = 0;
				const some = [];
				for (let i = 0; i < data.length; i += 4) {
					const off = Math.max(
						...[0, 1, 2, 3].map((k) => Math.abs(data[i + k] - kept[i + k])),
					);
					if (!off) continue;
					const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
					box[0] = Math.min(box[0], x);
					box[1] = Math.min(box[1], y);
					box[2] = Math.max(box[2], x + 1);
					box[3] = Math.max(box[3], y + 1);
					most = Math.max(most, off);
					count++;
					if (count % 3 === 1 && some.length < 12)
						some.push(
							`${x},${y}: ${kept.slice(i, i + 4)} whole ${data.slice(i, i + 4)}`,
						);
				}
				return count
					? `${count} pixels differ, by ${most} of 255 at most, inside ${box} (${some.join("; ")})`
					: null;
			}, compare);
		const acts = {
			"the playhead moves": () => page.seek(9000),
			"a clip is selected": async () => {
				const box = await page.clip("Boss fight");
				await page.click(box.x + box.width / 2, box.y + 6);
			},
			"it is cut": () => page.key("s"),
			"that is undone": () => page.key("Control+z"),
		};
		const shares = [];
		for (const [name, act] of Object.entries(acts)) {
			const before = await page.stats();
			await act();
			await page.settle();
			const after = await page.stats();
			if (after.partly === before.partly)
				throw Error(
					`when ${name}, ${after.drawn === before.drawn ? "nothing" : "everything"} was drawn again`,
				);
			shares.push(`${(after.share * 100).toFixed(1)}%`);
			await pixels(false);
			await tab.evaluate(() => editor.drawWhole());
			await page.wait();
			equal((await page.stats()).share, 1, "drawn of the canvas");
			const off = await pixels(true);
			if (off)
				throw Error(
					`when ${name}, the picture is not as if all was drawn: ${off}; drawn again was ${JSON.stringify(after.places)}`,
				);
		}
		return `the last frame of each was ${shares.join(", ")} of the canvas`;
	});
	if ((await page.stats()).kind === "Canvas 2D")
		await check("what the browser lost with the graphics card is drawn again", async () => {
			await page.settle();
			await page.look("whole");
			await tab.evaluate(() => {
				const canvas = [...document.querySelectorAll("canvas")].find(({ id, width }) => id !== "overlay" && width >= innerWidth);
				canvas.getContext("2d").reset();
				canvas.dispatchEvent(new Event("contextrestored"));
			});
			await page.wait(300);
			await page.look("whole-again");
			const { off } = await page.difference("whole", "whole-again");
			if (off) throw Error(`${off.toFixed(2)}% of the pixels changed`);
		});
	if ((await page.stats()).kind !== "WebGPU") return;

	await check(
		"losing the graphics card keeps the edit, and it draws again",
		async () => {
			await page.chooseInMenu(330, "Split");
			await page.look("card");
			await page.loseGraphics(1);
			equal((await page.stats()).kind, "WebGPU", "drawing with");
			equal((await page.report()).clips, 11, "clips");
			await page.look("card-again");
			const { off } = await page.difference("card", "card-again");
			if (off) throw Error(`${off.toFixed(2)}% of the pixels changed`);
			await page.key("Control+z");
			equal((await page.report()).clips, 10, "clips after undo");
			await page.openMenu(330);
			sameColor(
				await (
					await page.look("menu")
				)(430, FILM + 2),
				MENU,
				"menu",
				20,
			);
			await page.key("Escape");
		},
	);
	await check(
		"losing it again and again ends in Canvas 2D, which looks the same",
		async () => {
			const note = await looksTheSame(page);
			await page.seek(7000);
			await page.openMenu(330);
			sameColor(
				await (
					await page.look("menu-2d")
				)(430, FILM + 2),
				MENU,
				"menu",
				20,
			);
			return note;
		},
	);
	await check(
		"also on a screen with one and a half pixels per point",
		async () => {
			const fine = await page.another({ sharpness: 1.5 });
			const note = await looksTheSame(fine);
			await fine.close();
			return note;
		},
	);
}
