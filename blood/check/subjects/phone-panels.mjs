import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { FILES, SAMPLE } from "../lib/project.mjs";

export const seconds = 150;

const key = (row, name) => `#${row} [data-key="${name}"]`;

/** Runs in the page: rolls a panel to its end and says where its last control is, and what a finger meets there. */
function lastOf(panel) {
	const box = document.querySelector(panel);
	for (const one of [box, ...box.querySelectorAll("*")]) if (/auto|scroll/.test(getComputedStyle(one).overflowY)) one.scrollTop = 1e6;
	const last = [...box.querySelectorAll("button, input, select, textarea")].filter((one) => one.checkVisibility()).at(-1);
	const { left, top, width, height } = last.getBoundingClientRect();
	const there = document.elementFromPoint(left + width / 2, top + height / 2);
	return last.contains(there) ? "" : `${last.ariaLabel || last.textContent} is under ${there?.id || there?.className || "the edge"}`;
}

/** Runs in the page: the buttons beside play that lie over it or that it lies over. */
function overPlay() {
	const boxes = [...document.querySelectorAll("#player > *")].filter((one) => one.checkVisibility() && one.getBoundingClientRect().width > 2);
	const at = boxes.map((one) => one.getBoundingClientRect());
	const play = boxes.findIndex((one) => one.dataset.key === "play");
	return boxes.filter((_, i) => i !== play && at[i].left < at[play].right - 1 && at[i].right > at[play].left + 1).map((one) => one.dataset.key || one.className);
}

