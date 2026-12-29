import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";

export const seconds = 170;

/** Phones upright: the size of the screen, what its browser speaks, and a name for the pictures. */
const PHONES = [
	{ size: [390, 844], lang: "en-US", as: "390" },
	{ size: [360, 740], lang: "id-ID", as: "360" },
];
/** A notch above and a bar for going home below. */
const EDGES = { top: 47, topMax: 47, bottom: 34, bottomMax: 34, left: 0, leftMax: 0, right: 0, rightMax: 0 };
/** Points: a finger hits what is so large, or nearly. */
const LEAST = 40;
const key = (row, name) => `#${row} [data-key="${name}"]`;

/** Runs in the page: two seconds of a picture that moves, as the bytes of a file. */
async function film() {
	const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	const ink = canvas.getContext("2d");
	let n = 0;
	const paint = () => {
		ink.fillStyle = `hsl(${(n += 7)} 60% 45%)`;
		ink.fillRect(0, 0, 320, 180);
	};
	paint();
	const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm;codecs=vp8" });
	const parts = [];
	recorder.ondataavailable = ({ data }) => parts.push(data);
	const stopped = new Promise((done) => (recorder.onstop = done));
	recorder.start();
	const timer = setInterval(paint, 30);
	await new Promise((done) => setTimeout(done, 2300));
	recorder.stop();
	clearInterval(timer);
	await stopped;
	return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
}

/** Runs in the page: the box of each of these that can be seen, `[left, top, right, bottom]`. */
const boxes = (names) =>
	Object.fromEntries(
		names.map((name) => {
			const box = document.querySelector(name)?.getBoundingClientRect();
			return [name, box?.width && box.height ? [box.left, box.top, box.right, box.bottom] : null];
		}),
	);

export default async function (page, check, { steps }) {
	for (const { size, lang, as } of PHONES) {
		const phone = await page.another({ project: null, hand: size, lang, sharpness: 2 });
		try {
			await editByTouch(phone, (what, run) => check(`${as}: ${what}`, run), as);
			await check(`${as}: no errors in the page`, () => phone.noErrors());
		} finally {
			await phone.close();
		}
	}
	await others(page, check, steps);
}

