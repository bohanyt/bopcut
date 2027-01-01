// Looks and place beside the preview: mirror, effects, masks, motion blur, LUT, logo removal, stabilize.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

export const seconds = 300;

const CUBE_OK = `LUT_3D_SIZE 2
0 0 0
1 0 0
0 1 0
1 1 0
0 0 1
1 0 1
0 1 1
1 1 1
`;

export default async function (page, check) {
	const { tab } = page;
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const one = async (id) => {
		const { overlay, main, audio } = (await read()).scenes[0].tracks;
		return [...overlay, main, ...audio].flatMap((row) => row.elements).find((clip) => clip.id === id);
	};
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const fresh = async (ms = 1500) => {
		await page.openProject(SAMPLE);
		await page.settle();
		await page.seek(ms);
	};
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const transformTab = async () => {
		await tab.locator('#title button[data-key="place"]').click();
		await page.wait(200);
	};
	const effectsTab = async () => {
		await page.press("Effects", "#tabs");
		await page.wait(200);
	};
	const effectsSettings = async () => {
		await tab.locator('#title button[data-key="looks"]').click();
		await page.wait(200);
	};
	const animationSettings = async () => {
		await page.press("Animation", "#title");
		await page.wait(200);
	};
	const share = async ([x, y]) => {
		const box = await tab.locator("#preview").boundingBox();
		return [box.x + x * box.width, box.y + y * box.height];
	};
	const drag = async (from, to) => {
		if (!Array.isArray(from) || !Array.isArray(to)) throw Error(`drag needs two points, got ${from} and ${to}`);
		await tab.mouse.move(...from);
		await tab.mouse.down();
		await tab.mouse.move(to[0], to[1], { steps: 5 });
		await tab.mouse.up();
		await page.wait(150);
	};
	const switchOf = (key) => tab.locator(`#settings [data-key="${key}"]`).first();
	const part = (key) => tab.locator(`#settings [data-key^="${key}"]`).first();
	const near = (a, b, most, what) => {
		if (!(Math.abs(a - b) <= most)) throw Error(`${what} is ${a}, not ${b}`);
	};
	const scaleX = async (id) => (await one(id)).params["transform.scaleX"] ?? 1;
	const scaleY = async (id) => (await one(id)).params["transform.scaleY"] ?? 1;

	const dropPng = async (x, y, name, color) => {
		await tab.evaluate(
			async ([x, y, name, color]) => {
				const canvas = new OffscreenCanvas(320, 180);
				const ink = canvas.getContext("2d");
				ink.fillStyle = color;
				ink.fillRect(0, 0, 320, 180);
				const blob = await canvas.convertToBlob({ type: "image/png" });
				const file = new File([blob], name, { type: "image/png" });
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(file);
				const surface = document.getElementById("surface");
				const where = { clientX: x, clientY: y, bubbles: true, cancelable: true };
				for (const kind of ["dragover", "drop"])
					surface.dispatchEvent(new DragEvent(kind, { ...where, dataTransfer }));
			},
			[x, y, name, color],
		);
		await page.settle();
	};

	const addCubeText = async (name, text) =>
		tab.evaluate(
			async ([name, text]) => {
				const { openFile } = await import("./open-file.js");
				const file = new File([text], name, { type: "application/octet-stream" });
				const opened = await openFile(file);
				editor.addFiles([opened]);
				return opened.id;
			},
			[name, text],
		);

	const refuseCube = async (text) =>
		tab.evaluate(async (text) => {
			const { openFile } = await import("./open-file.js");
			const file = new File([text], "broken.cube", { type: "application/octet-stream" });
			try {
				await openFile(file);
				return "";
			} catch (error) {
				return error.message;
			}
		}, text);

	await check("left-right and up-down mirrors on a video, and twice is as before", async () => {
		await fresh(800);
		await select("Opening");
		await transformTab();
		const id = "c1";
		const beforeX = await scaleX(id);
		const beforeY = await scaleY(id);
		await switchOf("mirror").click();
		await page.wait();
		if (!((await scaleX(id)) < 0)) throw Error(`scaleX is ${await scaleX(id)} (${await note()})`);
		await switchOf("mirror").click();
		await page.wait();
		near(await scaleX(id), beforeX, 0.01, "scaleX after mirror twice");
		await switchOf("flip").click();
		await page.wait();
		if (!((await scaleY(id)) < 0)) throw Error(`scaleY is ${await scaleY(id)}`);
		await switchOf("flip").click();
		await page.wait();
		near(await scaleY(id), beforeY, 0.01, "scaleY after flip twice");
		await page.key("Control+z");
	});

	await check("the same mirrors on a picture", async () => {
		await fresh(800);
		await dropPng(900, FILM, "photo.png", "#7040b0");
		await page.until(() => editor.report().clips === 11, "the picture clip", 15000);
		await select("photo.png");
		await transformTab();
		const id = (await read()).scenes[0].tracks.main.elements.find((c) => c.name === "photo.png").id;
		const wasX = await scaleX(id);
		await switchOf("mirror").click();
		await page.wait();
		if (!((await scaleX(id)) < 0)) throw Error(`picture scaleX is ${await scaleX(id)}`);
		await switchOf("mirror").click();
		await page.wait();
		near(await scaleX(id), wasX, 0.01, "picture scaleX twice");
		await switchOf("flip").click();
		await page.wait();
		if (!((await scaleY(id)) < 0)) throw Error(`picture scaleY is ${await scaleY(id)}`);
		await switchOf("flip").click();
		await page.wait();
	});

	await check("outline is put on, one number changed, and taken off", async () => {
		await fresh(12000);
		await select("Reaction");
		await effectsSettings();
		await effectsTab();
		equal(await tab.locator('#bin .tile[data-key="effect:outline"]').count(), 0, "outline in the bin");
		await effectsSettings();
		for (let i = 0; i < 3 && !(await one("c4")).effects?.some((e) => e.type === "outline"); i++) {
			await part("is:outline").click().catch(() => {});
			await tab.evaluate(() => document.querySelector('#settings [data-key="has:outline"]')?.click());
			await page.wait(300);
		}
		if (!(await one("c4")).effects?.some((e) => e.type === "outline")) throw Error(`no outline (${await note()})`);
		const own = (await one("c4")).effects.find((e) => e.type === "outline");
		const was = own.params.width;
		await part("is:outline").click();
		const probe = await tab.evaluate((id) => {
			const keys = [...document.querySelectorAll("#settings [data-key]")].map((e) => e.dataset.key);
			return { id, keys: keys.filter((k) => /outline|width/i.test(k)) };
		}, own.id);
		const widthKey = probe.keys.find((k) => /^effects\.[^:]+:outline\.width$/.test(k));
		if (!widthKey) throw Error(`outline width row missing: ${JSON.stringify(probe)} (${await note()})`);
		await page.wait(200);
		await tab.evaluate((key) => {
			const row = document.querySelector(`#settings [data-key="${key}"]`);
			if (!row) throw new Error(`no row ${key}`);
			row.scrollIntoView({ block: "center" });
			const input = row.querySelector('input[type="text"]');
			if (!input) throw new Error(`no width field for ${key}`);
			input.focus();
			input.value = "40";
			input.dispatchEvent(new Event("input", { bubbles: true }));
			input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
		}, widthKey);
		await page.wait();
		const after = (await one("c4")).effects.find((e) => e.type === "outline").params.width;
		if (!(after > was + 5)) throw Error(`width is ${after}, was ${was}`);
		await tab.evaluate(() => document.querySelector('#settings [data-key="has:outline"]')?.click());
		await page.wait();
		equal((await one("c4")).effects?.some((e) => e.type === "outline") ?? false, false, "outline off");
		await page.key("Control+z");
	});

	await check("camera shake is put on, one number changed, and taken off", async () => {
		await fresh(12000);
		await select("Reaction");
		await animationSettings();
		await tab.locator('#settings select[aria-label="Camera shake"]').selectOption("hit");
		await page.wait();
		const shake = JSON.stringify((await one("c4")).animations?.["shake.intensity"] ?? {});
		if (!shake.includes("time")) throw Error(`no shake (${await note()})`);
		const before = JSON.stringify((await one("c4")).animations?.["shake.intensity"]);
		const far = tab.locator('#settings input[aria-label="Shake strength"]').first();
		await far.scrollIntoViewIfNeeded();
		const slider = await far.boundingBox();
		await tab.mouse.move(slider.x + slider.width * 0.15, slider.y + slider.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(slider.x + slider.width * 0.85, slider.y + slider.height / 2, { steps: 5 });
		await tab.mouse.up();
		await page.wait();
		const after = JSON.stringify((await one("c4")).animations?.["shake.intensity"]);
		if (before === after) throw Error("shake strength did not change");
		await tab.locator('#settings select[aria-label="Camera shake"]').selectOption("off");
		await page.wait();
		equal((await one("c4")).params["shake.kind"] ?? "", "", "shake off");
		await page.key("Control+z");
	});

	await check("a circle, heart, star and word masks are moved, softened, and turned", async () => {
		await fresh(12000);
		await select("Reaction");
		await effectsSettings();
		const pickMask = async (label) => {
			await tab.locator('#settings select[aria-label="Mask"]').selectOption({ label });
			await page.wait(250);
		};
		const mask = async () => (await one("c4")).masks?.[0];
		const boxDrag = async () => {
			await tab.locator("#over polygon.box").waitFor({ timeout: 8000 });
			const rect = await tab.locator("#over polygon.box").boundingBox();
			if (!rect) throw Error("no mask box");
			const mid = [rect.x + rect.width / 2, rect.y + rect.height / 2];
			await drag(mid, [mid[0] + 35, mid[1] + 20]);
		};
		await pickMask("Heart");
		equal((await mask()).type, "heart", "heart");
		const beforeX = (await mask()).params.centerX;
		await boxDrag();
		if ((await mask()).params.centerX === beforeX) throw Error("mask did not move");
		const feather = tab.locator('#settings input[aria-label="Feather"]').first();
		await feather.scrollIntoViewIfNeeded();
		const slider = await feather.boundingBox();
		await tab.mouse.move(slider.x + slider.width * 0.2, slider.y + slider.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(slider.x + slider.width * 0.85, slider.y + slider.height / 2, { steps: 4 });
		await tab.mouse.up();
		await page.wait();
		if (!((await mask()).params.feather > 15)) throw Error(`feather ${(await mask()).params.feather}`);
		const turn = tab.locator('#settings input[aria-label="Rotation"]').first();
		await turn.scrollIntoViewIfNeeded();
		const dial = await turn.boundingBox();
		await tab.mouse.move(dial.x + dial.width * 0.15, dial.y + dial.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(dial.x + dial.width * 0.9, dial.y + dial.height / 2, { steps: 5 });
		await tab.mouse.up();
		await page.wait();
		if (!((await mask()).params.rotation > 25)) throw Error(`rotation ${(await mask()).params.rotation}`);
		await tab.locator('#settings [data-key^="unmask:"]').click();
		await page.wait();
		await pickMask("Star");
		equal((await mask()).type, "star", "star");
		await tab.locator('#settings [data-key^="unmask:"]').click();
		await pickMask("Ellipse");
		equal((await mask()).type, "ellipse", "circle");
		await tab.locator('#settings [data-key^="unmask:"]').click();
		await pickMask("Text");
		await tab.locator('#settings [data-key^="masks."][data-key$=".content"] input, #settings [data-key^="masks."][data-key$=".content"] textarea').first().fill("MASK");
		await page.click(600, FILM);
		equal((await mask()).params.content, "MASK", "mask words");
		await page.key("Control+z");
	});

	await check("a mask of a shape of one's own is drawn on the picture, and its corners are changed there", async () => {
		await fresh(12000);
		await select("Reaction");
		await effectsSettings();
		await page.press("Draw a mask…", "#settings");
		const layer = tab.locator("#corners.draws");
		await layer.waitFor({ timeout: 8000 });
		await tab.locator("#corners .ground").scrollIntoViewIfNeeded();
		const box = await tab.locator("#preview").boundingBox();
		const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
		const press = async (x, y) => {
			await tab.mouse.move(...at(x, y), { steps: 3 });
			await tab.mouse.down();
			await tab.mouse.up();
		};
		await press(0.35, 0.35);
		await press(0.65, 0.35);
		await drag(at(0.65, 0.65), at(0.55, 0.7));
		await press(0.35, 0.65);
		equal(await tab.locator("#corners .handle:not(.arm)").count(), 4, "corners while it is drawn");
		await press(0.35, 0.35);
		await tab.locator("#corners:not(.draws)").waitFor({ timeout: 8000 });
		await page.wait(300);
		const mask = async () => (await one("c4")).masks?.at(-1);
		const points = async () => {
			const { path } = (await mask()).params;
			return typeof path === "string" ? JSON.parse(path) : path;
		};
		equal((await mask()).type, "freeform", "a shape of one's own");
		equal((await points()).length, 4, "corners");
		await page.look("drawn-mask");
		const dots = tab.locator("#corners .handle:not(.arm)");
		const middle = async (i) => {
			const spot = await dots.nth(i).boundingBox();
			return [spot.x + spot.width / 2, spot.y + spot.height / 2];
		};
		const [first, second] = [await middle(0), await middle(1)];
		await drag(first, [first[0] - 20, first[1] - 15]);
		const moved = await middle(0);
		if (Math.hypot(moved[0] - first[0] + 20, moved[1] - first[1] + 15) > 3) throw Error(`the corner went from ${first} to ${moved}`);
		await tab.mouse.click((moved[0] + second[0]) / 2, (moved[1] + second[1]) / 2);
		await page.wait(300);
		equal((await points()).length, 5, "one corner more");
		await tab.mouse.dblclick(...(await middle(1)));
		await page.wait(300);
		equal((await points()).length, 4, "and less");
		await page.key("Control+z");
		equal((await points()).length, 5, "after undo");
		for (let i = 0; i < 3; i++) await page.key("Control+z");
		equal(((await one("c4")).masks ?? []).length, 0, "masks after undo");
		equal(await tab.locator("#corners").count(), 0, "corners over the picture");
	});

	await check("motion blur is switched on and off, and its shutter changed", async () => {
		await fresh(12000);
		await select("Reaction");
		await animationSettings();
		await page.press("Follow, motion blur", "#settings");
		await switchOf("blur").click();
		await page.wait();
		equal((await one("c4")).params.motionBlur, true, "motion blur on");
		const shutter = tab.locator('#settings input[aria-label="Shutter angle (whole project)"]').first();
		const knob = await shutter.boundingBox();
		await tab.mouse.move(knob.x + knob.width * 0.2, knob.y + knob.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(knob.x + knob.width * 0.75, knob.y + knob.height / 2, { steps: 6 });
		await tab.mouse.up();
		await page.wait();
		const angle = Number(await shutter.inputValue());
		if (!(angle > 200)) throw Error(`shutter ${angle}`);
		await switchOf("blur").click();
		await page.wait();
		equal((await one("c4")).params.motionBlur ?? false, false, "motion blur off");
		await page.key("Control+z");
	});

	await check("a 2×2×2 cube file becomes a color look, and a broken cube is refused", async () => {
		await fresh(12000);
		const media = await addCubeText("grade.cube", CUBE_OK);
		await select("Reaction");
		await effectsTab();
		await tab.locator(`#bin .tile[data-key="lut:${media}"] .add`).click();
		await page.wait();
		const lut = (await one("c4")).effects?.find((e) => e.type === "lut");
		if (lut?.params?.mediaId !== media) throw Error(`lut missing on clip`);
		await effectsSettings();
		await part("is:lut").click();
		const strength = tab.locator('#settings input[aria-label="Strength"]').first();
		await strength.waitFor({ timeout: 8000 });
		await strength.click();
		await tab.keyboard.type("55");
		await tab.keyboard.press("Enter");
		await page.wait();
		const now = (await one("c4")).effects.find((e) => e.type === "lut").params.strength;
		if (!(now >= 45 && now <= 60)) throw Error(`strength ${now}`);
		await tab.locator('#settings select[aria-label="LUT"]').selectOption("none");
		await page.wait();
		const why = await refuseCube("not colors");
		if (!/table of colors/i.test(why)) throw Error(`refusal was "${why}"`);
		await page.key("Control+z");
	});

	await check("a logo box is drawn on the preview and taken away again", async () => {
		await fresh(800);
		await select("Opening");
		await effectsSettings();
		await tab.evaluate(() => document.querySelector('#settings [data-key="erase"]')?.click());
		await page.wait();
		if (!(await one("c1")).effects?.some((e) => e.type === "erase")) throw Error("no erase");
		const boxes = async () => (await one("c1")).effects.filter((e) => e.type === "erase").map(({ params }) => [params.x, params.y, params.width, params.height]);
		const middle = async (locator) => {
			await locator.waitFor({ timeout: 8000 });
			const { x, y, width, height } = await locator.boundingBox();
			return [x + width / 2, y + height / 2];
		};
		const by = ([x, y], right, down) => [x + right, y + down];
		const box = tab.locator("#over polygon.box");
		const other = tab.locator("#over polygon.other");
		const at = await middle(box);
		await drag(at, by(at, 60, 25));
		const [moved] = await boxes();
		if (!(moved[0] > 0.52 && moved[1] > 0.52)) throw Error(`the box is at ${moved}`);
		near(moved[2], 0.2, 0.001, "its width after a drag");
		await page.look("erase-moved");
		await page.key("Control+z");
		near((await boxes())[0][0], 0.5, 0.001, "its middle after one undo");
		await page.key("Control+Shift+z");
		// A corner makes it larger.
		const { x, y, width, height } = await box.boundingBox();
		await drag([x + width, y + height], [x + width + 30, y + height + 15]);
		const [large] = await boxes();
		if (!(large[2] > 0.22 && large[3] > 0.22)) throw Error(`the box is ${large}`);
		// The one that comes next has the handles, and the first is still within reach.
		await tab.evaluate(() => document.querySelector('#settings [data-key="erase"]').click());
		await page.wait(300);
		equal((await boxes()).length, 2, "boxes");
		const second = await middle(box);
		await drag(second, by(second, -90, -40));
		const both = await boxes();
		equal(String(both[0]), String(large), "the first box, while the second is dragged");
		if (!(both[1][0] < 0.45)) throw Error(`the second box is at ${both[1]}`);
		await page.look("erase-two");
		const first = await middle(other);
		await drag(first, by(first, 20, 10));
		const last = await boxes();
		if (!(last[0][0] > large[0] + 0.01)) throw Error(`the first box is at ${last[0]}, and was at ${large}`);
		equal(String(last[1]), String(both[1]), "the second box, while the first is dragged");
		for (let left = 1; left >= 0; left--) {
			await tab.evaluate(() => document.querySelector('#settings [data-key^="drop:"]')?.click());
			await page.wait(250);
			equal((await one("c1")).effects?.filter((e) => e.type === "erase").length ?? 0, left, "boxes left");
		}
		equal(await box.isVisible(), false, "a box over the preview");
		await page.key("Control+z");
	});

	await check("stabilize is offered for a video and not for a picture", async () => {
		await fresh(800);
		await select("Opening");
		await transformTab();
		equal(await tab.locator('#settings [data-key="steady"]').count(), 1, "stabilize on video");
		await dropPng(920, FILM, "still.png", "#303090");
		await page.until(() => editor.report().clips === 11, "picture on timeline", 15000);
		await select("still.png");
		await transformTab();
		equal(await tab.locator('#settings [data-key="steady"]').count(), 0, "stabilize hidden on picture");
	});

	await check("the effects bin in English and Indonesian", async () => {
		await fresh(12000);
		await page.pictures("looks-bin", "#bin", async (say) => {
			await page.press(say("Effects", "Efek"), "#tabs");
			await tab.locator('#bin .tile[data-key="effect:blur"]').scrollIntoViewIfNeeded();
			await page.wait(300);
		});
	});
}
