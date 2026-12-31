// The editor of `main` and this one, with the same project in windows of the same size: a picture of each in every state a
// person meets, and the size, the place and the colors of what stands on the page as `measures.json`.
//   EDITOR=http://127.0.0.1:3111 DATA=<its data folder> FILES=<media.sh> NEXT=http://127.0.0.1:4861 DRIVER=<with playwright-core>
//   node beside.mjs make             makes three projects in the editor of main, one with a 3D scene and an empty one, and prints their ids
//   node beside.mjs look OUT ID ID ID   takes the pictures
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { draft, tool } from "../against/old.mjs";

const { EDITOR = "http://127.0.0.1:3111", NEXT = "http://127.0.0.1:4861", DRIVER, ONLY = "" } = process.env;
const [what, out, id, deep, bare] = process.argv.slice(2);
const video = (path) => ({ path, name: path, type: "video" });
const HARBOUR = video("harbour walk.mp4");
const MARKET = video("market stalls.mp4");
const TRAIN = video("night train.mp4");

/** The tabs of the bin, by any of the names they have. */
const BINS = [["bin-text", "Text"], ["bin-captions", "Captions"], ["bin-sounds", /^(Sounds|Audio)/], ["bin-effects", /^Effects/], ["bin-ai", /^(AI|Agent|Candidates)/]];

async function make() {
	const { projectId } = await tool("create_project", { name: "A day in the city", shape: "wide", fps: 30, mode: "editing" });
	const main = [[HARBOUR, 2, 7], [MARKET, 1, 5], [TRAIN, 0, 4.5], [HARBOUR, 14, 6], [MARKET, 9, 6.5], [TRAIN, 6, 6]];
	const ops = [];
	let at = 0;
	main.forEach(([asset, trimStart, duration], i) => {
		ops.push({ op: "add", track: { name: "Main", type: "video" }, element: { agent_id: `shot-${i + 1}`, name: asset.name, asset, start: at, duration, trimStart, sourceAudio: true } });
		at += duration;
	});
	ops.push({ op: "add", track: { name: "Overlay", type: "video" }, element: { agent_id: "ticket", name: "ticket.png", asset: { path: "ticket.png", name: "ticket.png", type: "image" }, start: 12, duration: 4 } });
	ops.push({ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "title", text: "A day in the city", start: 0.5, duration: 3 } });
	const lines = ["We started at the harbour.", "Then the market opened.", "Everything smelled of oranges.", "The last train was late.", "So we walked home."];
	lines.forEach((line, i) => {
		const words = line.split(" ").map((text, k, all) => ({ text, start: (k * 2.4) / all.length, end: ((k + 1) * 2.4) / all.length }));
		ops.push({ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: `line-${i + 1}`, name: line, start: 4 + i * 5.5, duration: 2.4, caption: { text: line, words } } });
	});
	ops.push({ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "voice", name: "voice over.wav", asset: { path: "voice over.wav", name: "voice over.wav", type: "audio" }, start: 1, duration: 28 } });
	ops.push({ op: "add", track: { name: "Music", type: "audio" }, element: { agent_id: "song", name: "street song.wav", asset: { path: "street song.wav", name: "street song.wav", type: "audio" }, start: 0, duration: at } });
	const said = await draft(projectId, "a first cut", ops);
	console.error(JSON.stringify(said).slice(0, 900));
	const { projectId: room } = await tool("create_project", { name: "A room", shape: "wide", fps: 30, mode: "editing" });
	const graphic = (definitionId, name, params) => ({ agent_id: name, name, graphic: { definitionId }, start: 0, duration: 6, params, track: { name } });
	const scene = await draft(room, "a room", [
		{
			op: "compound", agent_id: "room", name: "Room", start: 0, duration: 6, space: "3d", track: { name: "Main" }, elements: [
				{ agent_id: "wall", name: "wall", asset: HARBOUR, start: 0, duration: 6, params: { "transform.positionZ": -500 }, track: { name: "Wall" } },
				{ agent_id: "sign", name: "sign", asset: { path: "ticket.png", name: "ticket.png", type: "image" }, start: 0, duration: 6, params: { "transform.positionX": -420, "transform.rotateY": 30, "transform.scaleX": 0.3, "transform.scaleY": 0.3 }, track: { name: "Sign" } },
				{ agent_id: "ann", name: "Ann", asset: { path: "ann.glb", name: "ann.glb", type: "model" }, start: 0, duration: 6, params: { "transform.positionX": 200 }, track: { name: "Ann" } },
				graphic("camera3d", "Camera", { cameraOrbit: 15, cameraElevation: 8, cameraDistance: 4 }), graphic("light3d", "Lamp", { "transform.positionX": 700, "transform.positionY": -500, "transform.positionZ": 600 }), graphic("ground3d", "Ground", { "transform.positionY": 540 }),
			],
		},
	]);
	console.error(JSON.stringify(scene).slice(0, 900));
	const { projectId: empty } = await tool("create_project", { name: "Nothing yet", shape: "wide", fps: 30, mode: "editing" });
	console.log(projectId, room, empty);
}

