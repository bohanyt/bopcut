import { equal } from "../lib/checks.mjs";
import { FILM, TITLES } from "../lib/page.mjs";

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	/** A key as a keyboard for another alphabet gives it. */
	const press = async (key, code, more = {}) => {
		await tab.evaluate(
			(init) =>
				document.body.dispatchEvent(
					new KeyboardEvent("keydown", {
						bubbles: true,
						cancelable: true,
						...init,
					}),
				),
			{ key, code, ...more },
		);
		await page.wait();
	};

	const span = async (name) =>
		(await page.clip(name)).says.slice(name.length + 2);
	const playhead = async () => (await page.report()).playhead / 120;

	await check("Down and Up go from cut to cut", async () => {
		await page.seek(0);
		await page.key("ArrowDown");
		equal(await playhead(), 1000, "playhead after Down");
		await page.key("ArrowDown");
		equal(await playhead(), 2800, "playhead after Down again");
		await page.key("ArrowUp");
		equal(await playhead(), 1000, "playhead after Up");
	});
	await check("Enter on a clip that has the keys selects that one, also while a text is selected", async () => {
		const { x, y, width, height } = await page.clip("Title");
		await page.click(x + width / 2, y + height / 2);
		await page.key("Tab");
		await tab.evaluate(() => [...document.querySelectorAll("#access button")].find((one) => one.ariaLabel.startsWith("Stream start, ")).focus());
		await page.key("Enter");
		await page.wait(300);
		equal((await tab.evaluate(() => editor.where().picked)).join(), "c2", "what is selected");
		equal(await tab.locator("#typed-in").count(), 0, "fields for typing");
		await page.key("Escape");
		await tab.evaluate(() => document.getElementById("surface").focus());
	});
	await check("Left and Right go by frames, Home and End to the ends", async () => {
		await page.seek(1000);
		await page.key("ArrowRight");
		equal(Math.round((await playhead()) * 0.03), 31, "the frame after Right");
		await page.key("ArrowLeft");
		equal(Math.round((await playhead()) * 0.03), 30, "the frame after Left");
		await page.key("Shift+ArrowRight");
		equal(await playhead(), 6000, "playhead after Shift+Right");
		await page.key("Shift+l");
		equal(await playhead(), 7000, "playhead after Shift+L");
		await page.key("Shift+ArrowLeft");
		equal(await playhead(), 2000, "playhead after Shift+Left");
		await page.key("End");
		const { playhead: end, length } = await page.report();
		equal(end, length, "the playhead after End");
		await page.key("Home");
		equal(await playhead(), 0, "playhead after Home");
		await page.key("ArrowLeft");
		equal(await playhead(), 0, "playhead after Left at the start");
	});
	await check("Alt with an arrow moves the selected clip by frames", async () => {
		await page.click(416, TITLES);
		// Five frames of 30 a second, three times.
		for (let i = 0; i < 3; i++) await page.key("Alt+Shift+ArrowRight");
		equal(await span("Meme"), "0:05.5 to 0:07.7", "after Alt+Shift+Right");
		for (let i = 0; i < 15; i++) await page.key("Alt+ArrowLeft");
		equal(await span("Meme"), "0:05.0 to 0:07.2", "after Alt+Left");
		for (let i = 0; i < 18; i++) await page.key("Control+z");
		equal(await page.offers("Undo"), false, "Undo can be pressed");
	});
	await check("Alt on the pointer slips a clip and rolls a cut, and lets go of the project as it was", async () => {
		const from = (name) => tab.evaluate((name) => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.find((one) => one.name === name).trimStart / 120, name);
		const pull = async (find, x, by) => {
			const box = await page.clip(find);
			const [at, y] = [box.x + (x < 0 ? box.width + x : x), box.y + box.height / 2];
			await tab.keyboard.down("Alt");
			await page.drag([at, y], [at + by, y]);
			await tab.keyboard.up("Alt");
		};
		const first = await from("Stream start");
		const spot = await span("Stream start");
		await pull("Stream start", 60, 24);
		equal(await from("Stream start"), first - 600, "where the footage starts");
		equal(await span("Stream start"), spot, "where the clip is");
		await page.key("Control+z");
		await pull("Opening", -2, 24);
		equal(await span("Opening"), "0:00.0 to 0:03.6", "the first clip");
		equal(await span("Stream start"), "0:03.6 to 0:07.2", "the second clip");
		await page.look("rolled");
		await page.key("Control+z");
		equal(await from("Stream start"), first, "after Undo");
	});
	await check("Q and E take away one side of the playhead, I, O and Shift+Delete the part between", async () => {
		await page.click(700, FILM);
		await page.seek(13000);
		await page.key("q");
		equal(await span("Reaction"), "0:13.0 to 0:16.0", "after Q");
		await page.key("Control+z");
		await page.key("e");
		equal(await span("Reaction"), "0:11.0 to 0:13.0", "after E");
		await page.key("Control+z");
		// On a Russian keyboard too.
		await press("й", "KeyQ");
		equal(await span("Reaction"), "0:13.0 to 0:16.0", "after Q on a Russian keyboard");
		await page.key("Control+z");
		const { length } = await page.report();
		await page.seek(12000);
		await page.key("i");
		await page.seek(13000);
		await page.key("o");
		await page.look("in-and-out");
		await page.key("Shift+Delete");
		equal((await page.report()).length, length - 120_000, "length after Shift+Delete");
		equal(await playhead(), 12000, "playhead");
		await page.key("Control+z");
		equal((await page.report()).length, length, "length after undo");
		equal(await page.offers("Undo"), false, "Undo can be pressed");
		await page.key("Escape");
	});
	await check("Ctrl+A selects every clip, A none, W cuts only the selected ones, and T puts a transition at the nearest cut", async () => {
		await page.key("Control+a");
		equal((await page.report()).selected, await clips(), "selected after Ctrl+A");
		await page.key("a");
		equal((await page.report()).selected, 0, "selected after A");
		await page.click(700, FILM);
		await page.seek(13000);
		await page.key("w");
		equal(await clips(), 11, "clips after W");
		await page.key("Control+z");
		await page.key("t");
		await page.until(() => editor.report().clips === 11, "the transition", 5000);
		await page.key("Control+z");
		equal(await page.offers("Undo"), false, "Undo can be pressed");
		await page.key("Escape");
	});
	await check("Backspace deletes too, but not in the name field", async () => {
		await page.click(700, FILM);
		await page.key("Backspace");
		equal(await clips(), 9, "clips after Backspace");
		await page.key("Control+z");
		await page.chooseInMenu(700, "Rename");
		await tab.keyboard.press("End");
		await page.key("Backspace");
		equal(await clips(), 10, "clips after Backspace in the field");
		await page.clip("Reactio");
		await page.key("Escape");
	});
	await check("undo, redo and S work on a Russian keyboard", async () => {
		const ctrlKey = true;
		await page.click(700, FILM);
		await page.key("Delete");
		await press("я", "KeyZ", { ctrlKey });
		equal(await clips(), 10, "clips after undo");
		await press("н", "KeyY", { ctrlKey });
		equal(await clips(), 9, "clips after redo");
		await press("Я", "KeyZ", { ctrlKey });
		await page.click(700, FILM);
		await page.seek(13000);
		await press("ы", "KeyS");
		equal(await clips(), 13, "clips after S");
	});
	await check("copy, paste and notes work on a Russian keyboard", async () => {
		const ctrlKey = true;
		const before = await clips();
		await press("с", "KeyC", { ctrlKey });
		await press("м", "KeyV", { ctrlKey });
		equal(await clips(), before + 1, "clips after Ctrl+V");
		await press("я", "KeyZ", { ctrlKey });
		await press("ь", "KeyM");
		await page.until(
			() =>
				[...document.querySelectorAll("#access button")].some((button) =>
					button.ariaLabel.startsWith("Note "),
				),
			"the note",
		);
		await page.key("Escape");
		await press("я", "KeyZ", { ctrlKey });
		equal(await clips(), before, "clips after undo");
	});
	await check("a Latin letter counts as itself, wherever it is", async () => {
		const ctrlKey = true;
		// On a German keyboard Z and Y have changed places.
		await press("z", "KeyY", { ctrlKey });
		equal(await clips(), 10, "clips after undo");
		await press("y", "KeyZ", { ctrlKey });
		equal(await clips(), 13, "clips after redo");
	});
}
