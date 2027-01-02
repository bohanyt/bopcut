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

const CURVES = [
	{
		kind: "curve",
		key: "tones",
		label: "Curves",
		channels: [
			{ key: "tones.all", label: "All colors", color: "#ffffff", side: "0/0 0.5/0.7 1/1" },
			{ key: "tones.red", label: "Red", color: "#ff5a52", side: "0/0 1/1" },
		],
		least: 2,
		most: 16,
	},
	{ kind: "area", key: "area", label: "Area", clip: "c4", side: "0.6 0.1 0.2 0.3" },
	{ kind: "pick", key: "follow", label: "Follow a point", clip: "c4", color: true },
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

	await check("a curve is drawn by hand", async () => {
		await page.readZoom();
		await page.seek(12000);
		await page.click((await page.clip("Reaction")).x + 20, FILM);
		await show("settings", CURVES);
		await page.wait();
		const graph = tab.locator("#settings .graph");
		const at = async (x, y) => {
			await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
			const box = await graph.boundingBox();
			return [box.x + box.width * x, box.y + box.height * (1 - y)];
		};
		const drag = async (from, to) => {
			await tab.mouse.move(...(await at(...from)));
			await tab.mouse.down();
			await tab.mouse.move(...(await at(...to)), { steps: 4 });
			await tab.mouse.up();
			return (await did()).pop();
		};
		const [, , now] = /^typed (\S+) (.*)$/.exec(await drag([0.5, 0.7], [0.5, 0.4])) ?? [];
		if (!/^0\/0 0\.5\d*\/0\.4\d* 1\/1$/.test(now ?? "")) throw Error(`the points after a drag: "${now}"`);
		await show("settings", CURVES);
		await page.wait();
		const gone = await drag([0.5, 0.7], [0.5, 1.4]);
		equal(gone, "typed tones.all 0/0 1/1", "after a point is dragged out");
		await tab.locator('#settings .channels button[aria-label="Red"]').click();
		const more = await drag([0.25, 0.25], [0.25, 0.4]);
		if (!/^typed tones\.red 0\/0 0\.2\d*\/0\.\d+ 1\/1$/.test(more)) throw Error(`a new point of the other channel: "${more}"`);
		await page.look("curve");
	});

	await check("the way from one keyframe to the next has two handles, and ready ones under it", async () => {
		const items = ["linear", "ease-in-out", "out-back", "bounce", "hold"].map((key) => ({ key, label: key }));
		const WAY = [{ kind: "easing", key: "curve", label: "Easing", side: "linear", handles: "0 0 1 1", items }];
		await show("settings", WAY);
		await page.wait();
		const graph = tab.locator("#settings .graph.ways");
		await graph.evaluate((element) => element.scrollIntoView({ block: "center" }));
		const box = await graph.boundingBox();
		// The way is in the middle three fifths of the graph.
		const at = (x, y) => [box.x + box.width * x, box.y + box.height * (0.2 + 0.6 * (1 - y))];
		await tab.mouse.move(...at(0.02, 0.02));
		await tab.mouse.down();
		await tab.mouse.move(...at(0.4, 0), { steps: 4 });
		await tab.mouse.up();
		const [x, y, ...end] = (await did()).pop().replace("typed curve ", "").split(" ").map(Number);
		if (Math.abs(x - 0.4) > 0.03 || Math.abs(y) > 0.04 || end.join() !== "1,1") throw Error(`the handles after a drag: ${[x, y, ...end].join(" ")}`);
		await tab.locator('#settings [data-way="bounce"]').click();
		equal((await did()).pop(), "typed curve bounce", "a ready one");
		await page.look("easing");
		await show("settings", [{ ...WAY[0], side: "bounce", handles: "" }]);
		await page.wait();
		equal(await graph.locator("circle").first().isVisible(), false, "a bounce has a handle");
	});

	await check("a box and a cross lie over the clip in the preview", async () => {
		await show("settings", CURVES);
		await page.wait();
		const stage = await tab.locator("#preview").boundingBox();
		const on = (x, y) => [stage.x + stage.width * x, stage.y + stage.height * y];
		await page.look("area");
		await tab.mouse.move(...on(0.7, 0.25));
		await tab.mouse.down();
		await tab.mouse.move(...on(0.5, 0.45), { steps: 4 });
		await tab.mouse.up();
		const moved = (await did()).pop();
		const [x, y, w, h] = moved.replace("typed area ", "").split(" ").map(Number);
		if (Math.abs(x - 0.4) > 0.02 || Math.abs(y - 0.3) > 0.02 || w !== 0.2 || h !== 0.3) throw Error(`the box after a drag: "${moved}"`);
		await tab.locator("#settings .pick").click();
		await page.look("pick");
		await page.click(...on(0.05, 0.9));
		let picked = "";
		for (let i = 0; i < 50 && !/^typed follow/.test(picked); i++) {
			await page.wait(100);
			picked = (await did()).pop() ?? "";
		}
		if (!/^typed follow 0\.0[45]\d* 0\.(89|9)\d* #[0-9a-f]{6}$/.test(picked)) throw Error(`the place and its color: "${picked}"`);
		await tab.evaluate(() => editor.showSample(null));
		await page.wait();
		equal(await tab.locator("#over").isVisible(), false, "the box, once the panel is another");
		return picked.replace("typed follow ", "");
	});

	await check("the clip's name, kind and times stand over the settings", async () => {
		await page.click((await page.clip("Reaction")).x + 20, FILM);
		equal(await tab.inputValue('#settings input[aria-label="Clip name"]'), "Reaction", "the name");
		const said = await tab.textContent("#details");
		if (!said.includes("Video") || !said.includes("0:11.0 to 0:16.0")) throw Error(said);
	});

	await check("with several clips selected their settings begin at the top", async () => {
		await page.setStyle("bopcut", "en");
		await page.key("Control+a");
		await page.settle();
		const { height } = await tab.locator("#details").boundingBox();
		if (height > 60) throw Error(`the line that counts them is ${height} px high`);
		await page.key("Escape");
		await page.setStyle("plain", "en");
	});

	await check("the bin has the project's files, and one goes on the timeline", async () => {
		const tiles = await tab.locator("#bin .tile .label").allTextContents();
		equal(tiles.length, 7, `files (${tiles.join(", ")})`);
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

	await check("a file that was pressed has one frame, also once a key moves the playhead", async () => {
		const first = tab.locator("#bin .tile").first();
		const { playhead } = await page.report();
		await first.locator(".face").click();
		await page.key("ArrowRight");
		if ((await page.report()).playhead === playhead) throw Error("the playhead did not move");
		equal(await first.evaluate((one) => `${one === document.activeElement} ${one.ariaPressed} ${getComputedStyle(one).outlineStyle}`), "true true none", "the keys, the frame of what is chosen, and the one of the browser");
		await page.key("Shift+ArrowRight");
		equal(await first.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== "none"), true, "a frame on the one an arrow went to");
		await page.key("Escape");
		await page.go(playhead / 120000);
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

	await check("a number is short to read, and keeps all of its digits", async () => {
		const parts = [
			{ kind: "number", key: "size", label: "Size", side: "158.0254", least: 0, most: 400, step: 1, unit: "%" },
			{ kind: "number", key: "turn", label: "Rotation", side: "-3.14159", step: 0.5, unit: "°" },
			{ kind: "number", key: "late", label: "Delay", side: "0.125", least: 0, most: 3, step: 0.05, unit: "s" },
		];
		await show("settings", parts);
		const seen = async () => (await tab.locator('#settings input[role="spinbutton"]').evaluateAll((all) => all.map((one) => `${one.value} ${one.parentElement.querySelector(".unit").textContent}`))).join(", ");
		equal(await seen(), "158 %, -3.1 °, 0.13 s", "what is read");
		equal(await input("Size").getAttribute("aria-valuenow"), "158.0254", "the value itself");
		// It is looked at and left.
		await input("Size").click();
		await tab.keyboard.press("Tab");
		await page.click(600, FILM);
		equal((await did()).join("; "), "", "after it was only looked at");
		await page.setStyle("capcut", "id");
		await show("settings", parts);
		equal(await seen(), "158 %, -3.1 °, 0.13 dtk", "in Indonesian");
		await settle("plain");
		await show("settings", SETTINGS);
		await page.wait();
	});

	await check("a slider tells its values on the way and one at the end", async () => {
		await show("settings", SETTINGS);
		await input("Size", "range").scrollIntoViewIfNeeded();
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
		equal((await did()).at(-1), "typed words The best part\ns held", "while typing");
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
		await tab.locator('#bin .panel input[type="search"]').fill("film");
		equal(await seen(), "grain", "with letters of a hint");
		await tab.locator('#bin .panel input[type="search"]').fill("");
		equal(await seen(), "plain,loud,box", "folded again");
		await tab.locator('#bin .panel input[type="search"]').click();
		await tab.keyboard.type("film");
		const typed = () => tab.evaluate(() => document.activeElement.type === "search" ? `in it: ${document.activeElement.value}` : document.activeElement.id);
		await page.key("Escape");
		equal(await typed(), "in it: ", "after Escape");
		equal(await seen(), "plain,loud,box", "after Escape");
		await page.key("Escape");
		equal(await typed(), "surface", "after Escape in an empty field");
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
		await settle("plain");
	});
}
