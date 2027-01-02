// Small copies of large videos (small.js): every frame at its own time in every kind of file, which files get none, and
// how a page asks for them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, utimes, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { Outside } from "../outside.js";
import { cardHere, copyOf, isLarge, sameTimes, Small, whyNone } from "../small.js";
import { FFMPEG, make } from "./numbered.mjs";
import { makeRooms, REAL, tempRoot, until } from "./setup.mjs";

const ran = (...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { windowsHide: true });
/** The first stream of a file, and its frames in the order they are seen. */
function read(path) {
	const { streams, packets } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-select_streams", "v:0", "-show_streams", "-show_entries", "packet=pts_time,dts_time,flags", path], { windowsHide: true, maxBuffer: 32 << 20 }));
	const frames = packets.filter(({ flags }) => !flags.includes("D")).map(({ pts_time: at, dts_time: sent, flags }) => ({ at: Number(at), sent: Number(sent), isKey: flags.startsWith("K") }));
	return { stream: streams[0], frames: frames.sort((a, b) => a.at - b.at) };
}
/** The numbers its pictures carry, one after the other. */
function numbers(path) {
	const gray = execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", path, "-vf", "scale=160:32:flags=area,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { windowsHide: true, maxBuffer: 64 << 20 });
	const out = [];
	for (let from = 0; from < gray.length; from += 160 * 32) {
		let number = 0;
		for (let bit = 0; bit < 8; bit++) if (gray[from + 160 * 16 + 20 * bit + 10] > 125) number += 2 ** bit;
		out.push(number);
	}
	return out;
}

test("a copy has every frame at its own time, a key frame every half second and no sound", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	const kinds = [
		{ name: "29.97.mp4", rate: "30000/1001" },
		{ name: "23.976.mkv", rate: "24000/1001" },
		// Its clock does not start at zero.
		{ name: "later.ts", rate: "25", more: ["-output_ts_offset", "5"] },
		{ name: "later.mkv", rate: "24000/1001", more: ["-output_ts_offset", "1.2345"] },
		// Pictures left out: some are shown for half a second.
		{ name: "uneven.mp4", rate: "60", filter: ",select='not(between(mod(n,40),10,24))'", more: ["-fps_mode", "vfr", "-g", "1000"] },
	];
	for (const { name, ...how } of kinds) {
		make(`${root}/${name}`, how);
		assert.equal(await copyOf(`${root}/${name}`, `${root}/copy.mp4`), null, name);
		const [own, copy] = [read(`${root}/${name}`), read(`${root}/copy.mp4`)];
		assert.ok(sameTimes(own.frames.map(({ at }) => at), copy.frames.map(({ at }) => at)), `${name}: ${own.frames.length} frames from ${own.frames[0].at}, ${copy.frames.length} from ${copy.frames[0].at}`);
		assert.deepEqual(numbers(`${root}/copy.mp4`), numbers(`${root}/${name}`), name);
		const { codec_name, pix_fmt, width, height, color_range, color_space, color_primaries, color_transfer } = copy.stream;
		assert.deepEqual([codec_name, pix_fmt, width, height, color_range, color_space, color_primaries, color_transfer], ["h264", "yuv420p", 1280, 256, "tv", "bt709", "bt709", "bt709"], name);
		assert.ok(copy.frames.every(({ at, sent }) => Math.abs(at - sent) < 1e-4), `${name}: a frame leans on a later one`);
		const keys = copy.frames.filter(({ isKey }) => isKey).map(({ at }) => at);
		assert.ok(copy.frames[0].isKey && keys.length >= 5, `${name}: ${keys.length} key frames`);
		// Where pictures were left out, the first one after half a second is one.
		for (const { at, isKey } of copy.frames) assert.ok(isKey || at - keys.findLast((key) => key <= at) <= 0.5, `${name}: no key frame before ${at}`);
		assert.equal(execFileSync("ffprobe", ["-v", "error", "-of", "csv=p=0", "-show_entries", "stream=codec_type", `${root}/copy.mp4`], { windowsHide: true }).toString().trim(), "video");
	}
});

