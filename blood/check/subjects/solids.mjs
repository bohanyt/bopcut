// 3D by hand: a model brought in, turned, moved and put in a 3D scene, 3D letters, and a building of blocks.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { RULER } from "../lib/page.mjs";
import { clip, simple, video } from "../lib/project.mjs";
import { person } from "../space/made-up.mjs";
import { camera, ground, scene } from "../space/scenes.mjs";
import { MADE_GAME, madeJar, madeLitematic } from "../../server/tests/made-blocks.mjs";

export const seconds = 380;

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

	await check("any part that its file names is hidden, moved and sized, with keyframes", async () => {
		await unfold("Parts");
		const list = tab.locator('#settings [data-key="part"] select');
		const names = await list.locator("option:not([hidden])").evaluateAll((all) => all.map(({ value }) => value));
		const part = names.at(-1);
		await list.selectOption(part);
		await page.wait();
		const params = async () => (await model()).params;
		const shown = `part.${part}.visible`;
		const seen = tab.locator(`#settings [data-key="${shown}"]`);
		await seen.locator("button.switch").click();
		await page.wait();
		equal((await params())[shown], false, `${shown} after a press`);
		await page.key("Control+z");
		equal((await params())[shown] ?? true, true, `${shown} after undo`);
		await field("Up", 0.5);
		near((await params())[`part.${part}.positionY`], 0.5, "how far up it is");
		await field("Size", 150);
		near((await params())[`part.${part}.scale`], 1.5, "its size");
		await seen.locator("button.mark").click();
		await page.wait();
		const keys = async () => ((await model()).animations?.[shown]?.keys ?? []).map(({ value }) => value).join();
		equal(await keys(), "true", "its keyframes");
		await seen.locator("button.switch").click();
		await page.wait();
		equal(await keys(), "false", "its keyframes after a press at the same place");
		for (let i = 0; i < 4; i++) await page.key("Control+z");
		equal(Object.keys(await params()).filter((key) => key.startsWith(`part.${part}.`)).length, 0, "settings of the part after four undos");
		return `${part}, one of ${names.length}`;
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

	const grabs = () => tab.evaluate(() => [...document.querySelectorAll("#scene-hands [data-grab]")].map(({ dataset }) => dataset.grab));
	const arrows = async () => (await grabs()).filter((grab) => grab.startsWith("arrow:")).length;
	const inBar = (key) => tab.locator(`.scene-bar [data-key="${key}"]`).click();
	const boxOf = (id) => tab.locator(id).evaluate((one) => one.getBoundingClientRect().toJSON());

	for (const style of ["plain", "bopcut"])
		await check(`the free view keeps the arrows and says little, in the style ${style}`, async () => {
			await page.setStyle(style, "en");
			// It stays selected in the second one.
			if (style === "plain") await select((await clips()).find(({ name }) => name.startsWith("figure")));
			for (let i = 0; i < 50 && !(await arrows()); i++) await page.wait(200);
			const before = await arrows();
			if (!before) throw Error(`no arrows: ${await grabs()}`);
			await inBar("free");
			await page.wait(500);
			equal(await arrows(), before, "arrows in the free view");
			equal(await tab.locator('.scene-bar [data-key="move"]').getAttribute("aria-pressed"), "true", "the tool");
			const lines = await tab.locator("#scene-hands .told").evaluate((one) => one.getClientRects()[0].height / Number.parseFloat(getComputedStyle(one).lineHeight));
			if (lines > 2.6) throw Error(`the note has ${lines.toFixed(1)} lines`);
			await page.look(`free-view-${style}`);
			// Also with the longer words.
			for (const lang of ["id", "en"]) {
				await page.setStyle(style, lang);
				const out = await tab.evaluate(() => {
					const { left, right } = document.querySelector(".scene-bar").getBoundingClientRect();
					return [...document.querySelectorAll(".scene-bar button")].filter((one) => one.checkVisibility() && (one.getBoundingClientRect().right > right + 1 || one.getBoundingClientRect().left < left - 1)).map((one) => one.ariaLabel);
				});
				equal(out.join(), "", `buttons that go out of the bar, ${lang}`);
			}
			await inBar("frame");
			await page.wait(300);
			equal(await arrows(), before, "arrows after the look at the clip");
			await inBar("free");
			await page.wait(300);
			equal(await tab.locator("#scene-hands .told").isVisible(), false, "the note after the free view");
			equal(await arrows(), before, "arrows after the free view");
		});

	await check("1, 2 and 3 take the handles, F and Shift+F look around, and Escape leaves the free view before the scene", async () => {
		const tool = () => tab.evaluate(() => [...document.querySelectorAll('.scene-bar .tools [aria-pressed="true"]')].map(({ dataset }) => dataset.key).join());
		const free = () => tab.locator("#scene-hands .told").isVisible();
		const taken = [];
		for (const key of ["2", "3", "1"]) {
			await page.key(key);
			taken.push(await tool());
		}
		equal(taken.join(), "turn,scale,move", "the handles after 2, 3 and 1");
		equal(await tab.locator('.scene-bar [data-key="turn"]').getAttribute("data-tip"), "Turn  2", "the tip of a button");
		await page.key("f");
		await page.wait(300);
		equal(await free(), true, "the free view after F");
		await page.key("Shift+F");
		await page.wait(300);
		equal(await free(), false, "the free view after Shift+F");
		await page.key("Shift+F");
		await page.wait(300);
		const states = [];
		for (let i = 0; i < 3; i++) {
			await page.key("Escape");
			await page.wait(300);
			const { selected, path } = await page.report();
			states.push(`${selected} selected, ${(await free()) ? "free" : "camera"}, ${path} deep`);
		}
		equal(states.join("; "), "0 selected, free, 2 deep; 0 selected, camera, 2 deep; 1 selected, camera, 1 deep", "after each Escape");
		// Out here they are no keys.
		await page.key("3");
		const box = await page.clip((await the((one) => one.type === "compound", "the 3D scene")).name);
		await tab.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
		await page.until(() => editor.report().path === 2, "the scene to open");
		// The scene opens at its top, and the track of the model is the last one.
		const camera = await page.clip("Camera");
		await tab.mouse.move(camera.x + camera.width / 2, camera.y + camera.height / 2);
		await tab.mouse.wheel(0, 1000);
		const figure = (await clips()).find(({ name }) => name.startsWith("figure"));
		await page.until((name) => [...document.querySelectorAll("#access button")].some(({ ariaLabel }) => ariaLabel.startsWith(`${name}, `)), "the track of the model", 20000, figure.name);
		await select(figure);
		await page.wait(300);
		equal(await tool(), "move", "the handles after a 3 outside");
	});

	await check("beside the picture the camera is seen in the free view, and taken", async () => {
		await inBar("free");
		await page.wait(300);
		const [picture, room, bar] = [await boxOf("#preview"), await boxOf("#scene-hands"), await boxOf(".scene-bar")];
		if (!(room.left < picture.left - 40)) throw Error(`no room beside the picture: ${JSON.stringify([picture, room])}`);
		if (room.bottom > bar.top + 1) throw Error("it lies over its own bar");
		const cameras = (await clips()).filter(({ type, id }) => type === "graphic" && id.endsWith("-camera")).map(({ id }) => `icon:${id}`);
		const sign = () =>
			tab.evaluate((cameras) => {
				const one = [...document.querySelectorAll("#scene-hands .mark[data-grab]")].find(({ dataset }) => cameras.includes(dataset.grab));
				const box = one?.querySelector(".take").getBoundingClientRect();
				return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2, id: one.dataset.grab.slice(5) } : null;
			}, cameras);
		// Around and back, until the camera is seen from the side.
		await page.drag([picture.x + 12, picture.y + picture.height * 0.6], [picture.x + picture.width * 0.5, picture.y + picture.height * 0.7]);
		await tab.mouse.move(picture.x + picture.width / 2, picture.y + picture.height / 2);
		for (let i = 0; i < 8; i++) {
			await tab.mouse.wheel(0, 100);
			await page.wait(80);
		}
		let at = await sign();
		if (!at) throw Error(`no sign of ${cameras}: ${await grabs()}`);
		// The view is moved until the sign stands left of the picture.
		const [x, y] = [(room.left + picture.left) / 2, picture.y + picture.height / 2];
		for (let i = 0; i < 12 && Math.hypot(at.x - x, at.y - y) > 8; i++) {
			const by = [x - at.x, y - at.y].map((way) => Math.max(-120, Math.min(120, way)));
			const from = [picture.right - 130, picture.bottom - 12];
			await tab.keyboard.down("Shift");
			await page.drag(from, [from[0] + by[0], from[1] + by[1]]);
			await tab.keyboard.up("Shift");
			await page.wait(150);
			at = (await sign()) ?? at;
		}
		await page.look("free-view-camera");
		if (!(at.x < picture.left - 10)) throw Error(`the sign is at ${at.x}, the picture begins at ${picture.left}`);
		await page.click(at.x, at.y);
		await page.wait(400);
		if (!(await grabs()).includes(`aim:${at.id}`)) throw Error(`the camera is not selected: ${await grabs()}`);
		await inBar("free");
		await page.setStyle("plain", "en");
	});

	await check("the camera gets a keyframe of all of where it stands by one press, and one view more leaves the others", async () => {
		const camera = () => the((one) => one.type === "graphic" && one.id.endsWith("-camera"), "the camera");
		const value = (key) => tab.locator(`#settings .row:has(.name:text-is("${key}")) input:not([type="range"])`).first().inputValue().then(Number);
		await select(await camera());
		await inTab("3D");
		await page.go(0);
		await page.wait(200);
		const first = await value("Camera elevation");
		await inBar("key");
		await page.wait(300);
		const keyed = Object.keys((await camera()).animations ?? {});
		equal(keyed.filter((path) => /^(transform\.position[XYZ]|params\.camera(Orbit|Elevation|Roll|Distance))$/.test(path)).length, 7, "settings with a keyframe");
		await page.go(2);
		await page.wait(200);
		await page.key("Shift+F");
		await page.wait(400);
		const picture = await boxOf("#preview");
		await page.drag([picture.x + picture.width * 0.5, picture.y + picture.height * 0.5], [picture.x + picture.width * 0.5 + 60, picture.y + picture.height * 0.5 + 70]);
		await page.key("4");
		await page.wait(500);
		equal(await tab.locator("#scene-hands .told").isVisible(), false, "the free view after the keyframe");
		const second = await value("Camera elevation");
		if (Math.abs(second - first) < 3) throw Error(`it stands as before: ${first} and ${second}`);
		await page.go(0);
		await page.wait(200);
		near(await value("Camera elevation"), first, "how high it stands at the first keyframe");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(Object.keys((await camera()).animations ?? {}).length, 0, "settings with keyframes after two undos");
	});

	await check("a camera and a lamp show no settings that do nothing to them", async () => {
		const shown = () => tab.evaluate(() => [...document.querySelectorAll("#settings .name")].filter((one) => one.checkVisibility()).map((one) => one.textContent));
		for (const [what, one] of [["camera", await the(({ type, id }) => type === "graphic" && id.endsWith("-camera"), "the camera")], ["lamp", (await clips()).find(({ params }) => params?.lightKind === "directional" || params?.lightKind === "spot")]]) {
			await select(one);
			const tabs = await tab.evaluate(() => [...document.querySelectorAll("#title [role=tab]")].map((one) => one.textContent.trim()));
			if (tabs.some((name) => /Effects|Mask/.test(name))) throw Error(`the ${what} has the tabs ${tabs}`);
			for (const name of tabs) {
				await inTab(name);
				const names = await shown();
				const useless = names.filter((name) => ["Scale", "Rotate", "Blend mode", "Mask", ...(what === "camera" ? ["Opacity"] : [])].includes(name));
				if (useless.length) throw Error(`the ${what} has ${useless} under ${name}`);
			}
		}
	});

	await check("what is put into an open 3D scene begins at the playhead, and is typed further away than its slider goes", async () => {
		const before = (await clips()).map(({ id }) => id);
		await page.go(1);
		await bringIn("figure.glb", person());
		const added = (await clips()).filter(({ id }) => !before.includes(id));
		equal(added.map(({ startTime }) => startTime).join(), "120000", "where it begins");
		await inTab("Transform");
		await field("Position Z", -6000);
		near((await clips()).find(({ id }) => id === added[0].id).params["transform.positionZ"], -6000, "how far back it stands");
		await page.key("Control+z");
		await page.key("Control+z");
		equal((await clips()).length, before.length, "clips after two undos");
	});

	await check("on a phone that lies on its side no button of the free view covers what is said there", async () => {
		const phone = await page.another({ hand: [844, 390], project: JSON.parse(scene([ground({ y: 110 }), camera({})], { size: [360, 640] })) });
		try {
			for (const lang of ["en", "id"]) {
				await phone.setStyle("capcut", lang);
				await phone.tab.locator('.scene-bar [data-key="free"]').tap();
				await phone.wait(400);
				await phone.look(`scene-bar-side-${lang}`);
				const over = await phone.tab.evaluate(() => {
					const box = (one) => one.getBoundingClientRect();
					const meet = (one, other) => one.left < other.right - 1 && other.left < one.right - 1 && one.top < other.bottom - 1 && other.top < one.bottom - 1;
					const said = ["#scene-hands .told", ".scene-bar .how"].map((one) => document.querySelector(one)).filter((one) => one.checkVisibility({ visibilityProperty: true }));
					const buttons = [...document.querySelectorAll(".scene-bar button")].filter((one) => one.checkVisibility());
					return { buttons: buttons.length, covered: buttons.filter((one) => said.some((text) => meet(box(one), box(text)))).map((one) => one.ariaLabel) };
				});
				equal(over.buttons, 7, "buttons of the free view");
				equal(over.covered.join(), "", `buttons over what is said, ${lang}`);
				await phone.tab.locator('.scene-bar [data-key="free"]').tap();
				await phone.wait(300);
			}
		} finally {
			await phone.close();
		}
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
