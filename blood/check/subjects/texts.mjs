// The Text tab with the answers of its package (blood/text): what is in the bin, and a text and a caption
// beside the preview, by a person's hand. How the parts themselves work is checked in panels.mjs.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { TEXT, clip, simple, track, video } from "../lib/project.mjs";
import { WINDOWS } from "../lib/windows.mjs";

export const seconds = 170;

const caption = (id, start, words) =>
	clip(id, words.join(" "), TEXT, start, 1500, {
		captionOf: "c1",
		params: { content: words.join(" "), "caption.highlightColor": "#ffff00" },
		caption: { words: words.map((text, i) => ({ text, start: i / 2, end: (i + 1) / 2 })) },
	});
const TALK = simple(
	[clip("c1", "Talk", video("m1"), 0, 6000)],
	[
		track("t1", "Captions", "text", [caption("k1", 0, ["Nobody", "saw", "that."]), caption("k2", 2000, ["Wait", "for", "it."])]),
		track("t2", "Texts", "text", [clip("x1", "Hello", TEXT, 3000, 2000, { params: { content: "Hello" } })]),
	],
);

export default async function (page, check) {
	const { tab } = page;
	const project = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const texts = async () => (await project()).scenes[0].tracks.overlay.flatMap((row) => row.elements);
	const one = async (id) => (await texts()).find((text) => text.id === id);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	/** Selects a clip as a person does. */
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const settle = async (style, lang = "en") => {
		await tab.evaluate(
			(text) => editor.send({ kind: "settings", text }),
			JSON.stringify({ style, lang, upper: 0, bin: 0, settings: 0, given: [], taken: [] }),
		);
		await page.wait(250);
	};

	await check("a text is added at the playhead, selected, and written over", async () => {
		await page.press("Text", "#tabs");
		await page.look("bin");
		await page.press("Add text", "#bin");
		equal((await page.report()).clips, 11, "clips");
		const lines = tab.locator("#settings textarea");
		equal(await lines.inputValue(), "Your text", "its words beside the preview");
		await lines.fill("My words");
		await page.click(600, FILM);
		equal((await texts()).some((text) => text.params.content === "My words"), true, `the words in the project (${await note()})`);
		await page.key("Control+z");
		await page.key("Control+z");
		equal((await page.report()).clips, 10, "clips after undo");
	});

	await check("a word put right in a caption is offered for the other texts that have it, in both languages", async () => {
		for (const [lang, name] of [["en", "“nobody” in 1 more place: change too"], ["id", "“nobody” di 1 tempat lain: ubah juga"]]) {
			await page.openProject(TALK);
			await settle("plain", lang);
			const lines = tab.locator("#settings textarea");
			await select("Hello");
			await lines.fill("Nobody?");
			await select("Nobody saw that.");
			await lines.fill("Somebody saw that.");
			await page.click(600, FILM);
			await select("Somebody saw that.");
			await page.look(`elsewhere-${lang}`);
			await page.press(name, "#settings");
			equal(`${(await one("x1")).params.content} / ${(await one("k1")).params.content}`, "Somebody? / Somebody saw that.", "both texts");
			await page.key("Control+z");
			equal(`${(await one("x1")).params.content} / ${(await one("k1")).params.content}`, "Nobody? / Somebody saw that.", "both texts after one undo");
		}
		await settle("plain");
	});

	await check("a style is given to the selected text, and shows as the one it has", async () => {
		await page.openProject(TALK);
		await select("Hello");
		await tab.locator('#settings .sample[data-key="style:Box"]').click();
		await page.wait();
		equal((await one("x1")).params["background.enabled"], true, `the box behind it (${await note()})`);
		equal(await tab.getAttribute('#settings .sample[data-key="style:Box"]', "aria-current"), "true", "the style it has");
	});

	await check("what is typed in a text shows at once, and all of it is one step", async () => {
		await select("Hello");
		const lines = tab.locator("#settings textarea");
		const words = async () => (await one("x1")).params.content;
		await lines.click();
		await tab.keyboard.press("Control+End");
		await tab.keyboard.type(" there");
		await page.wait();
		equal(await words(), "Hello there", `the words while they are typed (${await note()})`);
		await page.look("typing");
		await tab.keyboard.type(" now");
		await page.key("Escape");
		equal(`${await words()} / ${await lines.inputValue()}`, "Hello there now / Hello there now", "after Escape in the field");
		await page.key("Control+z");
		equal(await words(), "Hello", "after one undo");
		// All of it is taken away: until something is typed the text has its old words.
		await lines.click();
		await tab.keyboard.press("Control+a");
		await tab.keyboard.press("Backspace");
		await page.wait();
		equal(await words(), "Hello", "the words while the field is empty");
		await tab.keyboard.type("Bye for now");
		await page.click(600, FILM);
		equal(await words(), "Bye for now", "after the field is left");
		await page.key("Escape");
		equal(await words(), "Bye for now", "after Escape outside of the field");
		await page.key("Control+z");
		equal(await words(), "Hello", "after one undo");
		equal((await one("x1")).params["background.enabled"], true, "the step before it");
	});

	await check("twice on a text in the picture selects its words for typing", async () => {
		await page.seek(4000);
		// Another clip is selected, so its own words are in the field.
		await select("Talk");
		const box = await tab.locator("#preview").boundingBox();
		await tab.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
		await page.wait(250);
		const selected = () => {
			const { localName, id, value, selectionStart, selectionEnd } = document.activeElement;
			return localName === "textarea" ? value.slice(selectionStart, selectionEnd) : `in ${localName} ${id}`;
		};
		equal(await tab.evaluate(selected), "Hello", "the selected words");
		await tab.keyboard.type("Look");
		await page.wait();
		equal((await one("x1")).params.content, "Look", "the words while they are typed");
		await page.key("Escape");
		equal((await one("x1")).params.content, "Look", "after Escape");
		await page.key("Control+z");
		equal((await one("x1")).params.content, "Hello", "after undo");
	});

	await check("a size that is pulled is one step", async () => {
		const before = (await one("x1")).params.fontSize;
		const size = tab.locator('#settings input[type="range"]').first();
		await size.scrollIntoViewIfNeeded();
		const slider = await size.boundingBox();
		await tab.mouse.move(slider.x + slider.width / 4, slider.y + slider.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(slider.x + slider.width / 2, slider.y + slider.height / 2, { steps: 6 });
		await page.wait();
		await tab.mouse.up();
		await page.wait();
		const after = (await one("x1")).params.fontSize;
		if (!(after > 15 && after < 26)) throw Error(`the size is ${after} (${await note()})`);
		await page.key("Control+z");
		equal((await one("x1")).params.fontSize, before, "the size after one undo");
	});

	await check("a word of a caption is marked, and the look goes to all of them", async () => {
		await select("Nobody saw that.");
		await page.press("saw", "#settings");
		equal((await one("k1")).caption.words[1].highlight, true, `the mark (${await note()})`);
		await tab.locator('#settings input[type="color"]').first().fill("#ff8800");
		await page.wait();
		equal((await one("k2")).params.color, "#ff8800", `the colour of the other caption (${await note()})`);
		equal((await one("x1")).params.color === "#ff8800", false, "a plain text has it too");
	});

	await check("a style is saved, is there in another project, and goes and comes back from its tile", async () => {
		await select("Hello");
		const tile = (key) => tab.locator(`#settings .sample[data-key="${key}"]`);
		await tile("style:Box").click();
		await page.wait();
		const name = tab.locator('#settings [data-key="save"] input');
		await name.fill("Mine");
		await name.press("Enter");
		await tile("style:Mine").waitFor({ timeout: 5000 });
		await page.openProject(TALK);
		await select("Hello");
		equal((await one("x1")).params["background.enabled"] ?? false, false, "the other project begins without it");
		await page.until(() => document.querySelector('#settings .sample[data-key="style:Mine"]'), "the saved style in the other project").catch(async (error) => {
			const there = await tab.evaluate(() => `kept: ${localStorage.getItem("editor.library.text")?.slice(0, 300)}; tiles: ${[...document.querySelectorAll("#settings .sample")].map(({ dataset }) => dataset.key)}`);
			throw Error(`${error.message}; ${there}`);
		});
		await tile("style:Mine").click();
		await page.wait();
		equal((await one("x1")).params["background.enabled"], true, `the look of the saved style (${await note()})`);
		await tile("style:Mine").hover();
		await page.look("own-style");
		await tile("style:Mine").locator(".away").click();
		await tile("style:Mine").waitFor({ state: "detached", timeout: 5000 });
		equal((await one("x1")).params["background.enabled"], true, "the text keeps its look");
		await page.press("Bring back Mine", "#settings");
		await tile("style:Mine").waitFor({ timeout: 5000 });
		// One there always is, by key. The next tile has the keys then.
		await tile("style:Pop").focus();
		await tab.keyboard.press("Delete");
		await tile("style:Pop").waitFor({ state: "detached", timeout: 5000 });
		await page.until(() => document.activeElement?.dataset.key === "style:Title", "the next tile to have the keys", 5000);
		await page.press("Bring back Pop", "#settings");
		await tile("style:Pop").waitFor({ timeout: 5000 });
		await tile("style:Mine").hover();
		await tile("style:Mine").locator(".away").click();
		await tile("style:Mine").waitFor({ state: "detached", timeout: 5000 });
		// The line that offers it back does the same.
		equal(await tab.locator("#gone-line span").textContent(), "Mine deleted. Kept for 30 days.", "the line");
		await tab.locator("#gone-line button").click();
		await tile("style:Mine").waitFor({ timeout: 5000 });
		await tile("style:Mine").hover();
		await tile("style:Mine").locator(".away").click();
		await tile("style:Mine").waitFor({ state: "detached", timeout: 5000 });
	});

	await check("the captions have their style where they are made", async () => {
		await page.openProject(TALK);
		await settle("bopcut");
		await page.press("Text", "#tabs");
		await page.press("Captions", "#bin-places");
		const inView = (button) => {
			const { x, y, width, height } = button.getBoundingClientRect();
			return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button") === button;
		};
		equal(await tab.locator('#bin [data-key="caption"]').evaluate(inView), true, "the button that makes them is in view");
		const tile = tab.locator('#bin .sample[data-key="wear:Box"]');
		await tile.scrollIntoViewIfNeeded();
		await tile.click();
		await page.wait();
		equal(`${(await one("k1")).params["background.enabled"]} ${(await one("k2")).params["background.enabled"]}`, "true true", `both captions (${await note()})`);
		equal((await one("x1")).params["background.enabled"] ?? false, false, "a plain text");
		equal(await tile.getAttribute("aria-current"), "true", "the tile of their style");
		await page.look("caption-style-tiles");
		await page.key("Control+z");
		equal((await one("k1")).params["background.enabled"] ?? false, false, "after one undo");
		await settle("plain");
	});

	await check("the folded settings unfold, and stay so for the next text", async () => {
		await select("Nobody saw that.");
		await page.press("More settings", "#settings");
		equal(await tab.locator('#settings [role="switch"]').first().isVisible(), true, "a switch is in view");
		await select("Hello");
		equal(await tab.locator('#settings [role="switch"]').first().isVisible(), true, "it is in view for the next");
		await page.press("More settings", "#settings");
	});

	await check("the card for captions speaks the language of the page", async () => {
		await settle("capcut", "id");
		// That program has a tab for them.
		await page.press("Caption", "#tabs");
		const make = tab.locator('#bin button[data-key="caption"]');
		equal(await make.count(), 1, "the button for captions");
		await make.click();
		await page.wait(250);
		const card = tab.locator("#speech");
		await card.waitFor({ timeout: 8000 }).catch(async () => {
			throw Error(`no card for captions. The page says "${await note()}"`);
		});
		await page.wait(300);
		await page.look("speech-card");
		const said = await card.innerText();
		await card.locator(".close").click();
		equal(await card.isVisible(), false, "the card after it was closed");
		// This page has no server that knows the models for speech.
		page.errors = page.errors.filter((text) => !text.includes("404"));
		return said.replace(/\s+/g, " ").slice(0, 120);
	});

	await check("the Text tab in every style and size", async () => {
		for (const { style, lang, width, height, name } of WINDOWS) {
			await tab.setViewportSize({ width, height });
			await settle(style, lang);
			// A style without a tab for texts keeps the one it has.
			const tabs = tab.locator("#tabs button", { hasText: /^(Text|Titles|Teks|Judul)$/ });
			if (await tabs.count()) await tabs.first().click();
			await select("Nobody saw that.");
			await page.wait(150);
			const wide = await tab.evaluate(() =>
				[...document.querySelectorAll(".panel")].flatMap((panel) => {
					const { right } = panel.getBoundingClientRect();
					return [...panel.querySelectorAll("*")]
						.filter((one) => one.offsetParent && one.getBoundingClientRect().right > right + 0.5)
						.map((one) => one.ariaLabel || one.textContent);
				}),
			);
			if (wide.length) throw Error(`${name}: ${wide.slice(0, 4).join(", ")}`);
			await page.look(name);
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle("plain");
	});
}