test("where the encoder of a card fails, the processor makes the copy", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	make(`${root}/film.mp4`, { seconds: 1 });
	const card = await cardHere();
	t.diagnostic(`the card here: ${card}`);
	// A computer without a card has the name of an encoder and nothing behind it.
	for (const one of ["h264_nvenc", card]) {
		assert.equal(await copyOf(`${root}/film.mp4`, `${root}/copy.mp4`, { card: one }), null);
		assert.deepEqual(numbers(`${root}/copy.mp4`), numbers(`${root}/film.mp4`));
		assert.equal(read(`${root}/copy.mp4`).stream.pix_fmt, "yuv420p");
	}
});

test("a copy stands upright with square pixels, and colors that could change get none", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	make(`${root}/lying.mp4`, { seconds: 1 });
	ran("-display_rotation", "90", "-i", `${root}/lying.mp4`, "-c", "copy", `${root}/turned.mp4`);
	ran("-i", `${root}/lying.mp4`, "-vf", "setsar=2", "-c:v", "libx264", `${root}/wide.mp4`);
	for (const [name, width, height] of [["turned", 256, 1280], ["wide", 1280, 128]]) {
		assert.equal(await copyOf(`${root}/${name}.mp4`, `${root}/copy.mp4`), null);
		const { stream } = read(`${root}/copy.mp4`);
		assert.deepEqual([stream.width, stream.height, stream.sample_aspect_ratio, stream.side_data_list], [width, height, "1:1", undefined], name);
	}
	ran("-i", `${root}/lying.mp4`, "-an", "-c:v", "libx264", "-color_trc", "smpte2084", "-color_primaries", "bt2020", "-colorspace", "bt2020nc", `${root}/bright.mp4`);
	assert.equal(await copyOf(`${root}/bright.mp4`, `${root}/none.mp4`), "Its colors could look different in a copy.");
	ran("-i", `${root}/lying.mp4`, "-an", "-vf", "format=yuva444p10le", "-c:v", "prores_ks", "-profile:v", "4", `${root}/glass.mov`);
	assert.match(await copyOf(`${root}/glass.mov`, `${root}/none.mp4`), /^One can see through it/);
	assert.ok(!existsSync(`${root}/none.mp4`));
	assert.match(whyNone({ pix_fmt: "yuv420p", tags: { ALPHA_MODE: "1" } }), /see through/);
	assert.deepEqual([whyNone({ pix_fmt: "yuvj420p" }), whyNone({ pix_fmt: "yuv420p10le", color_space: "bt709" }), whyNone(undefined)], [null, null, "It has no picture."]);
});

/** Makes copies that are only a text, one when `next()` is called. */
function byHand() {
	const waiting = [];
	const made = [];
	const maker = (path, to, { signal }) =>
		new Promise((done, fail) => {
			signal.addEventListener("abort", () => fail(signal.reason));
			waiting.push(async (why = null) => {
				if (!why) await writeFile(to, "small".repeat(20));
				made.push(path);
				done(why);
			});
		});
	const next = async (why) => {
		await until(() => waiting.length > 0, "something to make");
		await waiting.shift()(why);
	};
	return { maker, next, made, waiting };
}

