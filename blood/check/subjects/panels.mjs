// The panels (web/panel.js): every kind of part, by the pointer and by the keyboard, with a made-up list
// of parts; how a panel looks in each editor style; and the bin with the project's files.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";

export const seconds = 120;

const STYLES = ["bopcut", "premiere-pro", "after-effects", "davinci-resolve", "filmora", "capcut"];
const FONTS = ["Arial", "Georgia", "Verdana"].map((label) => ({ key: label, label }));
const SETTINGS = [
	{ kind: "lines", key: "words", label: "Text", side: "The best part" },
	{ kind: "choice", key: "font", label: "Font", side: "Georgia", items: FONTS, font: true },
	{ kind: "button", key: "bold", label: "Bold", side: "now" },
	{ kind: "button", key: "upper", label: "Caps" },
	{ kind: "text", key: "place", label: "Place", side: "title" },
	{ kind: "number", key: "size", label: "Size", side: "100", least: 0, most: 400, step: 1, unit: "%", keyed: "on" },
	{ kind: "number", key: "turn", label: "Rotation", side: "0", least: -180, most: 180, step: 0.5, unit: "°", keyed: "off" },
	{ kind: "number", key: "x", label: "X", side: "12", step: 1 },
	{ kind: "number", key: "dim", label: "Opacity", side: "", least: 0, most: 1, step: 0.05 },
	{ kind: "space", key: "s" },
	{ kind: "color", key: "ink", label: "Color", side: "#ffd60a", keyed: "off" },
	{ kind: "color", key: "outline", label: "Outline", side: "", none: true },
	{ kind: "switch", key: "shadow", label: "Shadow", side: "on" },
	{ kind: "more", key: "fine", label: "More" },
	{ kind: "field", key: "name", label: "Name", side: "Title" },
	{ kind: "button", key: "speed", label: "Speed", side: "2x" },
	{ kind: "end", key: "e" },
	{ kind: "button", key: "never", label: "Remove", on: false },
];
const look = (more) => ({ font: "Arial", color: "#ffffff", bold: true, outline: "#000000", outlineWidth: 0.08, ...more });
const BIN = [
	{ kind: "search", key: "find", label: "Search" },
	{ kind: "text", key: "styles", label: "Styles", side: "title" },
	{ kind: "sample", key: "plain", label: "Plain text", look: look({}), side: "now" },
	{ kind: "sample", key: "loud", label: "Loud words", look: look({ upper: true, spoken: "#ffd60a" }) },
	{ kind: "sample", key: "box", label: "In box", look: look({ outline: undefined, background: "#1f6feb", radius: 25 }) },
	{ kind: "more", key: "effects", label: "Effects", side: "open" },
	{ kind: "tile", key: "blur", label: "Blur", hint: "out of focus", drag: true },
	{ kind: "tile", key: "grain", label: "Grain", hint: "old film", drag: true },
	{ kind: "end", key: "e" },
];

