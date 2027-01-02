// The first hour of a person: a whole video by hand, from an empty list of projects to the finished file, with nothing
// but the mouse and the keys, on the packed editor, in the CapCut style or, with STYLE=bopcut, in the own one:
//   node check/hour/run.mjs http://127.0.0.1:4870 MEDIA PICTURES
//   PLAYWRIGHT   where playwright-core is
//   TONGUE       en or id: the language of the person's browser
//   SIZE         1440x900
//   STORY        1: a short with one's own voice instead, see story.mjs
//   CHROME_ARGS  as the way to draw without a graphics card
// MEDIA is what media.sh made. After each step there is a picture, how long the page took to answer, and what a person
// would see is wrong with the controls: words that are cut off, controls outside the window, two on one place, words of
// the other language. A step that fails does not stop the ones after it. Reading what the page knows is allowed here;
// changing anything without the mouse and the keys is not.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [, , at, media, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const tongue = process.env.TONGUE ?? "en";
const [width, height] = (process.env.SIZE ?? "1440x900").split("x").map(Number);
mkdirSync(pictures, { recursive: true });
/** The words of a control, in the person's language. */
const t = (en, id) => (tongue === "id" ? id : en);
const S = 120_000;
const FILES = ["talk.mp4", "street.mp4", "song.mp3", "photo.jpg", "sticker.gif"];

const chrome = await chromium.launch({ channel: "chrome", headless: true, args: (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean) });
const context = await chrome.newContext({ viewport: { width, height }, locale: tongue === "id" ? "id-ID" : "en-US", colorScheme: "dark", acceptDownloads: true });
await context.addInitScript(() => {
	// The window to choose a file belongs to the system: without it the video is downloaded.
	window.showSaveFilePicker = undefined;
	// How long the page could not answer.
	window.blocked = [];
	new PerformanceObserver((list) => {
		for (const { startTime, duration } of list.getEntries()) window.blocked.push([startTime, duration]);
	}).observe({ type: "longtask", buffered: true });
});
let page = await context.newPage();
const wrong = [];
/** What the page tells a developer of its last export. */
let exported = "";
const listenTo = (one) => {
	one.on("pageerror", (error) => wrong.push(String(error)));
	one.on("console", (line) => {
		// A read of a file that was cut off and goes on by itself is told, and is no fault.
		if (/Attempting to resume|^Retrying failed fetch/.test(line.text())) console.log(`        ${line.text().slice(0, 300)}`);
		else if (line.type() === "error") wrong.push(line.text().slice(0, 300));
		if (line.text().startsWith("Export: ")) exported = line.text();
	});
	one.on("response", (answer) => answer.status() >= 400 && wrong.push(`${answer.status()} ${answer.url()}`));
};
listenTo(page);
// Another evening in place of the first hour: a short with one's own voice.
const story = process.env.STORY ? await import("./story.mjs") : null;
await story?.prepare(context);

// What a person sees -------------------------------------------------------------------------------

const project = () => page.evaluate(() => JSON.parse(window.editor.projectText()));
const scene = async () => {
	const all = await project();
	return all.scenes.find(({ id }) => id === all.currentSceneId) ?? all.scenes[0];
};
const mainClips = async () => (await scene()).tracks.main.elements;
const allClips = async () => {
	const { overlay, main, audio } = (await scene()).tracks;
	return [...overlay, main, ...audio].flatMap((track) => track.elements.map((clip) => ({ ...clip, track: track.id })));
};
const report = () => page.evaluate(() => window.editor.report());
const note = () => page.evaluate(() => document.querySelector("#note:not([hidden])")?.textContent ?? "");
const span = (clip) => `${(clip.startTime / S).toFixed(2)}+${(clip.duration / S).toFixed(2)}`;
const until = (condition, given = null, timeout = 15000) => page.waitForFunction(condition, given, { timeout, polling: "raf" });
/** Until the text of the project fulfils `condition`, which runs in the page with its scene and `given`. */
const becomes = async (what, condition, given = null, timeout = 15000) =>
	until(
		([condition, given]) => {
			const all = JSON.parse(window.editor.projectText());
			const scene = all.scenes.find(({ id }) => id === all.currentSceneId) ?? all.scenes[0];
			const { overlay, main, audio } = scene.tracks;
			const clips = [...overlay, main, ...audio].flatMap((track) => track.elements);
			return new Function("scene", "clips", "given", "all", `return (${condition})(scene, clips, given, all)`)(scene, clips, given, all);
		},
		[String(condition), given],
		timeout,
	).catch(async () => {
		throw Error(`waited for: ${what}. The page says "${await note()}"`);
	});

