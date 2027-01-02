// The picture at the playhead: saved as a PNG or copied, with the background of the project or without it, and a cover.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, TEXT, track, video } from "../lib/project.mjs";

export const seconds = 120;

/** Words on a blue ground, and nothing else. */
const WORDS = project("Words", [
	scene("s", "Main scene", [track("t", "Text", "text", [clip("c1", "Words", TEXT, 0, 3000, { params: { content: "Hello", fontSize: 40, color: "#ffffff" } })])], track("m", "Video", "video", []), [], { isMain: true }),
]);
WORDS.settings.background = { type: "color", color: "#2040c0" };
const BLUE = "32,64,192,255";

const TITLED = project("Titled", [
	scene(
		"s",
		"Main scene",
		[track("t", "Text", "text", [clip("c2", "Title", TEXT, 0, 4000, { params: { content: "Episode title", fontSize: 28, color: "#ffffff" } })])],
		track("m", "Video", "video", [clip("c1", "Colors", video("v1"), 0, 6000, { trimStart: 0, trimEnd: 0, sourceDuration: 720000 })]),
		[],
		{ isMain: true },
	),
]);

export default async function (first, check, { steps }) {
	const page = await first.another({ film: true, project: WORDS });
	const { tab } = page;
	const note = (of) => of.tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const settles = async (of, passes, what) => {
		for (let i = 0; i < 100; i++) {
			if (await passes()) return;
			await of.wait(100);
		}
		throw Error(`${what}. The page says "${await note(of)}"`);
	};
	/** What is in the bytes of a picture: how large it is, its corner, and whether something white is in it. */
	const seen = (base64) =>
		tab.evaluate(async (base64) => {
			const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
			const { width, height } = image;
			const ink = new OffscreenCanvas(width, height).getContext("2d");
			ink.drawImage(image, 0, 0);
			const { data } = ink.getImageData(0, 0, width, height);
			let white = 0;
			for (let i = 0; i < data.length; i += 4) if (data[i] > 250 && data[i + 1] > 250 && data[i + 3] > 250) white++;
			return { size: `${width} ${height}`, corner: [...data.subarray(0, 4)].join(), white };
		}, base64);
	const saved = async (press) => {
		const download = tab.waitForEvent("download", { timeout: 30000 });
		await press();
		const bytes = fs.readFileSync(await (await download).path());
		equal(bytes.toString("latin1", 1, 4), "PNG", "what the file is");
		return seen(bytes.toString("base64"));
	};
	const inMenu = async (name) => {
		await page.press("Preview", "#bar");
		await page.press(name, "#menu");
	};
	const isRight = ({ size, corner, white }, ground) => {
		equal(size, "1920 1080", "its size");
		// Nothing has a color where nothing is.
		equal(ground ? corner : corner.split(",")[3], ground || "0", "its corner");
		if (white < 1000) throw Error(`the words are not in it: ${white} white points`);
	};
	const format = tab.locator('#export select[aria-label="Format"]');

	await check("a PNG has the ground of the project, or none", async () => {
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
		});
		// Before that the window of the export does not open, and says so.
		await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
		await page.go(0.5);
		const save = async (isClear) => {
			await page.press("Export", "#head");
			await format.waitFor();
			await format.selectOption("png");
			await page.wait(300);
			if (isClear) await page.press("Transparent background", "#export");
			await page.look(isClear ? "export-clear" : "export");
			return saved(() => tab.locator("#export .go").click());
		};
		isRight(await save(false), BLUE);
		isRight(await save(true), "");
	});

	await check("the menu of the preview has the same switch", async () => {
		await page.press("Preview", "#bar");
		await page.look("menu");
		equal(await tab.locator('#menu [aria-current="true"]', { hasText: "Transparent background" }).count(), 1, "the switch that is on");
		isRight(await saved(() => page.press("Save frame", "#menu")), "");
		await inMenu("Transparent background");
		isRight(await saved(() => inMenu("Save frame")), BLUE);
	});

	await check("a copied picture is a PNG in the clipboard", async () => {
		await tab.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		const copied = () =>
			tab.evaluate(async () => {
				const [item] = await navigator.clipboard.read();
				if (!item?.types.includes("image/png")) return "";
				const bytes = new Uint8Array(await (await item.getType("image/png")).arrayBuffer());
				let text = "";
				for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
				return btoa(text);
			});
		const copy = async (press) => {
			await tab.evaluate(() => navigator.clipboard.writeText("before"));
			await press();
			await settles(page, copied, "no picture in the clipboard");
			return seen(await copied());
		};
		isRight(await copy(() => inMenu("Copy picture")), BLUE);
		await settles(page, async () => /Picture copied/.test(await note(page)), "nobody says so");
		await inMenu("Transparent background");
		await page.press("Export", "#head");
		await format.waitFor();
		await format.selectOption("png");
		await page.wait(300);
		isRight(await copy(() => page.press("Copy picture", "#export")), "");
		await page.until(() => document.querySelector("#export footer .line").textContent === "Picture copied", "the line");
		await page.key("Escape");
	});

	await check("a browser that refuses the clipboard gets a file", async () => {
		await tab.evaluate(() => {
			navigator.clipboard.write = () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
		});
		const asks = tab.locator("#save-it");
		await inMenu("Copy picture");
		await asks.waitFor();
		await page.look("refused");
		await page.press("Cancel", "#save-it");
		equal(await asks.count(), 0, "the window after Cancel");
		await inMenu("Copy picture");
		await asks.waitFor();
		isRight(await saved(() => page.press("Save", "#save-it")), "");
	});

	await check("a cover is exported as PNG", async () => {
		if (!steps) throw Error("CORE_WASM is not set: see check/run.mjs");
		const id = `cover-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(TITLED));
		steps.fill(id, [{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
		const film = await first.another({ film: true, project: null });
		await film.tab.evaluate((id) => editor.openShared(id), id);
		await film.tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
		});
		await film.settle();
		await film.go(1.5);
		await film.press("Scenes", "#tabs");
		await film.tab.locator('#bin [data-key="cover:same"]').click();
		await settles(film, async () => /cover is ready/i.test(await note(film)), "no cover");
		await film.press("Export", "#head");
		await settles(film, async () => (await film.tab.locator('#export select[aria-label="Format"]').inputValue()) === "png", "it is not a picture that is offered");
		await film.wait(300);
		const download = film.tab.waitForEvent("download", { timeout: 30000 });
		await film.tab.locator("#export .go").click();
		const file = await download;
		if (!/\.png$/.test(file.suggestedFilename())) throw Error(`the file is ${file.suggestedFilename()}`);
		equal((await seen(fs.readFileSync(await file.path()).toString("base64"))).size, "1920 1080", "its size");
		await film.close();
	});

	await check("a marked word keeps its colour while it is said, and only where that was asked for", async () => {
		const said = (id, start, more) => clip(id, "Hello friends.", TEXT, start, 1000, {
			trimStart: 0,
			trimEnd: 0,
			params: { content: "Hello friends.", "caption.activeEnabled": true, "caption.activeColor": "#0000ff", "caption.highlightColor": "#ff0000", ...more },
			caption: { words: [{ text: "Hello", start: 0, end: 0.5 }, { text: "friends.", start: 0.5, end: 1, highlight: true }] },
		});
		const captions = track("t1", "Captions", "text", [said("k1", 0, { "caption.highlightStays": true }), said("k2", 1000, {})]);
		const marked = await first.another({ film: true, project: project("Marked", [scene("s", "Main scene", [captions], track("m", "Video", "video", []), [], { isMain: true })]) });
		const colours = async (seconds, name) => {
			await marked.stillAt(seconds, name);
			return marked.eye.evaluate((name) => {
				const { data } = seen[name];
				let [red, blue] = [0, 0];
				for (let i = 0; i < data.length; i += 4) {
					if (data[i] > 150 && data[i + 1] < 90 && data[i + 2] < 90) red += 1;
					if (data[i] < 90 && data[i + 1] < 90 && data[i + 2] > 150) blue += 1;
				}
				return [red > 5, blue > 5];
			}, name);
		};
		equal(String(await colours(0.2, "marked-before")), "true,true", "red already, and blue is the word before it");
		equal(String(await colours(0.7, "marked-said")), "true,false", "red while it is said");
		equal(String(await colours(1.7, "marked-old")), "false,true", "a caption of before gets the colour of what is said");
		await marked.close();
	});

	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