test("copies are made one at a time, not in a pause, and the oldest go when there are too many", async (t) => {
	const root = await tempRoot(t);
	const { maker, next, made, waiting } = byHand();
	const small = new Small({ folder: `${root}/small`, most: 250, spare: 0, make: maker, card: async () => null, look: async (path) => (path.endsWith("/5.mp4") ? { pix_fmt: "yuva420p" } : { pix_fmt: "yuv420p" }) });
	t.after(() => small.close());
	const path = (n) => `${root}/${n}.mp4`;
	for (const n of [1, 2, 3, 4, 5]) await writeFile(path(n), `film ${n}`);
	const calls = [];
	const want = (n) => small.want(path(n), () => calls.push(n));
	// Off until it is turned on, and that is kept.
	await want(1);
	assert.deepEqual([small.on, waiting.length, await small.state()], [false, 0, { on: false, chosen: false, files: 0, bytes: 0, left: 0 }]);
	// What it would take, before anybody says yes: one that gets no copy isn't counted.
	const film = (n) => ({ path: path(n), work: 3840 * 2160 * 30 * 60, seconds: 60 });
	assert.deepEqual(await small.ahead([1, 2, 5].map(film)), { files: 2, seconds: 60, bytes: 250 });
	small.set({ on: true });
	assert.equal(new Small({ folder: `${root}/small` }).on, true);
	await want(1);
	await want(2);
	await want(2);
	await until(() => waiting.length === 1, "the first one to begin");
	assert.equal(await small.ready(path(1)), null);
	await next();
	await until(() => calls.length === 1, "the first copy");
	assert.ok(existsSync(await small.ready(path(1))));
	// What is being made in a pause is stopped, and made after it.
	await until(() => waiting.length === 1, "the second one to begin");
	small.pause(60);
	waiting.length = 0;
	assert.equal((await small.state()).left, 1);
	small.pause(0);
	await next();
	await until(() => calls.length >= 2, "the second copy");
	assert.deepEqual([made, [...new Set(calls)]], [[path(1), path(2)], [1, 2]]);
	// The third needs the room of one: the first was used longest ago, and is not made again.
	await utimes(await small.ready(path(1)), new Date(1000), new Date(1000));
	await want(3);
	await next();
	await until(() => calls.includes(3), "the third copy");
	assert.deepEqual([await small.ready(path(1)), (await small.state()).files], [null, 2]);
	await want(1);
	assert.equal((await small.state()).left, 0);
	// One that can't be made is not tried again, until its original is another file.
	await want(4);
	await next("Its colors could look different in a copy.");
	await until(async () => (await small.state()).left === 0, "the fourth to be given up");
	await want(4);
	assert.equal((await small.state()).left, 0);
	await writeFile(path(4), "another film of four");
	await want(4);
	assert.equal((await small.state()).left, 1);
	await next();
	// Where FFmpeg fails the reason is told, and only the next start tries again.
	await writeFile(path(5), "film of five");
	await want(5);
	await next("FFmpeg can't make it: Invalid time base: -1");
	await until(async () => (await small.state()).why, "the reason");
	await want(5);
	assert.deepEqual([(await small.state()).left, (await small.state()).why], [0, "FFmpeg can't make it: Invalid time base: -1"]);
	assert.equal((await readdir(`${root}/small`)).filter((name) => name.endsWith(".no")).length, 1);
	await small.clear();
	assert.deepEqual([await small.state(), await readdir(`${root}/small`)], [{ on: true, chosen: true, files: 0, bytes: 0, left: 0 }, ["settings.json"]]);
});

test("a copy that two places of one file share takes its room once, and no other one goes for it", async (t) => {
	const root = await tempRoot(t);
	const { maker, next } = byHand();
	const small = new Small({ folder: `${root}/small`, most: 250, spare: 0, make: maker, card: async () => null, look: async () => ({ pix_fmt: "yuv420p" }) });
	t.after(() => small.close());
	small.set({ on: true });
	const path = (name) => `${root}/${name}.mp4`;
	const made = async (name, used) => {
		await writeFile(path(name), `film ${name}`);
		let isThere = false;
		await small.want(path(name), () => (isThere = true));
		await next();
		await until(() => isThere, `the copy of ${name}`);
		const at = await small.ready(path(name));
		if (used) await utimes(at, used, used);
	};
	await made("other", new Date(Date.now() - 50000));
	await made("film", new Date(Date.now() - 90000));
	// The film was copied from another disk (elsewhere.js).
	await writeFile(path("film here"), "film film");
	await small.moved(path("film"), path("film here"));
	const { files, bytes } = await small.state();
	assert.deepEqual([files, bytes], [2, 200]);
	// The third needs room: the film was used longest ago, and goes with both of its names.
	await made("third");
	assert.deepEqual([(await small.state()).bytes, !!(await small.ready(path("other"))), await small.ready(path("film")), await small.ready(path("film here"))], [200, true, null, null]);
	assert.equal((await readdir(small.folder)).filter((name) => name.endsWith(".mp4")).length, 2);
});

