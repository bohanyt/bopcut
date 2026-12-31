// How much work the two editors have with a long film: 200 shots, a voice in 62 pieces, 200 captions and 30 pictures over it.
//   node heavy.mjs make          makes the project in the editor of main, and prints its id
//   node heavy.mjs measure ID    does the same in both, and prints how busy each was
// The numbers are those of a computer without a graphics card: only the two beside each other say something.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { draft, tool } from "../against/old.mjs";

const { EDITOR = "http://127.0.0.1:3111", NEXT = "http://127.0.0.1:4861", DRIVER } = process.env;
const [what, id] = process.argv.slice(2);
const file = (path, type) => ({ path, name: path, type });
const FILMS = [[file("harbour walk.mp4", "video"), 26], [file("market stalls.mp4", "video"), 18], [file("night train.mp4", "video"), 14]];

async function make() {
	const { projectId } = await tool("create_project", { name: "A long film", shape: "wide", fps: 30, mode: "editing" });
	const ops = [];
	let at = 0;
	for (let i = 0; i < 200; i++) {
		const [asset, long] = FILMS[i % 3];
		const duration = 2 + (i % 5) * 0.7;
		ops.push({ op: "add", track: { name: "Main", type: "video" }, element: { agent_id: `shot-${i}`, name: asset.name, asset, start: at, duration, trimStart: (i * 1.3) % (long - duration), sourceAudio: true } });
		if (i % 7 === 3) ops.push({ op: "add", track: { name: "Overlay", type: "video" }, element: { agent_id: `ticket-${i}`, name: "ticket.png", asset: file("ticket.png", "image"), start: at, duration: 1.5 } });
		const text = `Line ${i} of what is said here`;
		const words = text.split(" ").map((word, k, all) => ({ text: word, start: (k * 1.8) / all.length, end: ((k + 1) * 1.8) / all.length }));
		ops.push({ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: `line-${i}`, name: text, start: at + 0.1, duration: 1.8, caption: { text, words } } });
		if (i % 3 === 0 && i < 186) ops.push({ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: `take-${i}`, name: "voice over.wav", asset: file("voice over.wav", "audio"), start: at, duration: 5, trimStart: i % 20 } });
		at += duration;
	}
	for (let i = 0; i * 60 < at; i++) ops.push({ op: "add", track: { name: "Music", type: "audio" }, element: { agent_id: `song-${i}`, name: "street song.wav", asset: file("street song.wav", "audio"), start: i * 60, duration: Math.min(60, at - i * 60) } });
	const said = await draft(projectId, "a long cut", ops);
	console.error(JSON.stringify(said).slice(0, 600));
	console.log(projectId);
}