/** What is wrong with the controls that are in view, as far as it can be counted. */
const faults = () =>
	page.evaluate((tongue) => {
		const out = [];
		const shown = [...document.querySelectorAll("button, input, select, textarea, .label, .name, .text, .side, h2, h3, p, a, li")].filter((one) => {
			if (one.closest("#access") || !one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
			const { width, height } = one.getBoundingClientRect();
			return width > 1 && height > 1;
		});
		const named = (one) => (one.ariaLabel || one.textContent || one.placeholder || one.localName).trim().replace(/\s+/g, " ").slice(0, 50);
		const inPanel = (one) => one.closest(".panel, .list, .lines, #tabs, #title, .inside, ul");
		for (const one of shown) {
			const box = one.getBoundingClientRect();
			const words = one.matches(".label, .name, .text, .side, h2, h3, p, a") && !one.children.length;
			if (words && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== "inline") out.push(`cut off: "${named(one)}"`);
			if (!inPanel(one) && (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)) out.push(`outside the window: "${named(one)}"`);
		}
		// Two controls that lie on one place.
		const controls = shown.filter((one) => one.matches("button, input, select") && !one.closest("#menu, dialog, [popover]"));
		const topmost = document.querySelector("dialog[open], #menu:not([hidden]), #trimmer:not([hidden]), .aside:not([hidden])");
		if (!topmost)
			for (const one of controls) {
				const { x, y, width, height } = one.getBoundingClientRect();
				const holder = inPanel(one)?.getBoundingClientRect();
				const [px, py] = [x + width / 2, y + height / 2];
				if (holder && (py < holder.top || py > holder.bottom || px < holder.left || px > holder.right)) continue;
				const over = document.elementFromPoint(px, py);
				if (over && over !== one && !one.contains(over) && !over.contains(one) && !(over.closest("label") && over.closest("label").contains(one))) out.push(`covered: "${named(one)}" by ${over.id || over.className || over.localName} "${named(over)}"`);
			}
		if (tongue === "id") {
			// Words that are English beyond doubt.
			const english = /\b(the|and|with|your|this|that|from|here|file|files|add|open|close|delete|sound|sounds|speed|text|keep|show|more|settings|none|size|name|search|voice|not|quality|animation|position|nothing)\b/i;
			const same = /^(file|speed|text|Text styles|Drop shadow|Position|Sound effects?)$/i;
			// Files and what is in the film have their own names.
			const own = /\.(mp4|mp3|jpg|gif)\b|MY FIRST SHORT/;
			for (const one of shown) {
				if (one.children.length || one.closest(".tile, #stage, #projects li, #settings #details")) continue;
				const words = named(one);
				if (english.test(words) && !same.test(words) && !own.test(words) && !/[a-z]\.(mp4|mp3)/.test(words)) out.push(`English: "${words}"`);
			}
		}
		return [...new Set(out)];
	}, tongue);

// What a person does --------------------------------------------------------------------------------

/** The middle of what a person would press with these words on it. It has to be in view and not under something else. */
async function placeOf(words, inside = "body") {
	const found = await page.evaluate(
		([words, inside]) => {
			const says = (one) => [one.ariaLabel, one.querySelector(".label")?.textContent, one.textContent, one.dataset?.tip?.split("  ")[0]].filter(Boolean).map((text) => text.trim());
			const roots = [...document.querySelectorAll(inside)].filter((root) => root.checkVisibility());
			for (const root of roots)
				for (const one of root.querySelectorAll("button, a, [role=tab], [role=menuitem], [role=switch], input, select, .tile")) {
					if (!says(one).includes(words) || !one.checkVisibility()) continue;
					one.scrollIntoView({ block: "nearest", inline: "nearest" });
					const { x, y, width, height } = one.getBoundingClientRect();
					const [px, py] = [x + width / 2, y + height / 2];
					const over = document.elementFromPoint(px, py);
					return { x: px, y: py, off: one.disabled || one.ariaDisabled === "true", over: over && (one.contains(over) || over.contains(one) || over.closest("label")?.contains(one)) ? "" : (over?.id || over?.className || over?.localName || "nothing") };
				}
			return null;
		},
		[words, inside],
	);
	if (!found) throw Error(`there is no "${words}" in ${inside}`);
	if (found.off) throw Error(`"${words}" is grey. The page says "${await note()}"`);
	if (found.over) throw Error(`"${words}" lies under ${found.over}`);
	return found;
}
const press = async (words, inside, how) => {
	const { x, y } = await placeOf(words, inside);
	await page.mouse.click(x, y, how);
};
const key = (name) => page.keyboard.press(name);
/** Several tabs stand in one place, and the keys that cut are other ones in the own style. */
const isOwn = process.env.STYLE === "bopcut";
const [SPLIT, CUT_RIGHT] = isOwn ? ["s", "e"] : ["Control+Shift+b", "w"];
const PLACES = { Scenes: ["AI", "AI"], Captions: ["Text", "Teks"], Transitions: ["Effects", "Efek"], Shapes: ["Media", "Media"], Text: ["Text", "Teks"], Media: ["Media", "Media"] };
/** CapCut's style has these as tabs of their own. */
const AS_CAPCUT = { Captions: ["Captions", "Caption"], Shapes: ["Stickers", "Stiker"] };
/** Opens a tab of the bin. */
async function openTab(english, indonesian = english) {
	// Two styles have the transitions as a tab of their own.
	if (!isOwn && english === "Transitions") return press(t(english, indonesian), "#tabs");
	await press(t(...((!isOwn && AS_CAPCUT[english]) || PLACES[english])), "#tabs");
	await page.waitForTimeout(150);
	// A place with one part has no names over it.
	if (!isOwn && !(await page.locator("#bin-places").isVisible())) return;
	await press(t(english, indonesian), "#bin-places");
}

/** Where a second of the film is on the screen, by the times that stand in the ruler. */
async function secondAt(seconds) {
	const [a, b] = await page.evaluate(() => {
		const { y: top } = document.querySelector("#bar").getBoundingClientRect();
		const times = window.editor
			.texts()
			.filter(({ page, text, y }) => !page && /^\d+(:\d+)+(\.\d+)?$/.test(text) && y > top && y < top + 90)
			.map(({ text, x }) => ({ x, at: text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) }))
			.sort((a, b) => a.x - b.x);
		return [times[0], times.at(-1)];
	});
	const perSecond = (b.x - a.x) / (b.at - a.at);
	// The words stand a little right of their line.
	return { x: a.x - 6 + (seconds - a.at) * perSecond, perSecond };
}
const rulerY = () => page.evaluate(() => document.querySelector("#bar").getBoundingClientRect().bottom + 12);
/** Presses in the ruler, as one does to go to a time. */
async function goTo(seconds) {
	let { x } = await secondAt(seconds);
	if (x < 140 || x > width - 10) {
		// The whole film in view, as a person would.
		await key("Shift+z");
		await page.waitForTimeout(400);
		({ x } = await secondAt(seconds));
	}
	if (x < 0 || x > width) throw Error(`second ${seconds} is not in view, at ${x}`);
	await page.mouse.click(x, await rulerY());
}
/** The clips in view with this name, from the left: where they are and what a screen reader is told. */
const inView = (name) =>
	page.evaluate((name) => {
		const found = [...document.querySelectorAll("#access button")].filter((one) => one.ariaLabel.startsWith(`${name}, `));
		return found.map((one) => ({ ...one.getBoundingClientRect().toJSON(), says: one.ariaLabel })).sort((a, b) => a.x - b.x);
	}, name);
