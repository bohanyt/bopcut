// The basic edit, done in a real browser on a built editor and checked in the file that comes out:
// import, cut, caption, effect, save, reload, export. Then the cases where work or a video could be lost:
// media that is missing at export, a mask taken off again, a phone's text presets, and a full disk.
//
//   node basics.mjs <folder with playwright-core> <editor address> <its data folder> <its files folder>
//   SMALL_BASE and SMALL_DATA: a second editor whose data folder is on a small disk of its own.
//
// It runs on demand (the Basics workflow), not on every pull request.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [modules, base, dataRoot, filesRoot] = process.argv.slice(2);
const { chromium } = createRequire(path.resolve(modules, "index.js"))("playwright-core");
const OUT = path.resolve(process.env.OUT ?? "basics-out");
fs.mkdirSync(OUT, { recursive: true });
const TICKS = 120_000;
const results = [];
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
/** A one-colour clip with a tone, so every second of the export says which clip it is from. */
const clip = (name, color, tone, seconds = 4) => {
	const file = path.join(filesRoot, name);
	ffmpeg("-f", "lavfi", "-i", `color=${color}:s=640x360:r=30:d=${seconds}`, "-f", "lavfi", "-i", `sine=${tone}:d=${seconds}:r=48000`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file);
	return file;
};
const red = clip("red.mp4", "0xd02020", 440);
const blue = clip("blue.mp4", "0x2020d0", 880);

const check = (what, ok, seen) => {
	if (!ok) throw new Error(`${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
	console.log("    ok:", what);
};
// The runner has no graphics card: WebGL2 is drawn on the processor.
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? "chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

async function open(at = base, options = {}) {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", acceptDownloads: true, ...options });
	await context.addInitScript(() => localStorage.setItem("bopcut.setupSkipped", "1"));
	const page = await context.newPage();
	page.setDefaultTimeout(20_000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 300)); });
	page.downloads = [];
	page.on("download", (download) => page.downloads.push(download));
	const ready = () => page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90_000 });
	return { at, page, errors, ready, close: () => context.close() };
}
/** A new Editing project, made on the projects page. */
async function newProject(o) {
	await o.page.goto(o.at);
	await o.page.getByRole("button", { name: /^(New|New project|Create your first project)$/ }).first().click();
	await o.page.getByRole("button", { name: /^Editing/ }).first().click();
	await o.ready();
	return o.page.evaluate(() => window.agent.editor.project.getActive().metadata.id);
}
/** Sends an edit as an AI does, over MCP, and waits until the open editor has made it. */
const draft = async ({ at, page }, ops) => {
	const projectId = await page.evaluate(() => window.agent.editor.project.getActive().metadata.id);
	const call = async (name, args) => {
		const response = await fetch(`${at}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
		const answer = await response.json();
		return answer.result?.structuredContent ?? answer;
	};
	let answer = await call("submit_draft", { projectId, label: "basics", ops });
	for (let i = 0; i < 4 && answer.answered === false; i++) answer = await call("get_draft_result", { projectId, rev: answer.rev, waitSeconds: 20 });
	if (!answer.applied) throw new Error(`draft: ${JSON.stringify(answer).slice(0, 900)}`);
};
const redOnMain = { op: "add", track: { name: "Main", type: "video" }, element: { agent_id: "red", name: "red", asset: { path: "red.mp4", type: "video", name: "red" }, start: 0, duration: 3 } };
const clips = (page) => page.evaluate((ticks) => {
	const { overlay, main, audio } = window.agent.editor.scenes.getActiveScene().tracks;
	return [...overlay, main, ...audio].flatMap((track) => track.elements.map((c) => `${track.type} ${c.name} ${(c.startTime / ticks).toFixed(2)}+${(c.duration / ticks).toFixed(2)} fx${c.effects?.length ?? 0} m${c.masks?.length ?? 0}`));
}, TICKS);
const seek = (page, seconds) => page.evaluate((time) => window.agent.editor.playback.seek({ time }), seconds * TICKS);
/** What the preview shows, read from its canvas (the handles over it are not in it). */
const shown = (page) => page.evaluate(() => {
	const canvas = [...document.querySelectorAll("canvas")].filter((c) => !c.closest("[data-timeline-element-id]")).sort((a, b) => {
		const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
		return y.width * y.height - x.width * x.height;
	})[0];
	const small = document.createElement("canvas");
	[small.width, small.height] = [32, 18];
	const context = small.getContext("2d");
	context.drawImage(canvas, 0, 0, 32, 18);
	return [...context.getImageData(0, 0, 32, 18).data];
});
const difference = (a, b) => Math.max(...a.map((value, index) => Math.abs(value - b[index])));
const exportState = (page) => page.evaluate(() => window.agent.editor.project.getExportState());
const panel = (page) => page.getByRole("dialog", { name: "Export project" });
async function openExport(page) {
	await page.locator("button:visible").filter({ hasText: /^Export$/ }).first().click();
	await panel(page).waitFor();
}
const pressExport = (page) => panel(page).getByRole("button", { name: /^(Export|Export anyway)$/ }).last().click();
/** Waits for the export to end: its file, or what the panel says about it. */
async function ended(page, before = page.downloads.length) {
	for (let i = 0; i < 480; i++) {
		if (page.downloads.length > before) {
			const file = path.join(OUT, `export-${Date.now()}.mp4`);
			await page.downloads.at(-1).saveAs(file);
			return { file };
		}
		const { isExporting, result } = await exportState(page);
		// While Retry reads the media again, the panel still holds the failure from before.
		const retrying = await panel(page).getByRole("button", { name: "Retrying…" }).isVisible().catch(() => false);
		if (!isExporting && !retrying && result && !result.success) return { error: result.error ?? "failed", missing: result.missingMedia?.length ?? 0, said: (await panel(page).innerText().catch(() => "(panel closed)")).replace(/\s+/g, " ") };
		await page.waitForTimeout(250);
	}
	return { error: "nothing: no file and no message after 2 minutes", state: await exportState(page) };
}
const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]));
/** The mean colour above the middle of the frame at a moment: inside the clip when the frame is taller, and clear of the caption. */
const color = (file, at, crop = "iw/4:ih/20:iw*3/8:ih*0.37") => [...ffmpeg("-ss", String(at), "-i", file, "-frames:v", "1", "-vf", `crop=${crop},scale=1:1:flags=area,format=rgb24`, "-f", "rawvideo", "-")];
/** The brightest level in the lower part of the frame, where captions are. */
const brightest = (file, at) => ffmpeg("-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "crop=iw:ih/2:0:ih/2,format=gray", "-f", "rawvideo", "-").reduce((most, level) => Math.max(most, level), 0);
/** How loud a tone is in a second of the file, against everything else in it. */
const loudness = (file, at, tone) => {
	const raw = ffmpeg("-ss", String(at), "-t", "0.5", "-i", file, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-");
	const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4)));
	let [sin, cos, all] = [0, 0, 0];
	samples.forEach((value, i) => { const angle = (2 * Math.PI * tone * i) / 48000; sin += value * Math.sin(angle); cos += value * Math.cos(angle); all += value * value; });
	return all === 0 ? 0 : (2 * (sin * sin + cos * cos)) / (samples.length * all);
};

