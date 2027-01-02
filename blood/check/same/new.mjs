// What old.mjs recorded, taken over and drawn here: which moments are another picture, and which stretches another sound.
//
//   DATA=<BOPENCUT_DATA> WORK=<AGENT_WORKSPACE> PLAYWRIGHT=<its index.mjs> node new.mjs OUT [project …]
//
// OUT is the folder of old.mjs. OUT/<project>/<case>-<second>.png gets both pictures of each moment that is another one.
// ALL=1 keeps those of every moment. The editor has to be built: blood/core.wasm, web/editor.wasm and web/vendor.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { projects } from "./cases.mjs";
import { apart, heardApart, pointsOf, samplesOf } from "./compare.mjs";
import { laidOut } from "./old.mjs";

/** How many points of a moment may be another one, and how far two sounds may be apart (see README.md). */
const SHARE = 0.002;
const SOUND = { most: 1.5, mean: 0.4, late: 5 };

const { DATA, WORK, PLAYWRIGHT, ALL, PORT = "4861" } = process.env;
const [out, ...names] = process.argv.slice(2);
const blood = fileURLToPath(new URL("../../", import.meta.url));
const wanted = (names.length ? names : Object.keys(projects)).filter((name) => fs.existsSync(path.join(out, name, "id.txt")));
const ids = Object.fromEntries(wanted.map((name) => [name, fs.readFileSync(path.join(out, name, "id.txt"), "utf8")]));

// Taken over as a person's are.
const next = path.join(out, `next-${PORT}`);
fs.rmSync(next, { recursive: true, force: true });
const said = execFileSync(process.execPath, [path.join(blood, "app/takeover.js"), "--from", DATA, "--data", next, "--rules", WORK, "--copy", "--do", ...Object.values(ids)], { encoding: "utf8" });
for (const line of said.split("\n")) if (/NOT|lost|can't|missing/i.test(line) && !/0 not/.test(line)) console.log(`   ${line.trim()}`);
const app = spawn(process.execPath, [path.join(blood, "app/app.js"), "--data", next, "--port", PORT], { env: { ...process.env, BROWSER: "none" }, stdio: "ignore" });
const address = `http://127.0.0.1:${PORT}/`;
for (let i = 0; i < 100 && !(await fetch(`${address}alive`).then((r) => r.ok, () => false)); i++) await new Promise((done) => setTimeout(done, 200));

const { chromium } = await import(pathToFileURL(PLAYWRIGHT).href);
const chrome = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)] });
let failed = 0;
const tell = (isSame, line) => {
	if (!isSame) failed++;
	console.log(`${isSame ? "same " : "OTHER"} ${line}`);
};

/** One project: a page with it, its pictures, its sound and its film. */
async function look(name) {
	const folder = path.join(out, name);
	for (const old of fs.readdirSync(folder)) if (!/^old|^id|^project/.test(old)) fs.rmSync(path.join(folder, old));
	const slots = laidOut(projects[name]);
	const page = await chrome.newPage({ viewport: { width: 1400, height: 900 } });
	page.on("pageerror", (error) => console.log(`   ${name}: ${String(error).slice(0, 300)}`));
	await page.goto(`${address}web/?shared=${ids[name]}`);
	await page.waitForFunction(() => window.editor?.stats?.drawn > 0 && window.editor.report() && "left" in (window.editor.picture() ?? {}), null, { timeout: 60000 });
	const png = (seconds) =>
		page.evaluate(async (at) => {
			const notes = [];
			const image = await window.editor.still({ seconds: at, notes });
			const canvas = new OffscreenCanvas(image.width, image.height);
			canvas.getContext("2d").drawImage(image, 0, 0);
			const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
			let text = "";
			for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
			return { png: btoa(text), notes: notes.map((note) => `${note.name}: ${note.problem}`) };
		}, seconds);
	const known = new Set();
	let i = -1;
	for (const slot of slots)
		for (const time of slot.times) {
			i += 1;
			const made = await png(slot.from + time);
			for (const note of made.notes) if (!known.has(note) && known.add(note)) console.log(`   ${name}: ${note}`);
			const [was, now] = [path.join(folder, `old-${i}.png`), path.join(folder, `new-${i}.png`)];
			fs.writeFileSync(now, Buffer.from(made.png, "base64"));
			const far = apart(pointsOf(was), pointsOf(now));
			const isSame = far.share <= (slot.allow?.share ?? SHARE);
			const at = `${slot.name}-${time.toFixed(2)}`;
			if (!isSame || ALL) execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", was, "-i", now, "-filter_complex", "[0]scale=540:-1[a];[1]scale=540:-1[b];[a][b]hstack", path.join(folder, `${at}.png`)]);
			tell(isSame, `${name} ${at}: ${(far.share * 100).toFixed(2)} % another${far.box ? ` in ${far.box}` : ""}, mean ${far.mean.toFixed(2)}${slot.allow ? ` (${slot.allow.why})` : ""}`);
		}
	await page.close();
}

const waiting = [...wanted];
await Promise.all(Array.from({ length: 2 }, async () => {
	while (waiting.length) {
		const name = waiting.shift();
		await look(name).catch((error) => tell(false, `${name}: ${error.message.split("\n")[0]}`));
	}
}));
await chrome.close();
app.kill();
console.log(failed ? `${failed} are not the same` : "All the same.");
process.exit(failed ? 1 : 0);