/** A place on a clip to press: beside its start, in the part that is in view. */
async function onClip(name, nth = 0) {
	const clip = (await inView(name)).at(nth);
	if (!clip) throw Error(`no clip "${name}" in view`);
	const from = await page.evaluate(() => document.querySelector("#bar").getBoundingClientRect().x + 146);
	const [left, right] = [Math.max(clip.x, from), Math.min(clip.right, width)];
	return [left + Math.min(30, (right - left) / 2), clip.y + Math.min(9, clip.height / 2)];
}
async function drag(from, to, { drop = true, steps = 12 } = {}) {
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(from[0] + Math.sign(to[0] - from[0]) * 6, from[1] + Math.sign(to[1] - from[1]) * 6, { steps: 2 });
	await page.mouse.move(...to, { steps });
	if (drop) await page.mouse.up();
}
/** Types into a field of the settings, as one does: press it, all of it away, the new value, Enter. */
async function typeInto(words, value, inside = "#settings") {
	const place = await page.evaluate(
		([words, inside]) => {
			const one = [...document.querySelectorAll(`${inside} :is(input:not([type=range]), textarea)`)].find((one) => one.checkVisibility() && (one.ariaLabel === words || one.closest(".row")?.querySelector(".name")?.textContent === words));
			one?.scrollIntoView({ block: "nearest" });
			const box = one?.getBoundingClientRect();
			return box && [box.x + box.width / 2, box.y + box.height / 2];
		},
		[words, inside],
	);
	if (!place) throw Error(`no field "${words}"`);
	await page.mouse.click(...place);
	await key("Control+a");
	await page.keyboard.type(String(value));
	await key("Enter");
}
/** Lets files go over the page, as from a folder of the computer. */
async function dropFiles(paths, [x, y]) {
	const session = await context.newCDPSession(page);
	const data = { items: [], files: paths, dragOperationsMask: 1 };
	for (const type of ["dragEnter", "dragOver", "drop"]) await session.send("Input.dispatchDragEvent", { type, x, y, data });
	await session.detach();
}
/** The middle of a tile of the bin. */
const tile = (name) => placeOf(name, "#bin").catch(async () => {
	const box = await page.locator("#bin .tile", { has: page.locator(".label", { hasText: name }) }).first().boundingBox({ timeout: 2000 });
	if (!box) throw Error(`no tile "${name}"`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 3 };
});

// The steps ----------------------------------------------------------------------------------------

const rows = [];
let count = 0;
let failed = 0;
const known = new Set();

/** Waits until the picture of the film is whole. */
const whole = (timeout = 30000) => until(() => {
	const { left } = window.editor?.picture() ?? {};
	return left && left.sources + left.spaces === 0;
}, null, timeout);

/** The film at the playhead as the drawer has it, as a file: a window without a graphics card may show less. */
async function still(name) {
	const data = await page.evaluate(async () => {
		const { width, height } = window.editor.report();
		const bitmap = await window.editor.still({ width: Math.round((width / height) * 480), height: 480 });
		const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
		canvas.getContext("2d").drawImage(bitmap, 0, 0);
		return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
	});
	writeFileSync(`${pictures}/${name}.jpg`, Buffer.from(data, "base64"));
	return Buffer.from(data, "base64");
}

/**
 * One thing a person wants. `does()` presses and types, and resolves when the page shows that it is done; what it
 * answers is told. The time counts from the first press to that moment.
 */
async function step(name, does, { limit = 60000 } = {}) {
	const label = `${String(++count).padStart(2, "0")}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48)}`;
	const from = await page.evaluate(() => performance.now()).catch(() => 0);
	const began = Date.now();
	let said = "";
	let why = "";
	let timer = 0;
	try {
		said = (await Promise.race([does(), new Promise((_, fail) => (timer = setTimeout(() => fail(Error(`took more than ${limit / 1000} s`)), limit)))])) ?? "";
	} catch (error) {
		why = String(error?.message ?? error).split("\n")[0];
		failed++;
	}
	clearTimeout(timer);
	const took = Date.now() - began;
	await page.waitForTimeout(350);
	const stuck = await page.evaluate((from) => Math.round(Math.max(0, ...(window.blocked ?? []).filter(([start]) => start >= from).map(([, long]) => long))), from).catch(() => 0);
	await page.screenshot({ path: `${pictures}/${label}.png` }).catch((error) => console.log(`  no picture: ${error.message.split("\n")[0]}`));
	const seen = (await faults().catch(() => [])).filter((one) => !known.has(one));
	for (const one of seen) known.add(one);
	const says = await note().catch(() => "");
	rows.push({ name, took, stuck, why });
	console.log(`${why ? "FAIL" : "ok  "}  ${label}  ${took} ms, stuck for ${stuck} ms${said ? `  (${said})` : ""}${why ? `  (${why})` : ""}${says ? `  news: "${says}"` : ""}`);
	for (const one of seen) console.log(`        ${one}`);
	if (why) {
		// The next step begins with nothing open.
		await page.mouse.up().catch(() => {});
		for (let i = 0; i < 2; i++) await key("Escape").catch(() => {});
	}
	return !why;
}
/** How long the page takes for one press, from the key to the next picture with the result. */
async function answers(times, does, done) {
	const all = [];
	for (let i = 0; i < times; i++) {
		const began = Date.now();
		await does(i);
		await done(i);
		all.push(Date.now() - began);
	}
	all.sort((a, b) => a - b);
	return `${all[all.length >> 1]} ms in the middle, ${all.at(-1)} ms at most`;
}

/** Exports the film, or the `part` of it, with the window for it, as large as `size` says, and answers the file. */
async function exportFilm(size, part = "") {
	let file = "";
	await step(`exported in ${size}`, async () => {
		await press(t("Export", "Ekspor"), "#head");
		// The one before it is shown once more when the window was shut early.
		const again = page.locator("#export").getByRole("button", { name: t("Export again", "Ekspor lagi"), exact: true });
		await page.waitForTimeout(300);
		if (await again.isVisible()) await again.click();
		await until(() => /\d/.test(document.querySelector("#export footer .line")?.textContent ?? ""), null, 40000);
		const sizes = page.locator('#export [data-key="size"] select, #export select[data-key="size"]').first();
		const index = (await sizes.locator("option").allTextContents()).findIndex((text) => text.startsWith(size));
		if (index < 0) throw Error(`no ${size} among the sizes`);
		await sizes.selectOption({ index });
		if (part) await page.locator('#export [data-key="part"] select, #export select[data-key="part"]').first().selectOption(part);
		await page.waitForTimeout(800);
		const began = Date.now();
		const coming = page.waitForEvent("download", { timeout: 1500000 });
		coming.catch(() => {});
		await press(t("Export", "Ekspor"), "#export footer");
		const download = await coming;
		const path = `${pictures}/${size}-${download.suggestedFilename()}`;
		await download.saveAs(path);
		file = path;
		console.log(`        ${exported}`);
		await key("Escape");
		return `${download.suggestedFilename()}, ${(statSync(path).size / 1e6).toFixed(1)} MB in ${((Date.now() - began) / 1000).toFixed(0)} s`;
	}, { limit: 1520000 });
	return file;
}

/** What is told when all is done. */
async function end() {
	if (wrong.length) console.log(`\nThe page said:\n${[...new Set(wrong)].slice(0, 30).join("\n")}`);
	console.log("\nThe slowest:");
	for (const { name, took, stuck } of [...rows].sort((a, b) => b.took - a.took).slice(0, 10)) console.log(`  ${(took / 1000).toFixed(1)} s, stuck for ${stuck} ms  ${name}`);
	console.log(`\n${rows.length} steps, ${failed} failed`);
	writeFileSync(`${pictures}/steps.json`, JSON.stringify(rows, null, "\t"));
	await chrome.close();
	process.exit(failed || wrong.length ? 1 : 0);
}

