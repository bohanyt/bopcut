// Throwaway: the same daily edits by hand in the editor of main and in this one, on one upright project. Says what each
// press changed in the project, and keeps a picture of both beside each other.
//   node hands.mjs make          makes the project in the editor of main, and prints its id
//   node hands.mjs look OUT ID
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { draft, tool } from "../against/old.mjs";

const { EDITOR = "http://127.0.0.1:3111", NEXT = "http://127.0.0.1:4861", DRIVER, DATA, PART = "", SIDE = "main,next" } = process.env;
const [what, out, id] = process.argv.slice(2);
const file = (path, type) => ({ path, name: path, type });
const S = 120_000;

async function make() {
	const { projectId } = await tool("create_project", { name: "A tall short", shape: "tall", fps: 30, mode: "editing" });
	const ops = [];
	const films = ["harbour walk.mp4", "market stalls.mp4", "night train.mp4"];
	for (let i = 0; i < 4; i++) {
		const key = (path, pairs) => pairs.map(([time, value]) => ({ path, time, value, easing: "ease-in-out" }));
		ops.push({
			op: "compound", agent_id: `shot-${i + 1}`, name: `Shot ${i + 1}`, start: i * 3, duration: 3, space: "3d", track: { name: "Main" }, elements: [
				{ agent_id: `wall-${i}`, name: "Wall", asset: file("ticket.png", "image"), start: 0, duration: 3, params: { "transform.positionZ": -300, "transform.scaleX": 2.719, "transform.scaleY": 2.719 }, track: { name: "Wall" } },
				{ agent_id: `film-${i}`, name: "Film", asset: file(films[i % 3], "video"), start: 0, duration: 3, trimStart: i, params: { volume: -60, "transform.positionY": 200, "transform.positionZ": 60 }, keyframes: key("transform.rotate", [[0, -3], [1, 3], [2, -3]]), track: { name: "Film" } },
				{ agent_id: `card-${i}`, name: "Card", asset: file("ticket.png", "image"), start: 0.5, duration: 2.5, params: { "transform.positionX": -120, "transform.positionY": -430, "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.rotate": -4, "transform.positionZ": 110 }, keyframes: [...key("transform.scaleX", [[0, 0.03], [0.3, 0.4]]), ...key("transform.scaleY", [[0, 0.03], [0.3, 0.4]])], track: { name: "Card" } },
				{ agent_id: `word-${i}`, name: "Word", text: "WAIT", start: 1, duration: 2, params: { fontSize: 9, color: "#ffe14d", "stroke.inner.color": "#17110f", "stroke.inner.width": 0.15, "transform.positionY": -120, "transform.positionZ": 150, "transform.rotate": 5 }, track: { name: "Word", type: "text" } },
				{ agent_id: `eye-${i}`, name: "Camera", graphic: { definitionId: "camera3d" }, start: 0, duration: 3, params: { motionBlur: true }, keyframes: [...key("transform.positionX", [[0, 0], [2.9, 60]]), ...key("transform.positionY", [[0, 0], [2.9, -30]]), ...key("params.cameraDistance", [[0, 3.5], [2.9, 2.9]])], track: { name: "Camera" } },
			],
		});
		const text = ["nobody saw it coming", "he opened the door", "and the market was empty", "so we all went home"][i];
		const words = text.split(" ").map((word, k, all) => ({ text: word, start: (k * 2.2) / all.length, end: ((k + 1) * 2.2) / all.length }));
		ops.push({ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: `line-${i}`, name: text, start: i * 3 + 0.2, duration: 2.4, caption: { text, words }, params: { fontSize: 3.56, color: "#ffffff", "stroke.inner.color": "#17110f", "stroke.inner.width": 0.12, "stroke.outer.color": "#17110f", "stroke.outer.width": 0.17, "caption.maxWidth": 960, "caption.reveal": true, "caption.revealFade": 0.05, "caption.revealPop": 1.2, "transform.positionY": 460 } } });
		ops.push({ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: `take-${i}`, name: "voice over.wav", asset: file("voice over.wav", "audio"), start: i * 3 + 0.1, duration: 2.6, trimStart: i * 3, params: { volume: 2, fadeIn: 0.02, fadeOut: 0.03 } } });
		ops.push({ op: "add", track: { name: "Hits", type: "audio" }, element: { agent_id: `hit-${i}`, name: "street song.wav", asset: file("street song.wav", "audio"), start: i * 3 + 0.5, duration: 0.5, params: { volume: -11.7, fadeOut: 0.15 } } });
	}
	ops.push({ op: "add", track: { name: "Label", type: "text" }, element: { agent_id: "label", name: "Label", text: "*we never knew", start: 0, duration: 12, params: { fontSize: 2.78, color: "#ffffff", "stroke.inner.color": "#17110f", "stroke.inner.width": 0.15, "transform.positionY": -785 }, animate: { in: "typewriter" } } });
	ops.push({ op: "add", track: { name: "Music", type: "audio" }, element: { agent_id: "song", name: "street song.wav", asset: file("street song.wav", "audio"), start: 0, duration: 12, params: { volume: -22.3, fadeOut: 0.9 } } });
	console.error(JSON.stringify(await draft(projectId, "a tall cut", ops)).slice(0, 1500));
	console.log(projectId);
}

