// A game with the face of who plays it, laid out by hand: a box drawn in the whole picture of a clip, and the faces that
// follow when their clips are cut, trimmed or taken away.
import { equal } from "../lib/checks.mjs";
import { FILES, clip, project, scene, TEXT, track, video } from "../lib/project.mjs";

export const seconds = 120;

const TICKS = 120;
const cut = (from) => ({ trimStart: from * TICKS, trimEnd: (56000 - from) * TICKS, sourceDuration: 60000 * TICKS });
const STREAM = project("Stream", [
	scene(
		"s",
		"Main scene",
		[track("t", "Titles", "text", [clip("c3", "Title", TEXT, 0, 6000)])],
		track("m", "Video", "video", [clip("c1", "Round one", video("rec"), 0, 4000, cut(5000)), clip("c2", "Round two", video("rec"), 4000, 4000, cut(20000))]),
		[],
		{ isMain: true },
	),
]);
STREAM.settings.canvasSize = { width: 1080, height: 1920 };
// Somebody chose it: else the first video gives the film its frame.
STREAM.settings.canvasSizeChosen = true;

/** The same frame, which somebody chose, with nothing in it yet. */
const NOTHING = { ...STREAM, settings: { ...STREAM.settings, canvasSizeChosen: true }, scenes: [scene("s", "Main scene", [], track("m", "Video", "video", []), [], { isMain: true })] };