test("without FFmpeg it says so, and tries no other file", async (t) => {
	const root = await tempRoot(t);
	await writeFile(`${root}/1.mp4`, "film");
	const small = new Small({ folder: `${root}/small`, spare: 0, card: async () => null, make: (path, to, how) => copyOf(path, to, { ...how, ffmpeg: "no-such-program", ffprobe: "no-such-program" }) });
	t.after(() => small.close());
	small.set({ on: true });
	await small.want(`${root}/1.mp4`, () => assert.fail("there is no copy"));
	await until(async () => (await small.state()).why, "the reason");
	assert.deepEqual(await small.state(), { on: true, chosen: true, files: 0, bytes: 0, left: 0, why: "FFmpeg is not installed." });
	assert.deepEqual(await readdir(`${root}/small`), ["settings.json"]);
});

test("a page hears of the small copy of a large video, and reads it beside the original", { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	const { maker, next, waiting } = byHand();
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const outside = new Outside({ root });
	const large = { kind: "video", duration: 5, width: 3840, height: 2160, fps: 30 };
	const files = new Files({ root, outside, folders: [footage], probe: async (path) => (path.includes("large") ? large : { ...large, width: 1920, height: 1080 }) });
	const agents = new Agents({ rooms, outside, files, small: new Small({ folder: `${root}/.small`, spare: 0, make: maker, card: async () => null, look: async () => ({ pix_fmt: "yuv420p" }) }) });
	t.after(() => agents.close());
	await writeFile(`${footage}/large.mp4`, "the original");
	await writeFile(`${footage}/usual.mp4`, "another");
	await agents.tool("do", { ops: [{ do: "new", name: "Films" }, { do: "media.add", path: "large.mp4" }, { do: "media.add", path: "usual.mp4" }] });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const url = `${web.at}/media/films`;
	const list = async () => (await (await fetch(url)).json()).files.map(({ id, small }) => [id, small]);
	const post = async (body) => (await fetch(url, { method: "POST", body: JSON.stringify(body) })).json();
	// While it is off nothing begins, and asking for the copy itself starts nothing either.
	assert.deepEqual(await list(), [["large", undefined], ["usual", undefined]]);
	const here = { files: 1, seconds: 3, bytes: 2500000 };
	assert.deepEqual(await post({ do: "small" }), { ok: true, on: false, chosen: false, files: 0, bytes: 0, left: 0, here });
	assert.deepEqual(await post({ do: "small", on: true }), { ok: true, on: true, chosen: true, files: 0, bytes: 0, left: 0, here });
	const none = await fetch(`${url}/large?light=1`);
	assert.deepEqual([none.status, (await none.json()).kind, waiting.length], [404, "none", 0]);
	const told = [];
	const tell = rooms.tell.bind(rooms);
	rooms.tell = (project, head) => {
		told.push([project, head.e]);
		return tell(project, head);
	};
	await list();
	await next();
	await until(() => told.length === 1, "the page to hear of it");
	assert.deepEqual([told, await list()], [[["films", "files"]], [["large", true], ["usual", undefined]]]);
	const part = await fetch(`${url}/large?light=1`, { headers: { range: "bytes=0-4" } });
	assert.deepEqual([part.status, await part.text(), part.headers.get("content-type"), Boolean(part.headers.get("etag"))], [206, "small", "video/mp4", true]);
	// Each use is noted at the file: who reads it in parts goes on all the same.
	await new Promise((done) => setTimeout(done, 20));
	const more = await fetch(`${url}/large?light=1`, { headers: { range: "bytes=1-2", "if-match": part.headers.get("etag") } });
	assert.deepEqual([more.status, await more.text()], [206, "ma"]);
	assert.equal((await fetch(`${url}/large?light=1`, { headers: { "if-match": '"another"' } })).status, 412);
	assert.equal(await (await fetch(`${url}/large`)).text(), "the original");
	assert.equal((await fetch(`${url}/usual?light=1`)).status, 404);
	assert.equal((await post({ do: "small", pause: -1 })).ok, false);
	assert.deepEqual(await post({ do: "small", on: false, clear: true }), { ok: true, on: false, chosen: true, files: 0, bytes: 0, left: 0, here });
	assert.deepEqual([told.length, await list()], [2, [["large", undefined], ["usual", undefined]]]);
	assert.ok(isLarge({ kind: "video", width: 2160, height: 3840 }) && !isLarge({ kind: "video", width: 3840, height: 2160, light: { height: 360 } }));
});