/** The panels on a phone in the styles people use: all of a panel can be reached, from its beginning, with a keyboard too. */
export default async function (page, check) {
	/** A phone keeps a list of what asks for its way back and for its screen: there is neither in a browser without one. */
	const prepare = () => {
		window.backs = new Set();
		window.CloseWatcher = class {
			constructor() {
				backs.add(this);
			}
			destroy() {
				backs.delete(this);
			}
		};
		window.awake = 0;
		Object.defineProperty(navigator, "wakeLock", { value: { request: async () => (awake++, { addEventListener() {}, release: async () => void awake-- }) } });
	};
	for (const [width, height] of [[360, 800], [800, 360]]) {
		const as = `${width}`;
		const phone = await page.another({ hand: [width, height], sharpness: 2, prepare });
		const { tab } = phone;
		const hand = new Hand(phone);
		const open = async (name) => {
			await hand.press(key("bar", name));
			await phone.wait(250);
		};
		const shut = async () => {
			await hand.press(key("sheet", "close"));
			await phone.wait(200);
		};
		await phone.setStyle("capcut", "id");

		await check(`${as}: the last control of every sheet can be reached`, async () => {
			const under = [];
			for (const name of ["open text", "open sound", "open shapes", "open looks", "open scenes"]) {
				await open(name);
				const found = await tab.evaluate(lastOf, "#bin");
				if (found) under.push(`${name}: ${found}`);
				await shut();
			}
			await pick("Opening");
			for (const name of ["beside place", "beside sound", "beside looks"]) {
				await open(name);
				const found = await tab.evaluate(lastOf, "#settings");
				if (found) under.push(`${name}: ${found}`);
				if (name === "beside sound") await phone.look(`end-of-the-sound-${as}`);
				await shut();
			}
			if (under.length) throw Error(under.join("; "));
		});

		await check(`${as}: a button opens its panel at the beginning, wherever the one before was rolled`, async () => {
			const rolled = () => tab.evaluate(() => document.getElementById("settings").scrollTop);
			await open("speed");
			await tab.evaluate(lastOf, "#settings");
			if (!((await rolled()) > 50)) throw Error("the first panel can't be rolled, so this shows nothing");
			await shut();
			await open("beside sound");
			equal(await rolled(), 0, "how far the sound is rolled");
			await phone.look(`sound-${as}`);
			await tab.evaluate(lastOf, "#settings");
			await shut();
			await hand.press(key("bar", "leave"));
			await pick("Title");
			await open("beside text");
			equal(await rolled(), 0, "how far the text is rolled");
			await shut();
		});

		await check(`${as}: what is typed in can be seen beside the keyboard`, async () => {
			await open("beside text");
			await hand.press("#settings textarea");
			const left = width < height ? height - 300 : 170;
			await tab.setViewportSize({ width, height: left });
			await phone.wait(500);
			await phone.look(`keyboard-${as}`);
			const seen = await tab.evaluate(() => {
				const { left, top, width, height } = document.activeElement.getBoundingClientRect();
				let seen = 0;
				for (let y = top; y < top + height; y++) if (document.elementFromPoint(left + width / 2, y) === document.activeElement) seen++;
				return [document.activeElement.localName, seen];
			});
			if (seen[0] !== "textarea" || seen[1] < 44) throw Error(`${seen[1]} points of the ${seen[0]} can be seen`);
			await tab.setViewportSize({ width, height });
			await phone.wait(400);
			await shut();
			await hand.where(key("bar", "delete"));
			await hand.press(key("bar", "leave"));
		});

		await check(`${as}: the way back of the phone shuts the sheet and stays in the editor`, async () => {
			equal(await tab.evaluate(() => backs.size), 0, "ways back without a sheet");
			await open("open media");
			equal(await tab.evaluate(() => backs.size), 1, "ways back with one");
			await tab.evaluate(() => {
				const [one] = backs;
				backs.delete(one);
				one.onclose();
			});
			await phone.wait(250);
			equal(await tab.evaluate(() => !!document.getElementById("sheet").getClientRects().length), false, "a sheet");
			await open("open media");
			await shut();
			equal(await tab.evaluate(() => backs.size), 0, "ways back after its button");
		});

		await check(`${as}: the way back shuts a menu first, and the sheet under it after that`, async () => {
			const isOpen = () => tab.evaluate(() => ["menu", "sheet"].map((id) => !!document.getElementById(id).getClientRects().length).join());
			const back = async () => {
				await tab.evaluate(() => {
					const one = [...backs].at(-1);
					backs.delete(one);
					one.onclose();
				});
				await phone.wait(250);
			};
			await open("open media");
			await hand.press(key("head", "gear"));
			await phone.wait(250);
			equal(await isOpen(), "true,true", "the menu and the sheet");
			await back();
			equal(await isOpen(), "false,true", "the menu and the sheet after one way back");
			await back();
			equal(await isOpen(), "false,false", "the menu and the sheet after two");
			equal(await tab.evaluate(() => backs.size), 0, "ways back left");
		});

		await check(`${as}: what the editor says stands over a sheet`, async () => {
			await open("open media");
			await tab.evaluate(() => editor.send({ kind: "note", text: "Something to know" }));
			await phone.wait(250);
			const over = await tab.evaluate(() => {
				const note = document.getElementById("note");
				note.style.pointerEvents = "auto";
				const { left, top, width, height } = note.getBoundingClientRect();
				const there = document.elementFromPoint(left + width / 2, top + height / 2);
				note.style.pointerEvents = "";
				return there === note ? "" : there?.id || there?.className || there?.localName;
			});
			await phone.look(`note-over-sheet-${as}`);
			await tab.evaluate(() => editor.send({ kind: "note", text: "" }));
			equal(over, "", "what lies over the news");
			await shut();
		});

		await check(`${as}: the buttons of the script are large enough, and its card can be shut`, async () => {
			await open("script");
			const small = await tab.evaluate(() =>
				[...document.querySelectorAll("#script button")].filter((one) => one.checkVisibility()).map((one) => [one.ariaLabel || one.textContent, one.getBoundingClientRect()]).filter(([, { width, height }]) => width < 40 || height < 40).map(([name, { width, height }]) => `${name} ${width}×${height}`),
			);
			if (small.length) throw Error(small.join(", "));
			await phone.look(`script-${as}`);
			await hand.press(key("script", "close"));
		});

		await check(`${as}: the screen stays on while a film is written`, async () => {
			const awake = (on) => tab.evaluate(async (on) => ((await import("./awake.js")).stayAwake(on), await new Promise((done) => setTimeout(done, 20)), window.awake), on);
			equal([await awake(true), await awake(false)].join(), "1,0", "locks of the screen");
		});
		await check(`${as}: no errors in the page`, () => phone.noErrors());
		await phone.close();

		async function pick(name) {
			const { x, y, width: wide, height: high } = await phone.clip(name);
			await hand.tap((x + Math.min(x + wide, width)) / 2, y + high / 3);
		}
	}

	// An upright film has less than half of the width of a phone.
	const upright = structuredClone(SAMPLE);
	upright.settings.canvasSize = { width: 1080, height: 1920 };
	const phone = await page.another({ project: upright, hand: [390, 844], sharpness: 2 });
	const { tab } = phone;
	// Without the size of its file a clip has no box.
	await tab.evaluate((files) => editor.addFiles(madeUpFiles(files)), FILES.map((file) => (file.what === "video" ? { ...file, width: 1920, height: 1080 } : file)));
	await phone.settle();
	const hand = new Hand(phone);
	const box = () =>
		tab.evaluate(() => {
			const points = document.querySelector("#handles polygon")?.getAttribute("points").split(" ").map((point) => point.split(",").map(Number));
			return points && { wide: Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]), x: (points[0][0] + points[2][0]) / 2, y: (points[0][1] + points[2][1]) / 2 };
		});
	const picture = () =>
		tab.evaluate(() => {
			const { left, top, right, bottom } = document.getElementById("preview").getBoundingClientRect();
			return { left, right, x: (left + right) / 2, y: (top + bottom) / 2 };
		});
	const canUndo = () => tab.evaluate(() => document.querySelector('#player [data-key="undo"]').ariaDisabled !== "true");

	await check("upright: a finger that shakes, and two that only lie there, change nothing", async () => {
		const { x, y } = await picture();
		await hand.drag([x, y], [x + 5, y + 3]);
		await phone.until(() => document.querySelector("#handles polygon"), "the box around what was pressed");
		const before = await box();
		await hand.pinch([[x - 30, y], [x + 30, y]], [[x - 31, y], [x + 31, y]]);
		equal(JSON.stringify(await box()), JSON.stringify(before), "the box");
		equal(await canUndo(), false, "a step to undo");
	});

	await check("upright: two fingers size the clip with one of them beside the picture, in one step", async () => {
		const { left, x, y } = await picture();
		if (left < 60) throw Error(`the picture begins at ${left}, so this shows nothing`);
		const before = await box();
		await hand.pinch([[x, y], [left - 40, y]], [[x, y], [x - (x - left + 40) / 2, y]]);
		await phone.wait(200);
		const after = await box();
		if (Math.abs(after.wide / before.wide - 0.5) > 0.03) throw Error(`${before.wide} wide before, ${after.wide} after half as far apart`);
		if (Math.hypot(after.x - before.x, after.y - before.y) > 2) throw Error(`its middle went from ${before.x}, ${before.y} to ${after.x}, ${after.y}`);
		await hand.press(key("player", "undo"));
		equal(Math.round((await box()).wide), Math.round(before.wide), "width after one undo");
		equal(await canUndo(), false, "one more step to undo");
	});

	await check("upright: two fingers that come down at once size a clip that was not selected", async () => {
		const before = await box();
		await hand.press(key("bar", "leave"));
		equal((await phone.report()).selected, 0, "selected clips");
		const { x, y } = await picture();
		await hand.touch("touchStart", [[x - 60, y], [x + 60, y]]);
		await hand.touch("touchMove", [[x - 45, y], [x + 45, y]]);
		await phone.wait(50);
		await hand.touch("touchMove", [[x - 30, y], [x + 30, y]]);
		await phone.wait(50);
		await hand.touch("touchEnd", []);
		await phone.wait(200);
		const after = await box();
		if (Math.abs(after.wide / before.wide - 0.5) > 0.03) throw Error(`${before.wide} wide before, ${after.wide} after half as far apart`);
		await hand.press(key("player", "undo"));
		equal(Math.round((await box()).wide), Math.round(before.wide), "width after one undo");
	});
	await check("upright: no errors in the page", () => phone.noErrors());
	await phone.close();

	await check("on a tablet nothing lies over play, in any style and width", async () => {
		const tablet = await page.another({ hand: [1180, 820], sharpness: 1 });
		const found = [];
		for (const style of ["bopcut", "capcut", "premiere-pro", "after-effects", "davinci-resolve", "filmora"]) {
			await tablet.setStyle(style, "en");
			for (const [width, height] of [[900, 768], [1024, 768], [1180, 820], [1366, 1024]]) {
				await tablet.tab.setViewportSize({ width, height });
				await tablet.wait(250);
				const over = await tablet.tab.evaluate(overPlay);
				if (over.length) found.push(`${style} ${width}: ${over.join(", ")}`);
				if (width === 1180) await tablet.look(`tablet-${style}`);
			}
		}
		await tablet.close();
		if (found.length) throw Error(found.join("; "));
	});
}