async function run(name, body) {
	if (only && !only.some((part) => name.includes(part))) return;
	console.log(`\n${name}`);
	const began = Date.now();
	const opened = [];
	try {
		await body(async (...args) => { const o = await open(...args); opened.push(o); return o; });
		results.push({ name, ok: true });
	} catch (error) {
		console.log("    FAILED:", error.message.split("\n").slice(0, 6).join("\n      "));
		results.push({ name, ok: false, error: error.message });
		for (const { page } of opened) await page.screenshot({ path: path.join(OUT, `${name.replace(/\W+/g, "-").slice(0, 50)}.png`) }).catch(() => {});
	}
	for (const o of opened) {
		if (o.errors.length) console.log("    page errors:", JSON.stringify([...new Set(o.errors)].slice(0, 8)));
		await o.close().catch(() => {});
	}
	console.log(`    ${((Date.now() - began) / 1000).toFixed(0)} s`);
}

await run("basic edit", async (start) => {
	const o = await start(); const { page } = o;
	await newProject(o);
	const chooser = page.waitForEvent("filechooser");
	await page.getByRole("button", { name: "Import" }).first().click();
	await (await chooser).setFiles([red, blue]);
	await page.waitForFunction(() => window.agent.editor.media.getAssets().length === 2);
	await page.waitForTimeout(1500);
	for (const name of ["red.mp4", "blue.mp4"]) {
		const at = await page.locator("button[aria-label='Add to timeline']").evaluateAll((buttons, name) => {
			const own = buttons.findIndex((button) => { let up = button; while (up && !/\.mp4/.test(up.textContent)) up = up.parentElement; return up?.textContent.includes(name); });
			return own;
		}, name);
		const button = page.locator("button[aria-label='Add to timeline']").nth(at);
		await button.locator("xpath=..").hover();
		await button.click();
		await page.waitForTimeout(600);
	}
	const added = await clips(page);
	check("two clips after each other", added.length === 2 && added.some((c) => c.includes("0.00+4.00")) && added.some((c) => c.includes("4.00+4.00")), added);
	const first = added.find((c) => c.includes("0.00+4.00")).includes("red") ? "red" : "blue";
	check("the first one is the one added first", first === "red", added);

	await seek(page, 2);
	await page.keyboard.press("s");
	await page.waitForTimeout(300);
	check("the first clip is split at 2 s", (await clips(page)).length === 3, await clips(page));
	await page.evaluate((time) => {
		const { editor } = window.agent; const { main } = editor.scenes.getActiveScene().tracks;
		const part = main.elements.find((c) => c.startTime === time);
		editor.selection.setSelectedElements({ elements: [{ trackId: main.id, elementId: part.id }] });
	}, 2 * TICKS);
	await page.keyboard.press("Delete");
	await page.waitForTimeout(400);
	const cut = await clips(page);
	check("its second half is gone and the next clip follows at once", cut.length === 2 && cut.some((c) => c.includes("blue") && c.includes("2.00+4.00")), cut);
	const blueId = await page.evaluate(() => window.agent.editor.scenes.getActiveScene().tracks.main.elements.find((c) => c.name.includes("blue")).id);
	await draft(o, [
		{ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: "words", start: 0.5, duration: 1, caption: { text: "Halo dunia" } } },
		{ op: "set", match: { id: blueId }, effects: [{ type: "black-white" }] },
	]);
	await page.keyboard.press("Control+z"); await page.waitForTimeout(300);
	check("Undo takes the caption and the effect back", (await clips(page)).join() === cut.join(), await clips(page));
	await page.keyboard.press("Control+Shift+z"); await page.waitForTimeout(300);
	const edited = await clips(page);
	check("Redo brings them again", edited.length === 3 && edited.some((c) => c.includes("fx1")), edited);

	await page.waitForTimeout(2500);
	await page.reload(); await o.ready(); await page.waitForTimeout(1500);
	check("a reload opens the same timeline", (await clips(page)).join() === edited.join(), await clips(page));

	await openExport(page); await pressExport(page);
	const { file, ...failed } = await ended(page);
	check("the export gives a file", file, failed);
	check("it is 6 s long", Math.abs(seconds(file) - 6) < 0.1, seconds(file));
	const [early, late] = [color(file, 1), color(file, 4)];
	check("red at 1 s", early[0] > 150 && early[1] < 90 && early[2] < 90, early);
	check("the blue clip in black and white at 4 s", Math.max(...late) - Math.min(...late) < 12, late);
	const [caption, none] = [brightest(file, 1), brightest(file, 1.8)];
	check("the caption shows at 1 s and not at 1.8 s", caption > 200 && none < 150, [caption, none]);
	const tones = [loudness(file, 1, 440), loudness(file, 4, 880), loudness(file, 4, 440)];
	check("each clip's own sound", tones[0] > 0.8 && tones[1] > 0.8 && tones[2] < 0.05, tones);
});

