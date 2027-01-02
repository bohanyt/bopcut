// The first minutes of a new person: the editor as it is started (app/app.js), with an empty data folder, no FFmpeg and
// no yt-dlp. Nothing is fetched from anywhere: what "comes" after a yes is made here.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "../../app/app.js";
import { Tools } from "../../app/tools.js";
import { equal } from "../lib/checks.mjs";

const program = fileURLToPath(new URL("../../", import.meta.url));
const FAKE = path.join(program, "server/tests/fake-ytdlp.mjs");
const LINK = "https://videos.test/clip";

export const seconds = 180;

/** Two seconds of a white field going over a green one, as a file of the person. */
async function record() {
	const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	const ink = canvas.getContext("2d");
	const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm;codecs=vp8" });
	const parts = [];
	recorder.ondataavailable = ({ data }) => parts.push(data);
	const stopped = new Promise((done) => (recorder.onstop = done));
	const timer = setInterval(() => {
		ink.fillStyle = "#00a000";
		ink.fillRect(0, 0, 320, 180);
		ink.fillStyle = "#ffffff";
		ink.fillRect((performance.now() / 10) % 280, 70, 40, 40);
	}, 30);
	recorder.start();
	await new Promise((done) => setTimeout(done, 2200));
	recorder.stop();
	await stopped;
	clearInterval(timer);
	window.recording = new File(parts, "beach.webm", { type: "video/webm" });
}

