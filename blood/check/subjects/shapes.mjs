// The tab of shapes and emoji: drawn over the preview with one drag, added with one press, sized and turned by the
// handles, and put on a clip so that they follow it.
import { equal } from "../lib/checks.mjs";
import { FILES, clip, project, scene, TEXT, track, video } from "../lib/project.mjs";

export const seconds = 120;

const TICKS = 120;
const WALK = project("Walk", [
	scene(
		"s",
		"Main scene",
		[track("t", "Titles", "text", [clip("c3", "Title", TEXT, 0, 1000)])],
		track("m", "Video", "video", [clip("c1", "Walk", video("walk"), 0, 8000, { trimStart: 0, trimEnd: 0, sourceDuration: 8000 * TICKS })]),
		[],
		{ isMain: true },
	),
]);

export default async function (page, check) {
	const { tab } = page;
	const all = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks);
	/** The shapes and stickers, those on top first. */
	const shapes = async () => (await all()).overlay.flatMap(({ elements }) => elements.filter(({ type }) => type !== "text"));
	const names = async () => (await shapes()).map(({ name }) => name).join(", ");
	const on = async ([x, y]) => {
		const box = await tab.locator("#preview").boundingBox();
		return [box.x + x * box.width, box.y + y * box.height];
	};
	/** Presses a button for drawing and drags over the preview, in shares of it. */
	const draw = async (name, from, to, look) => {
		await page.press(name, "#bin .draws");
		await tab.locator("#drawing").waitFor();
		const [a, b] = [await on(from), await on(to)];
		await tab.mouse.move(...a);
		await tab.mouse.down();
		await tab.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 });
		await tab.mouse.move(...b, { steps: 3 });
		if (look) await page.look(look);
		await tab.mouse.up();
		await page.settle();
	};
	const near = (a, b, most, what) => {
		if (!(Math.abs(a - b) <= most)) throw Error(`${what} is ${a}, not ${b}`);
	};
	const handle = async (name) => {
		const { x, y, width, height } = await tab.locator(`#handles [data-handle="${name}"]`).boundingBox();
		return [x + width / 2, y + height / 2];
	};
	/** The text of a clip's settings that says what it goes with. */
	const goesWith = (one) => JSON.stringify(one).includes('"c1"');

	await check("a box is drawn over the picture with one drag, and is one step", async () => {
		await page.openProject(WALK);
		await tab.evaluate((file) => editor.addFiles(madeUpFiles([file])), { ...FILES[0], id: "walk", name: "walk.webm", seconds: 8, width: 1920, height: 1080 });
		await page.settle();
		await page.seek(2000);
		await page.press("Shapes", "#tabs");
		equal(await tab.locator("#bin .draws button").evaluateAll((all) => all.filter((one) => !one.querySelector("svg")).map((one) => one.textContent).join()), "", "those without a drawing");
		await page.press("Box", "#bin .draws");
		await page.look("waits");
		await page.press("Box", "#bin .draws");
		equal(await tab.locator("#drawing").count(), 0, "the cross after a second press");
		await draw("Box", [0.2, 0.3], [0.5, 0.7], "while-drawn");
		const [box, ...others] = await shapes();
		equal(others.length, 0, "other shapes");
		equal([box.name, box.startTime, box.duration].join(), ["Box", 2000 * TICKS, 3000 * TICKS].join(), "the box");
		const { width, height } = WALK.settings.canvasSize;
		near(box.params["transform.positionX"], -0.15 * width, 6, "its place across");
		near(box.params["transform.positionY"] ?? 0, 0, 6, "its place down");
		near(box.params["transform.scaleY"], 0.4 * height / Math.min(width, height), 0.01, "its height");
		if (!goesWith(box)) throw Error(`it goes with nothing: ${JSON.stringify(box)}`);
		await page.look("drawn");
		await page.key("Control+z");
		equal(await names(), "", "shapes after one undo");
		await page.press("Redo");
		equal(await names(), "Box", "shapes after redo");
	});

	await check("a circle, an arrow and an underline, and Escape or a short press draws nothing", async () => {
		await draw("Circle", [0.55, 0.2], [0.8, 0.5]);
		await draw("Arrow", [0.9, 0.9], [0.6, 0.6]);
		await draw("Underline", [0.1, 0.85], [0.4, 0.86]);
		equal((await names()).split(", ").sort().join(), "Arrow,Box,Circle,Underline", "shapes");
		const line = (await shapes()).find(({ name }) => name === "Underline");
		equal(line.params["transform.rotate"] ?? 0, 0, "the turn of a line that is nearly level");
		const arrow = (await shapes()).find(({ name }) => name === "Arrow");
		if (!(arrow.params["transform.rotate"] < -90)) throw Error(`the arrow is turned by ${arrow.params["transform.rotate"]}`);
		await page.look("four");
		await page.press("Arrow", "#bin .draws");
		await page.click(...(await on([0.5, 0.5])));
		equal(await tab.locator("#drawing").count(), 1, "the cross after a press without a drag");
		// Back where it began, or lost on the way, it draws nothing, and the next drag can come.
		const [begin, end] = [await on([0.4, 0.4]), await on([0.6, 0.6])];
		await tab.mouse.move(...begin);
		await tab.mouse.down();
		await tab.mouse.move(...end, { steps: 3 });
		await tab.mouse.move(...begin, { steps: 3 });
		await tab.mouse.up();
		await tab.mouse.down();
		await tab.mouse.move(...end, { steps: 3 });
		await tab.evaluate(() => window.dispatchEvent(new Event("blur")));
		equal(await tab.locator("#drawing svg > *").count(), 0, "the sketch after the window lost the drag");
		await tab.mouse.up();
		equal(await tab.locator("#drawing").count(), 1, "the cross after drags that draw nothing");
		await page.key("Escape");
		equal(await tab.locator("#drawing").count(), 0, "the cross after Escape");
		equal((await shapes()).length, 4, "shapes");
		// With Shift its direction is kept where the picture ends.
		await tab.keyboard.down("Shift");
		await draw("Arrow", [0.2, 0.3], [0, 0]);
		await tab.keyboard.up("Shift");
		const turned = (await shapes()).filter(({ name }) => name === "Arrow").map(({ params }) => params["transform.rotate"]);
		if (!turned.some((turn) => Math.abs(turn + 135) < 0.5)) throw Error(`the arrows are turned by ${turned}`);
		await page.key("Control+z");
		equal((await shapes()).length, 4, "shapes after an undo");
	});

	await check("an emoji is added at the playhead with one press, sized by a corner and turned", async () => {
		await page.seek(6000);
		const { length } = await shapes();
		await tab.locator('#bin .tile[data-key="emoji:🔥"]').click();
		await page.settle();
		const emoji = async () => (await shapes()).find(({ stickerId }) => stickerId === "emoji:🔥");
		equal((await shapes()).length, length + 1, "clips");
		equal((await emoji()).startTime, 6000 * TICKS, "its start");
		const was = (await emoji()).params;
		const corner = await handle("bottom-right");
		await page.drag(corner, [corner[0] + 30, corner[1] + 30]);
		const larger = (await emoji()).params["transform.scaleX"];
		if (!(larger > was["transform.scaleX"])) throw Error(`its size is ${larger}`);
		const turner = await handle("turn");
		await page.drag(turner, [turner[0] + 50, turner[1] + 30]);
		if (!(await emoji()).params["transform.rotate"]) throw Error("it is not turned");
		await page.settle();
		await page.look("emoji");
		await page.key("Control+z");
		equal((await emoji()).params["transform.rotate"] ?? 0, 0, "its turn after one undo");
		equal((await emoji()).params["transform.scaleX"], larger, "its size after one undo");
		await page.key("Control+z");
		equal((await emoji()).params["transform.scaleX"], was["transform.scaleX"], "its size after two");
		await page.key("Control+z");
		equal((await shapes()).length, length, "clips after three");
	});

	await check("any other emoji is typed, and a shape is dragged to the timeline", async () => {
		const { length } = await shapes();
		const field = tab.locator('#bin [data-key="anyEmoji"] input');
		await field.scrollIntoViewIfNeeded();
		await field.click();
		await tab.keyboard.type("cat");
		await tab.keyboard.press("Enter");
		await page.settle();
		equal((await shapes()).length, length + 1, "clips");
		const tile = tab.locator('#bin .tile[data-key="shape:star"]');
		await tile.scrollIntoViewIfNeeded();
		const star = await tile.boundingBox();
		const main = await page.clip("Walk");
		await page.drag([star.x + 20, star.y + 20], [main.x + main.width * 0.1, main.y - 14]);
		await page.settle();
		equal((await shapes()).filter(({ name }) => name === "Star").length, 1, "stars");
	});

	await check("a shape is put on a clip in its tab, and taken off again", async () => {
		const star = async () => (await shapes()).find(({ name }) => name === "Star");
		equal(goesWith(await star()), false, "goes with the clip at first");
		equal(await tab.locator('#title [aria-selected="true"]').textContent(), "Shape", "the open tab");
		const list = tab.locator('#settings [data-key="goesWith"] select');
		await list.scrollIntoViewIfNeeded();
		await list.selectOption({ label: "Walk" });
		await page.settle();
		equal(goesWith(await star()), true, "goes with the clip");
		await page.look("on-a-clip");
		await page.key("Control+z");
		equal(goesWith(await star()), false, "goes with it after undo");
	});

	await check("the tab in both languages, in a narrow and a wide window", async () => {
		await page.pictures("bin", "#bin", async (say) => {
			await page.press(say("Shapes", "Bentuk"), "#tabs");
			await page.wait(400);
		});
		await page.pictures("bin-below", "#bin", async (say) => {
			await page.press(say("Shapes", "Bentuk"), "#tabs");
			await tab.locator('#bin .tile[data-key="shape:splash"]').scrollIntoViewIfNeeded();
			await page.wait(400);
		});
		await page.pictures("settings", "#settings", async () => {
			const box = await page.clip("Box");
			await page.click(box.x + 20, box.y + 10);
			await page.wait(200);
		});
	});

	await check("an icon is looked for in a window and put at the playhead with its drawing", async () => {
		const drawing = (name) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M4 ${name.length}h16"/></svg>`;
		const words = [];
		// Nothing of a check goes out to the library.
		await tab.route("https://api.iconify.design/**", (route) => {
			const { pathname, searchParams } = new URL(route.request().url());
			const headers = { "access-control-allow-origin": "*" };
			if (pathname !== "/search") return route.fulfill({ contentType: "image/svg+xml", headers, body: drawing(pathname) });
			words.push(searchParams.get("query"));
			return route.fulfill({ json: { icons: ["lucide:rocket", "lucide:rocking-chair", "other:rocket", "lucide:<b>"] }, headers });
		});
		const had = (await shapes()).length;
		// The field of the search stays over the panel while it scrolls.
		const button = tab.locator('#bin [data-key="icons"]');
		await button.evaluate((one) => one.scrollIntoView({ block: "center" }));
		await button.click();
		const box = tab.locator("#icons");
		await box.locator("button[data-icon]").first().waitFor();
		await box.locator("input").fill("rock");
		await box.locator('button[data-icon="rocking-chair"]').waitFor();
		equal(await box.locator("button[data-icon]").count(), 2, "the icons that were found");
		equal(words.at(-1), "rock", "what was asked for");
		await page.look("icons");
		await box.locator('button[data-icon="rocket"]').click();
		await box.waitFor({ state: "detached" });
		await page.wait(300);
		const made = (await shapes()).find(({ definitionId }) => definitionId === "icon");
		equal((await shapes()).length, had + 1, "shapes");
		equal(made?.params.iconName, "lucide:rocket", "its name");
		equal(made.params.svg, drawing("/lucide/rocket.svg"), "its drawing");
		await page.key("Control+z");
		equal((await shapes()).length, had, "shapes after undo");
		await tab.unroute("https://api.iconify.design/**");
		// Without a network there are no empty squares, but a reason.
		await tab.route("https://api.iconify.design/**", (route) => route.abort());
		await button.click();
		await page.until(() => !!document.querySelector("#icons p")?.textContent, "the reason");
		equal(await box.locator("p").textContent(), "The icons can't be reached now. Try again in a minute.", "the reason");
		await page.wait(300);
		await page.look("icons-away");
		await box.locator("button", { hasText: "Close" }).click();
		await tab.unroute("https://api.iconify.design/**");
		// The browser tells of each address that did not answer: that was meant.
		page.errors = page.errors.filter((one) => !one.includes("iconify"));
	});

	await check("no errors in the page", () => page.noErrors());
}