async function measure() {
	const { chromium } = createRequire(resolve(DRIVER, "index.js"))("playwright-core");
	const chrome = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
	const table = {};
	const side = async (name, url, isReady, canvasAt) => {
		const context = await chrome.newContext({ viewport: { width: 1920, height: 900 }, locale: "en-US", colorScheme: "dark" });
		await context.addInitScript(() => localStorage.setItem("bopcut.setupSkipped", "1"));
		const page = await context.newPage();
		const session = await context.newCDPSession(page);
		await session.send("Performance.enable");
		await session.send("Profiler.enable");
		await session.send("Profiler.setSamplingInterval", { interval: 1000 });
		const now = async () => Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map(({ name: key, value }) => [key, value]));
		const part = async (state, run) => {
			const before = await now();
			await page.evaluate(() => {
				window.framesSeen = [];
				const count = (time) => { window.framesSeen.push(time); window.framesTimer = requestAnimationFrame(count); };
				window.framesTimer = requestAnimationFrame(count);
			});
			await session.send("Profiler.start");
			let failure = "";
			await run().catch((error) => (failure = ` FAILED ${error.message.split("\n")[0]}`));
			const { profile } = await session.send("Profiler.stop");
			const seen = await page.evaluate(() => (cancelAnimationFrame(window.framesTimer), window.framesSeen ?? []));
			const after = await now();
			const took = after.Timestamp - before.Timestamp;
			const busy = (key) => `${(((after[key] - before[key]) / took) * 100).toFixed(0)}%`;
			const gaps = seen.slice(1).map((time, i) => time - seen[i]).sort((a, b) => a - b);
			(table[state] ??= {})[name] = `${took.toFixed(1)} s, busy ${busy("TaskDuration")}, script ${busy("ScriptDuration")}, layout ${busy("LayoutDuration")}, style ${busy("RecalcStyleDuration")}, frames ${(seen.length / took).toFixed(0)}/s, late ${gaps.at(Math.floor(gaps.length * 0.95))?.toFixed(0)} ms, worst ${gaps.at(-1)?.toFixed(0)} ms, memory ${(after.JSHeapUsedSize / 1e6).toFixed(0)} MB, elements ${after.Nodes}${failure}`;
			const own = new Map();
			const named = new Map(profile.nodes.map((node) => [node.id, `${node.callFrame.functionName || "(no name)"} ${node.callFrame.url.split("/").at(-1).split("?")[0]}:${node.callFrame.lineNumber + 1}`]));
			profile.samples.forEach((one, i) => own.set(named.get(one), (own.get(named.get(one)) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000));
			const top = [...own].filter(([key]) => !/^\((idle|program|root)\)/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, 14);
			console.log(`\n${name} ${state}\n${top.map(([key, ms]) => `  ${ms.toFixed(0).padStart(6)} ms  ${key.slice(0, 110)}`).join("\n")}`);
		};
		await part("open", async () => {
			await page.goto(url);
			await page.waitForFunction(isReady, null, { timeout: 120000 });
			await page.waitForTimeout(1000);
		}).catch((error) => console.log(`${name} open: ${error.message.slice(0, 200)}`));
		await page.waitForTimeout(15000);
		const [x, y] = canvasAt;
		await part("rest", () => page.waitForTimeout(5000));
		await part("play", async () => {
			await page.mouse.move(x, y);
			await page.keyboard.press("Space");
			await page.waitForTimeout(8000);
			await page.keyboard.press("Space");
		});
		const turn = async (times, dx, dy, key) => {
			if (key) await page.keyboard.down(key);
			for (let i = 0; i < times; i++) {
				await page.mouse.wheel(i < times / 2 ? dx : -dx, i < times / 2 ? dy : -dy);
				await page.waitForTimeout(30);
			}
			if (key) await page.keyboard.up(key);
		};
		await part("zoom", () => turn(40, 0, -60, "Control"));
		await part("scroll", () => turn(40, 200, 0));
		await part("playhead", async () => {
			const ruler = canvasAt[2];
			await page.mouse.move(x - 400, ruler);
			await page.mouse.down();
			for (let i = 0; i < 40; i++) {
				await page.mouse.move(x - 400 + i * 15, ruler);
				await page.waitForTimeout(40);
			}
			await page.mouse.up();
			await page.waitForTimeout(500);
		});
		await part("keys", async () => {
			for (let i = 0; i < 40; i++) {
				await page.keyboard.press("ArrowRight");
				await page.waitForTimeout(40);
			}
		});
		await context.close();
	};
	await side("main", `${EDITOR}/editor/${id}`, () => window.agent?.ready?.().ready, [900, 760, 427]);
	await side("next", `${NEXT}/web/?shared=${id}`, () => window.editor?.stats?.drawn > 0 && window.editor.report(), [900, 760, 427]);
	console.log("\nTHE LONG FILM");
	for (const [state, both] of Object.entries(table)) for (const [name, said] of Object.entries(both)) console.log(`${state.padEnd(9)} ${name}: ${said}`);
	await chrome.close();
}

await (what === "make" ? make() : measure());
process.exit(0);