/** Every element a person sees something of: where it is and how it looks. */
function measure() {
	const rows = [];
	const shown = (color) => color && !/rgba?\(0, 0, 0, 0\)|transparent|\/ 0\)$/.test(color);
	for (const e of document.querySelectorAll("body *")) {
		const { x, y, width, height } = e.getBoundingClientRect();
		if (width < 1 || height < 1 || x > innerWidth || y > innerHeight || x + width < 0 || y + height < 0) continue;
		const s = getComputedStyle(e);
		if (s.visibility === "hidden" || Number(s.opacity) === 0) continue;
		const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim();
		const lined = ["Top", "Right", "Bottom", "Left"].filter((side) => Number.parseFloat(s[`border${side}Width`]) > 0 && shown(s[`border${side}Color`]));
		const isPart = /^(BUTTON|INPUT|TEXTAREA|SELECT|svg|CANVAS|IMG|VIDEO)$/.test(e.tagName);
		if (!own && !isPart && !shown(s.backgroundColor) && !lined.length && s.backgroundImage === "none") continue;
		if (e.closest("svg") && e.tagName !== "svg") continue;
		rows.push({
			tag: e.tagName.toLowerCase(), at: [x, y, width, height].map((v) => Math.round(v * 10) / 10),
			...(e.getAttribute("aria-label") && { name: e.getAttribute("aria-label").slice(0, 60) }), ...(e.getAttribute("role") && { role: e.getAttribute("role") }), ...(own && { text: own.slice(0, 60) }),
			color: s.color, ...(shown(s.backgroundColor) && { ground: s.backgroundColor }), ...(s.backgroundImage !== "none" && { image: s.backgroundImage.slice(0, 200) }),
			...(lined.length && { line: `${lined.join("")} ${s.borderTopWidth} ${s[`border${lined[0]}Color`]}` }), ...(s.borderRadius !== "0px" && { round: s.borderRadius }), ...(s.boxShadow !== "none" && { shadow: s.boxShadow.slice(0, 160) }),
			...((own || isPart) && { font: `${s.fontWeight} ${s.fontSize}/${s.lineHeight} ${s.fontFamily.split(",")[0]}` }), ...(isPart && { pad: s.padding }),
		});
	}
	return rows;
}

const ARGS = ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];

