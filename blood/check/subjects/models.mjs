// A 3D model is seen before it is placed: large over the preview, turned with the pointer and with the keys, and on the
// timeline as it was seen. Like `film` it needs a graphics card, or Chrome's software one.
import { equal, sameColor } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { wav } from "../lib/sounds.mjs";
import { crane, dice, SIDES } from "../space/made-up.mjs";

export const seconds = 180;

const EMPTY = project("Models", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })]);

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ film: true });
	const { tab } = page;
	const view = tab.locator("#model-view");
	const canvas = view.locator("canvas");
	const tile = (name) => tab.locator(`#bin .tile[aria-label^="${name}"]`);
	const tiles = () => tab.locator("#bin .tile .label").allTextContents();
	const clips = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements);
	const isThere = () => page.until(() => !document.querySelector("#model-view").hidden && !document.querySelector("#model-view .picture").dataset.why, "the model", 20000).catch(async (error) => {
		throw Error(`${error.message}. The window says "${await view.locator(".picture").getAttribute("data-why")}"`);
	});
	const open = async (name) => {
		await tile(name).dblclick();
		await isThere();
		await page.wait(200);
	};
	/** How many pixels of the row in the middle of the window have this colour, and the one in the very middle. */
	const row = async (name) => {
		await page.wait(200);
		const at = await page.look(name);
		const { x, y, width, height } = await canvas.boundingBox();
		return { middle: await at(x + width / 2, y + height / 2), async wide(color) {
			let count = 0;
			for (let i = 0; i < width; i += 4) if ((await at(x + i, y + height / 2)).every((part, k) => Math.abs(part - color[k]) < 24)) count += 4;
			return count;
		} };
	};
	const added = async (many) => {
		await page.until((many) => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length === many, "the clip", 20000, many);
		return (await clips()).at(-1).params;
	};

	await check("with a 3D model in the bin there is a button that leaves only those", async () => {
		const id = `models-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(EMPTY));
		steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 2, bytes: wav(2, () => 0) }]);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.press("Media", "#tabs");
		await tile("tone.wav").waitFor();
		const only = tab.locator('#bin button[data-key="only 3d"]');
		equal(await only.count(), 0, "buttons without a model");
		for (const [name, buffer] of [["dice.glb", dice()], ["crane.glb", crane()]]) {
			const chooser = tab.waitForEvent("filechooser");
			await page.press("Import", "#bin");
			await (await chooser).setFiles({ name, mimeType: "model/gltf-binary", buffer });
			await tile(name).waitFor({ timeout: 15000 });
		}
		equal((await tiles()).sort().join(), "crane.glb,dice.glb,tone.wav", "all files");
		await only.focus();
		await page.key("Enter");
		equal((await tiles()).sort().join(), "crane.glb,dice.glb", "only 3D models");
		equal(await only.getAttribute("aria-current"), "true", "the button is marked");
		await page.look("only-3d");
		await page.press("3D", "#bin");
		equal((await tiles()).length, 3, "files when it is let go");
	});

	await check("a double press shows it large, and the pointer turns it and brings it nearer", async () => {
		await open("dice.glb");
		equal((await clips()).length, 0, "clips, as it is only looked at");
		const front = await row("front");
		sameColor(front.middle, SIDES.front, "the front", 24);
		const wide = await front.wide(SIDES.front);
		const { x, y, width, height } = await canvas.boundingBox();
		await tab.mouse.move(x + width / 2, y + height / 2);
		await tab.mouse.wheel(0, 500);
		const far = await row("far");
		const less = await far.wide(SIDES.front);
		if (!(less > 20 && less < wide * 0.75)) throw Error(`${wide} points wide, and ${less} from further away`);
		await tab.mouse.wheel(0, -500);
		// Two points are a degree. What is at the left comes to the front.
		await tab.mouse.move(x + width / 2 - 90, y + height / 2);
		await tab.mouse.down();
		await tab.mouse.move(x + width / 2 + 90, y + height / 2, { steps: 6 });
		await tab.mouse.up();
		sameColor((await row("left")).middle, SIDES.left, "the side after dragging to the right", 24);
	});

	await check("it goes on the timeline from the side it was seen, and one undo takes it back", async () => {
		await page.press("Add", "#model-view");
		const params = await added(1);
		equal(params.rotationY, 90, "how it is turned");
		equal(params.rotationX, undefined, "how it is tipped");
		await page.wait(300);
		await page.until(() => {
			const { left } = editor.picture() ?? {};
			return left && left.sources + left.spaces === 0;
		}, "the whole picture", 15000);
		sameColor(await (await page.still("placed"))(160, 90), SIDES.left, "the same side in the film", 24);
		await tab.locator("#surface").focus();
		await page.key("Control+z");
		equal((await clips()).length, 0, "clips after undo");
	});

	await check("the menu of a model opens it, and the keys do all of it", async () => {
		await page.key("Escape");
		if (await view.isVisible()) {
			await view.focus();
			await page.key("Escape");
		}
		equal(await view.isVisible(), false, "the window after Escape");
		await tile("dice.glb").click({ button: "right" });
		equal(await tab.locator("#tile-menu button").first().textContent(), "View 3D model", "the first line of the menu");
		await page.key("Enter");
		await isThere();
		sameColor((await row("again")).middle, SIDES.front, "the front, whatever it was before", 24);
		for (let i = 0; i < 6; i++) await tab.keyboard.press("ArrowDown");
		sameColor((await row("top")).middle, SIDES.top, "the top, by the arrow keys", 24);
		await page.press("From the front", "#model-view");
		sameColor((await row("back-to-front")).middle, SIDES.front, "the front again", 24);
		await tab.keyboard.press("ArrowRight");
		await page.key("Enter");
		equal((await added(1)).rotationY, 15, "how far one press turns it");
		await page.key("Escape");
		equal(await view.isVisible(), false, "the window after the last Escape");
	});

	await check("an animation of its file plays, stands still, and goes along to the timeline", async () => {
		await open("crane.glb");
		equal((await view.locator("option").allTextContents()).join(), "swing,lift", "its animations");
		const differs = async (name) => {
			await page.look(`${name}-1`, await canvas.boundingBox());
			await page.wait(500);
			await page.look(`${name}-2`, await canvas.boundingBox());
			return (await page.difference(`${name}-1`, `${name}-2`)).off;
		};
		const moves = await differs("plays");
		if (!(moves > 0.2)) throw Error(`only ${moves} % of the picture changed while it plays`);
		await page.press("Pause", "#model-view");
		const rests = await differs("stands");
		if (rests > 0.02) throw Error(`${rests} % of the picture changed while it stands still`);
		await page.press("Add", "#model-view");
		const still = await added(2);
		equal(still.modelAnimation, "still", "whether it plays");
		if (!(still.modelAnimationStart > 0 && still.modelAnimationStart <= 2)) throw Error(`it stands at ${still.modelAnimationStart} s`);
		await view.locator("select").selectOption("lift");
		await page.press("Play", "#model-view");
		await page.press("Add", "#model-view");
		const lifts = await added(3);
		equal([lifts.modelAnimationName, lifts.modelAnimationLoop, lifts.modelAnimation ?? "play"].join(), "lift,loop,play", "its animation");
		return `${moves.toFixed(1)} % of the picture moves`;
	});

	await check("a model turns by itself until it is stopped or taken in hand", async () => {
		await open("crane.glb");
		await page.press("Pause", "#model-view");
		const around = view.locator('[data-does="around"]');
		equal(await around.getAttribute("aria-pressed"), "false", "at first");
		await page.look("around", await canvas.boundingBox());
		await around.click();
		equal(await around.getAttribute("aria-pressed"), "true", "after a press");
		await page.wait(900);
		await around.click();
		await page.wait(200);
		equal(await around.getAttribute("aria-pressed"), "false", "after another");
		await page.look("turned", await canvas.boundingBox());
		const off = (await page.difference("around", "turned")).off;
		if (!(off > 0.2)) throw Error(`only ${off} % of the picture changed`);
	});

	await check("the window in both languages and sizes", async () => {
		await page.pictures("view", "#model-view", async (say) => {
			await page.press("Media", "#tabs");
			await open("crane.glb");
			if (!(await view.locator("footer").textContent()).includes(say("Add", "Tambah"))) throw Error("no button to add it");
		});
	});

	await check("no errors in its page", () => page.noErrors());
	await page.close();
}
