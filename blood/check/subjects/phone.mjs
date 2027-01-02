import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";

export const seconds = 170;

/** Phones upright: the size of the screen, what its browser speaks, and a name for the pictures. */
export const PHONES = [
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
	await fingersOnTracks(page, check);
	await others(page, check, steps);
}

/**
 * A short film from the file to the export window. `isDrawn`: the page has a graphics card, which the export needs;
 * without one it says so.
 */
export async function editByTouch(page, check, as, isDrawn = false) {
	const { tab } = page;
	const hand = new Hand(page);
	const size = [tab.viewportSize().width, tab.viewportSize().height];
	const at = (...names) => tab.evaluate(boxes, names);
	const clips = async () => (await page.report()).clips;
	const isOpen = async () => !!(await at("#sheet"))["#sheet"];
	/** The sheet comes or goes, with a frame that can take its time where no graphics card draws it. */
	const sheetIs = (open, when) => page.until((open) => !!document.getElementById("sheet")?.getClientRects().length === open, `the sheet to be ${open ? "open" : "shut"} ${when}`, 4000, open);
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
		// The first file brings a card that says where the work is kept. It covers no file.
		await hand.where("#bin .tile .face");
		if (await tab.locator("#asides .kept button.signed").count()) await hand.press("#asides .kept button.signed");
		// A press on it opens it to take a part, over the preview, with its buttons in reach.
		await hand.press("#bin .tile .face");
		await page.until(() => document.querySelector("#trimmer:not([hidden])"), "the file, opened");
		await page.wait(300);
		await page.look(`${as}-part-of-a-file`);
		const card = (await at("#trimmer"))["#trimmer"];
		if (card[0] < 0 || card[1] < 0 || card[2] > size[0] || card[3] > player[3] + 1) throw Error(`the opened file is at ${card}`);
		// Its last button is not beyond the edge.
		const [x, y] = await hand.where("#trimmer footer button.go");
		if (x > size[0] - 20 || y > card[3]) throw Error(`the button that adds it is at ${x}, ${y}`);
		// The words of the file have their room under it, over the sheet.
		const over = await tab.evaluate(() => {
			const words = document.getElementById("trimmer-words");
			const was = words.hidden;
			words.hidden = false;
			const { left, top, width, height } = words.getBoundingClientRect();
			const there = document.elementFromPoint(left + width / 2, top + height / 2);
			words.hidden = was;
			return words.contains(there) ? "" : `${there?.id || there?.className || there?.localName}, ${width}×${height}`;
		});
		equal(over, "", "what lies over the words of the file");
		await hand.press("#trimmer header button.signed");
		await page.wait(200);
		equal((await at("#trimmer"))["#trimmer"], null, "the opened file, after its button");
		equal(await clips(), 0, "clips");
		await hand.press("#bin .tile .add");
		await page.until(() => editor.report().clips === 1, "the clip");
		await page.wait(300);
		equal(await isOpen(), false, "the sheet is still open");
		equal((await page.report()).selected, 1, "selected clips");
	});

	await check("two fingers on the picture size the clip around its middle, in one step", async () => {
		await page.until(() => document.querySelector("#handles polygon"), "the box around the clip");
		const box = () =>
			tab.evaluate(() => {
				const [a, b, c] = document.querySelector("#handles polygon").getAttribute("points").split(" ").map((point) => point.split(",").map(Number));
				return { wide: b[0] - a[0], x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2 };
			});
		const before = await box();
		const [left, top, right, bottom] = (await at("#preview"))["#preview"];
		const [x, y] = [(left + right) / 2, (top + bottom) / 2];
		await hand.pinch([[x - 40, y], [x + 40, y]], [[x - 20, y], [x + 20, y]]);
		await page.wait(200);
		const after = await box();
		if (Math.abs(after.wide / before.wide - 0.5) > 0.03) throw Error(`${before.wide} wide before, ${after.wide} after half as far apart`);
		if (Math.hypot(after.x - before.x, after.y - before.y) > 2) throw Error(`its middle went from ${before.x}, ${before.y} to ${after.x}, ${after.y}`);
		await press("player", "undo");
		equal(Math.round((await box()).wide), Math.round(before.wide), "width after one undo");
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
		await press("bar", "split-picked");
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
		const { revision, opened } = await page.report();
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
		await sheetIs(false, "after a swipe");
		// The row at the bottom has come to its place, so that the press meets the button it is meant for.
		await page.wait(300);
		await press("bar", "beside sound").catch(() => press("bar", "beside place"));
		await sheetIs(true, "again");
		await beside();
		await sheetIs(false, "after a press beside it");
		equal((await page.report()).selected, 1, "selected clips after a press beside it");
		// The picture at the playhead is the other half's: a press on it shows the settings of that one, and the next
		// is a press beside them.
		await press("bar", "beside place");
		await sheetIs(true, "once more");
		const [left, top, right, bottom] = (await at("#preview"))["#preview"];
		const spot = [(left + right) / 2, (top + bottom) / 2];
		await hand.tap(...spot);
		equal([await isOpen(), (await page.report()).selected].join(), "true,1", "open and selected after a press on the other clip");
		await hand.tap(...spot);
		equal([await isOpen(), (await page.report()).selected].join(), "false,1", "open and selected after a press on the same clip");
		await press("bar", "beside place");
		await sheetIs(true, "for its button");
		await press("sheet", "close");
		await sheetIs(false, "after its button");
		equal((await page.report()).revision, revision, "steps");
		equal((await page.report()).opened, opened, "projects that were opened");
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
		await tab.keyboard.press("Control+A");
		await tab.keyboard.type("Halo dari ponsel");
		await tab.setViewportSize({ width, height });
		await page.wait(300);
		await press("sheet", "close");
		equal(await tab.evaluate(() => document.activeElement?.localName !== "textarea"), true, "the keyboard went");
		if (!(await page.texts()).some((text) => text.startsWith("Halo"))) throw Error("the text is not on the timeline");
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
		// Not every Chrome tells the page of edges that are only made up.
		const isTold = await tab.evaluate(() => parseFloat(getComputedStyle(document.body).paddingTop) > 0);
		if (!isTold)
			await tab.evaluate(({ top, bottom }) => {
				document.body.style.setProperty("--above", `${top}px`);
				document.body.style.setProperty("--below", `${bottom}px`);
			}, EDGES);
		await page.wait(300);
		const { "#head": head, "#bar": bar, "#preview": preview, "#handles": handles } = await at("#head", "#bar", "#preview", "#handles");
		// The handles lie over the preview with a margin.
		equal(Math.round(handles[1] + 7), Math.round(preview[1]), "top of what is held in the picture");
		const { height } = tab.viewportSize();
		equal(Math.round(head[1]), EDGES.top, "top of the header");
		equal(Math.round(bar[3]), height - EDGES.bottom, "end of the row at the bottom");
		await page.look(`${as}-notch`);
		return isTold ? "" : "the edges are set by hand";
	});

	await check("the export window is one press away, and fits", async () => {
		await press("head", "export");
		if (!isDrawn) {
			await page.until(() => document.querySelector("#note:not([hidden])")?.textContent, "why there is no export here");
			return;
		}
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

/** The timeline by touch, in a project with ten clips. */
async function fingersOnTracks(page, check) {
	const phone = await page.another({ hand: [390, 844], sharpness: 2 });
	const { tab } = phone;
	const hand = new Hand(phone);
	const report = () => phone.report();
	/** A drag that lies still before it is let go, so that nothing runs on. */
	const pull = (from, to, more = {}) => hand.drag(from, to, { during: () => phone.wait(120), ...more });
	const middleOf = async (name) => {
		const { x, y, width, height } = await phone.clip(name);
		return [x + width / 2, y + height / 2];
	};
	/** What was cut off is no step. */
	const noSteps = async (after) => equal(await tab.getAttribute(key("player", "undo"), "aria-disabled"), "true", `nothing to undo ${after}`);
	const steady = async () => {
		const [scale, top] = await tab.evaluate(() => [visualViewport.scale, scrollY + visualViewport.offsetTop + document.getElementById("surface").scrollTop]);
		equal([scale, top].join(), "1,0", "the size and the place of the page");
	};
	const [, y] = await middleOf("Opening");

	await check("one finger pulls the film along under the playhead, which stays in the middle", async () => {
		await phone.look("tracks");
		const { revision } = await report();
		const { x } = await phone.clip("Opening");
		await pull([330, y], [210, y]);
		const now = await report();
		if (!(now.playhead > 0)) throw Error("the time did not move");
		const then = await phone.clip("Stream start");
		equal(now.revision, revision, "steps");
		equal(now.selected, 0, "selected clips");
		// The film went to the left by as much as the finger, but for what it takes to mean it.
		await phone.look("tracks-pulled");
		await pull([210, y], [370, y]);
		const back = await phone.clip("Opening");
		if (Math.abs(back.x - x) > 2) throw Error(`the first clip was at ${x} and is at ${back.x}`);
		if (then.x >= (await phone.clip("Stream start")).x) throw Error("the film did not go along");
		await steady();
	});

	/** Waits until the film has stood still for a moment. */
	const atRest = async () => {
		for (let [was, since] = [null, Date.now()]; Date.now() - since < 600; await phone.wait(50)) {
			const { playhead } = await report();
			if (playhead !== was) [was, since] = [playhead, Date.now()];
		}
	};
	await check("a film that is pushed runs on, and comes to rest", async () => {
		const from = (await report()).playhead;
		await hand.drag([340, y], [240, y]);
		await atRest();
		// How far the finger went is 100 points: a busy computer says where the film is only when it has run on already.
		const points = (((await report()).playhead - from) / 120000) * (phone.x(1000) - phone.x(0));
		if (!(points > 120)) throw Error(`it stood still at once, after ${points.toFixed(0)} points`);
		const { drawn } = await phone.stats();
		await phone.wait(800);
		equal((await phone.stats()).drawn, drawn, "frames drawn after it");
	});

	await check("pushed while the page is held up it runs on too", async () => {
		await hand.drag([240, y], [340, y]);
		await atRest();
		const before = (await report()).playhead;
		const busy = phone.tab.evaluate(() => void setTimeout(() => {
			for (const until = performance.now() + 600; performance.now() < until; );
		}, 30));
		await hand.push([340, y], [240, y]);
		await busy;
		await atRest();
		const points = (((await report()).playhead - before) / 120000) * (phone.x(1000) - phone.x(0));
		if (!(points > 120)) throw Error(`it stood still after ${points.toFixed(0)} points`);
	});

	await check("a finger that the system takes away leaves the time as it was", async () => {
		const { playhead } = await report();
		await hand.drag([330, y], [180, y], { ends: "cancel" });
		equal((await report()).playhead, playhead, "the time");
	});

	await check("two fingers change the zoom around the time, and not the page", async () => {
		await press0();
		const { playhead } = await report();
		const { width } = await phone.clip("Opening");
		await hand.pinch([[190, y], [240, y]], [[100, y], [330, y]]);
		const wide = (await phone.clip("Opening")).width;
		if (!(wide > width)) throw Error(`${width} wide before, ${wide} after`);
		equal((await report()).playhead, playhead, "the time");
		await phone.look("tracks-closer");
		await hand.pinch([[100, y], [330, y]], [[190, y], [240, y]]);
		equal((await phone.clip("Opening")).width, width, "width as before");
		await steady();
	});

	await check("a short press selects, and its handles are wide enough to hold", async () => {
		await hand.tap(...(await middleOf("Opening")));
		equal((await report()).selected, 1, "selected clips");
		await phone.look("tracks-handles");
		const before = await phone.clip("Opening");
		const end = before.x + before.width;
		const { clips } = await report();
		// Beside the clip, not on it.
		await pull([end + 14, before.y + 20], [end - 4, before.y + 20], { ends: "cancel" });
		equal((await phone.clip("Opening")).width, before.width, "width after a drag that was cut off");
		await noSteps("after it");
		await pull([end + 14, before.y + 20], [end - 4, before.y + 20]);
		const after = await phone.clip("Opening");
		if (Math.abs(before.width - after.width - 18) > 3) throw Error(`${before.width} wide before, ${after.width} after a pull by 18`);
		equal((await report()).clips, clips, "clips");
		await hand.press(key("player", "undo"));
		equal((await phone.clip("Opening")).width, before.width, "width after undo");
		// A press where nothing is lets go of it.
		await hand.press(key("bar", "leave"));
	});

	await check("a long press takes a clip up, a third finger puts it back", async () => {
		const [x, high] = await middleOf("Title");
		const before = await phone.clip("Title");
		await hand.drag([x, high], [x + 60, high], { rests: 600, ends: null });
		await phone.look("tracks-held");
		if (!((await phone.clip("Title")).x > before.x)) throw Error("it did not go along");
		await hand.touch("touchStart", [[x + 60, high], [100, high + 200]]);
		await hand.touch("touchStart", [[x + 60, high], [100, high + 200], [200, high + 200]]);
		await hand.touch("touchEnd", []);
		await phone.wait();
		equal((await phone.clip("Title")).x, before.x, "its place after the third finger");
		await noSteps("after the third finger");
		await pull([x, high], [x + 60, high], { rests: 600 });
		const after = await phone.clip("Title");
		if (!(after.x - before.x > 30)) throw Error(`it went by ${after.x - before.x}`);
		await hand.press(key("player", "undo"));
		await hand.press(key("bar", "leave"));
	});

	await check("a long press without a move opens the menu, of the clip or of the track", async () => {
		await hand.hold(...(await middleOf("Title")));
		await phone.wait(250);
		if (!(await tab.evaluate(() => document.querySelector('#menu:not([hidden]) [data-key="rename"]')))) throw Error("no menu of the clip");
		await tab.touchscreen.tap(200, 90);
		await phone.wait(250);
		equal(await tab.evaluate(() => document.getElementById("menu").hidden), true, "the menu went");
		await hand.press(key("bar", "leave"));
	});

	await check("beside every clip a long press pulls a box, and the film stays", async () => {
		await press0();
		const clip = await phone.clip("Opening");
		const [x, high] = [clip.x - 70, clip.y + clip.height / 2];
		await pull([x, high], [clip.x + 20, high], { rests: 600, during: () => phone.look("tracks-box") });
		const now = await report();
		equal([now.selected, now.playhead, now.box].join(), "1,0,0", "selected clips, the time and the box");
		await hand.press(key("bar", "leave"));
		// Without lying still first it pulls the film, which is at its start, and selects nothing.
		await pull([x, high], [clip.x + 20, high]);
		equal((await report()).selected, 0, "selected by a finger that went at once");
	});

	await check("a fine trim from the menu is the next drag, and the film stays", async () => {
		await hand.tap(...(await middleOf("Opening")));
		await hand.press(key("bar", "more"));
		await phone.wait(250);
		await hand.press(key("menu", "fine"));
		await phone.wait(250);
		await phone.look("tracks-fine");
		await hand.press(key("menu", "slip"));
		await phone.wait(250);
		const { revision, playhead } = await report();
		const [x, high] = await middleOf("Opening");
		const before = await phone.clip("Opening");
		await pull([x, high], [x + 40, high]);
		const now = await report();
		if (!(now.revision > revision)) throw Error("nothing was trimmed");
		equal(now.playhead, playhead, "the time");
		equal((await phone.clip("Opening")).x, before.x, "its place");
		equal(await tab.evaluate(() => document.body.dataset.hand), "select", "what a drag does next");
		await hand.press(key("player", "undo"));
		await hand.press(key("bar", "leave"));
	});

	await check("a press on the times goes there", async () => {
		await press0();
		const ruler = await tab.evaluate(() => document.getElementById("player").getBoundingClientRect().bottom + 16);
		await hand.tap(300, ruler);
		if (!((await report()).playhead > 0)) throw Error("the time did not move");
	});
	await check("no errors in the page after all of it", () => phone.noErrors());
	await phone.close();

	/** Back to the start. */
	async function press0() {
		await tab.evaluate(() => editor.send({ kind: "slide", dx: -100000, dy: 0 }));
		await tab.evaluate(() => editor.send({ kind: "slid", stays: true }));
		await phone.wait();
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
