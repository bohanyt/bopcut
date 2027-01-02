// The frame of the editor (package shell, editor/frame.blood): the places and their lines, the six
// editor styles at two sizes of the window, the two languages, the list of shortcuts and the page of
// projects. The pictures of the styles are for a person to look at.
import { equal } from "../lib/checks.mjs";
import { SAMPLE } from "../lib/project.mjs";

export const seconds = 300;

const STYLES = [
	["bopcut", "bopcut"],
	["premiere-pro", "Premiere Pro"],
	["after-effects", "After Effects"],
	["davinci-resolve", "DaVinci Resolve"],
	["filmora", "Filmora"],
	["capcut", "CapCut"],
];
const SIZES = [
	[1440, 900],
	[1100, 720],
];
const FRAME = "#head, #tabs, #bin, #stage, #title, #settings, #player, #bar";

export default async function (page, check) {
	const { tab } = page;
	/** The box of an element of the page that is shown, or null. */
	const boxOf = (find) =>
		tab.evaluate((find) => {
			const found = document.querySelector(find);
			if (!found || found.hidden) return null;
			const { x, y, width, height } = found.getBoundingClientRect();
			return { x, y, width, height, right: x + width, bottom: y + height };
		}, find);
	const clips = async () => (await page.report()).clips;
	const kept = () =>
		tab.evaluate(() => JSON.parse(localStorage.getItem("editor.settings")));
	/** Takes on settings as the page gives them to a new window. */
	const settle = async (settings) => {
		await tab.evaluate(
			(text) => editor.send({ kind: "settings", text }),
			JSON.stringify({
				style: "plain",
				lang: "en",
				upper: 0,
				bin: 0,
				settings: 0,
				given: [],
				taken: [],
				...settings,
			}),
		);
		await page.wait(250);
	};
	/** What does not fit: a part of the frame outside the window, a control outside its row. */
	const misfits = () =>
		tab.evaluate((frame) => {
			const out = [];
			for (const room of document.querySelectorAll(frame)) {
				if (room.hidden) continue;
				const box = room.getBoundingClientRect();
				if (box.left < 0 || box.top < 0 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5)
					out.push(`#${room.id} leaves the window`);
				// The tabs go on under the edge when there are more than fit, and an arrow says so.
				if (room.id === "tabs" || (room.id === "title" && room.classList.contains("more"))) continue;
				for (const control of room.querySelectorAll("button, input")) {
					// Folded away: it has no place.
					if (!control.checkVisibility()) continue;
					const inner = control.getBoundingClientRect();
					// A panel goes on under its edge, and is scrolled.
					if (control.closest(".panel") && inner.left >= box.left - 0.5 && inner.right <= box.right + 0.5) continue;
					if (inner.left < box.left - 0.5 || inner.right > box.right + 0.5 || inner.top < box.top - 0.5 || inner.bottom > box.bottom + 0.5)
						out.push(`"${control.ariaLabel ?? control.textContent}" leaves #${room.id}`);
				}
			}
			return out;
		}, FRAME);
	const reload = async () => {
		await tab.reload();
		await page.until(
			() => window.editor?.stats.drawn > 0 && editor.report(),
			"the first frame",
			20000,
		);
		await page.prepare();
		await page.wait(300);
	};

	await check("the frame has a header and places for the bin, the preview and the settings", async () => {
		const [head, tabs, bin, title, settings, preview, bar] = await Promise.all(
			["#head", "#tabs", "#bin", "#title", "#settings", "#preview", "#bar"].map(boxOf),
		);
		for (const [name, box] of Object.entries({ head, tabs, bin, title, settings, preview, bar }))
			if (!box) throw Error(`no ${name}`);
		equal([head.x, head.y, head.width, head.height].join(), "0,0,1100,40", "the header");
		equal(tabs.y, 40, "top of the tabs");
		equal(bin.y, tabs.bottom, "the bin under its tabs");
		equal(settings.y, title.bottom, "the settings under their name");
		if (!(bin.right < preview.x && preview.right < settings.x))
			throw Error("the bin, the preview and the settings are not side by side");
		equal(settings.right, 1100, "right edge of the settings");
		if (bin.bottom > bar.y) throw Error("the bin reaches into the tools");
		// A place nobody fills yet has its name, and nothing made up.
		const texts = await page.texts();
		equal(await tab.inputValue('#head input[aria-label="Project name"]'), "Trip", "the name of the project");
		for (const name of ["Media", "Sounds", "Text", "Effects", "Scenes", "Properties"])
			if (!texts.includes(name)) throw Error(`no "${name}"`);
		equal(await tab.locator("#bin .tile").count(), 7, "files in the bin");
		equal(await tab.textContent("#settings"), "Click a clip to select it", "the settings with nothing selected");
		equal((await misfits()).join("; "), "", "what does not fit");
	});

	await check("a tab of the bin opens its place", async () => {
		await page.press("Text", "#tabs");
		equal(await page.offers("Add text"), true, "the bin has the parts of its feature");
		equal(await tab.getAttribute('#tabs [aria-selected="true"]', "data-key"), "2", "the open tab");
		await page.press("Media", "#tabs");
		equal(await tab.locator("#bin .tile").count(), 7, "files in the bin");
	});

	const last = () =>
		tab.evaluate(() => {
			const box = document.querySelector("#tabs").getBoundingClientRect();
			const tab = [...document.querySelectorAll("#tabs button")].at(-1);
			return tab.getBoundingClientRect().right <= box.right + 1;
		});

	await check("every tab of the bin is in view, in our style and in CapCut's", async () => {
		for (const [width, height] of SIZES) {
			await tab.setViewportSize({ width, height });
			for (const style of ["bopcut", "capcut"])
				for (const lang of ["en", "id"]) {
					await settle({ style, lang });
					const where = `${style}, ${lang}, ${width}`;
					equal(await last(), true, `the last tab is in view: ${where}`);
					if (await boxOf("#more-tabs")) throw Error(`an arrow: ${where}`);
				}
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle({});
	});

	await check("an arrow brings the tabs that do not fit", async () => {
		await tab.setViewportSize({ width: 820, height: 720 });
		await settle({});
		equal(await last(), false, "the last tab is in view");
		const arrow = await boxOf("#more-tabs");
		if (!arrow) throw Error("no arrow");
		for (let i = 0; i < 4 && !(await last()); i++)
			await page.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
		equal(await last(), true, "the last tab is in view after the arrow");
		const box = await tab.locator("#tabs button").last().boundingBox();
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
		equal(await tab.getAttribute('#tabs [aria-selected="true"]', "data-key"), `${(await tab.locator("#tabs button").count()) - 1}`, "the open tab");
		await page.look("last-tab");
		// At the end the arrow leads back to the first.
		await page.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
		await tab.locator("#tabs button").first().click();
		equal(await tab.locator("#bin .tile").count(), 7, "files in the bin after the way back");
		await tab.setViewportSize({ width: 2200, height: 720 });
		await page.wait(300);
		if (await boxOf("#more-tabs")) throw Error("an arrow where every tab fits");
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle({});
	});

	await check("every style fits the window at two sizes, and every control has a name", async () => {
		// Something to look at: a selected clip, and the playhead in the middle of a clip.
		await page.seek(5500);
		const reaction = await page.clip("Reaction");
		await page.click(reaction.x + 20, reaction.y + reaction.height / 2);
		let controls = 0;
		for (const [key, name] of STYLES) {
			for (const [width, height] of SIZES) {
				await tab.setViewportSize({ width, height });
				await settle({ style: key });
				await page.settle();
				await page.look(`${key}-${width}x${height}`);
				const wrong = await misfits();
				if (wrong.length) throw Error(`${name} at ${width}x${height}: ${wrong.join("; ")}`);
				const names = await tab.evaluate(() =>
					[...document.querySelectorAll(":is(.room, #bar, #details, #access) :is(button, input)")]
						.filter((control) => control.offsetParent)
						.map((control) => control.ariaLabel ?? control.textContent),
				);
				const without = names.filter((one) => !one).length;
				if (without) throw Error(`${name}: ${without} controls without a name`);
				controls = Math.max(controls, names.length);
				const preview = await boxOf("#preview");
				if (!preview || preview.width < 200 || preview.height < 100)
					throw Error(`${name} at ${width}x${height}: the preview is ${preview?.width} by ${preview?.height}`);
				equal((await page.report()).clips, 10, `clips in ${name}`);
			}
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle({});
		return `12 pictures, up to ${controls} controls`;
	});

	await check("the style is chosen at the gear: CapCut has its tools, names and keys", async () => {
		await page.press("Settings", "#head");
		equal(await tab.getAttribute("#menu", "aria-label"), "Settings", "what the menu is about");
		const items = await tab.locator("#menu .label").allTextContents();
		equal(items.join(), [...STYLES.map(([, name]) => name), "Rules for the AI", "Storage", "Keyboard shortcuts"].join(), "the menu");
		equal(await tab.locator('#menu [aria-current="true"]').count(), 0, "the plain style is on no menu");
		await page.press("CapCut", "#menu");
		equal((await kept()).style, "capcut", "the style the browser keeps");
		equal(await tab.getAttribute('#bar [data-key="split"]', "data-tip"), "Split  Ctrl+Shift+B", "the tip of Split");
		equal(await tab.getAttribute('#bar [data-key="split"]', "aria-label"), "Split", "the name of Split");
		const names = await tab.locator('#title [role="tab"]').evaluateAll((all) => all.map((one) => one.ariaLabel));
		if (!names.includes("Audio")) throw Error(`the tabs of the selected clip: ${names.join(", ")}, expected Audio among them`);
		equal(await tab.textContent("#stage"), "Player", "the name of the preview");
		// A preview narrower than this has its buttons in one row, wherever that puts play.
		await tab.setViewportSize({ width: 1400, height: 720 });
		await page.wait(300);
		const under = await boxOf("#player");
		if (!(under?.width > 520)) throw Error(`the row under the preview is ${under?.width} px wide`);
		const play = await boxOf('#player [data-key="play"]');
		const aside = Math.round(play.x + play.width / 2 - under.x - under.width / 2);
		if (Math.abs(aside) > 2) throw Error(`the play button is ${aside} px beside the middle of the preview`);
		await tab.setViewportSize({ width: 1100, height: 720 });
		await page.wait(300);
		// The time under the picture takes another one.
		const now = tab.locator('#player [data-key="now"]');
		const at = async () => (await page.report()).playhead / 120_000;
		await now.click();
		await tab.keyboard.type("0:05");
		await page.key("Enter");
		equal(`${await at()} ${await now.inputValue()}`, "5 00:00:05:00", "the playhead after a time was typed");
		await now.click();
		await tab.keyboard.type("0:01");
		await page.key("Escape");
		equal(await at(), 5, "the playhead after Escape in the field");
		await page.look("capcut-time");
		// A clip shows its file, whatever is looked for in the bin.
		await tab.locator("#bin-head .look input").fill("boss");
		await page.wait(200);
		const reaction = await page.clip("Reaction");
		await page.click(reaction.x + 20, reaction.y + reaction.height / 2, { button: "right" });
		await page.press("Show in Media", "#menu");
		await tab.locator("#bin .tile.found").waitFor({ timeout: 3000 });
		equal(`${await tab.locator("#bin .tile.found .label").textContent()} ${await tab.locator("#bin-head .look input").inputValue()}`, "reaction.webm ", "the file, and the search");
		await page.look("capcut-shown-in-media");
		// The stickers and the captions have tabs of their own, and the row fits a small laptop.
		for (const [lang, wanted] of [["id", "Media,Audio,Teks,Stiker,Efek,Transisi,Caption,AI"], ["en", "Media,Audio,Text,Stickers,Effects,Transitions,Captions,AI"]]) {
			await settle({ style: "capcut", lang });
			await tab.setViewportSize({ width: 1366, height: 768 });
			await page.wait(300);
			const row = await tab.locator("#tabs").evaluate((one) => ({ names: [...one.querySelectorAll("button")].map(({ ariaLabel }) => ariaLabel).join(), over: one.scrollWidth - one.clientWidth }));
			equal(row.names, wanted, "the tabs");
			await page.until((word) => document.querySelector("#head .saved")?.textContent === word, "the word beside the name in the same language", 3000, lang === "id" ? "Tersimpan" : "Saved");
			await page.press(wanted.split(",")[6], "#tabs");
			await page.look(`capcut-tabs-${lang}`);
			equal(await tab.locator('#tabs [aria-selected="true"]').getAttribute("aria-label"), wanted.split(",")[6], "the open tab");
			equal(await tab.locator('#bin button[data-key="caption"]').count(), 1, "the button that makes captions");
			await page.press(wanted.split(",")[2], "#tabs");
			equal(`${await tab.locator('#tabs [aria-selected="true"]').getAttribute("aria-label")} ${await tab.locator('#bin [data-key="add"]').count()}`, `${wanted.split(",")[2]} 1`, "the tab of the texts after it");
			if (row.over > 0) throw Error(`the row is ${row.over} px too long, in ${lang}`);
		}
		await page.press("Media", "#tabs");
		await tab.setViewportSize({ width: 1100, height: 720 });
		await page.wait(300);
		// The menu of a clip has its lines where that program has them.
		const opening = await page.clip("Opening");
		await page.click(opening.x + 20, opening.y + opening.height / 2, { button: "right" });
		const lines = await tab.evaluate(() => [...document.querySelectorAll("#menu button .label")].filter((one) => one.getClientRects().length).map((one) => one.textContent));
		equal(lines.slice(0, 5).join(), "Copy,Cut,Delete,Paste attributes,Duplicate", "the first lines of the menu of a clip");
		equal(lines.slice(lines.indexOf("Split"), lines.indexOf("Split") + 4).join(), "Split,Split into shots…,Detach sound,Replace…", "the lines about its file");
		await page.look("capcut-clip-menu");
		await page.key("Escape");
		// S is not CapCut's key for a split.
		await page.key("s");
		equal(await clips(), 10, "clips after S");
		// As there, the short one is for the selected clips only.
		await page.key("Escape");
		await page.key("Control+b");
		equal(await clips(), 10, "clips after Ctrl+B with none selected");
		await page.seek(5500);
		await page.key("Control+Shift+b");
		equal(await clips(), 13, "clips after Ctrl+Shift+B");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after Ctrl+Z");
		await page.button("Play", "#player");
	});

	await check("the style and the language are still there after a reload", async () => {
		await page.press("Settings", "#head");
		await page.press("Language", "#menu");
		equal(await tab.evaluate(() => document.documentElement.lang), "id", "the language of the page");
		equal(await tab.getAttribute('#bar [data-key="undo"]', "aria-label"), "Urungkan", "Undo in CapCut");
		await page.look("capcut-indonesian");
		await reload();
		equal(await tab.evaluate(() => document.documentElement.lang), "id", "the language after a reload");
		equal(await tab.getAttribute('#bar [data-key="split"]', "data-tip"), "Bagi  Ctrl+Shift+B", "the tip of Split");
		await settle({ lang: "id" });
		const texts = await page.texts();
		for (const word of ["Bagi", "Hapus", "Suara", "Properti"])
			if (!texts.includes(word)) throw Error(`no "${word}"`);
		await page.look("indonesian");
		await page.noTextTooWide();
		await settle({});
		await page.openProject(SAMPLE);
	});

	await check("a line between two places is dragged, and stays after a reload", async () => {
		const before = await boxOf("#bin");
		const y = before.y + before.height / 2;
		await tab.mouse.move(before.right + 3.5, y);
		await tab.mouse.down();
		await tab.mouse.move(before.right + 43.5, y, { steps: 4 });
		await tab.mouse.move(before.right + 63.5, y, { steps: 2 });
		await tab.mouse.up();
		await page.wait(250);
		const after = await boxOf("#bin");
		if (Math.abs(after.width - before.width - 60) > 1) throw Error(`the bin was ${before.width} wide and is ${after.width}`);
		const bar = await boxOf("#bar");
		await tab.mouse.move(600, bar.y - 3.5);
		await tab.mouse.down();
		await tab.mouse.move(600, bar.y - 43.5, { steps: 4 });
		await tab.mouse.up();
		await page.wait(250);
		equal((await boxOf("#bar")).y, bar.y - 40, "top of the tools");
		await page.look("dragged");
		await reload();
		equal((await boxOf("#bin")).width, before.width + 60, "width of the bin after a reload");
		equal((await boxOf("#bar")).y, bar.y - 40, "top of the tools after a reload");
		equal((await misfits()).join("; "), "", "what does not fit");
		await settle({});
		equal((await boxOf("#bin")).width, before.width, "width of the bin as the style has it");
		await page.openProject(SAMPLE);
	});

	await check("the fine trims: tools with a key in Premiere's style, a page of the clip's menu in CapCut's", async () => {
		await settle({ style: "premiere-pro" });
		await page.key("y");
		equal(await tab.getAttribute('#bar [data-key="slip"]', "aria-pressed"), "true", "the button of Slip");
		equal(await tab.locator('#bar :is([data-key="select"], [data-key="roll"], [data-key="slip"], [data-key="slide"])[aria-pressed="true"]').count(), 1, "tools in hand");
		equal(await tab.evaluate(() => getComputedStyle(document.querySelector("#surface")).cursor), "ew-resize", "the pointer");
		const clip = await page.clip("Boss fight");
		await page.drag([clip.x + 40, clip.y + clip.height / 2], [clip.x + 60, clip.y + clip.height / 2], { drop: false });
		await page.look("slip-premiere");
		await tab.mouse.up();
		await page.key("Escape");
		equal(await tab.getAttribute('#bar [data-key="select"]', "aria-pressed"), "true", "the button of Select after Escape");
		await page.key("Control+z");
		await page.pictures("fine-trim", "#menu", async (say) => {
			const { x, y, height } = await page.clip("Stream start");
			await tab.mouse.click(x + 40, y + height / 2, { button: "right" });
			await page.wait();
			await page.press(say("Fine trim", "Trim halus"), "#menu");
		});
		await settle({});
	});

	await check("a key is changed in the list of shortcuts", async () => {
		await page.seek(5500);
		await page.press("Settings", "#head");
		await page.press("Keyboard shortcuts", "#menu");
		if (!(await boxOf("#keys[open]"))) throw Error("no list");
		equal(await tab.textContent("#keys h2"), "Keyboard shortcuts", "title");
		const key = '#keys [data-key="change split"]';
		equal(await tab.textContent(key), "S", "the key of Split");
		await page.look("shortcuts");
		// Behind the list no key does anything.
		await page.key("s");
		equal(await clips(), 10, "clips after S behind the list");
		await tab.click(key);
		await page.wait();
		equal(await tab.textContent(key), "Press a key", "while it waits");
		await page.key("m");
		equal(await tab.textContent(key), "S  M", "the keys of Split");
		equal(await tab.textContent('#keys [data-key="change note"]'), "No key", "the key of Note");
		equal(await tab.textContent("#keys .note"), "Note had this key", "what the list says");
		equal((await kept()).given.map((one) => `${one.tool} ${one.key}`).join(), "split m", "what the browser keeps");
		await page.look("shortcuts-changed");
		await page.key("Escape");
		if (await boxOf("#keys[open]")) throw Error("the list is still open");
		await page.key("m");
		equal(await clips(), 13, "clips after M");
		await page.key("Control+z");
		// A key the page has to pass on itself.
		await page.press("Settings", "#head");
		await page.press("Keyboard shortcuts", "#menu");
		await tab.click(key);
		await page.wait();
		await page.key("Alt+Shift+F2");
		equal(await tab.textContent(key), "S  M  Alt+Shift+F2", "the keys of Split");
		await page.press("Close", "#keys");
		await page.key("Alt+Shift+F2");
		equal(await clips(), 13, "clips after Alt+Shift+F2");
		await page.key("Control+z");
		await page.press("Settings", "#head");
		await page.press("Keyboard shortcuts", "#menu");
		await page.press("Reset all", "#keys");
		equal(await tab.textContent(key), "S", "the key of Split after a reset");
		equal((await kept()).given.length, 0, "what the browser keeps");
		await page.key("Escape");
		await page.key("m");
		equal(await clips(), 10, "clips after M, which is the key of Note again");
	});

	await check("the page of projects starts a new one in a tab of its own", async () => {
		await page.press("Project", "#head");
		const items = await tab.locator("#menu .label").allTextContents();
		equal(items.join(), "New project,Open a project file,Save,Earlier versions,Projects", "the menu");
		await page.press("Projects", "#menu");
		if (!(await boxOf("#projects[open]"))) throw Error("no page of projects");
		const texts = await page.texts();
		for (const word of ["Projects", "New project", "Open a project file"])
			if (!texts.includes(word)) throw Error(`no "${word}"`);
		await page.look("projects");
		const opened = tab.context().waitForEvent("page");
		await page.press("New project", "#projects");
		const other = await opened;
		equal(new URL(other.url()).search, "?lang=en", "the address of the new tab");
		await other.close();
		await tab.bringToFront();
		if (await boxOf("#projects[open]")) throw Error("the page of projects is still open");
		equal(await clips(), 10, "clips of the open project");
	});
}