const missingClip = async (o, phone) => {
	const { page } = o;
	const id = await newProject(o);
	await draft(o, [redOnMain]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded);
	await page.waitForTimeout(2500);
	const folder = path.join(dataRoot, "projects", id, "media");
	const stored = path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(".mp4")));
	const bytes = fs.readFileSync(stored);
	fs.unlinkSync(stored);
	await page.reload(); await o.ready();
	await page.waitForFunction(() => window.agent.ready().missingMedia.length > 0);
	await openExport(page); await pressExport(page);
	const first = await ended(page);
	check("the export says which media is missing", first.missing === 1 && /unavailable/.test(first.said) && /red/.test(first.said), first);
	const press = async (name) => { const button = panel(page).getByRole("button", { name }); await (phone ? button.tap() : button.click()); };
	return { press, putBack: () => fs.writeFileSync(stored, bytes) };
};
const phone = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true };
for (const [on, options] of [["phone", phone], ["desktop", {}]]) {
	await run(`export without missing media, ${on}`, async (start) => {
		const o = await start(base, options);
		const { press } = await missingClip(o, on === "phone");
		await press("Export without missing media");
		const { file, ...failed } = await ended(o.page);
		check("a file comes", file, failed);
		check("as long as the timeline", Math.abs(seconds(file) - 3) < 0.1, seconds(file));
	});
	await run(`retry once the media is back, ${on}`, async (start) => {
		const o = await start(base, options);
		const { press, putBack } = await missingClip(o, on === "phone");
		putBack();
		await press("Retry");
		const { file, ...failed } = await ended(o.page);
		check("a file comes", file, failed);
		const seen = color(file, 1);
		check("with the clip in it", seen[0] > 150 && seen[1] < 90, seen);
	});
}