async function editByTouch(page, check, as) {
	const { tab } = page;
	const hand = new Hand(page);
	const at = (...names) => tab.evaluate(boxes, names);
	const clips = async () => (await page.report()).clips;
	const isOpen = async () => !!(await at("#sheet"))["#sheet"];
	const press = (row, name) => hand.press(key(row, name));
	/** Presses beside the sheet, over the picture, where nothing is. */
	const beside = async () => {
		const { "#head": head, "#preview": preview } = await at("#head", "#preview");
		await hand.tap((preview[0] + preview[2]) / 2, (head[3] + preview[1]) / 2);
	};

	await check("the preview stands above, the timeline under it and the row of buttons at the bottom", async () => {
		await page.look(`${as}-empty`);
		const found = await at("#head", "#preview", "#player", "#bar");
		const [head, preview, player, bar] = Object.values(found);
		const [width, height] = [tab.viewportSize().width, tab.viewportSize().height];
		if (!head || !preview || !player || !bar) throw Error(`not there: ${JSON.stringify(found)}`);
		if (!(head[3] <= preview[1] + 1 && preview[3] <= player[1] + 1 && player[3] < bar[1])) throw Error(`not in this order: ${JSON.stringify(found)}`);
		equal(Math.round(bar[3]), height, "the end of the row at the bottom");
		// Not much less than half of the screen is the timeline's.
		if (bar[1] - player[3] < height * 0.25) throw Error(`the timeline is ${bar[1] - player[3]} high`);
		equal(await tab.evaluate(() => document.documentElement.scrollWidth), width, "width of the page");
	});

	await check("every button is as large as a finger needs", () => tab.evaluate(tooSmall, LEAST).then(noneOf));

	await check("a file comes in from the sheet of the files, and the plus puts it on the timeline", async () => {
		await press("bar", "open media");
		await page.wait(250);
		const { "#sheet": sheet, "#bin": bin, "#player": player } = await at("#sheet", "#bin", "#player");
		if (!sheet || !bin) throw Error("no sheet");
		if (sheet[1] < player[3] - 1) throw Error("the sheet lies over the row under the preview");
		await page.look(`${as}-files`);
		const buffer = Buffer.from(await tab.evaluate(film));
		const chooser = tab.waitForEvent("filechooser");
		await press("bin", "import");
		await (await chooser).setFiles({ name: "clip.webm", mimeType: "video/webm", buffer });
		await page.until(() => document.querySelector("#bin .tile"), "the file in the sheet");
		await page.wait(300);
		await page.look(`${as}-one-file`);
		await hand.press("#bin .tile .add");
		await page.until(() => editor.report().clips === 1, "the clip");
		await page.wait(300);
		equal(await isOpen(), false, "the sheet is still open");
		equal((await page.report()).selected, 1, "selected clips");
	});

	await check("with a clip selected the row has what can be done to it, and split does it", async () => {
		await page.look(`${as}-selected`);
		// To the middle of the clip: a press on the ruler.
		const box = await tab.evaluate(() => {
			const clip = [...document.querySelectorAll("#access button")].find((button) => /^clip/.test(button.ariaLabel)).getBoundingClientRect();
			const player = document.getElementById("player").getBoundingClientRect();
			return [clip.left + Math.min(clip.width, innerWidth - clip.left) / 2, player.bottom + 14];
		});
		await hand.tap(...box);
		if (!(await page.report()).playhead) throw Error("the time did not move");
		await press("bar", "split");
		equal(await clips(), 2, "clips");
		await press("bar", "delete");
		equal(await clips(), 1, "clips");
		equal((await page.report()).selected, 0, "selected clips");
		if (!(await at(key("bar", "open media")))[key("bar", "open media")]) throw Error("the row is not the first one again");
	});

	await check("undo and redo stand under the preview", async () => {
		await press("player", "undo");
		equal(await clips(), 2, "clips after undo");
		await press("player", "redo");
		equal(await clips(), 1, "clips after redo");
		await press("player", "undo");
	});

	await check("a button opens its panel at the right place, over the timeline and not over the preview", async () => {
		await tapClip();
		await press("bar", "speed");
		await page.wait(300);
		const found = await at("#preview", "#settings", '#settings [data-key="pace"]');
		const [preview, settings, pace] = Object.values(found);
		if (!settings || !pace) throw Error(`not there: ${JSON.stringify(found)}`);
		if (settings[1] < preview[3]) throw Error("the panel lies over the preview");
		if (pace[1] < settings[1] - 1 || pace[1] > settings[3]) throw Error(`the speed is at ${pace[1]}, the panel from ${settings[1]} to ${settings[3]}`);
		await page.look(`${as}-speed`);
		await tab.evaluate(tooSmall, LEAST).then(noneOf);
	});

	await check("the sheet goes with a swipe down, a press beside it and its button, and changes nothing", async () => {
		const { revision } = await page.report();
		const grip = async () => {
			const [left, top, right] = (await at("#sheet"))["#sheet"];
			return [(left + right) / 2, top + 9];
		};
		// Not far enough: it stays.
		const [x, y] = await grip();
		await hand.drag([x, y], [x, y + 40], { slow: 30 });
		equal(await isOpen(), true, "open after a short pull");
		await hand.drag([x, y], [x, y + 150], { ends: "cancel" });
		equal(await isOpen(), true, "open after a pull that was cut off");
		await hand.drag([x, y], [x, y + 150]);
		equal(await isOpen(), false, "open after a swipe");
		await press("bar", "beside sound").catch(() => press("bar", "beside place"));
		equal(await isOpen(), true, "open again");
		await beside();
		equal(await isOpen(), false, "open after a press beside it");
		equal((await page.report()).selected, 1, "the clip is still selected");
		// A press on its own picture is beside the sheet too.
		await press("bar", "beside place");
		const [left, top, right, bottom] = (await at("#preview"))["#preview"];
		await hand.tap(left + (right - left) / 3, top + (bottom - top) / 3);
		equal(await isOpen(), false, "open after a press on the picture");
		equal((await page.report()).selected, 1, "the clip is still selected");
		await press("bar", "beside place");
		await press("sheet", "close");
		equal(await isOpen(), false, "open after its button");
		equal((await page.report()).revision, revision, "steps");
		equal((await page.report()).opened > 0, true, "the project is still open");
	});

	await check("a text can be added and written, and its field stays above the keyboard", async () => {
		await press("bar", "leave");
		await press("bar", "open text");
		await page.wait(250);
		await page.look(`${as}-texts`);
		await press("bin", "add");
		await page.until(() => document.querySelector("#settings textarea"), "the field for the words");
		await page.wait(250);
		await hand.press("#settings textarea");
		// The keyboard takes the lower part of the window.
		const { width, height } = tab.viewportSize();
		await tab.setViewportSize({ width, height: height - 300 });
		await page.wait(400);
		const found = await at("#settings textarea", "#preview", "#bar");
		const [field, preview] = Object.values(found);
		if (field[3] > height - 300 || field[1] < preview[1]) throw Error(`the field is at ${field}`);
		equal(await tab.evaluate(() => document.activeElement?.localName), "textarea", "what is typed in");
		await page.look(`${as}-keyboard`);
		await tab.keyboard.type("Halo dari ponsel");
		await tab.setViewportSize({ width, height });
		await page.wait(300);
		await press("sheet", "close");
		equal(await tab.evaluate(() => document.activeElement?.localName !== "textarea"), true, "the keyboard went");
		if (!(await page.texts()).some((text) => text.startsWith("Halo dari"))) throw Error("the text is not on the timeline");
	});

	await check("the menus come from below, with rows for a finger, and a press beside does nothing else", async () => {
		await press("bar", "more");
		await page.wait(250);
		const { "#menu": menu } = await at("#menu");
		const { height } = tab.viewportSize();
		if (!menu || Math.abs(menu[3] - height) > 1) throw Error(`the menu is at ${menu}`);
		await tab.evaluate(tooSmall, LEAST).then(noneOf);
		await page.look(`${as}-menu`);
		const { revision, selected } = await page.report();
		// Over play, which must not hear it.
		const [left, top, right, bottom] = (await at("#player"))["#player"];
		await hand.tap((left + right) / 2, Math.min((top + bottom) / 2, menu[1] - 10));
		equal((await at("#menu"))["#menu"], null, "the menu");
		const now = await page.report();
		equal([now.playing, now.revision, now.selected].join(), [false, revision, selected].join(), "what plays, the steps and what is selected");
		await press("head", "gear");
		await page.wait(200);
		await page.look(`${as}-settings-menu`);
		await hand.tap(left + 20, top - 30);
	});

	await check("no text is cut in the row at the bottom", async () => {
		const cut = await tab.evaluate(async () => {
			const names = [];
			const look = () => {
				for (const label of document.querySelectorAll("#bar .label")) if (label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1) names.push(label.textContent);
			};
			look();
			document.querySelector('#bar [data-key="leave"]')?.click();
			await new Promise((done) => setTimeout(done, 200));
			look();
			return names;
		});
		noneOf(cut);
		await tab.evaluate(() => document.getElementById("bar").scrollBy(10000, 0));
		await page.look(`${as}-end-of-the-row`);
		await tab.evaluate(() => document.getElementById("bar").scrollTo(0, 0));
	});

	await check("it plays, and nothing is drawn while nothing moves", async () => {
		await press("player", "play");
		await page.until(() => editor.report().playing, "the film to play");
		await press("player", "play");
		equal((await page.report()).playing, false, "playing");
		await page.wait(1200);
		const before = (await page.stats()).drawn;
		await page.wait(1200);
		equal((await page.stats()).drawn, before, "frames drawn");
	});

	await check("the free edges of the screen stay free", async () => {
		await hand.setEdges(EDGES);
		await page.wait(300);
		const { "#head": head, "#bar": bar } = await at("#head", "#bar");
		const { height } = tab.viewportSize();
		equal(Math.round(head[1]), EDGES.top, "top of the header");
		equal(Math.round(bar[3]), height - EDGES.bottom, "end of the row at the bottom");
		await page.look(`${as}-notch`);
	});

	await check("the export window is one press away, and fits", async () => {
		await press("head", "export");
		await page.until(() => document.getElementById("export")?.open, "the export window");
		await page.wait(250);
		await page.look(`${as}-export`);
		const { "#export": box } = await at("#export");
		const { width, height } = tab.viewportSize();
		if (box[0] < 0 || box[2] > width || box[1] < EDGES.top - 1 || box[3] > height) throw Error(`it is at ${box}`);
	});

	/** A press on the first clip of the film. */
	async function tapClip() {
		const spot = await tab.evaluate(() => {
			const clip = [...document.querySelectorAll("#access button")].find((button) => /^clip/.test(button.ariaLabel)).getBoundingClientRect();
			return [clip.left + 24, clip.top + clip.height / 2];
		});
		await hand.tap(...spot);
		equal((await page.report()).selected, 1, "selected clips");
	}
}

