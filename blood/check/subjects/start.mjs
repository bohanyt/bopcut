import { equal } from "../lib/checks.mjs";
import { FILM, SOUND } from "../lib/page.mjs";
import { trapOnAMove } from "../lib/trap.mjs";

/** Whether the browser has a real graphics card for the page, and not one made of software. */
const hasCard = (page) =>
	page.tab.evaluate(async () => {
		const adapter = await navigator.gpu?.requestAdapter();
		return !!adapter && !(adapter.info?.isFallbackAdapter ?? false);
	});

export default async function (page, check) {
	await check("the page starts", async () => {
		equal((await page.report()).clips, 10, "clips");
		const { kind } = await page.stats();
		equal(kind, (await hasCard(page)) ? "WebGPU" : "Canvas 2D", "drawing with");
		await page.look("window");
		return kind;
	});
	await check("it fills the window, also after a resize", async () => {
		// The news stands a little over the lower edge.
		const bottom = () =>
			page.tab.evaluate(() => {
				const box = document.querySelector("#note:not([hidden])");
				if (box?.textContent !== "Opened Trip") throw Error(`the news is "${box?.textContent}"`);
				return innerHeight - box.getBoundingClientRect().bottom;
			});
		equal(await bottom(), 30, "under the news");
		await page.tab.setViewportSize({ width: 1100, height: 560 });
		await page.wait(300);
		equal(await bottom(), 30, "under the news");
		equal(await page.tab.evaluate(() => document.getElementById("surface").clientHeight), 560, "height of the drawing");
		await page.look("lower-window");
		await page.tab.setViewportSize({ width: 1100, height: 720 });
		await page.wait(300);
	});
	await check("every control has a name", async () => {
		const names = await page.tab.evaluate(() =>
			[
				...document.querySelectorAll(
					":is(#access, #bar, #path, #details) :is(button, input)",
				),
			].map((control) => control.ariaLabel ?? control.textContent),
		);
		const without = names.filter((name) => !name).length;
		if (without) throw Error(`${without} of ${names.length} have none`);
		return `${names.length} controls`;
	});
	await check("without a project it is empty and says what to do", async () => {
		const empty = await page.another({ project: null });
		equal((await empty.report()).clips, 0, "clips");
		if (
			!(await empty.texts()).some((text) => text.startsWith("Drop a project"))
		)
			throw Error("no hint");
		await empty.noTextTooWide();
		await empty.close();
	});
	await check(
		"when the module breaks down in the middle of a drag, the editor starts again and nothing is lost",
		async () => {
			const again = await page.another({ prepare: trapOnAMove });
			const { tab } = again;
			const span = async (name) =>
				(await again.clip(name)).says.slice(name.length + 2);
			const says = (part) =>
				again.until(
					(part) => editor.texts().some((run) => run.text.includes(part)),
					`a line with "${part}"`,
					8000,
					part,
				);
			// Something to lose: a deleted clip, a place, and a clip that is held.
			await again.click(490, SOUND);
			await again.key("Delete");
			equal((await again.report()).clips, 9, "clips before");
			await again.seek(9000);
			await tab.mouse.move(700, FILM);
			await tab.mouse.down();
			await tab.mouse.move(720, FILM);
			await tab.mouse.move(740, FILM);
			await again.wait(300);
			equal(await span("Reaction"), "0:12.0 to 0:17.0", "while it is held");
			await tab.evaluate(() => {
				window.trapNext = true;
			});
			await tab.mouse.move(760, FILM);
			await says("The editor started again.");
			await again.look("started-again");
			equal(await tab.evaluate(() => editor.host().traps), 1, "traps");
			await tab.mouse.up();
			await again.settle();
			// The project, the place and the files are there; the drag stays as far as it got.
			const state = await again.report();
			equal(state.clips, 9, "clips after");
			equal(state.playhead, 9000 * 120, "playhead");
			equal(state.selected, 1, "selected clips");
			equal(await span("Reaction"), "0:12.0 to 0:17.0", "the held clip");
			equal(await tab.evaluate(() => editor.filmsReady()), true, "film strips");
			// The history is there too, and the editor goes on.
			await again.key("Control+z");
			equal(await span("Reaction"), "0:11.0 to 0:16.0", "after one undo");
			await again.key("Control+z");
			equal((await again.report()).clips, 10, "after two");
			await again.drag([700, FILM], [683, FILM]);
			equal(await span("Reaction"), "0:10.5 to 0:15.5", "a drag afterwards");
			equal(await tab.textContent("#error"), "", "the page's error");
			await again.close();
			return "1 trap, 2 undos back to the start";
		},
	);
}