await run("a mask taken off again", async (start) => {
	const o = await start(); const { page } = o;
	await newProject(o);
	await draft(o, [{ op: "add", track: { name: "Shapes", type: "graphic" }, element: { agent_id: "box", name: "box", graphic: { definitionId: "rectangle" }, start: 0, duration: 4, params: { fill: "#ff5a36" } } }]);
	await page.evaluate(() => { const { editor } = window.agent; const track = editor.scenes.getActiveScene().tracks.overlay[0]; editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: track.elements[0].id }] }); });
	await page.waitForTimeout(1500);
	const before = await shown(page);
	await page.locator("button[aria-label='Masks']").first().click();
	const addMask = async () => {
		await page.getByRole("button", { name: "Add mask" }).first().click();
		await page.getByRole("menuitem", { name: "Rectangle", exact: true }).click();
		await page.waitForTimeout(1000);
		check("the mask changes the picture", difference(before, await shown(page)) > 60, difference(before, await shown(page)));
	};
	await addMask();
	await page.getByRole("button", { name: "Remove Rectangle mask" }).click(); await page.waitForTimeout(1000);
	check("Remove brings the whole picture back", difference(before, await shown(page)) <= 2, difference(before, await shown(page)));
	await addMask();
	await page.keyboard.press("Control+z"); await page.waitForTimeout(1000);
	check("so does Undo", difference(before, await shown(page)) <= 2, difference(before, await shown(page)));
});

await run("text presets on a phone", async (start) => {
	const o = await start(base, phone); const { page } = o;
	await newProject(o);
	await draft(o, [{ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: "t1", start: 0, duration: 2, caption: { text: "Preset clip test" } } }]);
	await page.evaluate(() => { const { editor } = window.agent; const track = editor.scenes.getActiveScene().tracks.overlay[0]; editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: track.elements[0].id }] }); });
	await page.waitForTimeout(500);
	await page.getByRole("button", { name: "Properties", exact: true }).first().tap(); await page.waitForTimeout(700);
	await page.getByRole("button", { name: "Text", exact: true }).first().tap().catch(() => {});
	const name = page.getByLabel("Preset name");
	if (!(await name.isVisible().catch(() => false))) await page.getByRole("button", { name: "Text style presets" }).first().tap();
	await name.evaluate((field) => field.scrollIntoView({ block: "end" })); await page.waitForTimeout(400);
	const box = await name.boundingBox();
	await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
	check("a tap takes the field", await name.evaluate((field) => document.activeElement === field), await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200)));
	await page.keyboard.type("Mine");
	const save = page.getByRole("button", { name: "Save", exact: true }).last();
	check("Save turns on", await save.isEnabled(), "off");
	await save.tap(); await page.waitForTimeout(800);
	const apply = page.locator("button[title^='Apply “Mine”']").first();
	await apply.evaluate((button) => button.scrollIntoView({ block: "end" })); await page.waitForTimeout(400);
	/** Whether a finger in the middle of a button meets that button, and all of it is on the screen. */
	const reach = (button) => { const { x, y, width, height } = button.getBoundingClientRect(); const top = document.elementFromPoint(x + width / 2, y + height / 2); return { name: button.title || button.textContent, y, height, screen: innerHeight, on: button.contains(top) && y >= 0 && y + height <= innerHeight, over: button.contains(top) ? undefined : top?.outerHTML.slice(0, 200) }; };
	const saved = await apply.evaluate(reach);
	check("the saved style can be tapped", saved.on, saved);
	const last = await apply.evaluateHandle((button) => {
		let sheet = button.parentElement; while (sheet && !/auto|scroll/.test(getComputedStyle(sheet).overflowY)) sheet = sheet.parentElement;
		sheet.scrollTop = sheet.scrollHeight;
		return [...sheet.querySelectorAll("button")].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height > 0).pop();
	});
	// A notice lies over the bottom of the screen for a few seconds.
	await page.waitForFunction(() => !document.querySelector("[data-sonner-toast]"), null, { timeout: 20_000 });
	const end = await last.evaluate(reach);
	check("so can the last button of the sheet", end.on, end);
});

