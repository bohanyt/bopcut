import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";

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
		equal(await clips(), 11, "clips after S");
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
			() => document.activeElement?.ariaLabel === "Note text",
			"the field of the note",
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
		equal(await clips(), 11, "clips after redo");
	});
}
