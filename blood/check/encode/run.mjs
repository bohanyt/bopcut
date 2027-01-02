// Exports with the encoder of a graphics card, in Chrome, with a stand-in for the card (card.mjs): the film is the one the
// browser would have made, and whatever fails, the person has a whole film or none.
//
//   SCRATCH=<folder> PACKAGES=<node_modules with mediabunny> PLAYWRIGHT=<playwright-core's index.mjs> [PORT=3131] node blood/check/encode/run.mjs
//
// With a word only that part: "same" (the film is the browser's), "fails" (the encoder does), "ends" (the person, the page or
// the disk does). Each can have a PORT of its own, side by side.
//
// It needs FFmpeg, and draws with the processor where there is no card (CHROME_ARGS as for check/run.mjs).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Encodes } from "../../server/encode/encode.js";
import { cardHere } from "../../server/small.js";
import { standIn } from "./card.mjs";
import { upgradeWith } from "./lib.mjs";

process.env.PORT ??= "3131";
const { scratch, serve } = await import("../sources/lib.mjs");
const folder = join(scratch, "out");
mkdirSync(folder, { recursive: true });
/** The bits tell the programs of this run from those of another one beside it. */
const FILM = { width: 360, height: 640, fps: 30, seconds: 2.5, bitrate: 2500000 + Number(process.env.PORT) };
const MANY = FILM.fps * FILM.seconds;
const parts = process.argv.slice(2);
const has = (part) => !parts.length || parts.includes(part);

/** One way of the server: a card that fails in a way of its own, at an address of its own. */
const ways = new Map();
function way(name, env = {}) {
	const at = join(scratch, `card-${process.env.PORT}-${name}`);
	mkdirSync(at, { recursive: true });
	const ffmpeg = standIn(at, env);
	const said = [];
	const encodes = new Encodes({ card: () => cardHere({ ffmpeg }), ffmpeg: () => ffmpeg });
	ways.set(name, { encodes, said, upgrade: upgradeWith(encodes, { folder, say: (line) => said.push(line) }) });
}
way("works");
for (const fails of ["none", "start", "hangs", "short", "broken"]) way(fails, { CARD_FAILS: fails });
way("middle", { CARD_FAILS: "middle", CARD_AFTER: "55" });