await run("a file dropped on the preview", async (start) => {
	const o = await start(); const { page } = o;
	await newProject(o); await draft(o, [redOnMain]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded); await seek(page, 1);
	/** What the page does with a picture held over, or dropped on, an element. */
	const drag = (type, selector) => page.evaluate(async ([type, selector]) => {
		const canvas = document.createElement("canvas"); canvas.width = canvas.height = 64; canvas.getContext("2d").fillRect(0, 0, 64, 64);
		const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([await new Promise((done) => canvas.toBlob(done))], "stall.png", { type: "image/png" }));
		const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
		const places = [...document.querySelectorAll(selector)].filter((place) => place.checkVisibility());
		places.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0].dispatchEvent(event);
		return event.defaultPrevented;
	}, [type, selector]);
	const preview = "canvas:not([data-timeline-element-id] canvas)";
	await drag("dragenter", preview); await page.locator("[data-preview-drop]").waitFor();
	await page.screenshot({ path: path.join(OUT, "preview-drop.png") });
	check("the preview takes the file", await drag("drop", preview), false);
	await page.waitForFunction(() => window.agent.editor.scenes.getActiveScene().tracks.overlay.some((track) => track.elements.length));
	const now = await clips(page);
	check("it is on the timeline at the playhead", now.length === 2 && now.some((c) => c.includes("stall") && c.includes(" 1.00+")), now);
	check("the sign is gone", !(await page.locator("[data-preview-drop]").count()), "still there");
	check("a file dropped elsewhere is refused, not opened", await drag("drop", "body"), false);
	check("no error on the page", !o.errors.length, o.errors);
});

await run("a voice recorded", async (start) => {
	const o = await start(); const { page } = o;
	await newProject(o); await draft(o, [redOnMain]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded); await seek(page, 0);
	await page.getByRole("button", { name: "Record voice-over", exact: true }).click();
	const record = page.getByRole("button", { name: "Record", exact: true });
	await record.waitFor(); await page.waitForFunction(() => document.querySelector("[data-mic-check]")); await page.waitForTimeout(800);
	const first = await page.locator("[data-radix-popper-content-wrapper] select option").first().textContent();
	check("the system default names its microphone", /\S \(system default\)/.test(first), first);
	await page.locator("[data-radix-popper-content-wrapper] select").nth(1).selectOption("1");
	await page.screenshot({ path: path.join(OUT, "voice-setup.png") });
	await record.click(); await page.locator("[data-start-over]").waitFor();
	const named = await page.locator("[data-mic-name]").textContent();
	check("the microphone is named while recording", named.length > 12, named);
	await page.waitForTimeout(1500); await page.screenshot({ path: path.join(OUT, "voice-recording.png") });
	await page.keyboard.press("Backspace"); await page.waitForTimeout(1000);
	await page.getByRole("button", { name: "Stop recording" }).click(); await page.getByRole("button", { name: "Done", exact: true }).waitFor();
	const voice = await page.evaluate((ticks) => window.agent.editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements).map(({ startTime, duration }) => [startTime / ticks, duration / ticks]), TICKS);
	check("Start over leaves only what came after it", voice.length === 1 && voice[0][0] === 0 && voice[0][1] > 0.7 && voice[0][1] < 1.9, voice);
	check("the clip on Main was not deleted by Backspace", (await clips(page)).some((c) => c.includes("red 0.00+3.00")), await clips(page));
	await page.getByRole("button", { name: "Done", exact: true }).click();
	// The page goes away in the middle of a take.
	const takes = () => page.evaluate((ticks) => window.agent.editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements).map(({ startTime, duration }) => [startTime / ticks, duration / ticks]), TICKS);
	await page.waitForTimeout(1500); await seek(page, 2);
	await page.getByRole("button", { name: "Record voice-over", exact: true }).click(); await record.waitFor(); await page.waitForTimeout(800);
	await record.click(); await page.locator("[data-start-over]").waitFor(); await page.waitForTimeout(3300);
	page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
	await page.reload(); const add = page.locator("[data-retry-take]"); await add.waitFor({ timeout: 60_000 });
	await page.screenshot({ path: path.join(OUT, "voice-unfinished.png") });
	await add.click(); await page.getByRole("button", { name: "Done", exact: true }).waitFor();
	const again = (await takes()).sort((a, b) => a[0] - b[0]);
	check("a take cut off by a reload is put where it was said", again.length === 2 && Math.abs(again[1][0] - 2) < 0.05 && again[1][1] > 1.5 && again[1][1] < 4.5, again);
	await page.getByRole("button", { name: "Done", exact: true }).click(); await page.waitForTimeout(2000);
	await page.reload(); await page.waitForFunction(() => window.agent?.ready().mediaLoaded, null, { timeout: 60_000 }); await page.waitForTimeout(1500);
	check("it is offered only once", !(await add.count()), await add.count());
	check("no error on the page", !o.errors.length, o.errors);
});