async function look() {
	const { chromium } = createRequire(resolve(DRIVER, "index.js"))("playwright-core");
	const chrome = await chromium.launch({ channel: "chrome", args: ARGS });
	const measures = {};
	const failed = [];
	const side = async (name, size, work) => {
		const context = await chrome.newContext({ viewport: { width: size[0], height: size[1] }, locale: "en-US", colorScheme: name.endsWith("-light") ? "light" : "dark", ...(name.endsWith("-phone") && { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }) });
		await context.addInitScript(() => {
			localStorage.setItem("bopcut.setupSkipped", "1");
			localStorage.setItem("theme", matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
		});
		const page = await context.newPage();
		page.setDefaultTimeout(6000);
		page.on("console", (line) => line.text().startsWith("The take ends") && console.log(`${name}: ${line.text()}`));
		page.on("pageerror", (error) => console.log(`${name}: ${String(error).slice(0, 300)}`));
		const keep = async (state, isMeasured = true) => {
			await page.screenshot({ path: join(out, `${state}.${name}.png`) });
			if (isMeasured) measures[`${state}.${name}`] = await page.evaluate(measure);
			writeFileSync(join(out, `${state}.${name}.txt`), await page.locator("body").ariaSnapshot());
		};
		const step = async (state, run) => {
			if (ONLY && !state.startsWith("start") && !new RegExp(ONLY).test(state)) return;
			try {
				await run();
			} catch (error) {
				failed.push(`${name} ${state}: ${error.message.split("\n")[0].slice(0, 200)}`);
			}
			await page.mouse.move(size[0] / 2, 6);
			await page.waitForTimeout(500);
			await keep(state).catch((error) => failed.push(`${name} ${state}: no picture: ${error.message.slice(0, 200)}`));
			for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
			await page.waitForTimeout(150);
		};
		/** A voice, first with the window of the microphone and then line by line from the script: every state on the way. */
		const voice = async (microphone) => {
			const button = (name) => page.getByRole("button", { name }).last();
			let failure = null;
			const part = async (state, run) => {
				if (failure || (ONLY && !new RegExp(ONLY).test(state))) return;
				await run().catch((error) => failed.push(`${name} ${(failure = state)}: ${error.message.split("\n")[0].slice(0, 200)}`));
				await keep(state).catch(() => {});
			};
			await part("voice-before", async () => { await microphone(); await page.waitForTimeout(2500); });
			await part("voice-count", async () => { await button(/^Record$/).click(); await page.waitForTimeout(1200); });
			await part("voice-during", () => page.waitForTimeout(4500));
			await part("voice-after", async () => { await button(/^Stop recording$/).click(); await button(/^Done$/).waitFor(); });
			await part("voice-kept", async () => { await button(/^Done$/).click(); await page.waitForTimeout(1500); });
			await part("lines-open", async () => { if (!(await page.getByRole("button", { name: /We started at the harbour, before/ }).count())) await button(/^(Show the script|Script)$/).click(); await page.waitForTimeout(800); });
			await part("lines-during", async () => { await button(/^Record$/).click(); await page.waitForTimeout(6500); });
			await part("lines-over", async () => { await page.keyboard.press("Backspace"); await page.waitForTimeout(2500); });
			await part("lines-after", async () => { await button(/^Stop recording$/).click(); await button(/^Keep and next$/).waitFor(); });
			await part("lines-next", async () => { await button(/^Keep and next$/).click(); await page.waitForTimeout(1500); });
		};
		/** The hands in an open 3D scene. `at(clip, twice)` presses a clip of the timeline. */
		const space = async (at) => {
			const button = (name) => page.getByRole("button", { name }).last();
			let failure = null;
			const part = async (state, run) => {
				if (failure || (ONLY && !new RegExp(ONLY).test(state))) return;
				await run().catch((error) => failed.push(`${name} ${(failure = state)}: ${error.message.split("\n")[0].slice(0, 200)}`));
				await page.mouse.move(size[0] / 2, 6);
				await page.waitForTimeout(700);
				await keep(state).catch(() => {});
			};
			await part("space-open", async () => { await at("Room", true); await page.waitForTimeout(4000); });
			await part("space-model", () => at("Ann"));
			await part("space-dragged", async () => {
				const [x, y] = [size[0] / 2, size[1] * 0.2];
				await page.mouse.move(x, y);
				await page.mouse.down();
				await page.mouse.move(x + 40, y, { steps: 6 });
				await page.mouse.move(x + 80, y, { steps: 6 });
				await page.mouse.up();
			});
			await part("space-turn", () => button("Turn").click());
			await part("space-scale", () => button("Scale").click());
			await part("space-lamp", () => at("Lamp"));
			await part("space-free", async () => { await button("Free view").click(); await page.waitForTimeout(500); await button(/^Look at the selected/).click(); });
			await part("space-around", async () => {
				const [x, y] = [size[0] * 0.42, size[1] * 0.3];
				await page.mouse.move(x, y);
				await page.mouse.down();
				await page.mouse.move(x + 60, y + 20, { steps: 6 });
				await page.mouse.move(x + 120, y + 40, { steps: 6 });
				await page.mouse.up();
			});
			await part("space-given", () => button(/^Use for camera/).click());
			await part("space-card", async () => { await at("sign"); await button("Move").click(); });
		};
		await work({ page, step, voice, space, press: (label, role = "button") => page.getByRole(role, { name: label }).first().click() }).catch((error) => failed.push(`${name}: ${error.message.slice(0, 600)}`));
		await context.close();
	};

	const main = (size, tail) => side(`main${tail}`, size, async ({ page, step, press, voice, space }) => {
		await page.goto(`${EDITOR}/editor/${id}`);
		await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90000 });
		await page.waitForTimeout(6000);
		const row = page.getByRole("region", { name: "Timeline" });
		const clip = (name) => row.getByRole("button", { name: new RegExp(`^${name}`) }).first();
		const on = { position: { x: 30, y: 8 } };
		await step("start", async () => {});
		if (tail === "-light") {
			await step("clip-video", () => clip("harbour").click(on));
			await step("menu-gear", () => press("App settings"));
			await step("bin-text", () => press("Text", "tab"));
		}
		if (tail === "-phone") {
			await step("clip-video", () => clip("harbour").tap(on));
			await step("menu-gear", () => press("App settings"));
			for (const [state, name] of BINS) await step(state, () => press(name, "tab").catch(() => press(name)));
			await page.goto(`${EDITOR}/projects`);
			await page.waitForTimeout(4000);
			await step("front", async () => {});
		}
		if (tail) return;
		await step("clip-video", () => clip("harbour").click(on));
		await step("clip-text", () => clip("A day").click(on));
		await step("clip-caption", () => clip("Then").click(on));
		await step("clip-sound", () => clip("street").click(on));
		await step("clip-picture", () => clip("ticket").click(on));
		await step("menu-clip", () => clip("harbour").click({ ...on, button: "right" }));
		await step("menu-track", async () => { const { x, y, width, height } = await row.boundingBox(); await page.mouse.click(x + width - 40, y + height - 40, { button: "right" }); });
		await step("menu-gear", () => press("App settings"));
		await step("menu-project", () => press(/project menu|^Project/i));
		await step("menu-frame", () => press(/^Scenes, frame/));
		await step("menu-quality", () => press(/quality/i, "combobox"));
		await step("menu-preview", () => press("More preview actions"));
		await step("menu-split", () => press(/^More cuts/));
		await step("menu-zoom", () => press(/preview zoom/i, "combobox"));
		await step("notes", () => press(/^Notes/));
		await step("export", () => press(/^Export/));
		await step("script", () => press(/script/i));
		for (const [state, name] of BINS) await step(state, () => press(name, "tab").catch(() => press(name)));
		await voice(() => press("Record voice-over"));
		await page.goto(`${EDITOR}/editor/${deep}`);
		await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90000 });
		await page.waitForTimeout(4000);
		await space((name, twice) => clip(name)[twice ? "dblclick" : "click"](on));
		await step("empty", async () => { await page.goto(`${EDITOR}/editor/${bare}`); await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90000 }); await page.waitForTimeout(3000); });
		await step("front", async () => { await page.goto(`${EDITOR}/projects`); await page.waitForTimeout(4000); });
		await step("front-agent", () => press(/agent/i, "tab"));
		await step("front-setup", async () => { await press("Setup", "tab"); await page.waitForTimeout(3000); });
	});
	/** The other styles, each with a clip chosen: `[the key in the present version, the key here]`. */
	const STYLES = [["capcut", "capcut"], ["premiere", "premiere-pro"], ["after-effects", "after-effects"], ["resolve", "davinci-resolve"], ["filmora", "filmora"]];
	const styled = async () => {
		for (const [there, here] of STYLES) {
			await side("main", [1920, 900], async ({ page, step }) => {
				await page.context().addCookies([{ name: "bopcut_editor_style", value: there, url: EDITOR }]);
				await page.goto(`${EDITOR}/editor/${id}`);
				await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90000 });
				await page.waitForTimeout(4000);
				await step(`style-${there}`, () => page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: /^harbour/ }).first().click({ position: { x: 30, y: 8 } }));
			});
			await side("next", [1920, 900], async ({ page, step }) => {
				await page.addInitScript((style) => localStorage.setItem("editor.settings", JSON.stringify({ style, lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] })), here);
				await page.goto(`${NEXT}/web/?shared=${id}`);
				await page.waitForFunction(() => window.editor?.stats?.drawn > 0 && window.editor.report(), null, { timeout: 60000 });
				await page.waitForTimeout(4000);
				await step(`style-${there}`, async () => { const { x, y } = await page.locator("#access").getByRole("button", { name: /^harbour/ }).first().boundingBox(); await page.mouse.click(x + 30, y + 8); });
			});
		}
	};
	const next = (size, tail) => side(`next${tail}`, size, async ({ page, step, press, voice, space }) => {
		await page.goto(`${NEXT}/web/?shared=${id}`);
		await page.waitForFunction(() => window.editor?.stats?.drawn > 0 && window.editor.report(), null, { timeout: 60000 });
		await page.waitForTimeout(6000);
		const clip = (name) => page.locator("#access").getByRole("button", { name: new RegExp(`^${name}`) }).first();
		const at = async (name, button = "left") => { const { x, y } = await clip(name).boundingBox(); await page.mouse.click(x + 30, y + 8, { button }); };
		await step("start", async () => {});
		if (tail === "-light") {
			await step("clip-video", () => at("harbour"));
			await step("menu-gear", () => press("Settings"));
			await step("bin-text", () => press("Text", "tab"));
		}
		if (tail === "-phone") {
			await step("clip-video", async () => { const { x, y } = await clip("harbour").boundingBox(); await page.touchscreen.tap(x + 30, y + 8); });
			await step("menu-gear", () => press("Settings"));
			for (const [state, name] of BINS) await step(state, () => press(name, "tab").catch(() => press(name)));
			await page.goto(`${NEXT}/`);
			await page.waitForTimeout(4000);
			await step("front", async () => {});
		}
		if (tail) return;
		await step("clip-video", () => at("harbour"));
		await step("clip-text", () => at("A day"));
		await step("clip-caption", () => at("Then"));
		await step("clip-sound", () => at("street"));
		await step("clip-picture", () => at("ticket"));
		await step("menu-clip", () => at("harbour", "right"));
		await step("menu-track", () => page.mouse.click(size[0] - 60, size[1] - 40, { button: "right" }));
		await step("menu-gear", () => press("Settings"));
		await step("menu-project", () => press(/^Project$/));
		await step("menu-frame", () => press(/^(Scenes, frame|Frame)/));
		await step("menu-quality", () => press(/quality|^View/i));
		await step("menu-preview", () => press(/More preview|^View/));
		await step("menu-split", () => press(/ways to (cut|split)/i));
		await step("menu-zoom", () => press(/Preview zoom/));
		await step("notes", () => press(/^Notes/));
		await step("export", () => press("Export"));
		await step("script", () => press(/script/i));
		for (const [state, name] of BINS) await step(state, () => press(name, "tab").catch(() => press(name)));
		await voice(() => press("Record a voice"));
		await page.goto(`${NEXT}/web/?shared=${deep}`);
		await page.waitForFunction(() => window.editor?.stats?.drawn > 0 && window.editor.report(), null, { timeout: 60000 });
		await page.waitForTimeout(4000);
		await space(async (name, twice) => { const { x, y } = await clip(name).boundingBox(); await page.mouse[twice ? "dblclick" : "click"](x + 30, y + 8); });
		await step("empty", async () => { await page.goto(`${NEXT}/web/?shared=${bare}`); await page.waitForFunction(() => window.editor?.stats?.drawn > 0 && window.editor.report(), null, { timeout: 60000 }); await page.waitForTimeout(3000); });
		await step("front", async () => { await page.goto(`${NEXT}/`); await page.waitForTimeout(4000); });
		await step("front-agent", () => press(/agent/i, "tab"));
		await step("front-setup", async () => { await press("Setup", "tab"); await page.waitForTimeout(3000); });
	});
	mkdirSync(out, { recursive: true });
	await main([1920, 900], "");
	await next([1920, 900], "");
	await main([1366, 720], "-small");
	await next([1366, 720], "-small");
	await main([1920, 900], "-light");
	await next([1920, 900], "-light");
	await main([390, 844], "-phone");
	await next([390, 844], "-phone");
	if (!ONLY || /style/.test(ONLY)) await styled();
	writeFileSync(join(out, "measures.json"), JSON.stringify(measures));
	console.log(failed.length ? `Not opened:\n${failed.join("\n")}` : "Everything opened.");
	await chrome.close();
}

await (what === "make" ? make() : look());
process.exit(0);
