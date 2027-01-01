// The keyframes of a clip on the timeline: their lanes, what a hand and the keys do to them, a held arrow as one step,
// and what a setting does by itself, chosen beside it.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";

export const seconds = 150;

export default async function (page, check) {
	const { tab } = page;
	const message = (name, fields) => tab.evaluate(async ([name, fields]) => (await import("./projects.js")).post(name, fields), [name, fields]);
	const one = (id) =>
		tab.evaluate((id) => {
			const { overlay, main, audio } = JSON.parse(editor.projectText()).scenes[0].tracks;
			return [...overlay, main, ...audio].flatMap((row) => row.elements).find((clip) => clip.id === id);
		}, id);
	/** The seconds of the keyframes of a setting of the clip "Boss fight". */
	const keys = async (path) => ((await one("c3")).animations?.[path]?.keys ?? []).map(({ time }) => Math.round(time / 1200) / 100).join();
	const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
	const select = async (name) => page.click(...middle(await page.clip(name)));
	const mark = async (name) => middle(await page.button(name, "#access"));
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");

	await check("U opens the lanes of the selected clip and shuts them", async () => {
		await message("animation.keys", { clip: "c3", set: "opacity", keys: [[0, 0, "ease-out"], [0.5, 1], [1.5, 0.5]] });
		await message("animation.keys", { clip: "c3", set: "x", keys: [[0.5, -200], [1, 200]] });
		await message("animation.sway", { clip: "c3", set: "turn", amount: 6, seconds: 0.8 });
		await select("Boss fight");
		const before = (await page.clip("Music")).y;
		await page.key("u");
		equal((await page.clip("Music")).y - before, 60, "how far the sound went down");
		await page.look("open");
		equal(await page.offers("Opacity: keyframe at 0:08.5"), true, "the mark of the second keyframe");
		await page.key("u");
		equal((await page.clip("Music")).y, before, "where the sound is again");
		// The small button on the clip does the same.
		await page.press("Show keyframes", "#access");
		equal((await page.clip("Music")).y - before, 60, "after the button");
	});

	await check("a keyframe is dragged along its lane, as one step", async () => {
		const [x, y] = await mark("Opacity: keyframe at 0:08.5");
		await page.drag([x, y], [x + 20, y]);
		equal(await keys("opacity"), "0,1,1.5", `after the drag (${await note()})`);
		equal(await keys("transform.positionX"), "0.5,1", "the other lane");
		await page.key("Control+z");
		equal(await keys("opacity"), "0,0.5,1.5", "after undo");
	});

	await check("a frame picks several, they are copied onto another clip and deleted", async () => {
		const [x, y] = await mark("Opacity: keyframe at 0:09.5");
		const [, top] = await mark("Position X: keyframe at 0:08.5");
		await tab.mouse.move(x + 14, y + 7);
		await tab.mouse.down();
		await tab.mouse.move(x - 50, top - 6, { steps: 4 });
		await page.look("frame");
		await tab.mouse.up();
		await page.wait();
		await page.key("Control+c");
		equal(await note(), "Copied 4 keyframes", "what was copied");
		await page.key("Delete");
		equal([await keys("opacity"), await keys("transform.positionX")].join(";"), "0;", "what is left");
		equal((await page.report()).clips, 10, "clips");
		await page.key("Control+z");
		await select("Reaction");
		await page.seek(12000);
		await page.key("Control+v");
		const given = (await one("c4")).animations;
		equal(Object.keys(given ?? {}).sort().join(), "opacity,transform.positionX", `what the other clip has (${await note()})`);
		await page.look("pasted");
		await page.key("Control+z");
	});

	await check("the menu of a mark has the curves", async () => {
		await page.click(...(await mark("Opacity: keyframe at 0:08.5")), { button: "right" });
		await page.look("menu");
		await page.press("Hold", "#menu");
		equal((await one("c3")).animations.opacity.keys[1].segmentToNext, "step", `the way to the next one (${await note()})`);
	});

	await check("an arrow that is held moves the clip as one step", async () => {
		await select("Reaction");
		const start = async () => (await one("c4")).startTime / 120000;
		await tab.keyboard.down("Alt");
		for (let i = 0; i < 6; i++) await tab.keyboard.down("ArrowRight");
		await tab.keyboard.up("ArrowRight");
		await tab.keyboard.up("Alt");
		await page.wait();
		equal(Math.round((await start()) * 30), 336, `its frame after six (${await note()})`);
		await page.key("Control+z");
		equal(await start(), 11, "its start after one undo");
	});

	const wave = (name) => tab.locator(`#settings button.wave[aria-label^="${name} moves by itself"]`);
	await check("a movement is chosen beside a setting, with a picture of how it goes", async () => {
		await select("Reaction");
		await page.press("Animation", "#title");
		await wave("Position Y").click();
		const moves = tab.locator("#settings .moves:not([hidden])");
		await moves.locator("button", { hasText: "Sway" }).click();
		await page.wait();
		equal((await one("c4")).animations?.["transform.positionY"]?.rule?.kind, "sway", `what it does (${await note()})`);
		equal(await moves.locator(".goes").isVisible(), true, "the picture");
		await page.look("sway");
		const far = moves.locator('input[type="text"][aria-label="How far"]');
		await far.click();
		await tab.keyboard.type("64");
		await tab.keyboard.press("Enter");
		await page.wait();
		equal((await one("c4")).animations["transform.positionY"].rule.amount, 64, "how far");
		await moves.locator("button", { hasText: "Spring" }).click();
		await page.wait();
		equal((await one("c4")).animations["transform.positionY"].rule.kind, "sway", "a spring without keyframes");
		equal(await note(), "Add two keyframes first.", "what it says");
		await moves.locator("button", { hasText: "None" }).click();
		await page.wait();
		equal((await one("c4")).animations?.["transform.positionY"], undefined, "after None");
	});

	await check("how far a width of the scale goes is in percent, as its slider", async () => {
		await select("Reaction");
		await page.press("Transform", "#title");
		await page.press("Crop, width and height", "#settings");
		const row = tab.locator('#settings [data-key="scaleX"]');
		await row.locator("button.wave").click();
		const moves = tab.locator("#settings .moves:not([hidden])");
		await moves.locator("button", { hasText: "Sway" }).click();
		await page.wait();
		const far = async () => (await one("c4")).animations["transform.scaleX"].rule.amount;
		equal(await far(), 0.04, "at first");
		const field = moves.locator('input[type="text"][aria-label="How far"]');
		equal(await field.inputValue(), "4", "what is shown");
		await field.click();
		await tab.keyboard.type("10");
		await tab.keyboard.press("Enter");
		await page.wait();
		equal(await far(), 0.1, "after 10");
		await page.look("percent");
		for (let i = 0; i < 2; i++) await page.key("Control+z");
	});

	await check("the lanes and the movements in CapCut's style, in both languages", async () => {
		try {
			for (const lang of ["en", "id"]) {
				await page.setStyle("capcut", lang);
				await select("Boss fight");
				await page.press(lang === "id" ? "Animasi" : "Animation", "#title");
				const button = tab.locator("#settings button.wave").nth(1);
				if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
				await page.wait(300);
				await page.look(`capcut-${lang}`);
				const wide = await tab.evaluate(() => [...document.querySelectorAll("#settings .panel :is(.number, .moves) *")].filter((one) => one.offsetParent && one.getBoundingClientRect().right > one.closest(".panel").getBoundingClientRect().right + 0.5).map((one) => one.ariaLabel || one.textContent || one.className));
				equal(wide.join(), "", "what goes out of the panel");
			}
		} finally {
			await page.setStyle("plain", "en");
		}
	});

	await check("under fingers the menu of a clip opens the lanes, and a keyframe that is held goes along", async () => {
		const phone = await page.another({ hand: [390, 844], sharpness: 2 });
		const hand = new Hand(phone);
		const times = () => phone.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.find(({ id }) => id === "c1").animations.opacity.keys.map(({ time }) => time / 120000));
		try {
			await phone.tab.evaluate(async () => (await import("./projects.js")).post("animation.keys", { clip: "c1", set: "opacity", keys: [[0.5, 0], [1.5, 1]] }));
			// Closer, or the two stand together in one mark that a finger can hit.
			for (let i = 0; i < 9; i++) await phone.tab.evaluate(() => editor.send({ kind: "pinch", closer: true }));
			await phone.wait(300);
			const { x, y, width, height } = await phone.clip("Opening");
			// Behind both: on a mark it would be the menu of that one.
			await hand.hold(x + width * 0.8, y + height / 2);
			await phone.wait(300);
			await hand.press('#menu:not([hidden]) [data-key="lanes"]');
			await phone.wait(300);
			await phone.look("phone");
			const at = middle(await phone.button("Opacity: keyframe at 0:01.5", "#access"));
			await hand.drag(at, [at[0] + 30, at[1]], { rests: 600 });
			const [first, second] = await times();
			equal(first, 0.5, "the other keyframe");
			if (!(second > 1.55)) throw Error(`the held one is at ${second} s`);
			await phone.look("phone-dragged");
			// One that lies still gets the menu of that keyframe, and the film stays under the finger.
			const { playhead } = await phone.report();
			await hand.hold(...middle(await phone.button("Opacity: keyframe at 0:00.5", "#access")));
			await phone.wait(300);
			equal(await phone.tab.evaluate(() => !!document.querySelector('#menu:not([hidden]) [data-key="ease linear"]')), true, "the menu of the keyframe");
			equal((await phone.report()).playhead, playhead, "the time");
			await phone.look("phone-menu");
			await phone.noErrors();
		} finally {
			await phone.close();
		}
	});

	await check("no errors in the tab", () => page.noErrors());
}