await run("a 3D character", async (start) => {
	fs.copyFileSync("apps/web/public/characters/streamer.glb", path.join(filesRoot, "character.glb"));
	const o = await start(); const { page } = o;
	// Every picture of the scene is drawn on the processor: clicks wait for it.
	page.setDefaultTimeout(90_000);
	const drawn = () => page.evaluate(() => new Promise((resolve) => requestIdleCallback(() => resolve(), { timeout: 60_000 })));
	await newProject(o);
	await draft(o, [{ op: "compound", agent_id: "stage", name: "Stage", start: 0, space: "3d", track: { name: "Main" }, elements: [
		{ agent_id: "floor", name: "Ground", graphic: { definitionId: "ground3d", params: {} }, start: 0, duration: 4, track: { name: "Ground" } },
		{ agent_id: "hero", name: "Hero", asset: { path: "character.glb", type: "model", name: "character" }, start: 0, duration: 4, track: { name: "Hero" } },
	] }]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded, null, { timeout: 60_000 });
	await page.evaluate(async () => {
		const { editor } = window.agent; const track = editor.scenes.getActiveScene().tracks.main;
		await editor.scenes.enterCompound({ trackId: track.id, elementId: track.elements[0].id });
		const { tracks } = editor.scenes.getActiveScene();
		const holder = [...tracks.overlay, tracks.main].find((one) => one.elements.some((element) => element.name === "Hero"));
		editor.selection.setSelectedElements({ elements: [{ trackId: holder.id, elementId: holder.elements.find((element) => element.name === "Hero").id }] });
	});
	const hero = () => page.evaluate(() => { const { tracks } = window.agent.editor.scenes.getActiveScene(); return [...tracks.overlay, tracks.main].flatMap((track) => track.elements).find((element) => element.name === "Hero").params; });
	const layer = page.locator("[data-scene3d-layer]"); await layer.waitFor(); await page.waitForTimeout(4000); await drawn();
	await page.getByRole("button", { name: "3D", exact: true }).first().click(); await page.waitForTimeout(500);
	const list = page.getByRole("combobox", { name: "Part", exact: true });
	const folded = page.locator("[aria-expanded=false]", { hasText: /^Parts$/ });
	if (await folded.count()) await folded.first().click();
	await page.waitForTimeout(800); await drawn();
	// Not waiting for a picture that stands still: they come slowly here.
	await list.click({ force: true });
	const picked = "Head"; const option = page.getByRole("option", { name: picked, exact: true });
	await option.waitFor(); await page.waitForTimeout(800); await option.click({ force: true }); await page.waitForTimeout(500); await drawn();
	check("the part is picked", (await list.textContent()) === picked, await list.textContent());
	const before = await hero(); const box = await layer.boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.4); await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height * 0.4, { steps: 8 });
	await page.screenshot({ path: path.join(OUT, "part-turned.png") }); await page.mouse.up(); await page.waitForTimeout(500);
	const after = await hero();
	const changed = Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key]));
	check("a part picked in the list is turned by a drag, and the character stays where it is", changed.length > 0 && changed.every((key) => key.startsWith(`part.${picked}.rotation`)), { picked, changed });
	await page.locator("[data-free-view-toggle]").click({ force: true }); await page.waitForTimeout(1200); await drawn();
	const note = page.locator("[data-free-view-note]"); const said = await note.textContent(); const place = await note.boundingBox();
	check("the free view says how to move in it", /Drag/.test(said) && place.x >= box.x - 1 && place.x + place.width <= box.x + box.width + 1, { said, place, box });
	await page.screenshot({ path: path.join(OUT, "free-view.png") });
	await page.locator("[data-all-projects]").click(); await page.locator("[data-3d-badge]").first().waitFor();
	await page.screenshot({ path: path.join(OUT, "project-list.png") });
	check("no error on the page", !o.errors.length, o.errors);
});