/** Runs in the page: buttons and fields that can be seen and are smaller than a finger needs. */
function tooSmall(least) {
	const found = [];
	for (const one of document.querySelectorAll(":is(#head, #bar, #player, #sheet, #tabs, #title, #bin, #settings, #menu, dialog[open]) :is(button, input, select, textarea)")) {
		if (!one.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
		const { width, height } = one.getBoundingClientRect();
		// A number stands in its box, and a tile has its picture.
		if (width >= least - 6 && height >= least - 4) continue;
		if (one.closest(".box") && one.closest(".box").getBoundingClientRect().height >= least - 4) continue;
		found.push(`${one.ariaLabel ?? one.textContent ?? one.localName} ${Math.round(width)}×${Math.round(height)}`);
	}
	return found;
}
function noneOf(list) {
	if (list.length) throw Error(list.slice(0, 5).join(", "));
}

/** The same editor in other hands. */
async function others(page, check) {
	await check("a phone on its side has the preview left of the timeline", async () => {
		const side = await page.another({ hand: [844, 390], sharpness: 2 });
		const found = await side.tab.evaluate(boxes, ["#head", "#preview", "#player", "#bar"]);
		await side.look("sideways");
		const [head, preview, player, bar] = Object.values(found);
		const { width, height } = side.tab.viewportSize();
		if (!head || !preview || !player || !bar || preview[2] > width / 2 || player[2] > width / 2 || Math.round(bar[3]) !== height || bar[2] < width - 1) throw Error(JSON.stringify(found));
		const hand = new Hand(side);
		await hand.press(key("bar", "open text"));
		await side.wait(250);
		await side.look("sideways-sheet");
		const { "#sheet": sheet } = await side.tab.evaluate(boxes, ["#sheet"]);
		if (sheet[0] < preview[2] - 1) throw Error(`the sheet begins at ${sheet[0]}, in the preview`);
		await side.noErrors();
		await side.close();
	});
	await check("a tablet has the ordinary places, with buttons for fingers", async () => {
		const tablet = await page.another({ hand: [1180, 820], sharpness: 2 });
		await tablet.look("tablet");
		const { "#bin": bin, "#settings": settings, "#sheet": sheet } = await tablet.tab.evaluate(boxes, ["#bin", "#settings", "#sheet"]);
		if (!bin || !settings || sheet) throw Error("the places of a computer are not there");
		await tablet.tab.evaluate(tooSmall, LEAST).then(noneOf);
		await tablet.noErrors();
		await tablet.close();
	});
	await check("a narrow window on a computer keeps what it has", async () => {
		await page.tab.setViewportSize({ width: 420, height: 720 });
		await page.wait(300);
		equal(await page.tab.evaluate(() => document.body.classList.contains("fingers")), false, "for fingers");
		const { "#sheet": sheet } = await page.tab.evaluate(boxes, ["#sheet"]);
		equal(sheet, null, "a sheet");
		equal(await page.tab.evaluate(() => document.querySelectorAll("#bar .large").length), 0, "large buttons");
	});
}