if (story) {
	await story.default({ page, at, media, pictures, t, tongue, isOwn, step, press, key, until, becomes, dropFiles, tile, inView, onClip, drag, goTo, secondAt, whole, still, allClips, mainClips, report, span, openTab, exportFilm, split: isOwn ? "w" : "Control+b" });
	await end();
}

const TALK = "talk.mp4";
const STREET = "street.mp4";
let id = "";
let before = "";

await step("the list of projects", async () => {
	await page.goto(`${at}/`);
	await page.locator("#new").waitFor();
	return page.locator("body").innerText().then((text) => text.replace(/\s+/g, " "));
});

await step("a new project", async () => {
	await press(t("New project", "Proyek baru"));
	await press(t("Start without a mode", "Mulai tanpa mode"), "dialog.asks");
	await until(() => window.editor?.seat()?.online && window.editor.report(), null, 60000);
	id = new URL(page.url()).searchParams.get("shared");
	const lang = await page.evaluate(() => document.documentElement.lang);
	if (lang !== tongue) throw Error(`the page speaks ${lang}, the browser ${tongue}`);
	return id;
});
// A browser whose language the page did not take: the person changes it.
if ((await page.evaluate(() => document.documentElement.lang)) !== tongue) await page.locator("#head [data-key=lang]").click();

if (!isOwn) await step("the CapCut style", async () => {
	await page.locator("#head [data-key=gear]").click();
	await press(t("Editor style", "Gaya editor"), "#menu");
	await press("CapCut", "#menu");
	await until(() => JSON.parse(localStorage.getItem("editor.settings") ?? "{}").style === "capcut" && document.querySelector("#menu").hidden);
});

await step("five files dropped into the bin", async () => {
	const { x, y, width, height } = await page.locator("#bin").boundingBox();
	await dropFiles(FILES.map((name) => `${media}/${name}`), [x + width / 2, y + height * 0.7]);
	const began = Date.now();
	await until(() => document.querySelectorAll("#bin .tile").length > 0, null, 60000);
	const first = Date.now() - began;
	await until((count) => document.querySelectorAll("#bin .tile").length === count, FILES.length, 60000);
	return `the first tile after ${first} ms`;
}, { limit: 120000 });
await page.waitForTimeout(1500);

await step("the talk opened before it is placed", async () => {
	const { x, y } = await tile(TALK);
	await page.mouse.dblclick(x, y);
	await page.locator("#trimmer").waitFor();
	await until(() => document.querySelector("#trimmer video")?.readyState >= 2);
});
await step("half a minute to four minutes of it", async () => {
	const { x, y, width, height } = await page.locator("#trimmer .strip").boundingBox();
	await page.mouse.click(x + width * 0.05, y + height / 2);
	await key("i");
	await page.mouse.click(x + width * 0.4, y + height / 2);
	await key("o");
	await page.waitForTimeout(500);
	return page.locator("#trimmer footer").innerText().then((text) => text.replace(/\s+/g, " "));
});
await step("added to the timeline", async () => {
	await press(t("Add part", "Tambah bagian"), "#trimmer");
	await becomes("a clip on the main track", (scene) => scene.tracks.main.elements.length === 1);
	const [clip] = await mainClips();
	await page.waitForTimeout(300);
	const [seen] = await inView(TALK);
	if (!seen || seen.right > width) throw Error("the first clip is not in view from its start to its end");
	const { name } = (await project()).metadata;
	if (name !== "talk") throw Error(`the project is called "${name}", not after its first file`);
	return `${span(clip)}, from ${(clip.trimStart / S).toFixed(2)}`;
});
await step("its picture is whole", async () => {
	if (await page.locator("#trimmer").isVisible()) await key("Escape");
	await whole();
	await still("still-first");
});
await step("it plays", async () => {
	await key("Space");
	await until(() => window.editor.report().playing && window.editor.report().playhead > 60_000);
	await page.waitForTimeout(1500);
	const { playhead } = await report();
	const began = Date.now();
	await page.waitForTimeout(2000);
	const speed = ((await report()).playhead - playhead) / S / ((Date.now() - began) / 1000);
	await key("Space");
	await until(() => !window.editor.report().playing);
	return `at ${speed.toFixed(2)} of its speed`;
});