await run("panels moved", async (start) => {
	const o = await start(); const { page } = o;
	await newProject(o); await draft(o, [redOnMain]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded); await seek(page, 1); await page.waitForTimeout(1500);
	const picture = await shown(page);
	/** Where each panel is: its left and top edge, and its size. */
	const places = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-dock]")].map((place) => { const { left, top, width, height } = place.getBoundingClientRect(); return [place.dataset.dock, { left, top, width, height }]; })));
	/** Pulls a panel by its grip to a point of another one, in shares of it. */
	const pull = async (panel, onto, x, y, seen) => {
		const grip = page.locator(`[data-dock="${panel}"] [data-dock-grip]`);
		await page.locator(`[data-dock="${panel}"]`).hover({ position: { x: 40, y: 20 } });
		const from = await grip.boundingBox(); const to = (await places())[onto];
		await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
		await page.mouse.move(to.left + to.width * x, to.top + to.height * y, { steps: 8 });
		if (seen) await page.screenshot({ path: path.join(OUT, seen) });
		return { landing: await page.locator("[data-dock-landing]").count() };
	};
	const first = await places();
	await page.screenshot({ path: path.join(OUT, "panels-first.png") });
	check("four panels have a place", ["assets", "preview", "properties", "timeline"].every((panel) => first[panel]), first);

	const lit = await pull("assets", "properties", 0.5, 0.5, "panels-pulled.png");
	check("the place it goes to is lit", lit.landing === 1, lit);
	await page.keyboard.press("Escape"); await page.mouse.up(); await page.waitForTimeout(300);
	check("Escape leaves it where it was", JSON.stringify(await places()) === JSON.stringify(first), await places());
	await pull("assets", "properties", 0.5, 0.5); await page.mouse.up(); await page.waitForTimeout(1500);
	const swapped = await places();
	check("assets and properties trade places", swapped.assets.left > swapped.preview.left && swapped.properties.left < swapped.preview.left, swapped);
	check("the preview shows the same picture", difference(picture, await shown(page)) < 12, difference(picture, await shown(page)));

	await pull("timeline", "preview", 0.1, 0.5, "panels-beside.png"); await page.mouse.up(); await page.waitForTimeout(1500);
	const beside = await places();
	check("the timeline goes beside the preview", Math.abs(beside.timeline.left + beside.timeline.width - beside.preview.left) < 12 && Math.abs(beside.timeline.top - beside.preview.top) < 12, beside);
	check("no panel is left without room", Object.values(beside).every(({ width, height }) => width > 100 && height > 150), beside);
	await page.screenshot({ path: path.join(OUT, "panels-moved.png") });

	await page.reload(); await o.ready(); await page.waitForTimeout(1500);
	const again = await places();
	check("it stays so after a reload", Object.keys(beside).every((panel) => Math.abs(again[panel].left - beside[panel].left) < 8 && Math.abs(again[panel].width - beside[panel].width) < 8), again);

	const time = () => page.evaluate(() => window.agent.editor.playback.getCurrentTime()); const before = await time();
	// By Tab, as a person without a mouse gets there: from the panel before it.
	await page.locator('[data-dock="preview"] button:visible').last().focus(); await page.keyboard.press("Tab");
	for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement?.matches('[data-dock="preview"] [data-dock-grip]'))); i++) await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(1200);
	const keyed = await places();
	check("an arrow key moves a panel", keyed.preview.left < keyed.timeline.left, keyed);
	check("the playhead stays where it was", (await time()) === before, [before, await time()]);
	check("and the keyboard stays on it", await page.evaluate(() => document.activeElement?.closest("[data-dock]")?.dataset.dock === "preview"), await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160)));

	// The script shares the preview's place until it is pulled away.
	const toggle = page.locator("[data-script-toolbar-toggle]");
	const near = (a, b) => ["left", "top", "width", "height"].every((side) => Math.abs(a[side] - b[side]) < 12);
	await toggle.click(); await page.waitForTimeout(1000);
	const open = await places();
	check("the script opens in the preview's place", open.script && near(open.timeline, keyed.timeline) && open.script.width + open.preview.width > 100, open);
	await page.screenshot({ path: path.join(OUT, "script-first.png") });
	await pull("script", "timeline", 0.5, 0.1, "script-pulled.png"); await page.mouse.up(); await page.waitForTimeout(1500);
	const apart = await places();
	check("it is pulled above the timeline", Math.abs(apart.script.left - apart.timeline.left) < 12 && apart.script.top < apart.timeline.top, apart);
	check("the preview has its place to itself again", near(apart.preview, keyed.preview), apart);
	check("the preview still shows the picture", difference(picture, await shown(page)) < 12, difference(picture, await shown(page)));
	const save = await page.locator("[data-script-panel] button[type=submit]").boundingBox();
	check("Save is in reach in a low panel", save && save.y + save.height <= apart.script.top + apart.script.height, { save, script: apart.script });
	await page.screenshot({ path: path.join(OUT, "script-moved.png") });
	await toggle.click(); await page.waitForTimeout(1000);
	const closed = await places();
	check("closed, its room goes to the timeline", !closed.script && near(closed.timeline, keyed.timeline), closed);
	await page.reload(); await o.ready(); await page.waitForTimeout(1500);
	await toggle.click(); await page.waitForTimeout(1000);
	const opened = await places();
	check("it opens where it was, after a reload too", opened.script && Object.keys(apart).every((panel) => near(opened[panel], apart[panel])), { apart, opened });

	await page.locator("button[data-app-menu]").click(); await page.locator("[data-editor-style-switch]").first().hover(); await page.waitForTimeout(400);
	await page.getByRole("menuitem", { name: "Reset layout" }).click(); await page.waitForTimeout(1500);
	const back = await places();
	check("Reset layout puts the script back with the preview", back.script && back.script.left >= back.assets.left + back.assets.width && back.script.left + back.script.width <= back.properties.left + 3 && back.script.top < back.timeline.top, back);
	await toggle.click(); await page.waitForTimeout(1000);
	const reset = await places();
	check("Reset layout puts all back", reset.assets.left < reset.preview.left && reset.preview.left < reset.properties.left && reset.timeline.top > reset.preview.top, reset);
	check("the clip is where it was", (await clips(page)).some((c) => c.includes("red 0.00+3.00")), await clips(page));
	check("no error on the page", !o.errors.length, o.errors);
});

