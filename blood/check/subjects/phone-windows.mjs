import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { SAMPLE } from "../lib/project.mjs";

export const seconds = 120;

const key = (row, name) => `#${row} [data-key="${name}"]`;

/** What lies over the editor, on the smallest phone, in a project of the server that is open on a computer too. */
export default async function (computer, check, { steps }) {
	const id = `phone-${Date.now()}`;
	await steps.make(id, JSON.stringify(SAMPLE));
	await computer.openShared(id);
	const page = await computer.another({ project: null, hand: [360, 740], lang: "id-ID", sharpness: 2 });
	const { tab } = page;
	const hand = new Hand(page);
	await page.openShared(id);
	const { width, height } = tab.viewportSize();
	const box = (selector) =>
		tab.evaluate((selector) => {
			const one = [...document.querySelectorAll(selector)].find((element) => element.getClientRects().length);
			if (!one) return null;
			const { left, top, right, bottom } = one.getBoundingClientRect();
			return [left, top, right, bottom];
		}, selector);
	/** It is there, and all of it is on the screen. */
	const fits = async (selector) => {
		const found = await box(selector);
		if (!found) throw Error(`${selector} is not there`);
		if (found[0] < -1 || found[1] < -1 || found[2] > width + 1 || found[3] > height + 1) throw Error(`${selector} is at ${found}`);
		return found;
	};
	const gone = async (selector) => equal(await box(selector), null, `${selector} is still there`);

	await check("what is done on the phone is on the computer at once, and the other way", async () => {
		await tapClip("Boss fight");
		await hand.press(key("bar", "delete"));
		equal((await page.report()).clips, 9, "clips on the phone");
		await page.settled();
		await computer.until(() => editor.report().clips === 9, "the step on the computer");
		await hand.press(key("player", "undo"));
		equal((await page.report()).clips, 10, "clips after undo");
		await page.settled();
		await computer.until(() => editor.report().clips === 10, "the undo on the computer");
	});

	await check("several clips are selected by one press each", async () => {
		await tapClip("Opening");
		await hand.press(key("bar", "gather"));
		await tapClip("Title");
		equal((await page.report()).selected, 2, "selected clips");
		await page.look("more-selected");
		await hand.press(key("bar", "leave"));
		equal((await page.report()).selected, 0, "selected clips after the way back");
	});

	await check("the page of the projects fits, and its lines can be pressed", async () => {
		await hand.press(key("head", "menu"));
		await page.wait(250);
		await page.look("project-menu");
		await hand.press(key("menu", "projects"));
		await page.wait(500);
		await fits("#projects");
		await page.look("projects");
		await hand.press("#projects header button");
		await page.wait(200);
		await gone("#projects");
	});

	await check("the windows of the settings menu fit", async () => {
		for (const name of ["rules", "storage"]) {
			await hand.press(key("head", "gear"));
			await page.wait(200);
			await hand.press(key("menu", name));
			await page.wait(500);
			await fits(`#${name}`);
			await page.look(name);
			await hand.press(`#${name} header button`);
			await page.wait(200);
			await gone(`#${name}`);
		}
	});

	await check("a link is asked for in a window that fits, and its field stays above the keyboard", async () => {
		await hand.press(key("bar", "open media"));
		await page.wait(250);
		await page.look("files");
		await hand.press('#bin [data-key="link"] input');
		await tab.keyboard.type("http://127.0.0.1:9/nothing.mp4");
		await tab.keyboard.press("Enter");
		await page.wait(600);
		await fits("#links");
		await tab.setViewportSize({ width, height: height - 280 });
		await page.wait(400);
		const found = await box("#links .top input");
		if (!found || found[1] < 0 || found[3] > height - 280) throw Error(`the field is at ${found}`);
		await page.look("link-and-keyboard");
		await tab.setViewportSize({ width, height });
		await page.wait(300);
		await hand.press("#links header button");
		await page.wait(200);
		await gone("#links");
	});

	await check("a press on a file opens it to pick a part, over the preview, with what is said under it", async () => {
		if (!(await box("#bin .tile"))) await hand.press(key("bar", "open media"));
		const { clips } = await page.report();
		await hand.press("#bin .tile .face");
		await page.wait(500);
		const [, , , end] = await fits("#trimmer");
		const player = await box("#player");
		if (end > player[3] + 1) throw Error(`it ends at ${end}, the row under the preview at ${player[3]}`);
		await page.look("part-of-a-file");
		equal((await page.report()).clips, clips, "clips");
		await hand.press("#trimmer header button.signed");
		await page.wait(200);
		await gone("#trimmer");
	});

	await check("a long press on a file opens its menu, and does nothing else", async () => {
		const [left, top] = await box("#bin .tile");
		const { clips } = await page.report();
		await hand.hold(left + 30, top + 24, 650);
		await page.wait(300);
		await fits("#tile-menu");
		await page.look("menu-of-a-file");
		// A press beside it shuts it and is no press on what is there.
		await hand.tap(left + 30, top + 24);
		await page.wait(200);
		await gone("#tile-menu");
		await gone("#trimmer");
		equal((await page.report()).clips, clips, "clips");
		await hand.press(key("sheet", "close"));
	});

	await check("a note is put, written and taken away", async () => {
		await hand.press(key("bar", "note"));
		await page.wait(300);
		await page.look("note");
		const field = (await box("#settings textarea, #details textarea, #details input")) ? null : key("bar", "note text");
		if (field) await hand.press(field);
		await page.wait(300);
		await hand.press("#settings textarea, #details input");
		await tab.keyboard.type("lebih pelan di sini");
		await page.wait(200);
		await page.look("note-written");
		await hand.press(key("sheet", "close"));
		await hand.press(key("bar", "delete"));
	});

	await check("the menu with what only keys do elsewhere moves the time by a frame", async () => {
		const { playhead } = await page.report();
		await hand.press(key("bar", "more"));
		await page.wait(250);
		await page.look("menu-of-the-timeline");
		await hand.press(key("menu", "frame-on"));
		equal((await page.report()).playhead - playhead, 4000, "ticks");
	});

	await check("no errors in the page of the phone", () => page.noErrors());
	await page.close();

	async function tapClip(name) {
		const { x, y, width, height } = await page.clip(name);
		const right = Math.min(x + width, tab.viewportSize().width);
		await hand.tap((x + right) / 2, y + height / 2);
	}
}
