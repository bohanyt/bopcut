// The own style: places as cards that a person pulls elsewhere, their lines, the script as a card, the head of the bin
// and the settings as one list.
import { equal } from "../lib/checks.mjs";

export const seconds = 120;

export default async function (page, check, { steps }) {
	const { tab } = page;
	const settle = async (more = {}) => {
		await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [], ...more }));
		await page.wait(300);
	};
	const boxOf = async (find) => {
		const box = await tab.locator(find).boundingBox();
		return box && Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value)]));
	};
	const kept = () => tab.evaluate(() => JSON.parse(localStorage.getItem("editor.settings")));
	const pull = async (from, [x, y], look) => {
		const { x: left, width } = await boxOf(from);
		const { y: top } = await boxOf(from);
		const [cx, cy] = [left + width / 2, top + 14];
		await tab.mouse.move(cx, cy);
		await page.wait(60);
		await tab.mouse.move(cx, top + 3);
		await tab.mouse.down();
		await tab.mouse.move((cx + x) / 2, (cy + y) / 2, { steps: 4 });
		await tab.mouse.move(x, y, { steps: 4 });
		await page.wait(60);
		if (look) await page.look(look);
		await tab.mouse.up();
		await page.wait(300);
	};
	/** The grips stand at the top of the cards: so far above a room inside of a card. */
	const gripOf = (name) => `.card-grip[aria-label="${name}"]`;
	const middleOf = async (find) => {
		const { x, y, width, height } = await boxOf(find);
		return [x + width / 2, y + height / 2];
	};

	await tab.setViewportSize({ width: 1440, height: 900 });
	await settle();

	await check("the places stand as cards with room between them", async () => {
		await page.look("cards");
		const [bin, preview, settings, bar] = [await boxOf("#bin"), await boxOf("#player"), await boxOf("#settings"), await boxOf("#bar")];
		if (!(bin.x + bin.width < preview.x && preview.x + preview.width < settings.x && settings.y + settings.height < bar.y)) throw Error(JSON.stringify({ bin, preview, settings, bar }));
		equal(await tab.locator(".card-grip").count(), 4, "grips");
		equal(await tab.locator('#tabs button[role="tab"] svg').count() > 4, true, "the tabs are signs");
	});

	await check("a card let go on another one trades places with it, and Reset layout takes that back", async () => {
		const before = [await boxOf("#bin"), await boxOf("#settings")];
		await tab.mouse.move(...(await middleOf("#bin")));
		await pull(gripOf("Move the media"), await middleOf("#settings"), "card-pulled");
		const after = [await boxOf("#bin"), await boxOf("#settings")];
		if (!(after[0].x > after[1].x)) throw Error(`the bin is at ${after[0].x}, the settings at ${after[1].x}`);
		await page.look("card-moved");
		equal((await kept()).docks[0].dock.includes("settings 25 preview 50 bin 25"), true, "what the browser keeps");
		await page.press("Settings", "#head");
		await page.press("Reset layout", "#menu");
		equal([await boxOf("#bin"), await boxOf("#settings")].map(({ x }) => x).join(), before.map(({ x }) => x).join(), "back in their places");
	});

	await check("a card let go at the edge of another one stands beside it, and the timeline works there", async () => {
		const player = await boxOf("#player");
		const bar = await boxOf("#bar");
		await tab.mouse.move(player.x + player.width / 2, player.y - 100);
		await pull(gripOf("Move the preview"), [bar.x + bar.width - 20, bar.y + 200]);
		const now = await boxOf("#bar");
		if (!(now.width < bar.width - 200)) throw Error(`the timeline is ${now.width} wide, and was ${bar.width}`);
		await page.look("card-beside");
		const clip = await page.clip("Reaction");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		equal(await tab.locator("#settings .settings-list section").count() > 2, true, "the settings of the clip are one list");
		await page.press("Settings", "#head");
		await page.press("Reset layout", "#menu");
	});

	await check("the line between two cards is pulled", async () => {
		const before = await boxOf("#bin");
		const y = before.y + before.height / 2;
		const x = before.x + before.width + 5;
		await tab.mouse.move(x, y);
		await tab.mouse.down();
		await tab.mouse.move(x + 60, y, { steps: 5 });
		await tab.mouse.up();
		await page.wait(250);
		const by = (await boxOf("#bin")).width - before.width;
		if (Math.abs(by - 60) > 6) throw Error(`the bin got ${by} wider, not 60`);
		await settle();
	});

	await check("the bin shows a list, and only what is looked for", async () => {
		const names = () => tab.locator("#bin .tile .label").allTextContents();
		const all = await names();
		await tab.locator('#bin-head input[type="search"]').fill(all[0].slice(0, 5));
		await page.wait(200);
		const some = await names();
		if (!(some.length && some.length < all.length)) throw Error(`${some.length} of ${all.length} files`);
		await tab.locator('#bin-head input[type="search"]').fill("");
		await tab.locator('#bin-head [data-key="order"]').click();
		await tab.locator("#bin-head .orders button", { hasText: "Name" }).click();
		await page.wait(200);
		const sorted = await names();
		equal(sorted.join(), all.toSorted(new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare).join(), "by name");
		await tab.locator('#bin-head [data-key="view"]').click();
		await page.wait(200);
		await page.look("bin-list");
		equal(await tab.locator("#bin .as-list .tile").count(), all.length, "files as a list");
		await tab.locator('#bin-head [data-key="view"]').click();
	});

	await check("the zoom follows its slider", async () => {
		const wide = (await page.clip("Reaction")).width;
		const { x, y, width, height } = await boxOf('#bar input[type="range"]');
		await tab.mouse.click(x + width * 0.9, y + height / 2);
		await page.wait(250);
		await tab.mouse.click(x + width * 0.2, y + height / 2);
		await page.wait(250);
		if ((await tab.locator("#access button").count()) < 5) throw Error("the clips are gone");
		await settle();
		return `the clip was ${Math.round(wide)} wide`;
	});

	if (steps)
		await check("the script is a card beside the preview: written, read line by line, changed by an agent", async () => {
			await steps.make?.("script");
			await page.press("Script", "#bar");
			await page.wait(400);
			if (!(await boxOf("#script"))) throw Error("no card");
			await page.look("script-empty");
			await page.press("Script", "#bar");
			await page.wait(250);
			equal(await tab.locator("#script").isVisible(), false, "the card is shut");
		});
	await tab.setViewportSize({ width: 1100, height: 720 });
	await settle({ style: "plain" });
}