if (process.env.SMALL_BASE) await run("a full disk", async (start) => {
	const small = process.env.SMALL_DATA;
	const o = await start(process.env.SMALL_BASE); const { page } = o;
	const id = await newProject(o);
	await draft(o, [redOnMain]);
	await page.waitForFunction(() => window.agent.ready().mediaLoaded); await page.waitForTimeout(2500);
	const saved = path.join(small, "projects", id, "project.json");
	const whole = fs.readFileSync(saved, "utf8");
	const filler = path.join(small, "filler");
	const fill = () => { const file = fs.openSync(filler, "a"); try { for (let size = 1 << 20; size >= 1; size = Math.floor(size / 2)) try { for (;;) if (fs.writeSync(file, Buffer.alloc(size)) < size) break; } catch (error) { if (error.code !== "ENOSPC") throw error; } } finally { fs.closeSync(file); } };
	fill();
	console.log("    free on the small disk:", fs.statfsSync(small).bavail * fs.statfsSync(small).bsize, "bytes");
	await draft(o, [{ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: "late", start: 0, duration: 2, caption: { text: "Made on a full disk" } } }]).catch((error) => console.log("    the draft said:", error.message.slice(0, 300)));
	if (!(await clips(page)).some((c) => c.startsWith("text"))) check("the caption is on the timeline", false, await clips(page));
	await page.waitForTimeout(4000);
	const told = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
	await page.screenshot({ path: path.join(OUT, "full-disk.png") });
	const word = await page.evaluate(() => [...document.querySelectorAll("[aria-label], [title], [role=status], [role=alert], li")].map((e) => `${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("title") ?? ""} ${e.getAttribute("role") ? e.textContent : ""}`).filter((text) => /not saved|disk|failed to save/i.test(text)).slice(0, 5));
	check("the editor says it is not saved", /not saved|failed to save|disk is full/i.test(told) || word.length > 0, told.slice(0, 400));
	console.log("    it says:", JSON.stringify(word), /[^.·]*(?:not saved|disk is full|failed to save)[^.]*/i.exec(told)?.[0]);
	check("the project on disk is the one from before, whole", (() => { const now = fs.readFileSync(saved, "utf8"); return now === whole || JSON.parse(now).metadata.id === id; })(), fs.statSync(saved).size);
	await openExport(page); await pressExport(page);
	const { file, ...failed } = await ended(page);
	check("an export gives a file or says why not", file ? Math.abs(seconds(file) - 3) < 0.1 : /disk|space/i.test(`${failed.error} ${failed.said}`), failed);
	console.log("    export:", file ? "a file" : JSON.stringify(failed).slice(0, 300));
	fs.unlinkSync(filler);
	let kept = false;
	for (let i = 0; i < 90 && !kept; i++) { await page.waitForTimeout(1000); kept = fs.readFileSync(saved, "utf8").includes("Made on a full disk"); }
	check("with room again it is saved by itself", kept, "not after 90 s");
	await page.reload(); await o.ready(); await page.waitForTimeout(1000);
	check("and there after a reload", (await clips(page)).some((c) => c.startsWith("text")), await clips(page));
});

await browser.close();
const failed = results.filter(({ ok }) => !ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
for (const { name, error } of failed) console.log(`::error title=${name}::${error.replace(/\s+/g, " ").slice(0, 900)}`);
process.exitCode = failed.length ? 1 : 0;
