// 3D by hand: a model brought in, turned, moved and put in a 3D scene, 3D letters, and a building of blocks.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { RULER } from "../lib/page.mjs";
import { clip, simple, video } from "../lib/project.mjs";
import { person } from "../space/made-up.mjs";
import { MADE_GAME, madeJar, madeLitematic } from "../../server/tests/made-blocks.mjs";

export const seconds = 320;

const BASE = simple([clip("v0", "Walk", video("m1"), 0, 8000)], []);

export default async function (page, check, { steps }) {
	const { tab } = page;
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	/** The clips of one scene, or of all. */
	const clips = async (scene) => {
		const { scenes } = await read();
		return scenes.filter(({ id }) => !scene || id === scene).flatMap(({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap((track) => track.elements));
	};
	const the = async (is, what) => {
		const found = (await clips()).filter(is);
		if (found.length !== 1) throw Error(`${found.length} clips are ${what}: "${await page.tab.locator("#note").textContent()}"`);
		return found[0];
	};
	const model = () => the((one) => one.type === "image" && one.mediaId, "the model");
	const select = async ({ name }) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const inTab = (name) => page.press(name, "#title");
	const unfold = async (name) => {
		const one = tab.locator("#settings button.more", { hasText: name }).first();
		await one.scrollIntoViewIfNeeded();
		if ((await one.getAttribute("aria-expanded")) !== "true") await one.click();
		await page.wait();
	};
	const field = async (label, value) => {
		const input = tab.locator(`#settings .row:has(.name:text-is("${label}")) input:not([type="range"])`).first();
		await input.scrollIntoViewIfNeeded();
		await input.fill(String(value));
		await input.press("Enter");
		await page.wait();
	};
	const near = (got, wanted, what) => {
		if (!(Math.abs(got - wanted) < 0.02)) throw Error(`${what} is ${got}, not ${wanted}`);
	};
	/** Chooses a file in the Media tab, and puts it at the playhead when it is there. */
	const bringIn = async (name, bytes) => {
		const all = (await clips()).length;
		await page.press("Media", "#tabs");
		const tile = tab.locator("#bin .tile", { hasText: name.replace(/\.\w+$/, "") }).first();
		if (!(await tile.count())) {
			const chooser = tab.waitForEvent("filechooser");
			await page.press("Import", "#bin");
			await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
			await tile.waitFor({ timeout: 90000 });
		}
		await tile.dblclick();
		// A model is looked at first. This page has no graphics card: it says so, and the model can be added all the same.
		await page.until(() => document.querySelector('#model-view:not([hidden]) [data-does="add"]:not([disabled])'), "the button that adds it", 20000);
		await page.press("Add", "#model-view");
		for (const until = Date.now() + 60000; (await clips()).length <= all; await page.wait(200)) if (Date.now() > until) throw Error(`no clip of ${name}: "${await tab.locator("#note").textContent()}"`);
		await page.settle();
	};

	await check("a model that was brought in is turned, sized and seen from elsewhere in the tab 3D", async () => {
		await page.openProject(BASE);
		await bringIn("figure.glb", person());
		await select(await model());
		await inTab("3D");
		await field("Scale", 2);
		await field("Rotation Y", 35);
		await unfold("Camera");
		await field("Look at X", 0.5);
		const { params } = await model();
		near(params.modelScale, 2, "its size");
		near(params.rotationY, 35, "its turn");
		near(params.cameraTargetX, 0.5, "what the camera looks at");
	});

	await check("a ready-made motion is put on it, and undone", async () => {
		const box = await page.clip((await model()).name);
		await page.click(box.x + box.width / 4, RULER);
		await unfold("Ready-made motions");
		await page.press("Wave", "#settings");
		await page.wait();
		const moved = async () => Object.keys((await model()).animations ?? {}).filter((key) => key.startsWith("part."));
		if (!(await moved()).length) throw Error(`no part of it moves: "${await tab.locator("#note").textContent()}"`);
		await page.key("Control+z");
		equal((await moved()).length, 0, "parts that move after undo");
	});

	await check("it goes into a 3D scene with light, and more goes into that scene while it is open", async () => {
		await page.press("Put in a 3D scene", "#settings");
		const stage = await the((one) => one.type === "compound", "the 3D scene");
		await select(stage);
		await page.press("Three-point", "#settings");
		await page.wait(300);
		const lights = (await clips(stage.sceneId)).filter(({ params }) => params?.lightKind).length;
		if (lights < 2) throw Error(`${lights} lights in it`);
		const before = (await clips(stage.sceneId)).length;
		const box = await page.clip(stage.name);
		await tab.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
		await page.until(() => editor.report().path === 2, "the scene to open");
		await bringIn("figure.glb", person());
		await page.press("Text", "#tabs");
		await page.press("Add text", "#bin");
		await page.wait();
		equal((await clips(stage.sceneId)).length, before + 2, "clips in the open scene");
	});

	await check("a title gets letters in 3D with a depth, and is flat again", async () => {
		await page.openProject(BASE);
		await page.press("Text", "#tabs");
		await page.press("Add text", "#bin");
		await page.wait();
		const title = () => the((one) => one.type === "text", "the title");
		await select(await title());
		const solid = tab.locator('#settings [data-key="solid"]').first();
		const push = async () => {
			await solid.scrollIntoViewIfNeeded();
			await ((await solid.evaluate((one) => one.tagName)) === "BUTTON" ? solid : solid.locator("button").first()).click();
			await page.wait();
		};
		await push();
		await inTab("3D");
		await field("Depth", 80);
		const { params } = await title();
		equal(params["text3d.enabled"], true, "letters in 3D");
		near(params["text3d.depth"], 80, "their depth");
		await inTab("Text");
		await push();
		equal((await title()).params["text3d.enabled"] ?? false, false, "letters in 3D after that");
	});

	await check("a building of blocks becomes a model on the timeline", async () => {
		if (!steps) throw Error("CORE_WASM is not set");
		// Made up too: the game whose pictures the blocks take.
		const jar = path.join(os.tmpdir(), "blood-check-blocks.jar");
		fs.writeFileSync(jar, madeJar(MADE_GAME));
		process.env.BLOOD_MINECRAFT = jar;
		const id = `solids-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(simple([], [])));
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		const wall = (x, y, z) => (y === 0 || x === 0 || x === 4 || z === 0 || z === 4 ? "minecraft:brick" : null);
		await bringIn("hut.litematic", madeLitematic({ hut: { size: [5, 3, 5], block: wall } }));
		const { name } = await model();
		if (!name.startsWith("hut")) throw Error(`its name is ${name}`);
	});
}
