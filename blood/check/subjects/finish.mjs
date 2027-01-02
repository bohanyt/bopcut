import { equal } from "../lib/checks.mjs";
import { FILM, TRACKS } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

const TICKS = 120;
const MARKS = TRACKS - 5;
export const seconds = 180;

export default async function (page, check, { steps }) {
	const { tab } = page;
	const saved = () => tab.evaluate(() => editor.projectText());
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const pick = async (name) => {
		const b = await page.clip(name);
		await page.click(b.x + b.width / 2, b.y + b.height / 2);
	};
	const span = async (name) => (await page.clip(name)).says.slice(name.length + 2);
	await page.openProject(SAMPLE);

	await check("in and out animations stay on the right half after a split", async () => {
		await page.setStyle("plain", "en");
		await pick("Reaction");
		await page.press("Animation", "#title");
		await tab.locator('#settings select[aria-label="In"]').selectOption("fade");
		await tab.locator('#settings select[aria-label="Out"]').selectOption("fade");
		await page.seek(13000);
		await page.key("s");
		const both = await tab.evaluate(() =>
			JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.filter((e) => e.name === "Reaction").map((e) => [e.params["animation.in"] ?? "", e.params["animation.out"] ?? ""]),
		);
		if (both.length !== 2) throw Error(`${both.length} parts (${await note()})`);
		equal(both[0][0], "fade", "in on the first");
		equal(both[1][1], "fade", "out on the second");
		for (let i = 0; i < 3; i++) await page.key("Control+z");
	});

	await check("handheld camera is turned up and taken off", async () => {
		await pick("Boss fight");
		await page.press("Animation", "#title");
		await tab.locator('#settings select[aria-label="Handheld camera"]').selectOption("walk");
		const far = tab.locator('#settings input[type="range"][aria-label="Handheld strength"]');
		await far.evaluate((el) => {
			el.value = String(Number(el.max) * 0.9);
			el.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await page.wait(200);
		const st = await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.find((e) => e.id === "c3").params["held.strength"]);
		if (!(st > 1.2)) throw Error(`strength ${st}`);
		await tab.locator('#settings select[aria-label="Handheld camera"]').selectOption("none");
		equal(await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.find((e) => e.id === "c3").params["held.like"] ?? "none"), "none", "off");
		await page.key("Control+z");
		await page.key("Control+z");
	});

	await check("named notes are jumped to and removed", async () => {
		await page.openProject(SAMPLE);
		const list = () => tab.evaluate(() => [...document.querySelectorAll("#access button")].filter((b) => b.ariaLabel?.startsWith("Note ")).length);
		const typeNote = async (words) => {
			await tab.locator('input[aria-label="Note text"]').focus();
			await tab.keyboard.type(words);
			await page.click(600, FILM);
		};
		await page.seek(3000);
		await page.key("m");
		await typeNote("first");
		await page.seek(7000);
		await page.key("m");
		await typeNote("second");
		await page.seek(1000);
		await page.key("Shift+M");
		equal((await page.report()).playhead, 3000 * TICKS, "next");
		await page.seek(8000);
		await tab.keyboard.down("Control");
		await tab.keyboard.down("Shift");
		await page.key("m");
		await tab.keyboard.up("Shift");
		await tab.keyboard.up("Control");
		equal((await page.report()).playhead, 7000 * TICKS, "previous");
		await page.click(page.x(3000) + 4, MARKS);
		await page.key("Delete");
		equal(await list(), 1, "one left");
		await page.key("Control+z");
	});

	await check("in and out mark one second, and Shift+Delete takes it out", async () => {
		await page.setStyle("plain", "en");
		const { length } = await page.report();
		await page.seek(12000);
		await page.key("i");
		await page.seek(13000);
		await page.key("o");
		await page.look("in-and-out");
		await page.key("Shift+Delete");
		equal((await page.report()).length, length - 120_000, "one second gone");
		await page.key("Control+z");
	});

	await check("a clip snap stops at the cut beside it", async () => {
		await page.openProject(SAMPLE);
		const snap = tab.locator('#bar button[data-key="snap"]');
		if ((await snap.getAttribute("aria-pressed")) !== "true") await snap.click();
		await page.drag([700, FILM], [683, FILM]);
		equal(await span("Reaction"), "0:10.5 to 0:15.5", "the cut");
		await page.key("Control+z");
	});

	await check("three undos and three redos restore the same project text", async () => {
		await page.openProject(SAMPLE);
		const same = (a, b, label) => equal(JSON.stringify(JSON.parse(a).scenes), JSON.stringify(JSON.parse(b).scenes), label);
		const hist = [await saved()];
		await page.settle();
		await pick("Meme");
		await tab.locator("#settings textarea").fill("Changed");
		await page.click(600, FILM);
		hist.push(await saved());
		await pick("Opening");
		await page.key("Delete");
		hist.push(await saved());
		await pick("Reaction");
		await page.press("Animation", "#title");
		await tab.locator('#settings select[aria-label="In"]').selectOption("fade");
		hist.push(await saved());
		for (let i = 1; i <= 3; i++) {
			await page.key("Control+z");
			same(await saved(), hist[hist.length - 1 - i], `undo ${i}`);
		}
		for (let i = 1; i <= 3; i++) {
			await page.key("Control+y");
			same(await saved(), hist[i], `redo ${i}`);
		}
	});

	await check("a transition is put on the cut at the playhead, another one takes its place, and undo takes it off", async () => {
		await page.openProject(SAMPLE);
		const before = await saved();
		const parts = () => tab.evaluate(() => [...editor.projectText().matchAll(/"id":\s*"([^"]+~(?:crossfade|wipe))"/g)].map(([, id]) => id));
		await page.seek(3000);
		await page.press("Transitions", "#tabs").catch(() => page.press("Effects", "#tabs"));
		for (const kind of ["crossfade", "wipe"]) {
			await tab.locator(`#bin .tile[data-key="cut:${kind}"]`).dblclick();
			await page.wait();
			const now = await parts();
			if (now.length !== 1 || !now[0].endsWith(`~${kind}`)) throw Error(`after ${kind}: ${now} (${await note()})`);
		}
		await page.key("Control+z");
		await page.key("Control+z");
		equal(JSON.stringify(JSON.parse(await saved()).scenes), JSON.stringify(JSON.parse(before).scenes), "the project after two undos");
	});

	await check("one press puts a transition on, also in the tab it has of its own in the style of CapCut", async () => {
		await page.openProject(SAMPLE);
		const kinds = () => tab.evaluate(() => [...editor.projectText().matchAll(/"id":\s*"[^"]+~(crossfade|wipe)"/g)].map(([, kind]) => kind).join());
		try {
			for (const [style, place] of [["plain", "Effects"], ["capcut", "Transitions"]]) {
				await page.setStyle(style, "en");
				await page.go(3);
				await page.press(place, "#tabs");
				for (const kind of ["crossfade", "wipe"]) {
					await tab.locator(`#bin .tile[data-key="cut:${kind}"] .face`).click();
					await page.wait();
					equal(await kinds(), kind, `transitions in ${style} (${await note()})`);
				}
				await page.key("Control+z");
				await page.key("Control+z");
				equal(await kinds(), "", `transitions in ${style} after two undos`);
			}
		} finally {
			await page.setStyle("plain", "en");
		}
	});

	await check("the selected text is kept as a template, and stands in the list with a name", async () => {
		if (!steps) throw Error("CORE_WASM is not set");
		const id = `finish-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(SAMPLE));
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await pick("Meme");
		await page.press("Text", "#tabs");
		const more = tab.locator('#bin button[data-key="more"]');
		if ((await more.count()) && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
		await tab.locator('#bin [data-key="saveTemplate"]').click();
		const name = tab.locator("#template-name");
		await name.fill("My joke");
		// The window came back a moment before: what was asked then is answered last, and with the older list.
		let held = 0;
		await tab.route("**/given/*", async (route) => {
			// What is kept is on its way for a moment: the list is asked for after it, not beside it.
			if (route.request().postData()?.includes('"keep_template"')) await new Promise((done) => setTimeout(done, 500));
			if (held || !route.request().postData()?.includes('"text.panel"')) return route.continue();
			held = 1;
			const response = await route.fetch();
			await new Promise((done) => setTimeout(done, 1500));
			await route.fulfill({ response });
			held = 2;
		});
		await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
		await name.press("Enter");
		const tile = tab.locator('#bin [data-key^="template:own:"]', { hasText: "My joke" }).first();
		await tile.waitFor({ timeout: 8000 });
		for (let i = 0; i < 100 && held < 2; i++) await page.wait(50);
		equal(held, 2, "the late answer");
		await page.wait(300);
		await tile.waitFor({ timeout: 1000 });
		await tab.unroute("**/given/*");
	});
}
