// The words beside the window of a file: growing a part, finding lines, quiet, and moments kept.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 120;

const said = [
	{ text: "so", start: 1, end: 1.2 },
	{ text: "nggak", start: 1.3, end: 1.6 },
	{ text: "mungkin", start: 1.7, end: 2 },
	{ text: "itu", start: 2.1, end: 2.3 },
	{ text: "alpha", start: 2.4, end: 2.7 },
	{ text: "beta", start: 6.8, end: 7.1 },
	{ text: "gamma", start: 7.2, end: 7.5 },
];
const trip = {
	...project("Heard", [scene("s", "Main scene", [], track("t", "Video", "video", [clip("c1", "Talk", video("v1"), 0, 3000)]), [], { isMain: true })]),
	packageData: {
		"moments.kept.m1": {
			media: "v1",
			kind: "video",
			length: 10,
			from: 1.2,
			to: 2.2,
			title: "hook bit",
			state: "kept",
		},
	},
};

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const film = path.join(os.tmpdir(), `heard-talk-${process.pid}.mp4`);
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=10", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", film]);
	const id = "heard-words";
	await steps.make(id, JSON.stringify(trip));
	steps.fill(id, [
		{ id: "v1", name: "talk.mp4", kind: "video", duration: 10, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(film), words: said },
		{ id: "v2", name: "unheard.mp4", kind: "video", duration: 10, width: 320, height: 180, audio: 1, bytes: fs.readFileSync(film) },
	]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	const tile = () => tab.locator('#bin .tile[aria-label^="talk.mp4"]');
	const word = (text) => tab.locator("#trimmer-words span[data-at]", { hasText: new RegExp(`^${text}$`) }).first();
	const openWords = async () => {
		await page.press("Media", "#tabs");
		await tile().dblclick();
		await tab.locator("#trimmer-words p").first().waitFor();
	};
	const partEnds = () =>
		tab.evaluate(() => {
			const bar = document.querySelector("#trimmer .strip");
			const wide = bar.clientWidth;
			const len = Number(bar.ariaValueMax);
			const part = bar.querySelector(".part");
			return [(part.offsetLeft / wide) * len, ((part.offsetLeft + part.clientWidth) / wide) * len];
		});
	const videoAt = () => tab.evaluate(() => document.querySelector("#trimmer video").currentTime);

	await check("Shift and a press on a word grows the part to it from the nearer end", async () => {
		await openWords();
		await word("alpha").click();
		await page.wait(150);
		await word("gamma").click({ modifiers: ["Shift"] });
		await page.wait(200);
		const [from, to] = await partEnds();
		if (Math.abs(from - 2.4) > 0.2 || Math.abs(to - 7.5) > 0.25) throw Error(`expected about 2.4–7.5 s, got ${from.toFixed(2)}–${to.toFixed(2)}`);
		await page.look("shift-word");
	});

	await check("Enter in the search field goes to the next found line and plays it", async () => {
		const search = tab.locator("#trimmer-words input");
		await search.fill("");
		await page.wait(100);
		await search.press("Enter");
		await page.wait(250);
		let at = await videoAt();
		if (at < 0.9 || at > 2.6) throw Error(`first line at ${at}, not near 1 s`);
		equal(await tab.evaluate(() => document.querySelector("#trimmer video").paused), false, "paused after Enter");
		await search.press("Enter");
		await page.wait(250);
		at = await videoAt();
		if (at < 6.7 || at > 8.4) throw Error(`second line at ${at}, not near 6.8 s`);
		await search.press("Shift+Enter");
		await page.wait(250);
		const back = await videoAt();
		if (back < 0.9 || back > 2.6) throw Error(`Shift+Enter at ${back}, not back near 1 s`);
	});

	await check("when nothing on a line matches, the server shows what is close", async () => {
		const search = tab.locator("#trimmer-words input");
		await search.fill("ga mungkin");
		await page.wait(900);
		const hint = tab.locator("#trimmer-words p.hint");
		await hint.waitFor({ timeout: 5000 });
		const said = await hint.innerText();
		if (!/close to it|Yang mirip/i.test(said)) throw Error(`no hint: ${said}`);
		equal(await tab.locator("#trimmer-words p[data-first]:not([hidden])").count(), 1, "lines that are close");
		equal(await tab.locator("#trimmer-words p.silence:not([hidden])").count(), 0, "quiet lines while searching");
		await page.look("search-alike");
		// These two follow each other over the end of a line: written like this all the same.
		await search.fill("alpha beta");
		await page.wait(900);
		equal(await tab.locator("#trimmer-words p[data-first]:not([hidden])").count(), 1, "lines with words that go on in the next");
		equal(await hint.count(), 0, "hints then");
	});

	await check("two words that nobody says, then Escape: all lines are back and the window stays", async () => {
		const search = tab.locator("#trimmer-words input");
		await search.fill("xylofon zebra");
		await tab.locator("#trimmer-words p.hint", { hasText: "Nobody says this" }).waitFor({ timeout: 5000 });
		await search.press("Escape");
		equal(await tab.locator("#trimmer-words p:not([hidden])").count(), 3, "lines after Escape");
		equal(await tab.locator("#trimmer").isVisible(), true, "the window after the first Escape");
	});

	await check("a quiet of three seconds is a line of its own between words", async () => {
		await tab.locator("#trimmer-words input").fill("");
		await page.wait(100);
		const quiet = tab.locator("#trimmer-words p.silence", { hasText: /quiet|hening/ });
		if (!(await quiet.count())) throw Error("no quiet line");
		const second = await quiet.first().getAttribute("data-second");
		const box = await quiet.first().boundingBox();
		await tab.mouse.move(box.x + 60, box.y + box.height / 2);
		await tab.mouse.down();
		await tab.mouse.up();
		await page.wait(300);
		const at = await videoAt();
		if (Math.abs(at - Number(second)) > 0.55) throw Error(`quiet press at ${at}, expected near ${second}`);
	});

	await check("moments kept for the file are marked on the words", async () => {
		await tab.locator("#trimmer-words input").fill("");
		await page.wait(100);
		await page.press("Back", "#trimmer");
		await page.wait(200);
		await openWords();
		equal(await tab.evaluate(() => document.activeElement.id), "trimmer", "who has the keys once it is open");
		const kept = tab.locator("#trimmer-words span.kept");
		await kept.first().waitFor({ timeout: 8000 });
		equal(await kept.first().getAttribute("title"), "hook bit", "title on the mark");
	});

	await check("Keep for later saves the part as a moment", async () => {
		const before = await tab.locator("#trimmer-words span.kept").count();
		await word("beta").click();
		await word("gamma").click({ modifiers: ["Shift"] });
		await page.press("Keep for later", "#trimmer");
		await page.wait(600);
		await page.until((words) => editor.texts().some(({ text }) => text.includes(words)), "Kept for later", 8000, "Kept");
		const after = await tab.locator("#trimmer-words span.kept").count();
		if (after <= before) throw Error(`kept marks ${before} -> ${after}`);
	});

	await check("Shift+Enter keeps the part too, and the window stays", async () => {
		// Another part than the two that are kept: one that is nearly the same takes the place of it.
		const [from, to] = [await word("nggak").boundingBox(), await word("alpha").boundingBox()];
		await tab.mouse.move(from.x + 4, from.y + from.height / 2);
		await tab.mouse.down();
		await tab.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 });
		await tab.mouse.up();
		const kept = () => tab.evaluate(() => Object.keys(JSON.parse(editor.projectText()).packageData ?? {}).filter((key) => key.startsWith("moments.kept.")).length);
		const before = await kept();
		await tab.keyboard.press("Shift+Enter");
		await page.until((count) => Object.keys(JSON.parse(editor.projectText()).packageData ?? {}).filter((key) => key.startsWith("moments.kept.")).length > count, "one more that is kept", 8000, before);
		equal(await tab.locator("#trimmer").isVisible(), true, "the window after it");
		await page.press("Back", "#trimmer");
	});

	await check("the menu of a file finds moments and gets words, and there is a request for an AI to copy", async () => {
		await page.press("Media", "#tabs");
		const menu = async (name) => {
			await tab.locator(`#bin .tile[aria-label^="${name}"]`).click({ button: "right" });
			return (await tab.locator("#tile-menu button").allInnerTexts()).join("|");
		};
		equal(await menu("talk.mp4"), "Pick a part|Find moments|Multicam clip with…|Rename|Remove from the project", "the menu of one with words");
		await tab.keyboard.press("Escape");
		equal(await menu("unheard.mp4"), "Pick a part|Find moments|Get words|Multicam clip with…|Rename|Remove from the project", "the menu of one without");
		await page.press("Find moments", "#tile-menu");
		await tab.locator("#trimmer-words .none").waitFor({ timeout: 8000 });
		equal(await tab.locator("#trimmer-words input").isVisible(), false, "the field to search without words");
		await page.look("no-words");
		await tab.evaluate(() => (navigator.clipboard.writeText = async (text) => void (window.copied = text)));
		await page.press("Copy prompt for AI", "#trimmer-words");
		const text = await tab.evaluate(() => window.copied);
		if (!/^Find moments in "unheard\.mp4" \(file v2, 0:10\) of my project "Heard" \(heard-words\)/.test(text)) throw Error(`copied: ${text}`);
		await page.press("Get words", "#trimmer-words");
		await tab.locator("#speech").waitFor({ timeout: 8000 });
		await page.look("get-words");
		await page.press("Close", "#speech");
	});

	await check("words come into the open window as they are heard, and the rest can be asked for until all is heard", async () => {
		const get = tab.locator('#trimmer header button[data-does="words"]');
		await steps.edit(id, [{ do: "media.words", media: "v2", words: [["first", 1, 1.4]], heard: [[0, 5]] }]);
		await word("first").waitFor({ timeout: 8000 });
		equal(await get.isVisible(), true, "the button for the words with half of it heard");
		await steps.edit(id, [{ do: "media.words", media: "v2", words: [["second", 6, 6.4]], heard: [[5, 10]] }]);
		await word("second").waitFor({ timeout: 8000 });
		equal(await tab.locator("#trimmer-words span[data-at]").allInnerTexts().then((all) => all.join(" ")), "first second", "the words then");
		equal(await get.isVisible(), false, "the button once all of it is heard");
		await page.press("Back", "#trimmer");
	});

	await page.close();
}