await step("a press in the ruler goes there", async () => {
	const said = await answers(8, (i) => goTo(20 + i * 20), async (i) => {
		await until((wanted) => Math.abs(window.editor.report().playhead / 120_000 - wanted) < 3, 20 + i * 20);
	});
	await whole();
	await still("still-ruler");
	return said;
});
await step("cut in six places with the key", async () => {
	const places = [30, 45, 70, 90, 120, 150];
	const said = await answers(places.length, async (i) => {
		await goTo(places[i]);
		await key(SPLIT);
	}, (i) => becomes(`${i + 2} pieces`, (scene, _, wanted) => scene.tracks.main.elements.length === wanted, i + 2));
	return `${said}: ${(await mainClips()).map(span).join(" ")}`;
});
await step("a piece deleted, and the gap closes", async () => {
	const first = await mainClips();
	await page.mouse.click(...(await onClip(TALK, 1)));
	await key("Delete");
	await becomes("one piece less", (scene, _, wanted) => scene.tracks.main.elements.length === wanted, first.length - 1);
	const now = await mainClips();
	const gaps = now.slice(1).filter((clip, i) => clip.startTime - now[i].startTime - now[i].duration > 1);
	if (gaps.length) throw Error(`a gap before ${gaps.map(span).join()}: ${now.map(span).join(" ")}`);
	return now.map(span).join(" ");
});
await step("another one deleted with the button", async () => {
	const { length } = await mainClips();
	await page.mouse.click(...(await onClip(TALK, 2)));
	await press(t("Delete", "Hapus"), "#bar");
	await becomes("one piece less", (scene, _, wanted) => scene.tracks.main.elements.length === wanted, length - 1);
	const now = await mainClips();
	const gaps = now.slice(1).filter((clip, i) => clip.startTime - now[i].startTime - now[i].duration > 1);
	if (gaps.length) throw Error(`a gap before ${gaps.map(span).join()}`);
});
await step("closer in on the timeline", async () => {
	await goTo(5);
	for (let i = 0; i < 3; i++) await press(t("Zoom in", "Perbesar"), "#bar");
	await page.waitForTimeout(600);
	return `${(await secondAt(0)).perSecond.toFixed(0)} points a second`;
});
await step("what is right of the playhead goes", async () => {
	// The first piece is made short: the video is to be a Short.
	await page.mouse.click(...(await onClip(TALK, 0)));
	await goTo(8);
	const [first] = await mainClips();
	await key(CUT_RIGHT);
	await becomes("a first piece of 8 seconds", (scene, _, was) => scene.tracks.main.elements[0].duration < was, first.duration);
	const now = await mainClips();
	if (Math.abs(now[1].startTime - now[0].duration) > 1) throw Error(`it does not close up: ${now.map(span).join(" ")}`);
	return now.map(span).join(" ");
});
await step("the end of a piece dragged shorter", async () => {
	await key("Shift+z");
	await page.waitForTimeout(500);
	const [, second] = await inView(TALK);
	const { length } = await report();
	const edge = [second.right - 2, second.y + second.height / 2];
	const { perSecond } = await secondAt(0);
	await drag(edge, [edge[0] - second.width + Math.max(12, 6 * perSecond), edge[1]]);
	await until((was) => window.editor.report().length < was, length);
	return (await mainClips()).map(span).join(" ");
});
await step("all but the first three pieces go", async () => {
	await key("Shift+z");
	await page.waitForTimeout(500);
	const all = await mainClips();
	// The two first pieces and the third stay; the others are taken with Shift or Ctrl, and go at once.
	const seen = await inView(TALK);
	await page.mouse.click(seen[3].x + Math.min(20, seen[3].width / 2), seen[3].y + 9);
	await page.keyboard.down("Control");
	for (const one of seen.slice(4)) await page.mouse.click(one.x + Math.min(20, one.width / 2), one.y + 9);
	await page.keyboard.up("Control");
	const { selected } = await report();
	await key("Delete");
	await becomes("three pieces", (scene) => scene.tracks.main.elements.length === 3);
	return `${selected} of ${all.length} selected, ${(await mainClips()).map(span).join(" ")}`;
});
await step("the third piece cut to four seconds", async () => {
	await key("Shift+z");
	await page.waitForTimeout(500);
	const all = await mainClips();
	await page.mouse.click(...(await onClip(TALK, 2)));
	await goTo(all[2].startTime / S + 4);
	await key(CUT_RIGHT);
	await becomes("a short third piece", (scene) => scene.tracks.main.elements[2].duration < 5 * 120_000);
	await key("Shift+z");
	await page.waitForTimeout(500);
	return (await mainClips()).map(span).join(" ");
});

/** A row of the timeline: right above the clip, or below all of them. */
const above = async (name) => {
	const [clip] = await inView(name);
	return clip.y - 16;
};
await step("the second video dragged over the first", async () => {
	const { x, y } = await tile(STREET);
	const to = await secondAt(3);
	const row = await above(TALK);
	await drag([x, y], [to.x, row], { steps: 20 });
	await becomes("the street on a track above", (scene) => scene.tracks.overlay.some((track) => track.elements.length));
	await page.waitForTimeout(500);
	return (await allClips()).map((clip) => `${clip.name} ${span(clip)} on ${clip.track}`).join(", ");
});
await step("it moves to the main track and back with undo", async () => {
	const { length } = await mainClips();
	const [clip] = await inView(STREET);
	const pieces = await inView(TALK);
	const last = pieces.at(-1);
	// Between the last two pieces: they make way.
	await drag([clip.x + 40, clip.y + 9], [last.x + 10, last.y + 25], { drop: false, steps: 20 });
	await page.screenshot({ path: `${pictures}/held-over-main.png` });
	await page.mouse.up();
	await becomes("the street on the main track", (scene, _, wanted) => scene.tracks.main.elements.length === wanted, length + 1);
	const now = await mainClips();
	const there = now.map((clip) => `${clip.name} ${span(clip)}`).join(", ");
	const order = [...now].sort((a, b) => a.startTime - b.startTime).map(({ name }) => name.startsWith("street"));
	if (order.indexOf(true) !== length - 1) throw Error(`it went in at another place: ${there}`);
	await key("Control+z");
	await becomes("the street above again", (scene, _, wanted) => scene.tracks.main.elements.length === wanted && scene.tracks.overlay.some((track) => track.elements.length), length);
	return there;
});
await step("dragged along its track", async () => {
	const [clip] = await inView(STREET);
	const was = (await allClips()).find(({ name }) => name.startsWith("street")).startTime;
	await drag([clip.x + 40, clip.y + 9], [clip.x + 40 + clip.width / 8, clip.y + 9]);
	await becomes("another time", (_, clips, was) => clips.find(({ name }) => name.startsWith("street")).startTime !== was, was);
	return span((await allClips()).find(({ name }) => name.startsWith("street")));
});
await step("the street ends with the talk", async () => {
	const all = await mainClips();
	const end = (all.at(-1).startTime + all.at(-1).duration) / S;
	await page.mouse.click(...(await onClip(STREET)));
	await goTo(end - 0.5);
	await key(CUT_RIGHT);
	await becomes("a shorter street", (_, clips, end) => clips.every((clip) => clip.startTime + clip.duration <= end + 1), end * S);
	await key("Shift+z");
	return (await allClips()).map((clip) => `${clip.name} ${span(clip)}`).join(", ");
});

await step("the video becomes 9 to 16", async () => {
	await openTab("Scenes", "Scene");
	await press("9:16", "#bin");
	await until(() => window.editor.report().height > window.editor.report().width);
	const { width, height } = await report();
	await whole();
	await still("still-tall");
	return `${width} x ${height}`;
});
await step("the talk fills the top half", async () => {
	const [x, y] = await onClip(TALK);
	await page.mouse.click(x, y);
	await page.keyboard.down("Control");
	for (const one of (await inView(TALK)).slice(1)) await page.mouse.click(one.x + Math.min(20, one.width / 2), one.y + 9);
	await page.keyboard.up("Control");
	const { selected } = await report();
	await press("Video", "#title").catch(() => {});
	await press(t("Top half", "Setengah atas"), "#settings");
	await becomes("the talk moved up", (scene) => scene.tracks.main.elements.every(({ params }) => params["transform.positionY"] < 0));
	return `${selected} selected`;
});
await step("the street fills the bottom half", async () => {
	await page.mouse.click(...(await onClip(STREET)));
	await press(t("Bottom half", "Setengah bawah"), "#settings");
	await becomes("the street moved down", (_, clips) => clips.find(({ name }) => name.startsWith("street")).params["transform.positionY"] > 0);
	const { startTime, duration } = (await allClips()).find(({ name }) => name.startsWith("street"));
	await goTo((startTime + duration / 2) / S);
	await whole();
	await still("still-halves");
});