export default async function (page, check) {
	const { tab } = page;
	const card = tab.locator("#halves");
	const shown = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks);
	/** The faces as "clip: start length first", in milliseconds, and the same of the clips. */
	const said = (all, of) => all.map((one) => `${of(one)}: ${[one.startTime, one.duration, one.trimStart].map((ticks) => Math.round(ticks / TICKS)).join(" ")}`).sort().join(", ");
	const faces = async () => said((await shown()).overlay.flatMap(({ elements }) => elements.filter(({ params }) => params["half.of"])), ({ params }) => params["half.of"]);
	const clips = async () => said((await shown()).main.elements, ({ id }) => id);
	const pick = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height - 8);
	};
	const open = async () => {
		await page.press("Game and face", "#settings");
		await card.waitFor();
	};
	/** Drags in the picture of the card, from one place of it to another, in shares. */
	const draw = async (from, to) => {
		const { x, y, width, height } = await card.locator("canvas").boundingBox();
		await page.drag([x + from[0] * width, y + from[1] * height], [x + to[0] * width, y + to[1] * height]);
	};
	const box = () =>
		tab.evaluate(() => {
			const [whole, one] = [document.querySelector("#halves canvas"), document.querySelector("#halves .box")].map((element) => element.getBoundingClientRect());
			const shares = [(one.x - whole.x) / whole.width, (one.y - whole.y) / whole.height, one.width / whole.width, one.height / whole.height];
			return shares.map((share) => Math.round(share * 20) / 20).join(" ");
		});

	await check("a box around the face puts the game above and the face below, as one step", async () => {
		await page.openProject(STREAM);
		await tab.evaluate((file) => editor.addFiles(madeUpFiles([file])), { ...FILES[0], id: "rec", name: "round.webm", seconds: 60, width: 1920, height: 1080 });
		await page.settle();
		await pick("Round one");
		await page.press("Transform", "#title");
		await open();
		await page.look("empty");
		equal(await tab.locator('#halves [data-does="done"]').isDisabled(), true, "Done can't be pressed without a box");
		await draw([0.7, 0.6], [0.9, 0.9]);
		equal(await box(), "0.7 0.6 0.2 0.3", "the box that was drawn");
		await draw([0.8, 0.7], [0.75, 0.75]);
		equal(await box(), "0.65 0.65 0.2 0.3", "the box after it was moved");
		await draw([0.85, 0.95], [0.95, 0.95]);
		equal(await box(), "0.65 0.65 0.3 0.3", "the box after its corner was pulled");
		await page.look("drawn");
		const tall = tab.locator('#halves .tall input');
		equal(await tall.inputValue(), "60", "what the game has of the height at first");
		await tall.focus();
		await page.key("ArrowRight");
		equal(await tab.locator("#halves .tall span").textContent(), "Game height: 61%", "the height after an arrow key");
		equal(await box(), "0.65 0.65 0.3 0.3", "the box after an arrow key on the slider");
		await tall.fill("70");
		await page.press("Done", "#halves");
		equal(await card.isVisible(), false, "the card");
		equal(await faces(), await clips(), "the faces");
		await page.settle();
		await page.look("done");
		await page.key("Control+z");
		equal(await faces(), "", "the faces after one undo");
		await page.press("Redo");
		equal(await faces(), await clips(), "the faces after redo");
	});

	await check("pressed again the box is where it was, the face can go above, and Escape gives up", async () => {
		await pick("Round two");
		const before = await tab.evaluate(() => editor.projectText());
		await open();
		equal(await box(), "0.65 0.65 0.3 0.3", "the box");
		equal(await tab.locator("#halves .tall input").inputValue(), "70", "what the game has of the height");
		equal(await tab.locator('#halves [data-does="bottom"]').getAttribute("aria-pressed"), "true", "below");
		await draw([0.8, 0.8], [0.2, 0.2]);
		await page.key("Escape");
		equal(await card.isVisible(), false, "the card after Escape");
		equal(await tab.evaluate(() => editor.projectText()), before, "the project");
		await open();
		await page.press("Face above", "#halves");
		await page.key("Enter");
		const side = async () => (await shown()).overlay.flatMap(({ elements }) => elements).find(({ params }) => params["half.of"] === "c2").params["half.box"].split(" ")[4];
		equal(await side(), "top", "the side");
		await page.key("Control+z");
		equal(await side(), "bottom", "the side after undo");
	});

	await check("a click on the face puts a box around it", async () => {
		await pick("Round two");
		await open();
		const { x, y, width, height } = await tab.locator("#halves canvas").boundingBox();
		await page.click(x + 0.2 * width, y + 0.9 * height);
		const [left, top, wide, high] = (await box()).split(" ").map(Number);
		if (!(left < 0.2 && left + wide > 0.2 && top < 0.9 && top + high > 0.9 && left >= 0 && top + high <= 1.001)) throw Error(`the box is ${await box()}`);
		equal(await tab.locator('#halves [data-does="done"]').isDisabled(), false, "Done is off");
		await page.key("Escape");
	});

	await check("in a narrow window Done is whole in the card", async () => {
		await tab.setViewportSize({ width: 860, height: 720 });
		await page.settle();
		await pick("Round two");
		await open();
		const [whole, done] = [await card.boundingBox(), await tab.locator('#halves [data-does="done"]').boundingBox()];
		await page.look("narrow");
		if (done.x + done.width > whole.x + whole.width || done.y + done.height > whole.y + whole.height) throw Error(`Done ends outside of the card: ${JSON.stringify([whole, done])}`);
		await page.key("Escape");
		await tab.setViewportSize({ width: 1100, height: 720 });
		await page.settle();
	});

	await check("a trim, a cut and a delete take the faces along, and one undo takes back both", async () => {
		const start = await clips();
		const one = await page.clip("Round two");
		await page.drag([one.x + one.width - 2, one.y + one.height - 8], [one.x + one.width - 32, one.y + one.height - 8]);
		if ((await clips()) === start) throw Error("the clip was not trimmed");
		equal(await faces(), await clips(), "after a trim");
		await page.key("Control+z");
		equal(await faces(), start, "after its undo");
		await pick("Round one");
		await page.seek(2000);
		await page.key("s");
		equal((await shown()).main.elements.length, 3, "clips after a cut");
		equal(await faces(), await clips(), "after a cut");
		await page.look("cut");
		await page.key("Control+z");
		equal(await faces(), start, "after the undo of the cut");
		await pick("Round one");
		await page.key("Delete");
		equal((await shown()).main.elements.length, 1, "clips after a delete");
		equal(await faces(), await clips(), "after a delete");
		await page.key("Control+z");
		equal(await faces(), start, "after the undo of the delete");
	});

	await check("a selected clip says that it has a face, and a face says whose it is", async () => {
		const says = () => tab.evaluate(() => document.querySelector("#title")?.parentElement.textContent + document.querySelector("#details")?.textContent);
		await pick("Round one");
		if (!(await says()).includes("Has a face")) throw Error(await says());
		await page.look("clip-selected");
		await page.click((await page.clip("Face")).x + 30, (await page.clip("Face")).y + 20);
		if (!(await says()).includes("Goes with Round one")) throw Error(await says());
		await page.look("face-selected");
	});

	await check("the card in both languages, in a narrow and a wide window", async () => {
		await pick("Round one");
		await page.pictures("card", "#halves", async (say) => {
			await page.press(say("Split into game and face…", "Bagi jadi game dan muka…"), "#settings");
			await card.waitFor();
		});
		await page.setStyle("capcut", "id");
		await pick("Round one");
		await tab.locator('#settings [data-key="halvesHint"], #settings .pick').first().scrollIntoViewIfNeeded();
		await page.look("panel-id");
		await page.setStyle("plain", "en");
	});

	await check("a lying recording that comes into a standing frame is offered to fill it, or game and face", async () => {
		const offer = tab.locator("#offer");
		const come = async () => {
			await page.openProject(NOTHING);
			await tab.evaluate((file) => editor.addFiles(madeUpFiles([file])), { ...FILES[0], id: "rec", name: "round.webm", seconds: 60, width: 1920, height: 1080 });
			await page.settle();
			await tab.locator("#bin .tile", { hasText: "round.webm" }).first().dblclick();
			await offer.waitFor();
		};
		await page.setStyle("bopcut", "en");
		await come();
		await page.pictures("offer", "#offer", async () => {}, "bopcut");
		await page.press("Game and face", "#offer");
		await card.waitFor();
		equal(await offer.isVisible(), false, "the bar after a press");
		await draw([0.7, 0.6], [0.9, 0.9]);
		await page.press("Done", "#halves");
		equal(await faces(), await clips(), "the faces");
		await come();
		await page.press("Fill the frame", "#offer");
		equal(await offer.isVisible(), false, "the bar after Fill");
		const [one] = (await shown()).main.elements;
		equal([Math.round(one.params["transform.scaleX"] * 100), Math.round(one.params["transform.scaleY"] * 100)].join(), "316,316", "how large it is");
		await page.key("Control+z");
		equal((await shown()).main.elements.length, 1, "clips after one undo");
	});

	await check("no errors in the page", () => page.noErrors());
}