const { server, address } = await serve();
/** The connection that came last. */
let last = null;
server.on("upgrade", (request, socket) => {
	last = socket;
	const [, name, rest] = /^\/way-(\w+)(\/.*)$/.exec(request.url) ?? [null, "works", request.url];
	request.url = rest;
	ways.get(name).upgrade(request, socket);
});
const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(process.env.PLAYWRIGHT).href : "playwright-core");
const args = (process.env.CHROME_ARGS ?? "--enable-features=Vulkan --use-angle=swiftshader --use-webgpu-adapter=swiftshader --use-vulkan=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist").split(" ").filter(Boolean);
const chrome = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-webgpu", ...args] });
const open = async () => {
	const tab = await chrome.newPage();
	tab.on("pageerror", (error) => (failed++, console.log(`  FAIL  in the page: ${error}`)));
	tab.on("console", (line) => line.type() === "warning" && /WGSL|Invalid|validat/i.test(line.text()) && (failed++, console.log(`  FAIL  the card was asked wrongly: ${line.text()}`)));
	await tab.goto(`${address}/check/encode/film.html`);
	await tab.waitForFunction(() => window.check?.ready, null, { timeout: 30000 });
	return tab;
};
let count = 0;
let failed = 0;
const check = async (what, run) => {
	count++;
	try {
		const more = await run();
		console.log(`  ok    ${what}${more ? `: ${more}` : ""}`);
	} catch (error) {
		failed++;
		console.log(`  FAIL  ${what}: ${error.message}`);
	}
};
const film = (tab, how) => tab.evaluate((how) => window.check.film(how), { ...FILM, ...how });
async function compared(tab, how) {
	const answer = await tab.evaluate((how) => window.check.compare(how), how);
	if (!answer.ssim) throw Error(answer.why);
	return answer;
}
const probe = (name) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", "-show_entries", "packet=stream_index,pts_time,dts_time,flags", join(folder, name)], { maxBuffer: 1 << 26 }));
/** What a player is told of a film: the colours, the times of its pictures, and its sound. */
function facts(name) {
	const { streams, packets } = probe(name);
	const [picture] = streams.filter(({ codec_type: type }) => type === "video");
	const [sound] = streams.filter(({ codec_type: type }) => type === "audio");
	const pictures = packets.filter(({ stream_index: index }) => index === picture.index);
	const of = (one, names) => one && Object.fromEntries(names.map((name) => [name, one[name]]));
	return {
		picture: of(picture, ["codec_name", "width", "height", "pix_fmt", "color_range", "color_space", "color_primaries", "color_transfer", "chroma_location", "sample_aspect_ratio", "r_frame_rate", "start_time", "duration", "nb_frames", "has_b_frames", "side_data_list"]),
		times: pictures.map(({ pts_time: at }) => at).join(),
		keys: pictures.flatMap(({ flags }, i) => (flags.startsWith("K") ? [i] : [])).join(),
		sound: of(sound, ["codec_name", "sample_rate", "channels", "start_time", "duration", "nb_frames"]),
	};
}
const SEEN = { width: 64, height: 50 };
/** The numbers its pictures carry, one after the other. */
function numbers(name) {
	const gray = execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, name), "-vf", `scale=${SEEN.width}:${SEEN.height}:flags=area,format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 1 << 26 });
	return Array.from({ length: gray.length / (SEEN.width * SEEN.height) }, (_, i) => Array.from({ length: 8 }, (_, bit) => (gray[i * SEEN.width * SEEN.height + SEEN.width + bit * 8 + 4] > 125 ? 2 ** bit : 0)).reduce((a, b) => a + b));
}
const isWhole = (name, many = MANY) => assert.deepEqual(numbers(name), Array.from({ length: many }, (_, i) => i & 255));
/** The FFmpegs of this check that still run. */
const left = () => execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((line) => line.includes("pipe:0") && line.includes(`-b:v ${FILM.bitrate} `));
async function isQuiet() {
	for (let i = 0; i < 100 && left().length; i++) await new Promise((done) => setTimeout(done, 50));
	assert.deepEqual(left(), []);
}

const tab = await open();
let own = null;
if (has("same")) {
await check("the card's bytes are the colours of the picture, from a canvas of the card, a plain one and a frame", async () => {
	assert.equal(await tab.evaluate(() => window.check.reads()), true);
	const off = await tab.evaluate(() => window.check.colours({ width: 322, height: 182 }));
	for (const [what, [bright, colour]] of Object.entries(off)) assert.ok(bright <= 0.55 && colour <= 0.55, `${what}: ${bright} and ${colour} off`);
	return JSON.stringify(off);
});
await check("the film of the card is that of the browser: pictures, times, colours, key pictures and sound", async () => {
	const [card, browser] = [await film(tab, { name: "card.mp4", way: "card" }), await film(tab, { name: "browser.mp4", way: "browser" })];
	assert.equal(card.failure ?? browser.failure, undefined);
	assert.deepEqual([card.by, browser.by, card.said, browser.said], ["h264_nvenc", "", ["h264_nvenc", ""].slice(0, 1).concat(card.said.slice(1)), [""]]);
	own = facts("browser.mp4");
	assert.deepEqual(facts("card.mp4"), own);
	isWhole("card.mp4");
	isWhole("browser.mp4");
	assert.equal(card.drawn, MANY);
	await isQuiet();
});
await check("it is as good as the browser's at the same size, against the pictures that went in", async () => {
	const { ssim } = await compared(tab, { ...FILM, films: "card.mp4,browser.mp4" });
	assert.ok(ssim[0] >= ssim[1] - 0.002 && ssim[0] > 0.9, `SSIM ${ssim}`);
	return `SSIM ${ssim[0]} and ${ssim[1]}`;
});
await check("with many bits nothing is lost on the way: no shift, no other colours", async () => {
	for (const way of ["card", "browser"]) await film(tab, { name: `${way}-fine.mp4`, way, seconds: 1, bitrate: 40000000, sound: false });
	const { ssim } = await compared(tab, { ...FILM, seconds: 1, films: "card-fine.mp4,browser-fine.mp4" });
	assert.ok(ssim[0] > 0.99, `SSIM ${ssim}`);
	return `SSIM ${ssim[0]} and ${ssim[1]}`;
});
await check("a film of an odd size and another number of pictures, from plain canvases, without sound", async () => {
	const how = { width: 363, height: 641, fps: 30000 / 1001, seconds: 2, canvas: true, sound: false };
	const made = await film(tab, { ...how, name: "odd-card.mp4", way: "card" });
	await film(tab, { ...how, name: "odd-browser.mp4", way: "browser" });
	assert.equal(made.by, "h264_nvenc");
	assert.deepEqual(facts("odd-card.mp4"), facts("odd-browser.mp4"));
	isWhole("odd-card.mp4", 60);
});
}
if (has("fails")) {
await film(tab, { name: "own.mp4", way: "browser" });
own = facts("own.mp4");
for (const [name, what, drawn] of [
	["none", "without a card the browser encodes", MANY],
	["start", "one that refuses the film", 0],
	["middle", "one that dies in the middle", 0],
	["short", "one that ends too early", 0],
	["broken", "one that gives something else", 0],
	["hangs", "one that answers no more", 0],
])
	await check(`${what}: the film is whole all the same`, async () => {
		for (const to of ["memory", "disk"]) {
			if (to === "disk" && !["middle", "short"].includes(name)) continue;
			const made = await film(tab, { name: `${name}.mp4`, way: "card", to, address: `/way-${name}/encode`, quiet: 2000 });
			assert.deepEqual([made.failure, made.by, made.frames, made.last], [undefined, "", MANY, [1, ""]]);
			if (drawn) assert.equal(made.drawn, drawn);
			else assert.ok(made.drawn > MANY, "it began once more");
			assert.deepEqual(facts(`${name}.mp4`), own);
			isWhole(`${name}.mp4`);
			await isQuiet();
		}
		return ways.get(name).said.at(-1);
	});
await check("without a server that encodes the browser does it", async () => {
	const made = await film(tab, { name: "nobody.mp4", way: "card", address: "/way-works/nobody" });
	assert.deepEqual([made.failure, made.by, made.drawn], [undefined, "", MANY]);
});
await check("a server that goes away in the middle: the film is whole all the same", async () => {
	last = null;
	const making = film(tab, { name: "away.mp4", way: "card", to: "disk" });
	for (let i = 0; i < 400 && !(last?.bytesRead > 20 * FILM.width * FILM.height * 1.5); i++) await new Promise((done) => setTimeout(done, 10));
	last.destroy();
	const made = await making;
	assert.deepEqual([made.failure, made.by, made.last], [undefined, "", [1, ""]]);
	assert.ok(made.drawn > MANY, "it began once more");
	assert.deepEqual(facts("away.mp4"), own);
	isWhole("away.mp4");
	await isQuiet();
});
}
if (has("ends")) {
await check("stopped in the middle there is no file and no program", async () => {
	const made = await film(tab, { name: "stopped.mp4", way: "card", to: "disk", stopAt: 50 });
	assert.match(made.failure, /AbortError/);
	assert.equal(made.left, null);
	await isQuiet();
});
await check("stopped while the encoder hangs it ends at once", async () => {
	const began = Date.now();
	setTimeout(() => tab.evaluate(() => window.check.stop()), 2500);
	const made = await film(tab, { name: "stopped.mp4", way: "card", to: "disk", address: "/way-hangs/encode" });
	assert.match(made.failure, /AbortError/);
	assert.ok(Date.now() - began < 8000, `it took ${Date.now() - began} ms`);
	assert.equal(made.left, null);
	await isQuiet();
});
await check("a full disk ends it, says so, and leaves nothing", async () => {
	const made = await film(tab, { name: "full.mp4", way: "card", to: "disk", breaks: 300000 });
	assert.deepEqual([made.failure, made.left], ["Error: The disk is full.", null]);
	assert.ok(made.drawn <= MANY, "it did not begin once more");
	await isQuiet();
});
await check("a page that is closed in the middle takes the program along", async () => {
	const other = await open();
	void film(other, { name: "closed.mp4", way: "card", seconds: 60 }).catch(() => {});
	for (let i = 0; i < 200 && !left().length; i++) await new Promise((done) => setTimeout(done, 20));
	assert.ok(left().length, "it runs");
	await other.close();
	await isQuiet();
});
}
for (const { encodes } of ways.values()) await encodes.close();
await chrome.close();
server.closeAllConnections();
server.close();
console.log(`\n${count} checks, ${failed ? `${failed} failed` : "all passed"}`);
process.exit(failed ? 1 : 0);