/** A project as lines: one for each clip, with what these edits can change. */
function lines(project) {
	const list = [];
	for (const scene of project.scenes) {
		const rows = [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio];
		const inside = scene.kind === "compound" ? `${scene.name}/` : "";
		rows.forEach((row, r) => {
			list.push([`track ${inside}${row.id}`, `"${row.name}" ${row.type} above "${rows[r + 1]?.name ?? "-"}"${row.muted ? " muted" : ""}${row.hidden ? " hidden" : ""}${row.locked ? " locked" : ""}`]);
			for (const e of row.elements) {
				const p = e.params ?? {};
				const near = (v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
				list.push([`clip ${inside}${e.id}`, `${e.type} "${String(e.name).slice(0, 24)}" on "${row.name}" ${near(e.startTime / S)}+${near(e.duration / S)} trim ${near(e.trimStart / S)} x${near(p["transform.positionX"] ?? 0)} y${near(p["transform.positionY"] ?? 0)} s${near(p["transform.scaleX"] ?? 1)} r${near(p["transform.rotate"] ?? 0)}${e.type === "text" ? ` f${near(p.fontSize)} "${p.content}"` : ""}${p.volume !== undefined ? ` v${near(p.volume)}` : ""}${e.effects?.length ? ` fx ${e.effects.map((f) => f.type).join()}` : ""}${e.transitionOf ? " TRANSITION" : ""}${Object.entries(e.animations ?? {}).map(([k, a]) => ` ${k}:${a?.keys?.length}`).join("")}${e.hidden ? " hidden" : ""}`]);
			}
		});
		list.push([`marks ${scene.name}`, String((scene.bookmarks ?? []).length)]);
	}
	return new Map(list);
}
const told = (before, after) => {
	const out = [];
	for (const [key, value] of after) if (!before.has(key)) out.push(`+ ${value}`); else if (before.get(key) !== value) out.push(`~ ${before.get(key)}  =>  ${value}`);
	for (const [key, value] of before) if (!after.has(key)) out.push(`- ${value}`);
	return out;
};

const ARGS = ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"];

async function look() {
	const { chromium } = createRequire(resolve(DRIVER, "index.js"))("playwright-core");
	const chrome = await chromium.launch({ channel: "chrome", args: ARGS });
	mkdirSync(out, { recursive: true });
	const side = async (name) => {
		const isMain = name === "main";
		const context = await chrome.newContext({ viewport: { width: 1600, height: 900 }, locale: "en-US", colorScheme: "dark" });
		await context.addInitScript(() => {
			localStorage.setItem("bopcut.setupSkipped", "1");
			localStorage.setItem("theme", "dark");
			if (!localStorage.getItem("editor.settings")) localStorage.setItem("editor.settings", JSON.stringify({ style: "capcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
		});
		if (isMain) await context.addCookies([{ name: "bopcut_editor_style", value: "capcut", url: EDITOR }]);
		const page = await context.newPage();
		page.setDefaultTimeout(4000);
		page.on("pageerror", (error) => console.log(`${name}: PAGE ERROR ${String(error).slice(0, 200)}`));
		const begin = Date.now();
		const ready = isMain ? () => window.agent?.ready?.().ready : () => window.editor?.stats?.drawn > 0 && window.editor.report();
		const openIt = async () => {
			await page.goto(isMain ? `${EDITOR}/editor/${id}` : `${NEXT}/web/?shared=${id}`);
			await page.waitForFunction(ready, null, { timeout: 90000 });
		};
		await openIt();
		console.log(`${name}: open after ${Date.now() - begin} ms`);
		await page.waitForTimeout(9000);
		const at = join(DATA, "projects", id, "project.json");
		const read = async () => {
			if (!isMain) return JSON.parse(await page.evaluate(() => editor.projectText()));
			let [last, since, until] = [0, Date.now(), Date.now() + 5000];
			while (Date.now() < until) {
				const now = statSync(at).mtimeMs;
				if (now !== last) [last, since] = [now, Date.now()];
				else if (Date.now() - since > 1400) break;
				await page.waitForTimeout(150);
			}
			return JSON.parse(readFileSync(at, "utf8"));
		};
		const picture = (state) => page.screenshot({ path: join(out, `${state}.${name}.png`) });
		const row = page.getByRole("region", { name: "Timeline" });
		/** The box of a clip, by how its name begins. */
		const box = async (called, nth = 0) => {
			const found = (isMain ? row : page.locator("#access")).getByRole("button", { name: new RegExp(`^${called}`) }).nth(nth);
			const b = await found.boundingBox();
			if (!b) throw Error(`no box for ${called}`);
			return { ...b, mx: b.x + Math.min(b.width / 2, 200), my: b.y + b.height / 2, right: b.x + b.width };
		};
		const canvas = async () => {
			const found = await page.evaluate((isMain) => {
				const list = isMain ? [...document.querySelectorAll("canvas")] : [document.getElementById("preview")];
				const boxes = list.map((one) => one.getBoundingClientRect()).filter((b) => b.width > 60 && Math.abs(b.width / b.height - 0.5625) < 0.02);
				boxes.sort((a, b) => b.width - a.width);
				return boxes[0] && { x: boxes[0].x, y: boxes[0].y, w: boxes[0].width, h: boxes[0].height };
			}, isMain);
			if (!found) throw Error("no picture");
			return found;
		};
		/** A place of the frame, in pixels from its middle. */
		const on = async (x, y) => { const c = await canvas(); return [c.x + c.w * (0.5 + x / 1080), c.y + c.h * (0.5 + y / 1920)]; };
		const mouse = page.mouse;
		const key = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(120); };
		const press = (label, role = "button") => page.getByRole(role, { name: label }).first().click();
		const drag = async (from, to, { mid, hold = [] } = {}) => {
			for (const k of hold) await page.keyboard.down(k);
			await mouse.move(...from);
			await page.waitForTimeout(80);
			await mouse.down();
			for (let i = 1; i <= 12; i++) { await mouse.move(from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12); await page.waitForTimeout(25); }
			await page.waitForTimeout(250);
			if (mid) await picture(mid);
			await mouse.up();
			for (const k of hold) await page.keyboard.up(k);
			await page.waitForTimeout(250);
		};
		/** The playhead at a second, by keys. */
		const go = async (seconds) => {
			await mouse.move(5, 5);
			await key("Home");
			const whole = Math.floor(seconds);
			for (let i = 0; i < whole; i++) await page.keyboard.press("Shift+L");
			for (let i = 0; i < Math.round((seconds - whole) * 30); i++) await page.keyboard.press("ArrowRight");
			await page.waitForTimeout(700);
		};
		const pick = async (called, nth) => { const b = await box(called, nth); await mouse.click(b.mx, b.y + 7); await page.waitForTimeout(200); return b; };
		const tile = (name) => (isMain ? page.locator('[draggable="true"]') : page.locator('#bin .tile')).filter({ hasText: name }).filter({ visible: true }).first();
		const words = () => page.evaluate(() => [...document.querySelectorAll('[role="menu"], #menu')].filter((m) => m.getClientRects().length).map((m) => m.innerText.replace(/\s*\n\s*/g, " | ")).join(" || "));
		const noteNow = () => page.evaluate(() => [...document.querySelectorAll('#note, [data-sonner-toast], [role="status"]')].filter((m) => m.getClientRects().length).map((m) => m.innerText.replace(/\s+/g, " ").trim()).filter(Boolean).join(" / ").slice(0, 300));
		const first = lines(await read());
		const step = async (state, run) => {
			if (PART && !new RegExp(PART).test(state)) return;
			const before = lines(await read());
			let failure = "";
			const from = Date.now();
			const extra = await run().catch((error) => { failure = error.message.split("\n")[0].slice(0, 220); });
			const took = Date.now() - from;
			await page.waitForTimeout(350);
			await picture(state).catch(() => {});
			const note = await noteNow().catch(() => "");
			const after = lines(await read());
			console.log(`\n## ${state} [${name}] ${took} ms${failure ? ` FAILED: ${failure}` : ""}`);
			if (extra) console.log(`   ${extra}`);
			if (note) console.log(`   says: ${note}`);
			told(before, after).slice(0, 14).forEach((line) => console.log(`   ${line}`));
			for (let i = 0; i < 3; i++) await key("Escape");
			// Back to how it was.
			for (let i = 0; i < 6 && told(first, lines(await read())).length; i++) { await key("Control+z"); }
			const left = told(first, lines(await read()));
			if (left.length) console.log(`   NOT UNDONE: ${left.slice(0, 3).join(" ;; ")}`);
		};

		await step("01-open", async () => {});
		for (const t of [0.6, 1.7, 2.9, 4.4, 7.5, 10.9]) await step(`02-at-${t}`, () => go(t));
		await go(1);
		await step("03-caption", async () => { await pick("nobody"); });
		await step("04-label", async () => { await pick("(\\*we|Label)"); });
		await step("05-shot", async () => { await pick("Shot 1"); });
		await step("06-sound", async () => { await pick("voice"); });
		await step("07-music", async () => { await pick("street", isMain ? 0 : 0); });
		await step("08-caption-twice-on-timeline", async () => { const b = await box("nobody"); await mouse.dblclick(b.mx, b.my); });
		await step("09-caption-typed-in-picture", async () => { await go(2); await mouse.dblclick(...(await on(0, 460))); await page.waitForTimeout(400); await picture("09a-typing"); await key("Control+a"); await page.keyboard.type("nobody saw this coming"); await page.waitForTimeout(300); await mouse.click(...(await on(0, 900))); });
		await step("10-label-typed-in-picture", async () => { await go(3); await mouse.dblclick(...(await on(0, -785))); await page.waitForTimeout(400); await key("Control+a"); await page.keyboard.type("*he never knew"); await page.waitForTimeout(300); await mouse.click(...(await on(0, 900))); });
		for (const [n, called] of [["shot", "Shot 1"], ["caption", "nobody"], ["label", "(\\*we|Label)"], ["voice", "voice"]])
			await step(`11-menu-${n}`, async () => { const b = await box(called); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("12-menu-two", async () => { await pick("nobody"); await page.keyboard.down("Control"); await pick("he opened"); await page.keyboard.up("Control"); const b = await box("nobody"); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("13-menu-picture", async () => { await mouse.click(...(await on(0, 0)), { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("14-menu-tile", async () => { await tile(/ticket/).click({ button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("15-menu-empty", async () => { const b = await box("so we all"); await mouse.click(b.right + 60, b.my, { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("16-caption-moved", async () => { const b = await box("he opened"); await drag([b.mx, b.my], [b.mx + 60, b.my], { mid: "16a-moving" }); });
		await step("17-caption-to-new-track", async () => { const b = await box("he opened"); await drag([b.mx, b.my], [b.mx, b.my - 60], { mid: "17a-moving-up" }); });
		await step("18-trim-selected", async () => { const b = await pick("he opened"); await drag([b.right - 2, b.my], [b.right - 50, b.my], { mid: "18a-trimming" }); });
		await step("19-trim-not-selected", async () => { const b = await box("and the"); await drag([b.right - 2, b.my], [b.right - 50, b.my]); });
		await step("20-marquee", async () => { const a = await box("so we all"); const b = await box("he opened"); await drag([a.right + 50, a.y - 6], [b.x + 20, a.y + a.height + 30], { mid: "20a-pulling" }); });
		await step("21-wheel", async () => { const b = await box("Shot 2"); await mouse.move(b.mx, b.my); await mouse.wheel(0, 120); await page.waitForTimeout(400); });
		await step("22-wheel-ctrl", async () => { const b = await box("Shot 2"); await mouse.move(b.mx, b.my); await page.keyboard.down("Control"); for (let i = 0; i < 5; i++) { await mouse.wheel(0, -120); await page.waitForTimeout(60); } await page.keyboard.up("Control"); await page.waitForTimeout(700); await picture("22a-near"); await key("Shift+Z"); });
		await step("23-hover-clip", async () => { const b = await box("Shot 2"); await mouse.move(b.mx, b.my); await page.waitForTimeout(1500); });
		await step("24-split", async () => { await go(4.5); await pick("Shot 2"); await key("Control+b"); });
		await step("25-delete-shot", async () => { await pick("Shot 2"); await key("Delete"); });
		await step("26-order-of-shots", async () => { const a = await box("Shot 3"); const b = await box("Shot 1"); await drag([a.mx, a.my], [b.x + 8, a.my], { mid: "26a-between" }); });
		await step("27-file-to-timeline", async () => { const t = tile(/ticket/); const c = await t.boundingBox(); const b = await box("nobody"); await drag([c.x + c.width / 2, c.y + Math.min(c.height / 2, 25)], [b.mx, b.y - 20], { mid: "27a-over" }); });
		await step("28-file-to-picture", async () => { const t = tile(/ticket/); const c = await t.boundingBox(); await drag([c.x + c.width / 2, c.y + Math.min(c.height / 2, 25)], await on(0, 0), { mid: "28a-over" }); });
		await step("29-file-on-a-clip", async () => { const t = tile(/harbour/); const c = await t.boundingBox(); const b = await box("Shot 2"); await drag([c.x + c.width / 2, c.y + Math.min(c.height / 2, 25)], [b.mx, b.my], { mid: "29a-over" }); });
		await step("30-picture-pasted", async () => {
			await go(5);
			await page.evaluate(async () => {
				const ink = new OffscreenCanvas(300, 200); ink.getContext("2d").fillStyle = "#3a7"; ink.getContext("2d").fillRect(0, 0, 300, 200);
				const data = new DataTransfer(); data.items.add(new File([await ink.convertToBlob()], "image.png", { type: "image/png" }));
				(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			});
			await page.waitForTimeout(3000);
		});
		await step("31-transition", async () => { await press(/^Transitions/, "tab").catch(() => press(/^Effects/, "tab")); await page.waitForTimeout(1200); await picture("31a-tab"); const t = page.getByText(/^(Crossfade|Cross dissolve|Fade)$/i).first(); await t.scrollIntoViewIfNeeded(); const c = await t.boundingBox(); const b = await box("Shot 3"); await drag([c.x + c.width / 2, c.y + Math.min(c.height / 2, 25)], [b.x, b.my], { mid: "31b-over" }); });
		await step("32-effect", async () => { await press(/^Effects/, "tab"); await page.waitForTimeout(1200); await picture("32a-tab"); const t = page.getByText(/^Vignette$/).first(); await t.scrollIntoViewIfNeeded(); const c = await t.boundingBox(); const b = await box("Shot 2"); await drag([c.x + c.width / 2, c.y + Math.min(c.height / 2, 25)], [b.mx, b.my], { mid: "32b-over" }); });
		await step("33-text-tab", async () => { await press(/^Text/, "tab"); await page.waitForTimeout(800); });
		await step("34-sounds-tab", async () => { await press(/^(Audio|Sounds)/, "tab"); await page.waitForTimeout(800); });
		await step("35-two-captions-larger", async () => {
			await pick("nobody"); await page.keyboard.down("Control"); await pick("he opened"); await page.keyboard.up("Control");
			await page.waitForTimeout(400); await picture("35a-two");
			const field = page.getByRole(isMain ? "textbox" : "spinbutton", { name: /^(Font size|Size)/ }).or(page.getByRole("textbox", { name: /^(Font size|Size)/ })).first();
			await field.click(); await key("Control+a"); await page.keyboard.type("5"); await key("Enter");
		});
		await step("36-caption-in-picture-moved", async () => { await go(2); await pick("nobody"); const a = await on(0, 460); const b = await on(6, 300); await drag(a, b, { mid: "36a-moving" }); });
		await step("37-volume-line", async () => { const b = await pick("voice"); await drag([b.mx, b.my], [b.mx, b.my + 6], { mid: "37a-pulling" }); });
		await step("38-inside", async () => { await go(2); const b = await box("Shot 1"); await mouse.dblclick(b.mx, b.my); await page.waitForTimeout(5000); await picture("38a-open"); await pick("(Card|ticket)"); await page.waitForTimeout(700); await picture("38b-card"); const a = await on(-120, -430); await drag(a, [a[0] + 50, a[1] + 30], { mid: "38c-moving" }); });
		await step("39-after-escape", async () => page.evaluate(() => document.querySelector("#path, nav")?.innerText ?? ""));
		if (!PART || /4/.test(PART)) { await openIt(); await page.waitForTimeout(5000); }
		await step("40-inside-keyframes", async () => { await go(2); const b = await box("Shot 1"); await mouse.dblclick(b.mx, b.my); await page.waitForTimeout(3000); await pick("(Card|ticket)"); await key("u"); await page.waitForTimeout(500); await picture("40a-lanes"); await pick("Camera"); await page.waitForTimeout(500); await picture("40b-camera"); await pick("Word"); await page.waitForTimeout(500); });
		if (!PART || /4/.test(PART)) { await openIt(); await page.waitForTimeout(5000); }
		await step("41-track-head-moved", async () => { const b = await box("nobody"); const l = await box("(\\*we|Label)"); await drag([60, b.my], [60, l.y - 4], { mid: "41a-pulling" }); });
		await step("42-menu-track-head", async () => { const b = await box("nobody"); await mouse.click(60, b.my, { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("43-export", async () => { await press(/^Export/); await page.waitForTimeout(3000); });
		await step("44-copy-paste", async () => { await go(8); await pick("nobody"); await key("Control+c"); await key("Control+v"); });
		await step("45-play", async () => { await key("Home"); await key("Space"); await page.waitForTimeout(3000); await key("Space"); });
		await step("46-number-pulled", async () => { await go(2); await pick("(\\*we|Label)"); const label = page.getByText(/^(Size|Font size)$/).first(); await label.scrollIntoViewIfNeeded(); const c = await label.boundingBox(); await drag([c.x + 8, c.y + c.height / 2], [c.x + 68, c.y + c.height / 2], { mid: "46a-pulling" }); });
		await step("47-drag-up-with-alt", async () => { const b = await box("nobody"); await drag([b.mx, b.my], [b.mx + 90, b.my], { hold: ["Alt"], mid: "47a-alt" }); });
		await step("48-note", async () => { await go(4); await key("m"); await page.waitForTimeout(500); await page.keyboard.type("too fast"); await key("Enter"); });
		await step("49-replace", async () => { const chooser = page.waitForEvent("filechooser", { timeout: 9000 }); chooser.catch(() => {}); const b = await box("voice"); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); const item = page.getByText(/^(Replace|Replace clip|Replace media|Replace…|Replace media…)$/).first(); if (!(await item.isVisible())) await page.getByText(/^File$/).last().hover(); await page.waitForTimeout(400); await picture("49a-menu"); await item.click(); await chooser; return "a file is asked for"; });
		await step("50-search-and-list", async () => { await press(/^Media/, "tab"); await page.waitForTimeout(500); });
		await step("51-many-files", async () => { const a = tile(/ticket/); const b = tile(/harbour/); await a.click(); await page.keyboard.down("Control"); await b.click(); await page.keyboard.up("Control"); await page.waitForTimeout(400); await b.click({ button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("52-many-files-dragged", async () => { const a = tile(/ticket/); const b = tile(/harbour/); await a.click(); await page.keyboard.down("Control"); await b.click(); await page.keyboard.up("Control"); const c = await b.boundingBox(); const e = await box("so we all"); await drag([c.x + c.width / 2, c.y + 25], [e.right + 120, e.my], { mid: "52a-over" }); });
		await step("53-keys-in-3d", async () => { await go(2); const b = await box("Shot 1"); await mouse.dblclick(b.mx, b.my); await page.waitForTimeout(3000); await pick("(Card|ticket)"); const on = () => page.evaluate(() => [...document.querySelectorAll('[aria-pressed="true"]')].map((one) => one.ariaLabel || one.textContent).join(",")); const say = []; for (const k of ["1", "2", "3", "f", "Shift+F"]) { await key(k); await page.waitForTimeout(250); say.push(`${k}: ${await on()}`); } return say.join(" | "); });
		await step("54-wheel-on-picture", async () => { await go(2); await mouse.move(...(await on(0, 0))); await page.keyboard.down("Control"); for (let i = 0; i < 4; i++) { await mouse.wheel(0, -120); await page.waitForTimeout(80); } await page.keyboard.up("Control"); await page.waitForTimeout(400); });
		await step("55-drag-playhead", async () => { await go(0); const a = await box("nobody"); const top = await page.evaluate((isMain) => (isMain ? document.querySelector('[aria-label="Timeline ruler"]')?.getBoundingClientRect().y : null), isMain); const y = (top ?? a.y - 60) + 8; await drag([a.x + 30, y], [a.x + 200, y], { mid: "55a-pulling" }); });
		await step("56-head-twice", async () => { const b = await box("nobody"); await mouse.dblclick(70, b.my); await page.waitForTimeout(400); return page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.ariaLabel}`); });
		await step("57-locked", async () => { const b = await pick("he opened"); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); await page.getByText(/^Lock$/).first().click(); await page.waitForTimeout(300); await drag([b.mx, b.my], [b.mx + 60, b.my]); });
		await step("58-tab-captions", async () => { await press(/^(Captions|Text)/, "tab"); await page.waitForTimeout(600); });
		await step("59-deleted-and-ripple", async () => { await go(4); await key("q"); });
		await step("60-two-shots-moved", async () => { await pick("Shot 2"); await page.keyboard.down("Control"); await pick("Shot 3"); await page.keyboard.up("Control"); const b = await box("Shot 2"); await drag([b.mx, b.my], [b.mx + 260, b.my], { mid: "60a-moving" }); });
		const crumbs = () => page.evaluate(() => [...document.querySelectorAll("#path, nav")].filter((one) => one.getClientRects().length).map((one) => one.innerText.replace(/\s+/g, " ")).join(" ~ ") || "the main scene");
		const inShot = async (name) => { const b = await box(name); await mouse.dblclick(b.mx, b.my); await page.waitForTimeout(3000); };
		await step("70-escape-in-a-compound", async () => { await inShot("Shot 1"); const a = await crumbs(); await key("Escape"); await page.waitForTimeout(700); const b = await crumbs(); await key("Escape"); await page.waitForTimeout(700); return `${a} => ${b} => ${await crumbs()}`; });
		if (/7/.test(PART)) { await openIt(); await page.waitForTimeout(6000); }
		await step("71-at-the-end", async () => { await key("End"); await page.waitForTimeout(1500); });
		await step("72-playhead-pulled", async () => { await go(0); const top = (await box(isMain ? "(\\*we|Label)" : "(\\*we|Label)")).y - 36; const x = (await box("nobody")).x; await drag([x, top], [x + 200, top], { mid: "72a-pulling" }); });
		await step("73-head-twice", async () => { const b = await box("nobody"); await mouse.dblclick(isMain ? 105 : 115, b.my); await page.waitForTimeout(400); return page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.ariaLabel}`); });
		await step("74-locked", async () => { const b = await pick("he opened"); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); await page.getByText(/^Lock$/).filter({ visible: true }).first().click(); await page.waitForTimeout(300); await drag([b.mx, b.my], [b.mx + 60, b.my]); });
		await step("75-left-off", async () => { await go(4); await pick("Shot 2"); await key("q"); });
		await step("76-two-moved", async () => { await pick("nobody"); await page.keyboard.down("Control"); await pick("voice"); await page.keyboard.up("Control"); const b = await box("nobody"); await drag([b.mx, b.my], [b.mx, b.my - 50], { mid: "76a-moving" }); });
		await step("77-two-files-dragged", async () => { const a = tile(/market/); const b = tile(/harbour/); const c = await b.boundingBox(); const d = await a.boundingBox(); await mouse.click(d.x + 30, d.y + 25); await page.keyboard.down("Control"); await mouse.click(c.x + 30, c.y + 25); await page.keyboard.up("Control"); await page.waitForTimeout(300); await picture("77b-chosen"); const e = await box("so we all"); await drag([c.x + 30, c.y + 25], [e.right + 60, (await box("Shot 4")).my], { mid: "77a-over" }); });
		await step("78-file-over-captions", async () => { const c = await tile(/harbour/).boundingBox(); const b = await box("he opened"); await drag([c.x + 30, c.y + 25], [b.mx, b.my], { mid: "78a-over" }); });
		await step("79-file-on-the-picture", async () => { const c = await tile(/harbour/).boundingBox(); await drag([c.x + 30, c.y + 25], await on(0, 0), { mid: "79a-over" }); });
		await step("80-file-between-shots", async () => { const c = await tile(/market/).boundingBox(); const b = await box("Shot 2"); await drag([c.x + 30, c.y + 25], [b.x + 2, b.my], { mid: "80a-over" }); });
		await step("81-into-3d", async () => { await pick("nobody"); await page.keyboard.down("Control"); await pick("(\\*we|Label)"); await page.keyboard.up("Control"); const b = await box("nobody"); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(300); await page.getByText(/^Edit$/).filter({ visible: true }).last().hover(); await page.waitForTimeout(600); return words(); });
		await step("82-pasted-in-a-shot", async () => { await pick("nobody"); await key("Control+c"); await inShot("Shot 2"); await key("Control+v"); await page.waitForTimeout(600); return crumbs(); });
		if (/8/.test(PART)) { await openIt(); await page.waitForTimeout(5000); }
		await step("83-time-typed", async () => { await go(1); await page.getByText(/^00:00:01/).filter({ visible: true }).first().click(); await page.waitForTimeout(300); return page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.ariaLabel}`); });
		await step("84-edge-of-a-shot", async () => { const b = await pick("Shot 2"); await drag([b.right - 2, b.my], [b.right - 40, b.my], { mid: "84a-trimming" }); });
		await step("85-menu-tile", async () => { const c = await tile(/harbour/).boundingBox(); await mouse.click(c.x + 30, c.y + 25, { button: "right" }); await page.waitForTimeout(300); return words(); });
		await step("86-effect-pulled", async () => { await press(/^Effects/, "tab"); await page.waitForTimeout(1200); const t = (isMain ? page.locator('[draggable="true"]') : page.locator("#bin .tile")).filter({ hasText: /Vignette/ }).filter({ visible: true }).first(); await t.scrollIntoViewIfNeeded(); const c = await t.boundingBox(); const b = await box("Shot 2"); await drag([c.x + 30, c.y + 25], [b.mx, b.my], { mid: "86a-over" }); });
		await step("87-play-on-and-press", async () => { await go(2); await key("Space"); await page.waitForTimeout(1500); await pick("he opened"); await page.waitForTimeout(700); return page.evaluate(() => [...document.querySelectorAll("button")].filter((b) => /^(Pause|Play)$/.test(b.ariaLabel ?? "")).map((b) => b.ariaLabel).join()); });

		if (/9/.test(PART)) { await openIt(); await page.waitForTimeout(5000); }
		const menuOf = async (called) => { const b = await box(called); await mouse.click(b.mx, b.y + 7, { button: "right" }); await page.waitForTimeout(400); return b; };
		const focus = () => page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.ariaLabel ?? ""} ${document.activeElement?.value ?? ""}`.slice(0, 120));
		const picked = () => page.evaluate((isMain) => isMain ? "" : JSON.stringify(editor.report()).slice(0, 300), isMain);
		await step("90-enter-key", async () => { await go(3); await key("Enter"); await page.waitForTimeout(400); });
		await step("91-nudge", async () => { await pick("nobody"); await key("Alt+ArrowRight"); await key("Alt+Shift+ArrowRight"); });
		await step("92-all-after", async () => { await go(4); await key("]"); await page.waitForTimeout(300); await picture("92a-chosen"); await key("Delete"); });
		await step("93-copied-settings", async () => { await pick("nobody"); await key("Control+c"); await pick("he opened"); await key("Control+Shift+v"); await page.waitForTimeout(600); await picture("93a-asks"); return words(); });
		await step("94-music-shorter", async () => { await key("Shift+Z"); const b = await pick("street"); const e = Math.min(b.right, 1560); await drag([e - 2, b.my], [e - 120, b.my], { mid: "94a-trimming" }); });
		await step("95-sound-fade", async () => { const b = await pick("voice"); await mouse.move(b.x + 20, b.y + 10); await page.waitForTimeout(300); await picture("95a-handles"); await drag([b.x + 3, b.y + 4], [b.x + 60, b.y + 4], { mid: "95b-pulling" }); });
		await step("96-duplicate", async () => { await pick("(\\*we|Label)"); await key("Control+d"); });
		await step("97-group-moved", async () => { await pick("nobody"); await page.keyboard.down("Control"); await pick("he opened"); await page.keyboard.up("Control"); await key("Control+g"); await pick("and the"); const b = await box("nobody"); await drag([b.mx, b.my], [b.mx, b.my - 50]); });
		await step("98-speed-menu", async () => { await menuOf("Shot 2"); await page.getByText(/^Speed/).filter({ visible: true }).first().hover(); await page.waitForTimeout(600); await picture("98a-menu"); return words(); });
		await step("99-ripple-range", async () => { await go(4); await key("i"); await go(5); await key("o"); await picture("99a-marked"); await key("Shift+Delete"); });
		if (/A/.test(PART)) { await openIt(); await page.waitForTimeout(5000); }
		await step("A0-card-in-the-picture", async () => { await go(1); await inShot("Shot 1"); await pick("(Card|ticket)"); const a = await on(-120, -430); await drag(a, [a[0] + 40, a[1] + 30], { mid: "A0a-moving" }); await picture("A0b-moved"); });
		await step("A1-arrows-on-a-clip-in-the-picture", async () => { await go(2); await pick("(\\*we|Label)"); await mouse.click(...(await on(0, -785))); await page.waitForTimeout(300); await key("ArrowUp"); await key("ArrowLeft"); return focus(); });
		await step("A2-typed-word-in-panel", async () => { await go(2); await pick("nobody"); await page.waitForTimeout(400); const f = page.locator("textarea").filter({ visible: true }).first(); await f.click(); await key("Control+a"); await page.keyboard.type("nobody saw him coming"); await page.waitForTimeout(600); await picture("A2a-typed"); return focus(); });
		await step("A3-delete-a-caption", async () => { await pick("he opened"); await key("Backspace"); });
		await step("A4-track-buttons", async () => { const b = await box("nobody"); await mouse.move(60, b.my); await page.waitForTimeout(500); return page.evaluate((y) => [...document.querySelectorAll("button")].filter((one) => { const r = one.getBoundingClientRect(); return r.width && r.x < 190 && Math.abs(r.y + r.height / 2 - y) < 22; }).map((one) => one.ariaLabel || one.title || one.textContent).join(" | "), b.my); });
		await step("A5-tile-twice", async () => { await press(/^Media/, "tab").catch(() => {}); const c = await tile(/harbour/).boundingBox(); await mouse.dblclick(c.x + 30, c.y + 25); await page.waitForTimeout(1200); });
		await step("A6-tile-plus", async () => { await go(4); const t = tile(/ticket/); await t.hover(); await page.waitForTimeout(400); await picture("A6a-over"); await page.getByRole("button", { name: /^(Add to timeline|Add .*timeline|Add at the playhead|Add)/ }).filter({ visible: true }).first().click(); await page.waitForTimeout(900); });
		await step("A7-words-per-caption", async () => { await menuOf("nobody"); await page.getByText(/^Words per caption/).filter({ visible: true }).first().click(); await page.waitForTimeout(600); return words(); });
		await step("A8-shot-trimmed-from-the-left", async () => { const b = await pick("Shot 2"); await drag([b.x + 2, b.my], [b.x + 40, b.my], { mid: "A8a-trimming" }); });
		await step("A9-project-menu", async () => { await mouse.click(24, 20); await page.waitForTimeout(600); return words(); });
		await step("B0-search-for-a-tool", async () => { await key("Control+k"); await page.waitForTimeout(500); await picture("B0a-ctrl-k"); await key("Escape"); await key("Shift+?"); await page.waitForTimeout(500); return page.evaluate(() => [...document.querySelectorAll('dialog[open], [role="dialog"]')].map((one) => one.innerText.slice(0, 200)).join(" || ")); });
		await step("B1-two-texts-aligned", async () => { await pick("nobody"); await page.keyboard.down("Control"); await pick("(\\*we|Label)"); await page.keyboard.up("Control"); await page.waitForTimeout(500); return page.evaluate(() => [...document.querySelectorAll("button, [role=button]")].filter((one) => one.getClientRects().length && one.getBoundingClientRect().x > 1100).map((one) => one.ariaLabel || one.innerText).join(" | ").slice(0, 900)); });
		await step("B2-camera-keyframe", async () => { await go(1); await inShot("Shot 1"); await pick("Camera"); await page.waitForTimeout(600); await go(1.5); await picture("B2a-camera"); return page.evaluate(() => [...document.querySelectorAll("input, button")].filter((one) => one.getClientRects().length && one.getBoundingClientRect().x > 1100).map((one) => `${one.ariaLabel || one.innerText || one.title}${one.value ? `=${one.value}` : ""}`).join(" | ").slice(0, 1500)); });
		await context.close();
	};
	process.on("unhandledRejection", (error) => console.log(`left behind: ${String(error.message).split("\n")[0]}`));
	for (const name of SIDE.split(",")) await side(name).catch((error) => console.log(`${name} ENDED: ${error.message.slice(0, 500)}`));
	await chrome.close();
}

await (what === "make" ? make() : look());
process.exit(0);
