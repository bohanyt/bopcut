// The own style: places as cards that a person pulls elsewhere, their lines, the script as a card, the head of the bin
// and the settings as one list.
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 180;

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
		await page.wait(300);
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
		await page.wait(300);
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
		await tab.locator('#bin-head .look input').fill(all[0].slice(0, 5));
		await page.wait(200);
		const some = await names();
		if (!(some.length && some.length < all.length)) throw Error(`${some.length} of ${all.length} files`);
		await tab.locator('#bin-head .look input').fill("");
		const byName = all.toSorted(new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare);
		equal((await names()).join(), byName.join(), "by name from the start");
		await tab.locator('#bin-head [data-key="order"]').click();
		await tab.locator("#bin-head .orders button", { hasText: "Name" }).click();
		await page.wait(200);
		equal((await names()).join(), byName.toReversed().join(), "a second press turns it round");
		await tab.locator('#bin-head [data-key="order"]').click();
		await tab.locator("#bin-head .orders button", { hasText: "Name" }).click();
		await page.wait(200);
		await tab.locator('#bin-head [data-key="view"]').click();
		await page.wait(200);
		await page.look("bin-list");
		equal(await tab.locator("#bin .as-list .tile").count(), all.length, "files as a list");
		await tab.locator('#bin-head [data-key="view"]').click();
	});

	await check("on a small laptop a press on a tab of the settings brings its panel to the top", async () => {
		await tab.setViewportSize({ width: 1366, height: 768 });
		await settle({ style: "capcut" });
		const clip = await page.clip("Reaction");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.wait(300);
		for (const feature of ["animation", "sound", "place"]) {
			await tab.locator(`#title [data-key="${feature}"]`).click();
			const above = () => tab.evaluate((feature) => {
				const list = document.querySelector("#settings .settings-list");
				return Math.round(list.querySelector(`[data-feature="${feature}"]`).getBoundingClientRect().top - list.getBoundingClientRect().top);
			}, feature);
			// It glides there: wait until it stands.
			let [before, now] = [null, await above()];
			while (now !== before) {
				await page.wait(250);
				[before, now] = [now, await above()];
			}
			// The first one has the quick tools over it, and the list begins with them.
			const first = feature === "place" ? await tab.evaluate(() => document.querySelector("#settings .quick")?.offsetHeight ?? 0) : 0;
			if (Math.abs(now - first) > 2) throw Error(`${feature} begins ${now} points under the top of the list, not ${first}`);
		}
	});

	await check("a button that stays pressed keeps its size, and a tablet has it larger", async () => {
		const sizes = async (page) => {
			const clip = await page.clip("Opening");
			await page.tab.locator("#settings .settings-list").waitFor({ state: "attached" });
			await page.click(clip.x + 20, clip.y + clip.height / 2);
			const lefts = await page.tab.evaluate(() => [".quick .buttons", "section:not(.quick) .panel > *"].map((one) => document.querySelector(`#settings ${one}`).getBoundingClientRect().left));
			equal(lefts[0], lefts[1], "where the quick tools begin, and the settings under them");
			const button = page.tab.locator("#settings button.pick", { hasText: "Draw a mask" });
			await button.scrollIntoViewIfNeeded();
			const look = () => button.evaluate((one) => [one.ariaPressed, one.getBoundingClientRect().height, getComputedStyle(one).borderRadius].join());
			const free = await look();
			await button.click();
			const pressed = await look();
			await button.click();
			equal(pressed, free.replace("false", "true"), "pressed, its height, its corners");
			return Number(free.split(",")[1]);
		};
		await sizes(page);
		const tablet = await page.another({ hand: [1180, 820] });
		await tablet.setStyle("bopcut", "en");
		const height = await sizes(tablet);
		const ends = await tablet.tab.evaluate(() => {
			const row = [...document.querySelectorAll("#player :is(button, input)")].filter((one) => one.checkVisibility()).map((one) => one.getBoundingClientRect()).sort((a, b) => a.left - b.left);
			return row.slice(1).map((one, i) => Math.round(one.left - row[i].right));
		});
		if (Math.min(...ends) < 0) throw Error(`what is under the preview lies on each other: ${ends.join(", ")} between them`);
		await tablet.close();
		if (height < 40) throw Error(`${height} points high on a tablet`);
	});

	await check("buttons that take more than one row are equally wide, each with its name in one line", async () => {
		const found = [];
		for (const [lang, width] of [["en", 1366], ["id", 1366], ["en", 1920], ["id", 1920]]) {
			await tab.setViewportSize({ width, height: 900 });
			await settle({ style: "capcut", lang });
			const clip = await page.clip("Opening");
			await page.click(clip.x + 20, clip.y + clip.height / 2);
			found.push(...(await tab.evaluate((where) => [...document.querySelectorAll('#settings [data-feature="sound"] .buttons:has(> :nth-child(5))')].filter((row) => row.checkVisibility()).flatMap((row) => {
				const all = [...row.children].map((one) => one.getBoundingClientRect().width);
				const tall = [...row.querySelectorAll(".label")].filter((one) => one.getClientRects()[0].height > 20 || one.getClientRects().length > 1);
				return [...(Math.max(...all) - Math.min(...all) > 1 ? [`${where}: ${all.map(Math.round).join(", ")} wide`] : []), ...tall.map((one) => `${where}: "${one.textContent}" in two lines`), "seen"];
			}), `${lang}, ${width}`)));
		}
		await tab.setViewportSize({ width: 1440, height: 900 });
		await settle();
		const wrong = found.filter((one) => one !== "seen");
		if (wrong.length || found.length < 8) throw Error(wrong.join("; ") || `only ${found.length} rows`);
	});

	await check("the files reach from one edge of the bin to the other, and every field to search in is as high", async () => {
		const { bin, first, last, heights } = await tab.evaluate(() => {
			const edge = (element) => element.getBoundingClientRect();
			const tiles = document.querySelector("#bin .tiles");
			const columns = getComputedStyle(tiles).gridTemplateColumns.split(" ").map(Number.parseFloat);
			const gap = Number.parseFloat(getComputedStyle(tiles).columnGap);
			return {
				bin: edge(document.querySelector("#bin")).width,
				first: edge(tiles).left - edge(document.querySelector("#bin")).left,
				last: edge(tiles).width - columns.reduce((sum, one) => sum + one + gap, -gap),
				heights: [...document.querySelectorAll('#bin-head input[type="search"]')].filter((field) => field.checkVisibility()).map((field) => edge(field).height),
			};
		});
		if (Math.abs(last) > 1) throw Error(`${last} points stay empty beside the files, in a bin ${bin} wide that begins at ${first}`);
		equal(new Set(heights).size, 1, `heights of the fields: ${heights.join()}`);
		await settle();
		await tab.setViewportSize({ width: 1440, height: 900 });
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

	await check("the wheel with Ctrl held over the clips zooms them, a little with every notch", async () => {
		const before = await page.clip("Reaction");
		await tab.mouse.move(before.x + 5, before.y + before.height / 2);
		await tab.keyboard.down("Control");
		await tab.mouse.wheel(0, -120);
		await page.wait(150);
		const after = await page.clip("Reaction");
		await tab.mouse.wheel(0, 120);
		await tab.keyboard.up("Control");
		await settle();
		const by = after.width / before.width;
		if (!(by > 1.2 && by < 1.7)) throw Error(`${by.toFixed(2)} times as wide`);
	});

	await check("the wheel with Ctrl held comes closer to what is under the pointer, and the wheel alone moves it", async () => {
		const label = () => tab.locator('#player [data-key="closer"]').textContent();
		equal(await label(), "Fit", "at first");
		const before = await boxOf("#preview");
		const [x, y] = [before.x + before.width / 4, before.y + before.height / 4];
		const share = (box) => [(x - box.x) / box.width, (y - box.y) / box.height];
		const way = [];
		const closer = async (times) => {
			await tab.mouse.move(x, y);
			await tab.keyboard.down("Control");
			for (let i = 0; i < times; i++) {
				await tab.mouse.wheel(0, -120);
				const now = await boxOf("#preview");
				way.push(`${now.width}: ${share(now).map((one) => one.toFixed(3))}`);
			}
			await tab.keyboard.up("Control");
			await page.wait(300);
			return boxOf("#preview");
		};
		// While it is smaller than the card, either way, it stays in the middle of it.
		const middle = await closer(10);
		const after = await closer(2);
		await page.look("closer");
		if (!(after.width > before.width * 1.8)) throw Error(`${before.width} wide, then ${after.width}`);
		share(after).forEach((now, i) => {
			if (Math.abs(now - share(middle)[i]) > 0.02) throw Error(`the point under the pointer went from ${share(middle)} to ${share(after)}, by way of ${way.join("; ")}; at ${x},${y} from ${JSON.stringify(before)}`);
		});
		await tab.mouse.wheel(0, 60);
		await page.wait(200);
		equal((await boxOf("#preview")).y, after.y - 60, "after the wheel");
		await tab.locator('#player [data-key="closer"]').click();
		await page.wait(150);
		await page.look("closer-sizes");
		await page.press("50%", "#menu");
		await page.wait(200);
		equal(await label(), "50%", "after 50%");
		await tab.locator('#player [data-key="closer"]').click();
		await page.press("Fit", "#menu");
		await page.wait(200);
		equal(JSON.stringify(await boxOf("#preview")), JSON.stringify(before), "all of it again");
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
	if (steps) await voices(page, check, steps);
	if (steps) await brief(page, check, steps);
}

const S = 120_000;

/** What the person wants to make, in the place for AI: kept a moment after it was typed, and shared with an agent. */
async function brief(first, check, steps) {
	const id = `brief-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(project("Trip", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [], { isMain: true })])));
	const page = await first.another({ project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await tab.setViewportSize({ width: 1440, height: 900 });
	await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	await page.wait(400);
	const goal = tab.getByLabel("What do you want to make?");
	const said = (text) => tab.locator("#brief").getByText(text, { exact: true });
	const button = (name) => tab.locator("#brief").getByRole("button", { name });

	await check("the brief is kept a moment after it was typed, with its sources, and an agent reads it", async () => {
		await page.press("AI", "#tabs");
		await goal.waitFor({ timeout: 5000 });
		await page.look("brief");
		await goal.fill("Part 3, about a minute");
		await said("Saved. Your AI sees it on its next read.").waitFor({ timeout: 5000 });
		await tab.locator("#brief form input").first().fill("https://example.com/a");
		await button("+ remark").click();
		await tab.getByLabel("Remark").fill("only the end");
		await button("Add source").click();
		await tab.locator("#brief li").waitFor();
		await page.wait(1300);
		const { text } = await steps.edit(id, [{ do: "brief.read" }]);
		if (!/about a minute[^]*link: https:\/\/example\.com\/a \[only the end\]/.test(text)) throw Error(text);
	});
	await check("what an agent adds shows up at once, and a goal it did not see is not written over", async () => {
		await steps.edit(id, [{ do: "brief.add", sources: [{ kind: "note", value: "Which price?" }] }]);
		await said("Which price?").waitFor({ timeout: 5000 });
		await page.look("brief-sources");
		await tab.getByRole("button", { name: /^Remove source: https/ }).click();
		await page.wait(1300);
		equal(await tab.locator("#brief li").count(), 1, "sources");
		const { text } = await steps.edit(id, [{ do: "brief.read" }]);
		if (/example\.com/.test(text) || !/about a minute[^]*Which price\?/.test(text)) throw Error(text);
	});
	await check("the header says how an AI gets in", async () => {
		await tab.locator("#head .ai").click();
		await tab.locator("#connect").waitFor();
		equal(await tab.locator("#connect a").getAttribute("href").then((at) => new URL(at).pathname.endsWith("/bopcut.mcpb")), true, "the extension");
		await page.key("Escape");
	});
	await check("the logo has the project as one file, and what goes on in another editor", async () => {
		const got = tab.waitForEvent("download", { timeout: 8000 });
		await page.press("Project", "#head");
		await page.look("menu-project");
		await page.press("Save as one file, without media", "#menu");
		const name = (await got).suggestedFilename();
		if (!name.endsWith(".bopcut")) throw Error(name);
		await page.press("Project", "#head");
		await page.press("Continue in Premiere or DaVinci", "#menu");
		// The window for exports needs a graphics card.
		if (!(await tab.evaluate(() => navigator.gpu))) return page.until(() => /export is off|still starting/.test(document.querySelector("#note")?.textContent), "why it does not open", 5000);
		await tab.locator("#export[open]").waitFor();
		equal(await tab.locator("#export select").first().inputValue(), "premiere", "the format");
		await page.key("Escape");
		await page.press("Export", "#head");
		await tab.locator("#export[open]").waitFor();
		equal(await tab.locator("#export select").first().inputValue(), "mp4", "the format of the next export");
		await page.key("Escape");
	});
	await check("every size in the window of the storage stands in one column", async () => {
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		await tab.locator("#storage h3 + ul .side").first().waitFor();
		await page.look("storage-sizes");
		const ends = await tab.locator("#storage li .side").evaluateAll((all) => all.filter((one) => one.textContent && one.checkVisibility()).map((one) => Math.round(one.getBoundingClientRect().right)));
		if (ends.length < 2 || new Set(ends).size > 1) throw Error(`the sizes end at ${ends.join(", ")}`);
		// The one the pointer is on can be read as well as the others.
		const row = tab.locator("#storage li", { has: tab.locator(".side:visible") }).first();
		await row.hover();
		const contrast = await row.evaluate((one) => {
			const ink = new OffscreenCanvas(1, 1).getContext("2d");
			const light = (color) => {
				ink.fillStyle = color;
				ink.fillRect(0, 0, 1, 1);
				const [r, g, b] = [...ink.getImageData(0, 0, 1, 1).data].map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
				return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
			};
			const [low, high] = [getComputedStyle(one).backgroundColor, getComputedStyle(one.querySelector(".side")).color].map(light).sort((a, b) => a - b);
			return high / low;
		});
		if (contrast < 4) throw Error(`the size of the line under the pointer has a contrast of ${contrast.toFixed(1)}`);
		await page.key("Escape");
	});
	await check("the shape in the header has the scenes, the frame and what is behind it", async () => {
		const card = tab.locator("#scene-card");
		const at = (key) => card.locator(`[data-key="${key}"]`);
		const now = () => tab.evaluate(() => JSON.parse(editor.projectText()));
		const open = async () => {
			await tab.locator('#head [data-key="frame"]').click();
			await at("new").waitFor();
		};
		await open();
		await page.look("scene-card");
		await at("size:4:3").click();
		await page.wait(300);
		equal(await at("size:4:3").getAttribute("aria-current"), "true", "4:3 is chosen");
		await at("rates").selectOption({ label: "60" });
		await at("own").click();
		await at("width").fill("1500");
		await at("width").press("Enter");
		await page.wait(300);
		await at("back").click();
		await at("blur 200").click();
		await page.wait(300);
		equal(await at("blur 200").getAttribute("aria-pressed"), "true", "the blur is chosen");
		const { settings, scenes } = await now();
		equal([settings.canvasSize.width, settings.canvasSize.height, settings.fps.numerator, settings.background.type, settings.background.blurIntensity].join(), "1500,1080,60,blur,200", "the project");
		await page.look("scene-card-own");
		await at("new").click();
		await page.wait(400);
		equal(await card.isVisible(), false, "the card is closed over the new scene");
		equal((await now()).scenes.length, scenes.length + 1, "the scenes after a copy");
		await open();
		await at("rename").click();
		await card.locator('input[type="text"]').fill("Short");
		await card.locator('input[type="text"]').press("Enter");
		await page.wait(300);
		equal(await card.locator(".row[aria-current] .label").first().textContent(), "Short", "its name");
		await at("delete").click();
		await page.wait(300);
		equal((await now()).scenes.length, scenes.length, "the scenes after it is deleted");
		await tab.locator('#head [data-key="frame"]').click();
		await page.wait(300);
		equal(await card.isVisible(), false, "a second press on the shape closes the card");
	});
	await check("no errors in the page of the brief", () => page.noErrors());
	await page.close();
}

/** A voice in this style: from the window of the microphone, and line after line with the one button of the script. */
async function voices(first, check, steps) {
	const id = `said-${Date.now().toString(36)}`;
	const bed = { id: "c1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 30 * S, sourceDuration: 30 * S, trimStart: 0, trimEnd: 0, params: {} };
	const words = { id: "w1", name: "Words", type: "text", startTime: 20 * S, duration: 5 * S, trimStart: 0, trimEnd: 0, params: { content: "Words" } };
	await steps.make(id, JSON.stringify(project("Said", [scene("s", "Main scene", [track("t3", "Text", "text", [words])], track("t1", "Video", "video", []), [track("t2", "Tone", "audio", [bed])], { isMain: true })])));
	steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 30, bytes: wav(30, tone(0.05)) }]);
	const page = await first.another({ project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await tab.setViewportSize({ width: 1440, height: 900 });
	await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	await page.wait(400);
	const button = (where, name) => tab.locator(where).getByRole("button", { name, exact: true });
	const spoken = async () => (await tab.evaluate(() => JSON.parse(editor.projectText()))).scenes[0].tracks.audio.flatMap((row) => row.elements).filter((one) => one.id !== "c1").sort((a, b) => a.startTime - b.startTime);
	const kept = async (count) => {
		for (let i = 0; i < 100; i++) {
			const all = await spoken();
			if (all.length === count) return all;
			await page.wait(100);
		}
		await page.look("not-kept");
		throw Error(`${(await spoken()).length} clips with a voice, not ${count}`);
	};
	const tabNow = () => tab.locator('#tabs [aria-selected="true"]').getAttribute("aria-label");

	await check("a voice is recorded from the window of the microphone, and the tab beside it stays", async () => {
		const before = await tabNow();
		await page.seek(1000);
		await page.key("Shift+R");
		await tab.locator("#voice-before").waitFor({ timeout: 5000 });
		await tab.locator("#voice-before select").last().selectOption("0");
		await page.wait(1200);
		await page.look("voice-window");
		await button("#voice-before", "Record").click();
		await button("#voice-during", "Stop recording").waitFor({ timeout: 8000 });
		// Enter opens the words of a selected text, but not while a take is made: the film would stop, and the take with it.
		// Once it is under way: until then the button that stops it takes the keys.
		await tab.locator('#voice-during[data-phase="recording"]').waitFor({ timeout: 8000 });
		await page.wait(300);
		const text = await page.clip("Words");
		await page.click(text.x + text.width / 2, text.y + text.height / 2);
		equal((await page.report()).playing, true, "whether the film plays once the text is selected");
		equal(await tab.evaluate(() => [editor.where().picked.join(), !!document.activeElement.closest("#surface")].join()), "w1,true", "what is selected, and whether the timeline has the keys");
		await tab.keyboard.press("Enter");
		await page.wait(1500);
		equal([(await page.report()).playing, await tab.locator("#typed-in").count()].join(), "true,0", "whether the film plays, and fields for typing");
		await page.look("voice-recording");
		await button("#voice-during", "Stop recording").click();
		await button("#voice-during", "Done").waitFor({ timeout: 8000 });
		// It lies there already, to be heard and compared with another one.
		const [first] = await kept(1);
		await button("#voice-during", "Retake").click();
		await button("#voice-during", "Stop recording").waitFor({ timeout: 8000 });
		await page.wait(1200);
		await button("#voice-during", "Stop recording").click();
		await button("#voice-during", "Take 2").waitFor({ timeout: 8000 });
		const plays = async (media) => {
			for (let i = 0; i < 50 && (await spoken())[0].mediaId !== media; i++) await page.wait(100);
			equal((await spoken()).map((clip) => clip.mediaId).join(), media, "the take that plays");
		};
		if ((await spoken())[0].mediaId === first.mediaId) throw Error("the new take does not play");
		await button("#voice-during", "Take 1").click();
		await plays(first.mediaId);
		equal(await button("#voice-during", "Take 1").getAttribute("aria-pressed"), "true", "the button of the first take");
		await page.look("voice-done");
		await button("#voice-during", "Done").click();
		const [one] = await kept(1);
		if (Math.abs(one.startTime / S - 1) > 0.2) throw Error(`it begins at ${one.startTime / S} s`);
		equal(await tabNow(), before, "the tab");
		equal(await tab.locator("#voice-during").isVisible(), false, "the window is gone");
	});
	await check("line after line is recorded with one button in the card of the script", async () => {
		await page.seek(10000);
		await page.press("Script", "#bar");
		const typed = tab.locator("#script textarea");
		if (!(await typed.isVisible())) await tab.locator("#script .edit").first().click();
		await typed.fill("A01. The first line.\n\nA02. The second line.\n\nA03. The last one.");
		await button("#script", "Save").click();
		const record = tab.locator("#script .record");
		await record.waitFor({ timeout: 5000 });
		const { x, y } = await record.boundingBox();
		for (const line of [1, 2]) {
			await record.filter({ hasText: /^Record$/ }).click();
			await record.filter({ hasText: "Stop recording" }).waitFor({ timeout: 9000 });
			await page.wait(1200);
			if (line === 1) await page.look("line-recording");
			await record.click();
			await record.filter({ hasText: "Keep and next" }).waitFor({ timeout: 8000 });
			if (line === 1) await page.look("line-done");
			await record.click();
			await kept(1 + line);
			await record.filter({ hasText: /^Record$/ }).waitFor({ timeout: 5000 });
			// The take is kept a moment before the script goes on.
			const due = tab.locator("#script li[aria-current] small");
			for (let i = 0; i < 50 && (await due.textContent()) !== `A0${line + 1}`; i++) await page.wait(100);
			equal(await due.textContent(), `A0${line + 1}`, "the line that is due");
		}
		const now = await record.boundingBox();
		equal(`${Math.round(now.x)} ${Math.round(now.y)}`, `${Math.round(x)} ${Math.round(y)}`, "where the button stands");
		const [, a, b] = await spoken();
		const gap = (b.startTime - a.startTime - a.duration) / S;
		if (Math.abs(gap) > 0.1) throw Error(`${gap.toFixed(2)} s between the lines`);
		await page.look("lines-said");
		return `${a.name} and ${b.name}`;
	});
	await check("no errors in the page of the voice", () => page.noErrors());
	await page.close();
}