export default async function (page, check) {
	if (!process.env.CORE_WASM) {
		await check("the editor starts", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const data = fs.mkdtempSync(path.join(os.tmpdir(), "first-")).replaceAll("\\", "/");
	const names = { ffmpeg: ["ffmpeg", "ffprobe"], "yt-dlp": ["yt-dlp"] };
	const env = Object.fromEntries(Object.values(names).flat().map((name) => [`BLOOD_${name.replace("-", "").toUpperCase()}`, `${data}/tools/${name}`]));
	env.FAKE_CALLS = `${data}/calls.txt`;
	env.FAKE_FILM = process.env.FILM || `${data}/film.mp4`;
	// What comes is read by the FFmpeg of this computer: that makes it too.
	if (!process.env.FILM) execFileSync(process.env.BLOOD_FFMPEG ?? "ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=2", "-pix_fmt", "yuv420p", env.FAKE_FILM]);
	const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
	Object.assign(process.env, env);

	const fetched = [];
	let isAway = true;
	let open = () => {};
	let gate = new Promise((done) => (open = done));
	const get = (id) => async (folder, far) => {
		fetched.push(id);
		if (isAway) throw Error("the site is away");
		far(0.4);
		await gate;
		// FFmpeg is the one of this computer: what was fetched is read with it.
		const does = (name) => (id === "yt-dlp" ? `"${process.execPath}" "${FAKE}"` : `"${before[`BLOOD_${name.toUpperCase()}`] ?? name}"`);
		for (const name of names[id]) fs.writeFileSync(`${folder}/${name}`, `#!/bin/sh\nexec ${does(name)} "$@"\n`, { mode: 0o755 });
	};
	const tools = new Tools({ data, get: { ffmpeg: get("ffmpeg"), "yt-dlp": get("yt-dlp") }, say() {} });
	const core = process.env.CORE_WASM;
	const editor = await start({ data, tools, port: 0, program, modules: { core, editor: path.join(program, "web/editor.wasm") }, packages: path.join(program, "web/node_modules") });
	const home = `${editor.at}/`;
	const said = () => JSON.parse(fs.readFileSync(`${data}/tools-wanted.json`, "utf8"));
	const copied = (text) => tab.evaluate((text) => navigator.clipboard.writeText(text), text);
	const inEditor = () => page.until(() => window.editor?.seat?.()?.online, "the editor", 30000);
	const asks = () => page.until(() => document.querySelector("#tools")?.open, "the question for the tools", 15000);
	const line = (inside) => tab.evaluate((inside) => document.querySelector(`${inside} .line`)?.textContent ?? "", inside);

	/** What the server refused: only the link, while the tool for it is missing, and the file that is no model. */
	const refused = [];
	tab.on("response", (answer) => answer.status() >= 400 && refused.push(`${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname.split("/")[1]}`));

	try {
		await check("the first page says what this is and what it needs, and stands in the way of nothing", async () => {
			await tab.goto(home);
			await tab.locator("#needs").waitFor();
			const text = await tab.locator("#needs p").first().textContent();
			for (const word of ["FFmpeg", "yt-dlp", "105 MB", "24 MB", "244 MB", "github.com/GyanD"]) if (!text.includes(word)) throw Error(`nothing about ${word}: ${text}`);
			equal(text.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 3, true, "three sentences at most");
			equal(await tab.locator("#needs button:visible").count(), 2, "buttons");
			equal(await tab.locator("#new").isVisible(), true, "a new project");
			equal(await tab.locator("#none").isVisible(), true, "where to drop");
			await page.look("home");
			await tab.evaluate(() => (document.documentElement.lang = "id"));
			equal(fetched.length, 0, "tools fetched");
		});

		await check("the browser can open it in a window of its own", async () => {
			const browser = await tab.context().newCDPSession(tab);
			const { installabilityErrors } = await browser.send("Page.getInstallabilityErrors");
			// The checks run in a private window, where nothing is installed.
			const wrong = installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== "in-incognito");
			equal(wrong.join(", "), "", "what is in the way");
		});

		await check("a video dropped on the first page is on the timeline of a new project, and plays without FFmpeg", async () => {
			await tab.goto(home);
			await tab.evaluate(record);
			await tab.evaluate(() => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(window.recording);
				for (const kind of ["dragover", "drop"]) document.body.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer }));
			});
			await tab.waitForURL(/shared=/, { timeout: 15000 });
			await inEditor();
			await page.until(() => editor.report().clips === 1, "the clip", 15000);
			equal(new URL(tab.url()).searchParams.getAll("place").length, 0, "files left in the address");
			equal(await tab.locator("#tools").count(), 0, "questions");
			await page.wait(1000);
			await page.look("dropped");
			await page.key("Space");
			await page.until(() => editor.report().playhead > 0, "the playhead to go", 10000);
			await tab.reload();
			await inEditor();
			await page.until(() => editor.report().clips === 1, "the clip again", 15000);
			await page.wait(1000);
			equal((await page.report()).clips, 1, "clips after a second look");
			equal(fetched.length, 0, "tools fetched");
		});

		await check("a project file brings along what is dropped with it and right after it, and what can't be opened is named", async () => {
			await tab.goto(home);
			await tab.evaluate(record);
			await tab.evaluate(async () => {
				const { projects } = await (await fetch("projects")).json();
				const whole = await (await fetch(`projects/${projects[0].id}/file`)).blob();
				const drop = (...files) => {
					const dataTransfer = new DataTransfer();
					for (const file of files) dataTransfer.items.add(file);
					document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
				};
				drop(new File(["no"], "notes.xyz"), window.recording, new File([whole], "trip.bopcut"));
				drop(new File([window.recording], "later.webm", { type: "video/webm" }));
			});
			await tab.waitForURL(/shared=/, { timeout: 15000 });
			await inEditor();
			await page.until(() => editor.report().clips === 3, "the clip of the project and the two others", 15000);
			await page.until(() => /notes\.xyz/.test(document.querySelector("#note")?.textContent), "a word about the file that did not come in", 5000);
		});

		await check("a link pasted on the first page is fetched at once, and what it needs is asked", async () => {
			await tab.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: editor.at });
			await tab.goto(home);
			// The list comes a moment after the page.
			await tab.locator("li").nth(1).waitFor({ timeout: 10000 });
			equal(await tab.locator("li").count(), 2, "projects");
			await copied(LINK);
			await page.key("Control+v");
			await tab.waitForURL(/shared=/, { timeout: 15000 });
			await inEditor();
			await asks();
			equal(await tab.locator(".coming").count(), 1, "lines at the edge");
			const text = await tab.locator("#tools").textContent();
			for (const word of ["yt-dlp", "FFmpeg", "github.com/yt-dlp", "24 MB", "newer ones come by themselves"]) if (!text.includes(word)) throw Error(`nothing about ${word}: ${text}`);
			equal(await tab.locator("#tools button:visible").count(), 2, "buttons");
			equal(fs.existsSync(`${data}/tools-wanted.json`), false, "an answer nobody gave");
			await page.look("asks");
		});

		await check('after "Later" it says which tool is missing, and nothing was fetched', async () => {
			await page.press("Later", "#tools");
			await tab.locator(".coming.failed").waitFor({ timeout: 5000 });
			equal(await tab.locator(".coming .side").textContent(), "This needs yt-dlp", "the line");
			equal(JSON.stringify(said()), '{"ffmpeg":false,"yt-dlp":false}', "what was written");
			equal(fetched.length, 0, "tools fetched");
			await page.press("Close: videos.test", ".coming");
			equal(await tab.locator("dialog:visible").count(), 0, "windows that are open");
		});

		await check("after a yes it tells how far it is, tries again when it failed, and goes on by itself", async () => {
			await page.key("Control+v");
			await asks();
			await page.press("Get both", "#tools");
			await page.until(() => document.querySelector("#tools .line")?.textContent.includes("the site is away"), "why it did not come", 10000);
			isAway = false;
			await page.press("Try again", "#tools");
			await page.until(() => /4\d%/.test(document.querySelector("#tools .line")?.textContent), "how far it is", 10000);
			await page.look("comes");
			equal(JSON.stringify(said()), '{"ffmpeg":true,"yt-dlp":true}', "what was written");
			open();
			await page.until(() => editor.report().clips === 1, "the video on the timeline", 20000);
			equal(await tab.locator("#tools").count(), 0, "questions");
			equal(await tab.locator(".coming.failed").count(), 0, "what failed");
			await page.look("goes-on");
		});

		await check("on a phone the tabs of the first page stay where they are when one is pressed", async () => {
			const before = tab.viewportSize();
			await tab.setViewportSize({ width: 390, height: 844 });
			await tab.goto(home);
			const tops = [];
			for (const name of ["Projects", "From the agent", "Setup"]) {
				await page.press(name);
				await page.wait(200);
				tops.push((await tab.locator('#tabs [role="tab"]').first().boundingBox()).y);
			}
			await tab.setViewportSize(before);
			equal(new Set(tops).size, 1, `places of the tabs: ${tops.join(", ")}`);
		});
		await check("the first page says how an AI gets in, with this editor's own address", async () => {
			await tab.goto(home);
			await page.press("From the agent");
			await page.press("Connect your AI");
			await tab.locator("#connect").waitFor();
			const address = `${editor.at}/agent/mcp`;
			await tab.locator("#connect .copy button").nth(1).click();
			equal(await tab.evaluate(() => navigator.clipboard.readText()), address, "what was copied");
			const settings = JSON.parse(await tab.locator("#connect code").nth(2).textContent());
			equal(settings.mcpServers.bopcut.url, address, "the address in the settings");
			// The line for an agent leads to a guide.
			const [there] = /http\S+/.exec(await tab.locator("#connect code").first().textContent());
			equal((await (await fetch(there)).json()).ok, true, "what is at the address of the line");
			await page.look("connect");
			const [file] = await Promise.all([tab.waitForEvent("download"), tab.locator("#connect a").click()]);
			equal(file.suggestedFilename(), "bopcut.mcpb", "the file");
			equal(fs.readFileSync(await file.path()).subarray(0, 2).toString(), "PK", "how it begins");
			await page.press("Close", "#connect");
			equal(await tab.locator("dialog").count(), 0, "windows");
		});

		await check("what the server refuses is said in Indonesian to who reads it", async () => {
			await tab.goto(home);
			await tab.evaluate(() => localStorage.setItem("editor.settings", '{"lang":"id"}'));
			await tab.reload();
			await page.press("Dari AI");
			equal(await tab.locator("#ai").textContent(), "Hubungkan AI kamu", "a button");
			await tab.evaluate(() => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File(["no model at all"], "cat.glb"));
				document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
			});
			await page.until(() => /cat\.glb tidak bisa dibuka/.test(document.querySelector("#line").textContent), "the line", 10000);
			const text = await tab.locator("#line").textContent();
			if (!text.includes("tidak terbaca sebagai model 3D")) throw Error(`the reason is not in Indonesian: ${text}`);
			await tab.evaluate(() => localStorage.removeItem("editor.settings"));
		});

		await check("the first page has nothing more to ask", async () => {
			await tab.goto(home);
			await tab.locator("li").first().waitFor();
			await page.wait(500);
			equal(await tab.locator("#needs").isVisible(), false, "the text about the tools");
			equal(await tab.locator("#none").isVisible(), false, "the empty field");
		});
	} finally {
		// The browser writes down that a link was refused because its tool is missing.
		if (refused.every((one) => one === "422 POST media" || one === "422 PUT media")) page.errors = page.errors.filter((error) => !/status of 422/.test(error));
		else page.errors.push(`refused: ${refused.join(", ")}`);
		await tab.goto("about:blank");
		await editor.stop();
		for (const [name, value] of Object.entries(before)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		fs.rmSync(data, { recursive: true, force: true });
	}
}