export default async function (page, check) {
	const { tab } = page;
	/** Shows a made-up panel. What a person does in it is kept in `window.did`. */
	const show = (place, parts) =>
		tab.evaluate(
			([place, parts]) => {
				window.did = [];
				editor.showSample({ place, parts, act: (what) => window.did.push(what) });
			},
			[place, parts],
		);
	const did = async () => {
		await page.wait();
		return tab.evaluate(() => {
			const all = window.did;
			window.did = [];
			return all.map(({ does, key, text, held }) => [does, key, text, held ? "held" : ""].filter(Boolean).join(" "));
		});
	};
	const settle = async (style) => {
		await tab.evaluate(
			(text) => editor.send({ kind: "settings", text }),
			JSON.stringify({ style, lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }),
		);
		await page.wait(250);
	};
	/** An input of the settings by its name. */
	const input = (label, type = "text") => tab.locator(`#settings input[type="${type}"][aria-label="${label}"]`);

	await check("the clip's name, kind and times stand over the settings", async () => {
		await page.click((await page.clip("Reaction")).x + 20, FILM);
		equal(await tab.inputValue('#settings input[aria-label="Clip name"]'), "Reaction", "the name");
		const said = await tab.textContent("#details");
		if (!said.includes("Video") || !said.includes("0:11.0 to 0:16.0")) throw Error(said);
	});

	await check("the bin has the project's files, and one goes on the timeline", async () => {
		const tiles = await tab.locator("#bin .tile .label").allTextContents();
		equal(tiles.length, 6, `files (${tiles.join(", ")})`);
		await page.button("Import", "#bin");
		const first = tab.locator("#bin .tile").first();
		await first.locator(".face").hover();
		await page.look("bin");
		await first.locator(".add").click();
		await page.wait(250);
		equal((await page.report()).clips, 11, "clips after the plus");
		await page.key("Control+z");
		equal((await page.report()).clips, 10, "clips after undo");
		// Dragged to 17.5 s of the main track, which is free there.
		const surface = await tab.locator("#surface").boundingBox();
		await first.dragTo(tab.locator("#surface"), { targetPosition: { x: page.x(17500), y: FILM - surface.y } });
		await page.wait(250);
		equal((await page.report()).clips, 11, "clips after the drag");
		await page.key("Control+z");
		equal((await page.report()).clips, 10, "clips after undo");
	});

	await check("a number is typed, pulled, stepped and given up", async () => {
		await show("settings", SETTINGS);
		await input("X").click();
		await tab.keyboard.type("40,5");
		await tab.keyboard.press("Enter");
		equal((await did()).join("; "), "typed x 41", "typed with a comma, as whole steps");
		await input("X").click();
		await tab.keyboard.type("9");
		await tab.keyboard.press("Escape");
		equal((await did()).join("; "), "", "after Escape");
		await input("X").click();
		await tab.keyboard.press("ArrowUp");
		await page.wait(50);
		equal((await did()).at(-1), "typed x 13", "an arrow");
		await page.click(600, FILM);
		await did();
		const box = await input("Size").boundingBox();
		await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 6 });
		await page.wait();
		await tab.mouse.up();
		const pulled = await did();
		equal(pulled.at(-1), "typed size 130", "at the end of the pull");
		if (!pulled.some((one) => one.endsWith("held"))) throw Error("nothing on the way");
		equal(pulled.filter((one) => !one.endsWith("held")).length, 1, "values that stay");
	});

	await check("a slider tells its values on the way and one at the end", async () => {
		await show("settings", SETTINGS);
		const box = await input("Size", "range").boundingBox();
		await tab.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
		await page.wait();
		await tab.mouse.up();
		const values = await did();
		const last = values.at(-1).split(" ");
		if (last.length !== 3 || Math.abs(last[2] - 200) > 12) throw Error(`it ends with "${values.at(-1)}"`);
		equal(values.filter((one) => !one.endsWith("held")).length, 1, "values that stay");
		return `${values.length - 1} on the way`;
	});

	await check("buttons, switches, lists, colours and what unfolds", async () => {
		await show("settings", SETTINGS);
		await page.press("Bold", "#settings");
		await tab.locator('#settings [role="switch"]').click();
		await tab.locator('#settings [aria-label="Size: keyframe"]').click();
		equal((await did()).join("; "), "press bold; press shadow; press keyed size", "presses");
		equal(await page.offers("Remove"), false, "a button that is off can be pressed");
		await tab.locator('#settings select[aria-label="Font"]').selectOption("Arial");
		await input("Color", "color").fill("#112233");
		equal((await did()).filter((one) => !one.endsWith("held")).join("; "), "typed font Arial; typed ink #112233", "chosen");
		equal(await input("Name").isVisible(), false, "what is folded");
		await page.press("More", "#settings");
		equal(await input("Name").isVisible(), true, "what is unfolded");
		await input("Name").fill("New");
		// A press elsewhere is the end of typing.
		await page.click(600, FILM);
		equal((await did()).join("; "), "typed name New", "a field that is left");
		const lines = tab.locator('#settings textarea[aria-label="Text"]');
		await lines.click();
		await tab.keyboard.press("Control+End");
		await tab.keyboard.press("Enter");
		await tab.keyboard.type("s");
		equal((await did()).join("; "), "", "while typing");
		await tab.keyboard.press("Control+Enter");
		equal((await did()).join("; "), "typed words The best part\ns", "several lines");
		equal((await page.report()).clips, 10, "clips after an S in a text");
		await page.press("More", "#settings");
	});

	await check("the search shows what has its letters, and unfolds it", async () => {
		await show("bin", BIN);
		const seen = () => tab.locator("#bin :is(.tile, .sample):visible").evaluateAll((all) => all.map((one) => one.dataset.key).join());
		equal(await seen(), "plain,loud,box,blur,grain", "without a search");
		await page.press("Effects", "#bin");
		equal(await seen(), "plain,loud,box", "folded");
		await tab.locator('#bin input[type="search"]').fill("film");
		equal(await seen(), "grain", "with letters of a hint");
		await tab.locator('#bin input[type="search"]').fill("");
		equal(await seen(), "plain,loud,box", "folded again");
		await page.press("Effects", "#bin");
		await tab.locator("#bin .sample").nth(1).click();
		equal((await did()).join("; "), "press loud", "a sample");
	});

	await check("a panel looks right in every style, at two sizes", async () => {
		for (const [width, height] of [[1440, 900], [1100, 720]]) {
			await tab.setViewportSize({ width, height });
			for (const style of STYLES) {
				await settle(style);
				for (const [place, parts] of [["settings", SETTINGS], ["bin", BIN]]) {
					await show(place, parts);
					await page.wait(100);
					const wide = await tab.evaluate((place) => {
						const panel = document.querySelector(`#${place} .panel`);
						const box = panel.getBoundingClientRect();
						return [...panel.querySelectorAll("*")]
							.filter((one) => one.offsetParent && one.getBoundingClientRect().right > box.right + 0.5)
							.map((one) => one.ariaLabel ?? one.className);
					}, place);
					if (wide.length) throw Error(`${style} at ${width}: ${wide.slice(0, 4).join(", ")} go out of the ${place}`);
					await page.look(`${style}-${width}-${place}`);
				}
			}
		}
		await tab.evaluate(() => editor.showSample(null));
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle("bopcut");
	});
}
