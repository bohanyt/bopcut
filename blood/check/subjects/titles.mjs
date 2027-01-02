// A text by a person's hand in a fresh project: added, opened by two presses in the picture, written and moved there; a
// long one that loses no words, and one that leaves letter by letter. The preview draws the film, so this needs WebGPU.
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, TEXT, track } from "../lib/project.mjs";

export const seconds = 120;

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
		await tab.keyboard.type(LONG);
		await page.key("Escape");
		await tab.mouse.click(...(await middleOf("#preview")));
		await page.wait(300);
		const [written] = await texts();
		equal(written.params.content, LONG, "the words after Escape");
		await page.key("Control+z");
		equal((await texts())[0].params.content, params.content, "the words after undo");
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