await step("it zooms in with two keyframes", async () => {
	const [first] = await mainClips();
	await page.mouse.click(...(await onClip(TALK)));
	await goTo(first.startTime / S + 1);
	const mark = page.locator('#settings [data-key="scale"] .mark').first();
	await mark.scrollIntoViewIfNeeded();
	const box = await mark.boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await until(() => document.querySelector('#settings [data-key="scale"] .mark')?.ariaPressed === "true");
	await goTo(first.startTime / S + 4);
	const value = await page.evaluate(() => [...document.querySelectorAll("#settings [data-key=scale] input")].map((one) => one.value).at(-1));
	await typeInto(t("Scale", "Skala"), Math.round(Number.parseFloat(value) * 1.4));
	await becomes("two keyframes", (scene) => /animations/.test(JSON.stringify(scene.tracks.main.elements[0])));
	await whole();
	await still("still-zoomed");
	return `from ${value}; ${JSON.stringify((await mainClips())[0].animations).slice(0, 200)}`;
});

await step("a title is added and typed", async () => {
	await goTo(1);
	await openTab("Text", "Teks");
	await press(t("Add title", "Tambah judul"), "#bin");
	await becomes("a text", (_, clips) => clips.some(({ type }) => type === "text"));
	await page.waitForTimeout(400);
	const area = page.locator("#settings textarea").first();
	await area.waitFor({ timeout: 4000 });
	await area.scrollIntoViewIfNeeded();
	const box = await area.boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await key("Control+a");
	await page.keyboard.type("MY FIRST SHORT", { delay: 25 });
	const at_once = await until(() => /MY FIRST/.test(window.editor.projectText()), null, 1500).then(() => true, () => false);
	// Who is done typing presses elsewhere.
	await goTo(2);
	await becomes("the words", (_, clips) => clips.some(({ params }) => params.content === "MY FIRST SHORT"));
	await whole();
	await still("still-title");
	return at_once ? "the picture has the words while they are typed" : "the picture has the words only when the field is left";
});
await step("the title dragged in the picture", async () => {
	await key("Escape");
	const { x, y, width, height } = await page.locator("#preview").boundingBox();
	const text = (await allClips()).find(({ type }) => type === "text");
	const { width: wide, height: high } = await report();
	const share = [0.5 + (text.params["transform.positionX"] ?? 0) / wide, 0.5 + (text.params["transform.positionY"] ?? 0) / high];
	const fit = Math.min(width / wide, height / high);
	const on = [x + width / 2 + (share[0] - 0.5) * wide * fit, y + height / 2 + (share[1] - 0.5) * high * fit];
	await drag(on, [on[0], on[1] - 40]);
	await becomes("the title higher", (_, clips, was) => clips.find(({ type }) => type === "text").params["transform.positionY"] < was, (text.params["transform.positionY"] ?? 0) - 1);
	await whole();
	await still("still-title-moved");
});

