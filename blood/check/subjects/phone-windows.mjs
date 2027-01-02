import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { SAMPLE } from "../lib/project.mjs";
import { knocks, wav } from "../lib/sounds.mjs";

export const seconds = 180;

const key = (row, name) => `#${row} [data-key="${name}"]`;

/** What lies over the editor, on the smallest phone, in a project of the server that is open on a computer too. */
export default async function (computer, check, { steps }) {
	const id = `phone-${Date.now()}`;
	await steps.make(id, JSON.stringify(SAMPLE));
	// The files of its clips are missing. These are there.
	steps.fill(id, [1, 2, 3].map((n) => ({ id: `s${n}`, name: `sound ${n}.wav`, kind: "audio", duration: 2, bytes: wav(2, knocks) })));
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

	await check("a part is picked by what is said, from one line up to another, and the button that fetches stays on the screen", async () => {
		await tab.route("**/media/**", (route) => {
			const sent = JSON.parse(/^\{/.test(route.request().postData() ?? "") ? route.request().postData() : "{}");
			if (sent.do === "link") return route.fulfill({ json: { ok: true, title: "A long evening with everybody, and a name that goes on", by: "Ann", duration: 7200, captions: true } });
			const said = Array.from({ length: 40 }, (_, i) => [i * 10 + 2, i * 10 + 8, `line ${i} of what was said that evening`]);
			return sent.do === "said" ? route.fulfill({ json: { ok: true, said } }) : route.fallback();
		});
		if (!(await box("#bin .tile"))) await hand.press(key("bar", "open media"));
		await page.wait(250);
		await hand.press('#bin [data-key="link"] input');
		await tab.keyboard.press("Control+a");
		await tab.keyboard.type("https://videos.test/evening");
		await tab.keyboard.press("Enter");
		await tab.locator("#links .ways button").first().waitFor({ timeout: 10000 });
		await hand.press("#links .ways button");
		await tab.locator("#links .parts li").first().waitFor({ timeout: 10000 });
		const times = () => tab.evaluate(() => [...document.querySelectorAll("#links .rows input")].map(({ value }) => value).join("-"));
		await hand.press("#links .parts li:nth-child(2) button");
		equal(await times(), "0:11-0:19", "one line");
		await hand.press("#links .seek button");
		await hand.press("#links .parts li:nth-child(3) button");
		equal(await times(), "0:11-0:29", "up to the next one");
		await fits("#links");
		await fits("#links .go");
		await page.look("link-part");
		await hand.press("#links header button");
		await page.wait(200);
		await gone("#links");
		await tab.unroute("**/media/**");
	});

	await check("a long press on a file opens its menu, and does nothing else", async () => {
		if (!(await box("#bin .tile"))) await hand.press(key("bar", "open media"));
		await page.wait(250);
		await tab.evaluate(() => document.querySelector("#bin .tile").scrollIntoView({ block: "center" }));
		await page.wait(200);
		const [left, top] = await box("#bin .tile");
		const { clips } = await page.report();
		await tab.evaluate(() => {
			window.heard = [];
			for (const name of ["pointerdown", "pointerup", "pointercancel", "contextmenu", "dragstart", "click", "toggle"]) window.addEventListener(name, ({ target }) => heard.push(`${name} ${target.id || target.className || target.localName}`), true);
		});
		await hand.hold(left + 30, top + 24, 650);
		await page.wait(300);
		if (!(await box("#tile-menu"))) throw Error(`no menu after ${await tab.evaluate(() => heard.join(", "))}`);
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

	await check("several files that are gone have a menu that looks for them", async () => {
		await tab.evaluate(async () => (await import("./projects.js")).lookAgain());
		if (!(await box("#bin .tile"))) await hand.press(key("bar", "open media"));
		await page.wait(250);
		await hand.hold(...(await hand.where("#bin .tile[data-many] .face")), 650);
		await page.wait(300);
		await hand.press("#tile-menu button");
		await hand.press("#bin .tile[data-many]:not([aria-pressed]) .face");
		await hand.press(key("chosen", "chosen menu"));
		await fits("#tile-menu");
		await tab.locator("#tile-menu button", { hasText: "Sambungkan lagi" }).waitFor({ timeout: 3000 });
		await page.look("menu-of-gone-files");
		await tab.keyboard.press("Escape");
		await hand.press(key("chosen", "chosen none"));
		await gone("#chosen");
	});

	await check("after a long press each tap chooses one more file, and they go on the timeline as one step", async () => {
		await page.haveFiles();
		if (!(await box("#bin .tile"))) await hand.press(key("bar", "open media"));
		await page.wait(250);
		const files = await tab.evaluate(() => [...document.querySelectorAll("#bin .tile[data-many]")].map((one) => one.dataset.key).filter((key) => /^s\d$/.test(key)));
		const tile = (i) => `#bin .tile[data-key="${files[i]}"] .face`;
		const said = () => tab.evaluate(() => document.querySelector("#chosen span").textContent);
		const { clips } = await page.report();
		await hand.hold(...(await hand.where(tile(0))), 650);
		await page.wait(300);
		await tab.locator("#tile-menu button", { hasText: "Pilih beberapa" }).waitFor({ timeout: 3000 });
		await hand.press("#tile-menu button");
		await fits("#chosen");
		equal(await said(), "1 dipilih", "the row after the menu");
		await hand.press(tile(1));
		await hand.press(tile(2));
		equal(await said(), "3 dipilih", "after two taps");
		await hand.press(tile(2));
		equal(await said(), "2 dipilih", "after a tap on a chosen one");
		await gone("#trimmer");
		// A finger that goes over the files scrolls, and chooses nothing.
		const [x, y] = await hand.where(tile(0));
		await hand.drag([x, y], [x, y - 60]);
		await hand.rests();
		equal(await said(), "2 dipilih", "after scrolling");
		await page.look("files-chosen");
		await hand.press(key("chosen", "chosen menu"));
		await fits("#tile-menu");
		await page.look("menu-of-files");
		await tab.keyboard.press("Escape");
		await gone("#tile-menu");
		await hand.press(key("chosen", "chosen add"));
		await page.until((count) => editor.report().clips === count, "the clips", 10000, clips + 2);
		await gone("#chosen");
		if (await box("#sheet")) await hand.press(key("sheet", "close"));
		await hand.press(key("player", "undo"));
		equal((await page.report()).clips, clips, "clips after one undo");
		await hand.press(key("bar", "open media"));
		await page.wait(250);
		const chooseFirst = async () => {
			await hand.hold(...(await hand.where(tile(0))), 650);
			await page.wait(300);
			await hand.press("#tile-menu button");
		};
		await chooseFirst();
		equal(await said(), "1 dipilih", "the row before its file goes");
		await tab.evaluate(async (id) => (await import("./media.js")).media.remove(id), files[0]);
		await page.wait(300);
		await gone("#chosen");
		await page.haveFiles();
		// The way out without doing anything.
		await chooseFirst();
		await hand.press(key("chosen", "chosen none"));
		await gone("#chosen");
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

	// The link that leads nowhere.
	page.errors = page.errors.filter((one) => !one.includes("status of 422"));
	await check("no errors in the page of the phone", () => page.noErrors());
	await page.close();

	async function tapClip(name) {
		const { x, y, width, height } = await page.clip(name);
		const right = Math.min(x + width, tab.viewportSize().width);
		await hand.tap((x + right) / 2, y + height / 2);
	}
}
