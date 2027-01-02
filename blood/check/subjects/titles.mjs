// A text by a person's hand in a fresh project: added, opened by two presses in the picture, typed in and moved there; a
// long one that loses no words, and one that leaves letter by letter. The preview draws the film, so this needs WebGPU.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { clip, project, scene, TEXT, track } from "../lib/project.mjs";

export const seconds = 300;

const LONG = "Ternyata yang mengambil tiketnya selama ini adalah tukang roti di ujung jalan itu sendiri";
const empty = (name, size, texts = []) => {
	const made = project(name, [scene("s", "Main scene", texts.length ? [track("t", "Texts", "text", texts)] : [], track("m", "Video", "video", []), [], { isMain: true })]);
	made.settings.canvasSize = size;
	return made;
};
const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const white = (content, more = {}) => ({ params: { content, color: "#ffffff", fontSize: 15, ...more } });

export default async function (first, check) {
	const page = await first.another({ film: true, project: empty("Fresh", TALL) });
	const { tab } = page;
	const texts = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements));
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const middleOf = async (selector) => {
		const { x, y, width, height } = await tab.locator(selector).first().boundingBox();
		return [x + width / 2, y + height / 2];
	};
	/** Where the white letters are in the picture at a second, as shares of it, and how many bands of lines they make. */
	const letters = async (at, name) => {
		await page.stillAt(at, name);
		return tab.evaluate(async () => {
			const { width, height } = editor.report();
			const [wide, high] = [Math.round(width / 4), Math.round(height / 4)];
			const bitmap = await editor.still({ width: wide, height: high });
			const ink = new OffscreenCanvas(wide, high).getContext("2d");
			ink.drawImage(bitmap, 0, 0);
			const { data } = ink.getImageData(0, 0, wide, high);
			let [left, right, count, lines, was] = [wide, -1, 0, 0, false];
			for (let y = 0; y < high; y++) {
				let has = false;
				for (let x = 0; x < wide; x++) {
					const i = (y * wide + x) * 4;
					if (Math.min(data[i], data[i + 1], data[i + 2]) < 150) continue;
					has = true;
					count++;
					left = Math.min(left, x);
					right = Math.max(right, x);
				}
				if (has && !was) lines++;
				was = has;
			}
			return { left: left / wide, right: (right + 1) / wide, count, lines };
		});
	};
	/** Two presses of the mouse, with the time between them that a hand takes. */
	const twice = async ([x, y], times = 2) => {
		await tab.mouse.move(x, y, { steps: 4 });
		for (let i = 0; i < times; i++) {
			if (i) await page.wait(90);
			await tab.mouse.down();
			await page.wait(50);
			await tab.mouse.up();
		}
		await page.wait(250);
	};
	const inHand = () => tab.evaluate(() => {
		const { localName, value, selectionStart, selectionEnd } = document.activeElement;
		return localName === "textarea" ? value.slice(selectionStart, selectionEnd) : `in ${localName}`;
	});

	await check("two presses on a text in the picture open its words, and all of a long one is there", async () => {
		await page.press("Text", "#tabs");
		await page.press("Add text", "#bin");
		await tab.locator("#handles polygon.box").waitFor();
		const [{ params }] = await texts();
		const spot = await middleOf("#handles polygon.box");
		await twice(spot);
		equal(await inHand(), params.content, `what is selected after two presses (${await note()})`);
		equal(await tab.evaluate(() => document.activeElement.id), "typed-in", "where one types");
		await tab.keyboard.type(LONG);
		await page.key("Escape");
		equal(await tab.locator("#typed-in").count(), 0, "fields over the picture after Escape");
		equal((await texts())[0].params.content, LONG, "the words after Escape");
		await page.key("Control+z");
		equal((await texts())[0].params.content, params.content, "the words after one undo");
		// Once more, and left by a press beside it.
		await twice(spot);
		await tab.keyboard.type(LONG);
		await page.press("Text", "#tabs");
		equal((await texts())[0].params.content, LONG, `the words (${await note()})`);
		const { left, right, lines } = await letters(1, "long");
		if (left < 0.02 || right > 0.98 || lines < 4) throw Error(`the letters go from ${left} to ${right} of the width, on ${lines} lines`);
	});

	await check("two presses open it also when nothing was selected", async () => {
		await page.openProject(empty("Other", TALL, [clip("x", "Title", TEXT, 0, 4000, white("Judul"))]));
		await page.go(1);
		await page.wait(300);
		await twice(await middleOf("#preview"));
		equal(await inHand(), "Judul", "what is selected");
		await page.wait(600);
		await twice(await middleOf("#preview"), 3);
		equal(await inHand(), "Judul", "what is selected after a hasty third press");
		await tab.keyboard.type("Pagi di pelabuhan");
		await page.press("Text", "#tabs");
		equal((await texts())[0].params.content, "Pagi di pelabuhan", `the words (${await note()})`);
		equal((await page.report()).playing, false, "the space is one of its letters");
	});

	/** Selects a clip on the timeline, and answers where the middle of its box in the picture is. */
	const taken = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + Math.min(40, width / 2), y + height / 2);
		await tab.locator("#handles polygon.box").waitFor();
		await page.wait(200);
		return middleOf("#handles polygon.box");
	};
	const typing = async (what) => {
		await page.until(() => document.activeElement?.id === "typed-in" && document.querySelector("#type-in")?.style.display === "", what);
		await page.wait(100);
	};
	const field = () => tab.evaluate(() => {
		const { value, selectionStart: from, selectionEnd: to } = document.querySelector("#typed-in");
		return { value, from, to, taken: value.slice(from, to) };
	});
	const beside = () => tab.evaluate(() => document.querySelector('#settings [data-key="words"] textarea')?.value);
	/** Marks the letters from one index to another, and counts the white points of all letters that are drawn, and those of them that the mark covers. */
	const marked = (from, to, slack = 3) => tab.evaluate(async ([from, to, slack]) => {
		document.querySelector("#typed-in").setSelectionRange(from, to);
		for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
		const { width, height } = document.getElementById("preview").getBoundingClientRect();
		const [wide, high] = [Math.round(width), Math.round(height)];
		const ink = new OffscreenCanvas(wide, high).getContext("2d");
		ink.drawImage(await editor.still({ width: wide, height: high }), 0, 0);
		const { data } = ink.getImageData(0, 0, wide, high);
		const path = new Path2D(document.querySelector("#type-in .marks").getAttribute("d"));
		ink.lineWidth = slack;
		let [all, inside] = [0, 0];
		for (let y = 0; y < high; y++)
			for (let x = 0; x < wide; x++) {
				const i = (y * wide + x) * 4;
				if (Math.min(data[i], data[i + 1], data[i + 2]) < 128) continue;
				all++;
				if (ink.isPointInPath(path, x + 0.5, y + 0.5) || slack && ink.isPointInStroke(path, x + 0.5, y + 0.5)) inside++;
			}
		return all ? inside / all : -1;
	}, [from, to, slack]);
	/** Every letter lies under the mark over all of them, none under the mark of a space, and a word has its share. */
	const fits = async (what, words, space) => {
		const { length } = (await field()).value;
		const whole = await marked(0, length);
		if (!(whole > 0.97)) throw Error(`${what}: ${whole} of the letters lie under the mark over all`);
		const none = await marked(...space, 0);
		if (!(none >= 0 && none < 0.03)) throw Error(`${what}: ${none} of the letters lie under the mark of a space`);
		const shares = [];
		for (const word of words) shares.push(await marked(...word));
		const sum = shares.reduce((a, b) => a + b, 0);
		if (Math.min(...shares) < 0.03 || sum < 0.95 || sum > 1.08) throw Error(`${what}: the words have ${shares.join(" and ")} of the letters`);
		return shares.map((share) => share.toFixed(2)).join(" and ");
	};

	await check("one types in a turned text that flies in: it is whole, and the marks lie on its letters", async () => {
		const coming = { "animation.in": "letters-pop", "animation.inDuration": 2 };
		await page.openProject(empty("Turned", WIDE, [clip("x", "Greeting", TEXT, 0, 4000, white("Ayo kita", { fontSize: 11, textAlign: "right", "transform.positionX": 420, "transform.rotate": 20, "transform.scaleX": 1.3, "transform.scaleY": 1.3, ...coming }))]));
		await page.go(0.2);
		await page.wait(300);
		await twice(await taken("Greeting"));
		await typing("typing to begin");
		equal((await field()).taken, "Ayo kita", "what is marked at first");
		const { playhead } = await page.report();
		const first = await fits("before", [[0, 3], [4, 8]], [3, 4]);
		await page.look("typing-turned-marked");
		await page.key("End");
		await tab.keyboard.press("Enter");
		await tab.keyboard.type("Gas s! d ");
		await page.wait(200);
		const words = "Ayo kita\nGas s! d ";
		equal((await field()).value, words, "what is typed");
		equal((await texts())[0].params.content, words, `the words of the project meanwhile (${await note()})`);
		equal(await beside(), words, "the field beside it");
		await page.look("typing-turned");
		const then = await fits("two lines", [[0, 3], [4, 8], [9, 12], [13, 15], [16, 17]], [12, 13]);
		const now = await page.report();
		equal(`${now.playhead} ${now.playing} ${now.clips}`, `${playhead} false 1`, "the moment, whether it plays, and the clips");
		// From line to line by the lines of the picture.
		await tab.evaluate(() => document.querySelector("#typed-in").setSelectionRange(2, 2));
		await page.key("ArrowDown");
		const { from } = await field();
		if (from < 9) throw Error(`the caret is at ${from} after the arrow down`);
		await page.key("ArrowUp");
		await page.key("Home");
		await page.key("Shift+End");
		equal((await field()).taken, "Ayo kita", "the line between Home and Shift+End");
		await page.key("Escape");
		await page.key("Control+z");
		equal((await texts())[0].params.content, "Ayo kita", "after one undo");
		return `${first}; ${then}`;
	});

	await check("the marks lie on letters that join, and on emoji, from right to left too", async () => {
		const arabic = "\u0645\u0631\u062D\u0628\u0627 \u064A\u0627 \u0635\u062F\u064A\u0642\u064A";
		await page.openProject(empty("Joined", WIDE, [clip("x", "Words", TEXT, 0, 4000, white(arabic, { fontSize: 14 }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		const shares = await fits("Arabic", [[0, 5], [6, 8], [9, 14]], [5, 6]);
		await marked(0, 5);
		await page.look("typing-arabic");
		// The first word is at the right.
		const at = async (...span) => {
			await marked(...span);
			return tab.evaluate(() => document.querySelector("#type-in .marks").getBoundingClientRect().left);
		};
		const [first, last] = [await at(0, 5), await at(9, 14)];
		if (!(first > last)) throw Error(`the first word begins at ${first}, the last at ${last}`);
		// Within a word that is drawn in one piece.
		const half = await marked(0, 2);
		if (!(half > 0.03 && half < (await marked(0, 5)))) throw Error(`two letters have ${half}`);
		await tab.evaluate(() => document.querySelector("#typed-in").select());
		await tab.keyboard.insertText("Hai \u{1F44D}\u{1F3FD} ok");
		await page.wait(200);
		await fits("with an emoji", [[0, 3], [9, 11]], [3, 4]).catch((error) => {
			// Some fonts have white in an emoji.
			if (!/have/.test(error.message)) throw error;
		});
		await tab.evaluate(() => document.querySelector("#typed-in").setSelectionRange(8, 8));
		await page.key("Backspace");
		equal((await field()).value, "Hai  ok", "after the emoji was deleted with one press");
		await page.key("Escape");
		return shares;
	});

	await check("a press puts the caret between two letters, two take a word, three all, and a drag marks", async () => {
		await page.openProject(empty("Presses", WIDE, [clip("x", "Words", TEXT, 0, 4000, white("Satu dua tiga", { fontSize: 14 }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		const spotOf = async (from, to) => {
			await marked(from, to);
			return tab.evaluate(() => {
				const { left, right, top, height } = document.querySelector("#type-in .marks").getBoundingClientRect();
				return [left, right, top + height / 2];
			});
		};
		const [left, right, y] = await spotOf(5, 8);
		const press = async (x, times = 1, more = {}) => {
			await page.wait(600);
			await tab.mouse.click(x, y, { clickCount: 1, ...more });
			for (let i = 1; i < times; i++) await tab.mouse.click(x, y);
			await page.wait(100);
			return field();
		};
		const one = await press(right - 1);
		equal(`${one.from} ${one.to}`, "8 8", "the caret after a press behind the second word");
		await page.look("typing-caret");
		equal((await press((left + right) / 2, 2)).taken, "dua", "after two presses");
		equal((await press((left + right) / 2, 3)).taken, "Satu dua tiga", "after three");
		await page.wait(600);
		await tab.mouse.move(left + 1, y);
		await tab.mouse.down();
		await tab.mouse.move(right - 1, y, { steps: 4 });
		await tab.mouse.up();
		equal((await field()).taken, "dua", "after a drag over it");
		await tab.keyboard.type("lima");
		await page.wait(100);
		equal((await texts())[0].params.content, "Satu lima tiga", `the words (${await note()})`);
		// Steps back inside of the typing are about letters.
		await page.key("Control+z");
		const back = (await field()).value;
		if (back === "Satu lima tiga") throw Error("Ctrl+Z took no letter back");
		equal(await tab.locator("#typed-in").count(), 1, "fields over the picture after Ctrl+Z");
		await page.wait(100);
		equal((await texts())[0].params.content, back, "the words of the project then");
		// A press on the ground of the picture ends it, and goes where it is meant.
		const ground = await tab.locator("#preview").boundingBox();
		await page.click(ground.x + 12, ground.y + ground.height - 12);
		equal(await tab.locator("#typed-in").count(), 0, "fields over the picture after a press beside it");
		equal((await page.report()).selected, 0, "selected clips after it");
	});

	await check("what an input method writes is seen while it is written", async () => {
		await page.openProject(empty("Method", WIDE, [clip("x", "Words", TEXT, 0, 4000, white("Hai", { fontSize: 14 }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		await page.key("End");
		const wire = await tab.context().newCDPSession(tab);
		await wire.send("Input.imeSetComposition", { text: "\u306B\u307B", selectionStart: 2, selectionEnd: 2 });
		await page.wait(200);
		equal((await texts())[0].params.content, "Hai\u306B\u307B", "the words while they are written");
		if (!(await tab.getAttribute("#type-in .unfinished", "d"))) throw Error("no line under what is written");
		await page.look("typing-method");
		await wire.send("Input.insertText", { text: "\u65E5\u672C" });
		await page.wait(200);
		equal((await field()).value, "Hai\u65E5\u672C", "the words then");
		equal(await tab.getAttribute("#type-in .unfinished", "d"), "", "the line under it");
		await page.key("Escape");
		equal((await texts())[0].params.content, "Hai\u65E5\u672C", "the words afterwards");
	});

	await check("a text without a letter is seen empty and goes away, and one undo brings it back", async () => {
		await page.openProject(empty("Empty", WIDE, [clip("x", "Words", TEXT, 0, 4000, white("Judul", { "background.enabled": true, "background.color": "#2050ff" }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		await page.key("Backspace");
		await page.wait(200);
		equal(await beside(), "", "the field beside it");
		await page.look("typing-empty");
		// Typed on: it is a text again.
		await tab.keyboard.type("Ya");
		await page.wait(200);
		equal((await texts())[0].params.content, "Ya", "the words after all were deleted and more typed");
		await page.key("Control+a");
		await page.key("Backspace");
		await page.key("Escape");
		equal((await texts()).length, 0, `texts afterwards (${await note()})`);
		await page.key("Control+z");
		equal((await texts())[0]?.params.content, "Judul", "the words after one undo");
	});

	await check("a caption keeps the times of its words, and a locked text and one in 3D are not typed in there", async () => {
		const spoken = ["Nobody", "saw", "that."].map((text, i) => ({ text, start: i / 2, end: (i + 1) / 2 }));
		const made = empty("Kinds", WIDE, [
			clip("k", "Caption", TEXT, 0, 2000, { ...white("Nobody saw that.", { fontSize: 8, "caption.reveal": true }), trimStart: 0, trimEnd: 0, caption: { words: spoken } }),
			clip("l", "Locked", TEXT, 2000, 2000, { ...white("Tetap"), locked: true }),
			clip("d", "Deep", TEXT, 4000, 2000, white("Dalam", { "text3d.enabled": true, "text3d.depth": 20 })),
		]);
		await page.openProject(made);
		await page.go(0.1);
		await page.wait(300);
		await twice(await taken("Caption"));
		await typing("typing in the caption");
		await fits("a caption", [[0, 6], [7, 10], [11, 16]], [6, 7]);
		await tab.evaluate(() => document.querySelector("#typed-in").setSelectionRange(7, 10));
		await tab.keyboard.type("heard");
		await page.key("Escape");
		const [caption] = await texts();
		equal(caption.params.content, "Nobody heard that.", `the words of the caption (${await note()})`);
		equal(caption.caption.words.map(({ text, start, end }) => `${text} ${start} ${end}`).join(), "Nobody 0 0.5,heard 0.5 1,that. 1 1.5", "its words and their times");
		await page.go(3);
		await page.wait(300);
		await twice(await middleOf("#preview"));
		await page.wait(700);
		equal(await tab.locator("#typed-in").count(), 0, "fields over the locked text");
		if (!/lock/i.test(await note())) throw Error(`nothing says that it is locked: ${await note()}`);
		await page.go(5);
		await page.wait(600);
		await twice(await middleOf("#preview"));
		await page.wait(500);
		equal(await tab.locator("#typed-in").count(), 0, "fields over the text in 3D");
		equal(await inHand(), "Dalam", "what is marked beside the picture");
	});

	const content = async (at = 0) => (await texts())[at]?.params.content;

	await check("an ordinary caption is typed in where one presses", async () => {
		const words = ["Nobody", "saw", "that."].map((text, i) => ({ text, start: i / 2, end: (i + 1) / 2 }));
		await page.openProject(empty("Plain", WIDE, [clip("k", "Caption", TEXT, 0, 2000, { ...white("Nobody saw that.", { fontSize: 8 }), trimStart: 0, trimEnd: 0, caption: { words } })]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Caption"));
		await typing("typing in the caption");
		await fits("the caption", [[0, 6], [7, 10], [11, 16]], [6, 7]);
		await marked(7, 10);
		const { x, y, width, height } = await tab.locator("#type-in .marks").boundingBox();
		await page.wait(600);
		await tab.mouse.click(x + width - 1, y + height / 2);
		await tab.keyboard.type("n");
		await page.key("Escape");
		equal(await content(), "Nobody sawn that.", "the words");
	});

	await check("a letter that was typed before one can type is not lost, and frees the keys", async () => {
		await page.openProject(empty("Early", WIDE));
		await page.go(0);
		await page.press("Text", "#tabs");
		await page.press("Add text", "#bin");
		await page.wait(400);
		// All of it before the next picture of the screen.
		const opened = await tab.evaluate(() => {
			const press = (key) => {
				const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
				(document.activeElement ?? document.body).dispatchEvent(event);
				return event.defaultPrevented;
			};
			press("H");
			press("i");
			const isOpen = document.querySelector("#type-in")?.style.display === "";
			press("Escape");
			return isOpen;
		});
		equal(opened, false, "whether one could type already");
		await page.wait(300);
		equal(await content(), "Hi", `the words (${await note()})`);
		// A letter is the field's in which it is typed.
		const lines = tab.locator('#settings [data-key="words"] textarea');
		await lines.click();
		await tab.keyboard.press("Control+End");
		await tab.keyboard.type(" s d");
		equal(await lines.inputValue(), "Hi s d", "a field afterwards");
		await page.key("Escape");
	});

	await check("another window does not end it, and the page that goes keeps the words", async () => {
		await page.openProject(empty("Away", WIDE, [clip("x", "Words", TEXT, 0, 4000, white("Judul", { fontSize: 14 }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		await page.key("Backspace");
		// What a field hears when its window loses the keys.
		await tab.evaluate(() => {
			const field = document.querySelector("#typed-in");
			field.dispatchEvent(new FocusEvent("blur"));
			window.dispatchEvent(new Event("blur"));
		});
		await page.wait(200);
		equal(await tab.locator("#typed-in").count(), 1, "fields over the picture");
		equal((await texts()).length, 1, "texts");
		await tab.keyboard.type("Salin");
		await page.wait(100);
		// As a page that the browser sets aside: one that is gone for good shuts its module as well.
		await tab.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
		equal(await tab.locator("#typed-in").count(), 0, "fields over the picture when the page goes");
		equal(await content(), "Salin", "the words");
		await page.key("Control+z");
		equal(await content(), "Judul", "the words after one undo");
	});

	await check("words that somebody else writes meanwhile are taken over, until one types", async () => {
		await page.openProject(empty("Others", WIDE, [clip("x", "Words", TEXT, 0, 4000, white("Lama", { fontSize: 12 }))]));
		await page.go(1);
		await page.wait(300);
		await twice(await taken("Words"));
		await typing("typing to begin");
		await page.key("End");
		// A change of the project that does not come from this field.
		await tab.evaluate(() => editor.send({ kind: "panel", place: "settings", feature: "text", does: "typed", key: "words", text: "Baru sekali", held: false }));
		await page.wait(200);
		equal((await field()).value, "Baru sekali", "what one types in");
		await page.key("End");
		await tab.keyboard.type("!");
		await page.key("Escape");
		equal(await content(), "Baru sekali!", "the words");
	});

	await check("the right button offers the menu of a field, and a text of a group is typed in alone", async () => {
		await page.openProject(empty("Group", WIDE, [clip("x", "One", TEXT, 0, 4000, white("Satu", { fontSize: 14 })), clip("y", "Two", TEXT, 4000, 2000, white("Dua"))].map((one) => ({ ...one, groupId: "g" }))));
		await page.go(1);
		await page.wait(300);
		const at = await middleOf("#preview");
		await page.click(...at);
		equal((await page.report()).selected, 2, "selected clips after one press");
		await page.wait(600);
		await twice(at);
		await typing("typing to begin");
		equal((await page.report()).selected, 1, "selected clips while one types");
		await tab.evaluate(() => window.addEventListener("contextmenu", ({ target, defaultPrevented }) => (window.menuOf = `${target.id} ${defaultPrevented}`), { once: true }));
		await tab.mouse.click(...at, { button: "right" });
		equal(await tab.evaluate(() => window.menuOf), "typed-in false", "whose menu came, and whether it was kept away");
		await tab.mouse.move(at[0] + 3, at[1]);
		await page.wait(100);
		equal((await field()).taken, "Satu", "what is marked then");
		await tab.keyboard.type("Tiga");
		await page.key("Escape");
		equal(`${await content()} ${await content(1)}`, "Tiga Dua", "the words of both");
	});

	await check("on a phone one types over the keyboard, and sees the whole text", async () => {
		const phone = await first.another({ film: true, project: empty("Phone", TALL, [clip("x", "Words", TEXT, 0, 4000, white("Pagi", { fontSize: 7, "transform.positionY": 700 }))]), hand: [390, 844], sharpness: 2, prepare: () => {
			window.backs = new Set();
			window.CloseWatcher = class {
				constructor() {
					backs.add(this);
				}
				destroy() {
					backs.delete(this);
				}
			};
		} });
		const backs = () => phone.tab.evaluate(() => window.backs.size);
		try {
			const hand = new Hand(phone);
			await phone.go(1);
			await phone.wait(500);
			const where = () => phone.tab.evaluate(() => {
				const box = (one) => {
					const { left, top, right, bottom, height } = document.querySelector(one).getBoundingClientRect();
					return { left, top, right, bottom, height };
				};
				return { preview: box("#preview"), text: document.querySelector("#type-in") ? box("#type-in .box") : null, field: document.activeElement.id };
			});
			const { preview } = await where();
			const spot = [(preview.left + preview.right) / 2, preview.top + preview.height * (0.5 + 700 / 1920)];
			// A finger comes down a second time near the first place, not on it.
			await phone.tab.touchscreen.tap(...spot);
			await phone.tab.touchscreen.tap(spot[0] + 12, spot[1] + 3);
			await phone.until(() => document.activeElement?.id === "typed-in" && document.querySelector("#type-in")?.style.display === "", "typing to begin on the phone");
			equal(await backs(), 1, "ways back while one types");
			// The keyboard comes.
			await phone.tab.setViewportSize({ width: 390, height: 480 });
			await phone.wait(600);
			await phone.tab.keyboard.type("Selamat");
			await phone.tab.keyboard.press("Enter");
			await phone.tab.keyboard.type("pagi");
			await phone.wait(300);
			await phone.look("typing-phone");
			const now = await where();
			equal(now.field, "typed-in", "where one types");
			const isInside = now.text.top >= now.preview.top && now.text.bottom <= now.preview.bottom && now.text.left >= now.preview.left && now.text.right <= now.preview.right;
			if (!isInside || now.preview.bottom > 480) throw Error(`the text is at ${now.text.top} to ${now.text.bottom}, the picture ends at ${now.preview.bottom}`);
			if (!(now.preview.height > 200)) throw Error(`the picture is only ${now.preview.height} high`);
			const shown = await phone.tab.evaluate(() => document.getElementById("sheet")?.getClientRects().length ?? 0);
			equal(shown, 0, "sheets over the timeline");
			// Beside the text, on the picture.
			await hand.tap((now.preview.left + now.preview.right) / 2, now.preview.top + 20);
			await phone.tab.setViewportSize({ width: 390, height: 844 });
			await phone.wait(400);
			equal(await phone.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].params.content), "Selamat\npagi", "the words");
			equal((await where()).preview.height, preview.height, "how high the picture is afterwards");
			equal(await backs(), 0, "ways back afterwards");
			// The phone's way back ends it, with what was typed.
			await phone.tab.touchscreen.tap(...spot);
			await phone.tab.touchscreen.tap(...spot);
			await phone.until(() => document.activeElement?.id === "typed-in" && document.querySelector("#type-in")?.style.display === "", "typing to begin once more");
			await phone.tab.keyboard.type("Malam");
			await phone.wait(200);
			await phone.tab.evaluate(() => {
				const [one] = window.backs;
				window.backs.delete(one);
				one.onclose();
			});
			await phone.wait(300);
			equal(await phone.tab.evaluate(() => !!document.getElementById("typed-in")), false, "a field after the way back");
			equal(await phone.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].params.content), "Malam", "the words after the way back");
			await phone.noErrors();
		} finally {
			await phone.close();
		}
	});

	await check("a title at the top edge has its handle for turning under it, and is pulled back at its middle", async () => {
		await page.openProject(empty("Top", WIDE, [clip("x", "Title", TEXT, 0, 4000, white("Judul", { "transform.positionY": -470 }))]));
		await page.go(1);
		await page.wait(300);
		const preview = await tab.locator("#preview").boundingBox();
		const at = (x, y) => [preview.x + preview.width * x, preview.y + preview.height * y];
		await page.click(...at(0.5, 0.06));
		const box = await tab.locator("#handles polygon.box").boundingBox();
		const turner = await tab.locator('#handles [data-handle="turn"]').boundingBox();
		await page.look("top");
		if (turner.y < box.y + box.height) throw Error(`the handle is at ${turner.y}, and the title ends at ${box.y + box.height}`);
		const hold = async (from, to) => {
			await tab.mouse.move(...from);
			await tab.mouse.down();
			await tab.mouse.move(...to, { steps: 6 });
			await tab.mouse.up();
			await page.wait(200);
		};
		await hold([box.x + box.width / 2, box.y + box.height / 2], at(0.5, 0.5));
		const [{ params }] = await texts();
		equal(params["transform.rotate"] ?? 0, 0, "how far it is turned");
		if (Math.abs(params["transform.positionY"]) > 60) throw Error(`it stands at ${params["transform.positionY"]}`);
		const above = await middleOf('#handles [data-handle="turn"]');
		const now = await tab.locator("#handles polygon.box").boundingBox();
		if (above[1] > now.y) throw Error("the handle stays under it where there is room above");
		await hold(above, [above[0] + 40, above[1] + 10]);
		const turned = (await texts())[0].params["transform.rotate"];
		if (!(turned > 5 && turned < 90)) throw Error(`the handle turns it by ${turned}`);
	});

	await check("a text that goes over the edge of the frame says so until it is back inside", async () => {
		await page.openProject(empty("Edge", TALL, [clip("x", "Title", TEXT, 0, 4000, white("Judul", { "transform.positionX": 480 })), clip("y", "Below", TEXT, 4000, 2000, white("Di dalam"))]));
		await page.go(1);
		await page.wait(300);
		const preview = await tab.locator("#preview").boundingBox();
		await page.click(preview.x + preview.width * 0.94, preview.y + preview.height / 2);
		const line = tab.locator("#outside:visible");
		await line.waitFor({ timeout: 3000 });
		equal(await line.textContent(), "Part of this text is outside the frame", "what is said");
		await page.look("outside");
		const box = await tab.locator("#handles.outside polygon.box").boundingBox();
		// By its part that is still to be seen.
		const from = [Math.max(box.x + 6, preview.x + 6), box.y + box.height / 2];
		await tab.mouse.move(...from);
		await tab.mouse.down();
		await tab.mouse.move(from[0] - preview.width * 0.35, from[1], { steps: 8 });
		await tab.mouse.up();
		await page.wait(300);
		equal(await tab.locator("#outside:visible").count(), 0, "lines once it is inside");
		await page.key("Control+z");
		await line.waitFor({ timeout: 3000 });
		await page.key("Escape");
		await line.waitFor({ state: "hidden", timeout: 3000 });
	});

	await check("a text that leaves letter by letter or word by word goes from its first to its last", async () => {
		const leaves = (id, start, kind) => clip(id, kind, TEXT, start, 2000, white("Satu dua tiga", { fontSize: 10, "animation.out": kind, "animation.outDuration": 0.8 }));
		await page.openProject(empty("Leaves", WIDE, [leaves("a", 0, "letters"), leaves("b", 2000, "words-pop")]));
		for (const [end, kind] of [[2, "letters"], [4, "words-pop"]]) {
			const whole = await letters(end - 1, `${kind}-whole`);
			const early = await letters(end - 0.7, `${kind}-early`);
			const late = await letters(end - 0.25, `${kind}-late`);
			const last = await letters(end - 0.04, `${kind}-last`);
			const wide = whole.right - whole.left;
			if (early.count < whole.count * 0.6) throw Error(`${kind}: ${early.count} of ${whole.count} points are left when it begins to leave`);
			if (!(late.left > whole.left + wide * 0.3) || Math.abs(late.right - whole.right) > 0.03) throw Error(`${kind}: late it goes from ${late.left} to ${late.right}, whole from ${whole.left} to ${whole.right}`);
			if (last.count > whole.count * 0.2) throw Error(`${kind}: ${last.count} of ${whole.count} points are there at the end`);
		}
	});

	/** A caption that lasts a second for each of its words, one after the other. */
	const caption = (id, content, start, more = {}) => {
		const words = content.split(" ").map((text, i) => ({ text, start: i, end: i + 0.9 }));
		return clip(id, content, TEXT, start, words.length * 1000, { trimStart: 0, trimEnd: 0, caption: { words, approximate: false }, params: { content, color: "#ffffff", fontSize: 5, "caption.maxWidth": 810, "transform.positionY": 448, ...more } });
	};
	const places = async () => Object.fromEntries((await texts()).map(({ id, params }) => [id, ["transform.positionX", "transform.positionY", "transform.scaleX"].map((key) => Math.round((params[key] ?? (key.includes("scale") ? 1 : 0)) * 100) / 100)]));
	const pull = async (from, [dx, dy]) => {
		await tab.mouse.move(...from);
		await tab.mouse.down();
		await tab.mouse.move(from[0] + dx, from[1] + dy, { steps: 6 });
		await tab.mouse.up();
		await page.wait(250);
	};

	await check("a caption that is dragged or sized in the picture takes the others of its track along, in one step, and one that is changed by itself goes alone", async () => {
		await page.openProject(empty("Captions", TALL, [caption("a", "satu dua", 0), caption("b", "tiga", 2000, { "transform.positionY": 480 }), caption("c", "empat", 3000, { "text.alone": true })]));
		await page.go(1);
		await page.wait(300);
		const before = await places();
		const preview = await tab.locator("#preview").boundingBox();
		const [x, y] = [preview.x + preview.width / 2, preview.y + preview.height * (0.5 + 448 / 1920)];
		await page.click(x, y);
		await pull([x, y], [0, -60]);
		const moved = await places();
		const by = moved.a[1] - before.a[1];
		if (!(by < -100)) throw Error(`the one in the hand went ${by} (${await note()})`);
		equal(moved.b[1] - before.b[1], by, "how far the next one went");
		equal(moved.c[1], before.c[1], "the place of the one that is changed by itself");
		await pull(await middleOf('#handles [data-handle="bottom-right"]'), [24, 8]);
		const sized = await places();
		if (!(sized.a[2] > 1.05)) throw Error(`its size is ${sized.a[2]}`);
		equal(sized.b[2], sized.a[2], "the size of the next one");
		equal(sized.c[2], 1, "the size of the one that is changed by itself");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(JSON.stringify(await places()), JSON.stringify(before), "the places after two steps back");
	});

	await check("a word of a caption that is too long for the frame has room at both sides", async () => {
		await page.openProject(empty("Long word", TALL, [caption("a", "ini Donaudampfschifffahrtsgesellschaftskapitän", 0, { "caption.activeEnabled": true, "caption.activeColor": "#ffffff", "caption.activeScale": 1.2 })]));
		// While it is said it is larger.
		const { left, right } = await letters(1.5, "long-word");
		if (left < 0.03 || right > 0.97) throw Error(`the letters go from ${left} to ${right} of the width`);
		if (right - left < 0.85) throw Error(`they are smaller than they have to be: ${right - left} of the width`);
	});

	await check("a long word of a caption that fits also while it is said keeps its size", async () => {
		const wide = async (more) => {
			await page.openProject(empty("Fitting word", TALL, [caption("a", "ini pertanggungjawaban", 0, { fontSize: 4.7, "caption.activeColor": "#ffffff", ...more })]));
			// While the word before it is said.
			const { left, right } = await letters(0.5, "fitting-word");
			return right - left;
		};
		const own = await wide({});
		if (own < 0.78 || own > 0.88) throw Error(`the word is ${own} of the width: too little or too much to tell`);
		equal(await wide({ "caption.activeEnabled": true, "caption.activeScale": 1.1 }), own, "its share of the width where it grows while it is said");
		equal(await wide({ "caption.activeScale": 1.5 }), own, "its share of the width where no word is lit");
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