await step("captions from the words of the talk", async () => {
	// The words are given: what hears them is another program's work, and not this check's.
	const { files } = await (await fetch(`${at}/media/${id}`)).json();
	const talk = JSON.parse(readFileSync(`${media}/talk.json`, "utf8"));
	for (const [name, words, long] of [[TALK, talk, 600], [STREET, [], 40], ["song.mp3", [], 180]]) {
		const file = files.find((one) => one.name === name);
		const kept = await (await fetch(`${at}/media/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "words", media: file.id, words, heard: [[0, long]] }) })).json();
		if (!kept.ok) throw Error(`${name}: ${kept.why}`);
	}
	// The page hears of it from the server.
	await page.waitForTimeout(1500);
	await key("Escape");
	await openTab("Captions", "Caption");
	const { length } = await allClips();
	await press(t("Add captions", "Buat caption"), "#bin");
	await becomes("captions", (_, clips, length) => clips.length > length + 3, length).catch(async (error) => {
		const card = page.locator("#speech");
		if (await card.isVisible()) await card.locator(".close").click();
		throw error;
	});
	const captions = (await allClips()).filter(({ caption }) => caption);
	await goTo(captions[2].startTime / S + 0.3);
	await whole();
	await still("still-captions");
	return `${captions.length}: ${captions.slice(0, 5).map((clip) => `"${clip.params.content}" ${span(clip)}`).join(", ")}`;
});
await step("the captions moved to the middle of the picture", async () => {
	const [caption] = (await allClips()).filter(({ caption }) => caption);
	const [x, y] = await onClip(caption.name);
	await page.mouse.click(x, y);
	await press(t("Middle", "Tengah"), "#settings");
	await page.waitForTimeout(500);
	await whole();
	await still("still-captions-middle");
	const all = (await allClips()).filter(({ caption }) => caption);
	return `at ${[...new Set(all.map(({ params }) => Math.round(params["transform.positionY"] ?? 0)))].join()}`;
});

await step("the song dragged under it", async () => {
	await openTab("Media");
	const { x, y } = await tile("song.mp3");
	const pieces = await inView(TALK);
	const to = await secondAt(0.05);
	await drag([x, y], [to.x + 3, pieces[0].bottom + 20], { steps: 20 });
	await becomes("a song on a sound track", (scene) => scene.tracks.audio.some((track) => track.elements.length));
	return (await allClips()).filter(({ type }) => type === "audio").map((clip) => `${clip.name} ${span(clip)}`).join();
});
await step("the song ends with the video", async () => {
	const all = await mainClips();
	await key("Shift+z");
	await page.waitForTimeout(500);
	await page.mouse.click(...(await onClip("song.mp3")));
	await goTo((all.at(-1).startTime + all.at(-1).duration) / S);
	await key(CUT_RIGHT);
	await becomes("a short song", (scene) => scene.tracks.audio.flatMap((track) => track.elements).every(({ duration }) => duration < 100 * 120_000));
	await key("Shift+z");
	await page.waitForTimeout(500);
	return (await allClips()).filter(({ type }) => type === "audio").map(span).join();
});
await step("the song is quieter while somebody speaks", async () => {
	await page.mouse.click(...(await onClip("song.mp3")));
	await press(t("Sound", "Audio"), "#title");
	await press(t("Quieter while somebody speaks", "Pelankan saat ada yang bicara"), "#settings");
	await becomes("a quieter song", (scene) => /duck/i.test(JSON.stringify(scene.tracks.audio)), null, 45000);
	const song = (await allClips()).find(({ type }) => type === "audio");
	return JSON.stringify({ params: song.params, animations: song.animations }).slice(0, 260);
});

await step("the photo goes over the street", async () => {
	await openTab("Media");
	const { x, y } = await tile("photo.jpg");
	const [street] = await inView(STREET);
	const to = await secondAt(10);
	await drag([x, y], [to.x, street.y - 14], { steps: 20 });
	await becomes("a photo", (_, clips) => clips.some(({ name }) => name.startsWith("photo")));
	await page.waitForTimeout(400);
	await goTo(11);
	await whole();
	await still("still-photo");
	return (await allClips()).filter(({ type }) => type === "image").map((clip) => `${clip.name} ${span(clip)}`).join();
});
await step("the photo made smaller by its corner", async () => {
	await page.mouse.click(...(await onClip("photo.jpg")));
	await goTo(11);
	const corner = await page.locator('#handles [data-handle="bottom-right"]').boundingBox({ timeout: 3000 });
	const middle = await page.locator("#preview").boundingBox();
	const from = [corner.x + corner.width / 2, corner.y + corner.height / 2];
	const to = [middle.x + middle.width / 2 + (from[0] - middle.x - middle.width / 2) * 0.4, middle.y + middle.height / 2 + (from[1] - middle.y - middle.height / 2) * 0.4];
	await drag(from, to);
	await becomes("a smaller photo", (_, clips) => clips.find(({ name }) => name.startsWith("photo")).params["transform.scaleX"] < 0.99);
	await whole();
	await still("still-photo-small");
	return `scale ${(await allClips()).find(({ name }) => name.startsWith("photo")).params["transform.scaleX"].toFixed(3)}`;
});
await step("the GIF with two presses", async () => {
	await goTo(4);
	const { x, y } = await tile("sticker.gif");
	const { length } = await allClips();
	await page.mouse.dblclick(x, y);
	await becomes("the sticker", (_, clips, length) => clips.length > length, length);
	const clip = (await allClips()).find(({ name }) => name.startsWith("sticker"));
	await whole();
	await still("still-gif");
	return `${span(clip)} on ${clip.track}, main track: ${(await mainClips()).map(({ name }) => name).join()}`;
});
await step("undo takes the GIF away", async () => {
	await key("Control+z");
	await becomes("no sticker", (_, clips) => !clips.some(({ name }) => name.startsWith("sticker")));
});
await step("the GIF dragged over the picture", async () => {
	const { x, y } = await tile("sticker.gif");
	const [street] = await inView(STREET);
	const to = await secondAt(4);
	await drag([x, y], [to.x, street.y - 14], { steps: 20 });
	await becomes("the sticker", (_, clips) => clips.some(({ name }) => name.startsWith("sticker")));
	await goTo(5);
	await whole();
	await still("still-gif-over");
	return (await allClips()).filter(({ name }) => name.startsWith("sticker")).map((clip) => `${span(clip)} on ${clip.track}`).join();
});

await step("a transition on the first cut", async () => {
	await openTab("Transitions", "Transisi");
	await page.waitForTimeout(500);
	const first = page.locator("#bin .tile").first();
	const box = await first.boundingBox();
	const [clip, next] = await inView(TALK);
	await drag([box.x + box.width / 2, box.y + box.height / 2], [next.x + 2, next.y + 25], { steps: 20 });
	await becomes("a transition", (scene) => /transition/i.test(JSON.stringify(scene)));
	await goTo((await mainClips())[1].startTime / S);
	await whole();
	await still("still-transition");
	return `${clip.says}; ${JSON.stringify((await scene()).transitions ?? (await mainClips())[1].transition ?? "in a clip").slice(0, 200)}`;
});

/** What is drawn or picked in the tab of shapes, the top track first. */
const shapes = async () => (await allClips()).filter(({ type }) => type === "graphic" || type === "sticker");
const DRAWN = [["Box", "Kotak"], ["Circle", "Lingkaran"], ["Arrow", "Panah"], ["Underline", "Garis bawah"]];
const WAYS = [[0.2, 0.1, 0.6, 0.2], [0.55, 0.25, 0.85, 0.35], [0.2, 0.42, 0.45, 0.3], [0.3, 0.45, 0.75, 0.45]];
for (const [i, [en, id]] of DRAWN.entries())
	await step(`${en.toLowerCase()} drawn on the picture`, async () => {
		if (!i) await openTab("Shapes", "Bentuk");
		await goTo(2);
		const { length } = await shapes();
		await press(t(en, id), "#bin .draws");
		await page.locator("#drawing").waitFor({ timeout: 3000 });
		const { x, y, width, height } = await page.locator("#preview").boundingBox();
		const [fromX, fromY, toX, toY] = WAYS[i];
		await drag([x + fromX * width, y + fromY * height], [x + toX * width, y + toY * height]);
		await becomes("one more shape", (_, clips, wanted) => clips.filter(({ type }) => type === "graphic").length === wanted, length + 1);
		const [one] = await shapes();
		await whole();
		if (i === 3) await still("still-drawn");
		return `${one.name} ${span(one)}`;
	});
await step("what was drawn goes with the talk", async () => {
	const all = await shapes();
	const ids = (await mainClips()).map(({ id }) => id);
	const loose = all.filter(({ attachedTo, attached }) => !ids.some((id) => JSON.stringify(attachedTo ?? attached ?? "").includes(id)));
	if (loose.length) throw Error(`these go with nothing: ${loose.map((one) => JSON.stringify(one).slice(0, 300)).join(" ")}`);
	return `${all.length} shapes`;
});
await step("an emoji with one press", async () => {
	await goTo(6);
	const one = page.locator('#bin .tile[data-key="emoji:🔥"]');
	await one.scrollIntoViewIfNeeded();
	const { x, y, width, height } = await one.boundingBox();
	await page.mouse.click(x + width / 2, y + height / 2);
	await becomes("an emoji", (_, clips) => clips.some(({ stickerId }) => stickerId === "emoji:🔥"));
	await whole();
	await still("still-emoji");
	return span((await allClips()).find(({ stickerId }) => stickerId === "emoji:🔥"));
});
await step("the emoji made larger by its corner and turned", async () => {
	const emoji = async () => (await allClips()).find(({ stickerId }) => stickerId === "emoji:🔥").params;
	const was = await emoji();
	const middleOf = async (name) => {
		const { x, y, width, height } = await page.locator(`#handles [data-handle="${name}"]`).boundingBox({ timeout: 3000 });
		return [x + width / 2, y + height / 2];
	};
	const corner = await middleOf("bottom-right");
	await drag(corner, [corner[0] + 25, corner[1] + 25]);
	const larger = await emoji();
	if (!(larger["transform.scaleX"] > was["transform.scaleX"])) throw Error(`its size is still ${larger["transform.scaleX"]}`);
	const turner = await middleOf("turn");
	await drag(turner, [turner[0] + 40, turner[1] + 20]);
	const turned = await emoji();
	if (!turned["transform.rotate"]) throw Error(`it is not turned: ${JSON.stringify(turned)}`);
	await whole();
	await still("still-emoji-turned");
	return `scale ${larger["transform.scaleX"].toFixed(3)}, turned by ${turned["transform.rotate"].toFixed(0)}`;
});

/** The first places at which two projects differ. When something was changed and how long the film was do not count. */
function differenceOf(a, b, place = "") {
	if (/\.(updatedAt|metadata\.duration)$/.test(place) || a === b) return "";
	if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${place}: ${JSON.stringify(a)?.slice(0, 80)} was, ${JSON.stringify(b)?.slice(0, 80)} is`;
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => differenceOf(a[key], b[key], `${place}.${key}`)).filter(Boolean).slice(0, 4).join("; ");
}

await step("undo thirty times", async () => {
	before = await page.evaluate(() => window.editor.projectText());
	const said = await answers(30, () => key("Control+z"), () => page.evaluate(() => new Promise((done) => requestAnimationFrame(done))));
	const { clips } = await report();
	await whole();
	return `${said}, ${clips} clips`;
});
await step("redo thirty times", async () => {
	const said = await answers(30, () => key("Control+Shift+z"), () => page.evaluate(() => new Promise((done) => requestAnimationFrame(done))));
	const now = await page.evaluate(() => window.editor.projectText());
	const differs = differenceOf(JSON.parse(before), JSON.parse(now));
	if (differs) throw Error(`the project is not as it was: ${differs}`);
	await whole();
	return said;
});

await step("the page loaded again in the middle", async () => {
	await page.evaluate(() => window.editor.seat().settled());
	await page.reload();
	await until(() => window.editor?.seat()?.online && window.editor.report()?.clips > 0, null, 60000);
	await whole();
	const now = await page.evaluate(() => window.editor.projectText());
	await still("still-again");
	const differs = differenceOf(JSON.parse(before), JSON.parse(now));
	if (differs) throw Error(`the project is not as it was: ${differs}`);
});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${pictures}/again-later.png` });

await step("the project gets a name", async () => {
	const name = page.locator('#head input[data-key="project name"]');
	const box = await name.boundingBox();
	await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
	await until(() => document.activeElement?.localName === "input" && !!document.activeElement.closest("#head, #dialog"), null, 3000).catch(() => {
		throw Error("a press on the name of the project opens no field");
	});
	await key("Control+a");
	await page.keyboard.type("Street day");
	await key("Enter");
	await until(() => JSON.parse(window.editor.projectText()).metadata.name === "Street day" && document.title === "Street day");
});

await step("a second window with the same project", async () => {
	const other = await context.newPage();
	listenTo(other);
	await other.goto(page.url());
	await other.waitForFunction(() => window.editor?.seat()?.online && window.editor.report()?.clips > 0, null, { timeout: 60000 });
	await other.waitForTimeout(3000);
	await other.screenshot({ path: `${pictures}/second-window.png` });
	const clips = await other.evaluate(() => window.editor.report().clips);
	await page.bringToFront();
	await page.waitForTimeout(500);
	await page.screenshot({ path: `${pictures}/first-window.png` });
	await other.close();
	return `${clips} clips there`;
});

let file = "";
await step("the window for the export", async () => {
	await page.bringToFront();
	await press(t("Export", "Ekspor"), "#head");
	await until(() => /\d/.test(document.querySelector("#export footer .line")?.textContent ?? ""), null, 40000);
	return page.locator("#export").innerText().then((text) => text.replace(/\s+/g, " ").slice(0, 400));
});
await step("the smallest size, as there is no graphics card here", async () => {
	const size = page.locator('#export [data-key="size"] select, #export select[data-key="size"]').first();
	await size.focus();
	await key("Home");
	await key("ArrowDown");
	await page.waitForTimeout(1000);
	return `${await size.evaluate((one) => one.selectedOptions[0].textContent)}: ${await page.locator("#export footer .line").textContent()}`;
});
await step("the video is exported", async () => {
	const began = Date.now();
	const coming = page.waitForEvent("download", { timeout: 1500000 });
	coming.catch(() => {});
	await press(t("Export", "Ekspor"), "#export footer");
	await page.waitForTimeout(8000);
	await page.screenshot({ path: `${pictures}/exporting.png` });
	const download = await coming;
	const took = (Date.now() - began) / 1000;
	file = `${pictures}/${download.suggestedFilename()}`;
	await download.saveAs(file);
	const line = await page.locator("#export footer .line").textContent();
	if (tongue === "id" && line.includes("This browser")) throw Error(`not in Indonesian: ${line}`);
	console.log(`        ${exported}`);
	return `${download.suggestedFilename()}, ${(statSync(file).size / 1e6).toFixed(1)} MB in ${took.toFixed(0)} s. "${line}"`;
}, { limit: 1520000 });
await step("the file is the film", async () => {
	if (!file) throw Error("there is no file");
	const { format, streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file], { encoding: "utf8" }));
	const video = streams.find(({ codec_type: type }) => type === "video");
	const sound = streams.find(({ codec_type: type }) => type === "audio");
	const { length } = await report();
	const long = Number(format.duration);
	const said = `${long.toFixed(2)} s, ${video?.width} x ${video?.height}, ${video?.avg_frame_rate}, ${video?.codec_name}, ${sound?.codec_name}`;
	if (!video || !sound || Math.abs(long - length / S) > 0.2) throw Error(`the timeline has ${(length / S).toFixed(2)} s, the file ${said}`);
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", file, "-vf", "fps=1,scale=216:-2,tile=10x3", "-frames:v", "1", `${pictures}/exported-frames.jpg`]);
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", file, "-filter_complex", "showwavespic=s=1400x240", "-frames:v", "1", `${pictures}/exported-sound.png`]);
	return said;
});

await step("the project opened again from the list", async () => {
	await key("Escape");
	await page.goto(`${at}/`);
	await page.locator("ul a").first().waitFor();
	await page.screenshot({ path: `${pictures}/list-again.png` });
	await page.locator(`a[href*="${id}"]`).first().click();
	await until(() => window.editor?.seat()?.online && window.editor.report()?.clips > 0, null, 60000);
	await whole();
	await still("still-opened-again");
	return `${(await report()).clips} clips`;
});

await end();
