// The encoder of the graphics card for a page (encode/encode.js), with a stand-in for an FFmpeg that has one:
// the pictures come back in order and in the right colours, and whatever goes wrong is said and leaves no program behind.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { standIn } from "../../check/encode/card.mjs";
import { cutter, Encodes, encodesHandler } from "../encode/encode.js";
import { unmask } from "../encode/socket.js";
import { foreign, notLocal } from "../http.js";
import { cardHere } from "../small.js";
import { FFMPEG } from "./numbered.mjs";
import { soon, tempRoot, until } from "./setup.mjs";

const windows = process.platform === "win32";
/** Where the stand-in has to be a program of its own: on Windows it would be a script of a shell. */
const ELSEWHERE = { ...FFMPEG, skip: FFMPEG.skip || (windows && "the stand-in is a script of a shell") };
const STAND_IN = fileURLToPath(new URL("../../check/encode/card.mjs", import.meta.url));
const [W, H] = [320, 180];
const SIZE = (W * H * 3) / 2;
/** A picture whose brightness says its number, half red below. */
function picture(number) {
	const out = Buffer.alloc(SIZE, 128);
	out.fill(40 + (number % 60) * 3, 0, W * H);
	for (let at = W * H + (W * H) / 4; at < SIZE; at += 2) out.set([102, 240], at);
	return out;
}

async function site(t, env = {}, options = {}) {
	const root = await tempRoot();
	const says = `${root}/says.txt`;
	const settings = { ...env, CARD_SAYS: says };
	const ffmpeg = windows ? "" : standIn(root, settings);
	const way = windows ? { card: async () => "h264_nvenc", run: (_, words, how) => spawn(process.execPath, [STAND_IN, ...words], { ...how, env: { ...process.env, ...settings } }) } : { card: (how) => cardHere({ ...how, ffmpeg }), ffmpeg: () => ffmpeg };
	const encodes = new Encodes({ ...way, ...options });
	const upgrade = encodesHandler(encodes, { may: (request) => !notLocal(request) && !foreign(request) });
	const server = createServer((_, response) => response.writeHead(404).end());
	server.on("upgrade", (request, socket) => upgrade(request, socket) || socket.destroy());
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(async () => {
		await encodes.close();
		server.closeAllConnections();
		server.close();
	});
	const at = `ws://127.0.0.1:${server.address().port}/encode`;
	/** What was started and still runs, by the folder in its words. */
	const runs = () => (windows ? [] : execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((line) => /pipe:0/.test(line) && line.includes(`${W}x${H}`)));
	return { root, encodes, at, runs, asked: () => (existsSync(says) ? readFileSync(says, "utf8").trim().split("\n") : []) };
}

/** A page: answers `{ said, pictures, socket, over }`. */
function page(at, { width = W, height = H, fps = 30, bitrate = 1000000, ...more } = {}) {
	const socket = new WebSocket(`${at}?${new URLSearchParams({ width, height, fps, bitrate, ...more })}`);
	socket.binaryType = "arraybuffer";
	const out = { socket, said: [], pictures: [] };
	out.over = new Promise((done) => (socket.onclose = done));
	out.hello = new Promise((done) => {
		socket.onmessage = ({ data }) => {
			if (typeof data === "string") out.said.push(JSON.parse(data));
			else out.pictures.push({ isKey: new Uint8Array(data)[0] === 1, bytes: Buffer.from(data, 1) });
			done(out.said[0]);
		};
		socket.onerror = () => done(null);
	});
	return out;
}
async function sends(one, count, from = 0) {
	for (let i = from; i < from + count; i++) {
		// As a page does: three are on their way at most.
		while (one.socket.readyState === 1 && i - from >= (one.said.findLast(({ took }) => took)?.took ?? 0) + 3) await new Promise((done) => setTimeout(done, 1));
		if (one.socket.readyState !== 1) return;
		one.socket.send(picture(i));
	}
}

test("a mask comes off wherever a piece begins and however long it is", () => {
	const mask = Uint8Array.of(7, 99, 180, 255);
	const few = [0, 1, 2, 3].flatMap((offset) => [0, 1, 2, 3, 4, 5, 6, 7].map((length) => [offset, offset + length, length]));
	for (const [offset, at, length] of [[0, 0, 64], [1, 0, 17], [5, 2, 30], ...few]) {
		const part = Buffer.from(new ArrayBuffer(96), offset, length);
		for (let i = 0; i < length; i++) part[i] = (i * 5) ^ mask[(at + i) & 3];
		unmask(part, mask, at);
		assert.deepEqual([...part], Array.from({ length }, (_, i) => (i * 5) & 255), `${offset} ${at} ${length}`);
	}
});

test("a stream is cut into the same pictures, whatever pieces it comes in", () => {
	const mark = [0, 0, 0, 1, 9, 240];
	const pictures = [[0, 0, 0, 1, 103, 1, 2, 0, 0, 0, 1, 104, 5, 0, 0, 1, 101, 9, 0, 0, 3, 1], [0, 0, 0, 1, 65, 8, 8], [0, 0, 1, 65, 7]];
	const stream = Buffer.from(pictures.flatMap((one) => [...mark, ...one]));
	for (let size = 1; size <= stream.length; size++) {
		const out = [];
		const cut = cutter((bytes, isKey) => out.push([[...bytes], isKey]));
		for (let at = 0; at < stream.length; at += size) cut(stream.subarray(at, at + size));
		cut(null);
		assert.deepEqual(out, pictures.map((one, i) => [one, i === 0]), `pieces of ${size}`);
	}
});

test("every picture comes back in its order and colours, and can be read alone every two seconds", FFMPEG, async (t) => {
	const { at, root, encodes, asked, runs } = await site(t);
	const one = page(at);
	assert.deepEqual(await one.hello, { by: "h264_nvenc" });
	await sends(one, 130);
	one.socket.send("end");
	await soon(one.over, "the end");
	assert.deepEqual(one.said.at(-1), { end: 130 });
	assert.equal(one.said.filter(({ took }) => took).at(-1).took, 130);
	assert.deepEqual(one.pictures.flatMap(({ isKey }, i) => (isKey ? [i] : [])), [0, 60, 120]);
	writeFileSync(`${root}/film.h264`, Buffer.concat(one.pictures.map(({ bytes }) => bytes)));
	const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", `${root}/film.h264`]));
	const { color_range, color_space, color_primaries, color_transfer, has_b_frames } = streams[0];
	assert.deepEqual([color_range, color_space, color_primaries, color_transfer, has_b_frames], ["tv", "bt709", "bt709", "iec61966-2-1", 0]);
	const raw = execFileSync("ffmpeg", ["-v", "error", "-i", `${root}/film.h264`, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "nv12", "-"], { maxBuffer: 1 << 28 });
	assert.equal(raw.length, 130 * SIZE);
	for (const i of [0, 1, 59, 60, 129]) for (const place of [0, W * H, SIZE - 2, SIZE - 1]) assert.ok(Math.abs(raw[i * SIZE + place] - picture(i)[place]) <= 3, `picture ${i}, byte ${place}`);
	assert.equal(encodes.count, 0);
	assert.deepEqual(runs(), []);
	// The card is tried once, not for each film.
	const two = page(at);
	await two.hello;
	if (!windows) assert.equal(asked().filter((line) => line.includes("lavfi")).length, 1);
	two.socket.close();
	await until(() => !encodes.count && !runs().length, "the second one to end");
});

test("a page that goes in the middle takes its FFmpeg along", FFMPEG, async (t) => {
	const { at, encodes, runs } = await site(t);
	const one = page(at);
	await one.hello;
	await sends(one, 20);
	// Half a picture is on its way.
	one.socket.send(picture(0).subarray(0, 1000));
	assert.equal(encodes.count, 1);
	assert.ok(windows || runs().length > 0);
	one.socket.close();
	await until(() => !encodes.count && !runs().length, "no program to be left");
});

test("the end of the server ends every FFmpeg", FFMPEG, async (t) => {
	const { at, encodes, runs } = await site(t);
	const all = [page(at), page(at)];
	for (const one of all) await one.hello;
	await sends(all[0], 5);
	// No third one: a card takes only some at once.
	assert.match((await page(at).hello).why, /Others/);
	await encodes.close();
	await until(() => !encodes.count && !runs().length, "no program to be left");
});

for (const [fails, count, why] of [
	["start", 90, /ended after 0 of .*out of memory/],
	["middle", 90, /ended after \d+ of .*device lost/],
	["short", 90, /ended after \d+ of/],
	["broken", 90, /ended after 0 of/],
])
	test(`an encoder that fails is told (${fails}), and nothing of it is left`, FFMPEG, async (t) => {
		const { at, encodes, runs } = await site(t, { CARD_FAILS: fails });
		const one = page(at);
		assert.deepEqual(await one.hello, { by: "h264_nvenc" });
		await sends(one, count);
		if (one.socket.readyState === 1) one.socket.send("end");
		await soon(one.over, "the end");
		assert.match(one.said.at(-1).why, why);
		assert.ok(!one.said.some(({ end }) => end !== undefined));
		await until(() => !encodes.count && !runs().length, "no program to be left");
		// One that gave nothing is not asked again soon.
		const next = await page(at).hello;
		if (/after 0/.test(one.said.at(-1).why)) assert.match(next.why, /No encoder/);
		else assert.equal(next.by, "h264_nvenc");
	});

test("a page that goes while its encoder hangs is noticed, and one that sends without end is stopped", FFMPEG, async (t) => {
	const { at, encodes, runs } = await site(t, { CARD_FAILS: "hangs", CARD_AFTER: "3" });
	const one = page(at);
	await one.hello;
	void sends(one, 200);
	await new Promise((done) => setTimeout(done, 300));
	assert.ok(one.said.at(-1).took < 20, `it took ${one.said.at(-1).took}`);
	one.socket.close();
	await until(() => !encodes.count && !runs().length, "no program to be left");
	const two = page(at);
	await two.hello;
	for (let i = 0; i < 60; i++) two.socket.send(picture(i));
	await soon(two.over, "the end");
	assert.match(two.said.at(-1).why, /stopped/);
	await until(() => !encodes.count && !runs().length, "no program to be left");
});

test("an encoder that hangs is ended by the server, also when the page does not notice", FFMPEG, async (t) => {
	const { at, encodes, runs } = await site(t, { CARD_FAILS: "hangs", CARD_AFTER: "3" }, { quiet: 1500 });
	const one = page(at);
	await one.hello;
	// A page that draws for long is no reason.
	await sends(one, 2);
	await new Promise((done) => setTimeout(done, 2500));
	assert.equal(one.socket.readyState, 1);
	void sends(one, 200);
	await soon(one.over, "the end");
	assert.match(one.said.at(-1).why, /answers no more/);
	await until(() => !encodes.count && !runs().length, "no program to be left");
});

test("the end of the server does not wait for an FFmpeg that its driver holds", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const stream = () => Object.assign(new EventEmitter(), { setEncoding: () => stream() });
	const held = Object.assign(new EventEmitter(), { pid: 1, stdin: stream(), stdout: stream(), stderr: stream(), kill: () => true });
	const encodes = new Encodes({ card: async () => "h264_nvenc", run: () => held });
	encodes.begin("h264_nvenc", { width: W, height: H, fps: 30, bitrate: 1000000 }, { coded() {}, took() {}, over() {} });
	let isOver = false;
	const closing = encodes.close().then(() => (isOver = true));
	await new Promise((done) => setImmediate(done));
	assert.equal(isOver, false);
	t.mock.timers.tick(5000);
	await closing;
});

test("no card, no FFmpeg, and pictures no card takes are refused at once", ELSEWHERE, async (t) => {
	const none = await site(t, { CARD_FAILS: "none" });
	// What FFmpeg says of each: an old driver is known by it.
	assert.match((await page(none.at).hello).why, /No encoder.*h264_nvenc: Cannot load nvcuda\.dll; h264_qsv: /);
	const asked = none.asked().length;
	assert.match((await page(none.at).hello).why, /No encoder/);
	assert.equal(none.asked().length, asked, "it is not looked for again");
	const gone = await site(t, {}, { card: () => cardHere({ ffmpeg: "/there/is/none" }) });
	assert.match((await page(gone.at).hello).why, /No encoder/);
	const lost = await site(t, {}, { card: async () => "h264_nvenc", ffmpeg: () => "/there/is/none" });
	const one = page(lost.at);
	await soon(one.over, "the end");
	assert.match(one.said.at(-1).why, /did not start \(ENOENT\)/);
	const { at } = await site(t);
	for (const how of [{ width: 321 }, { width: 100 }, { height: 4320 }, { fps: 0 }, { bitrate: "x" }, { width: "320;rm" }]) assert.ok((await page(at, how).hello).why, JSON.stringify(how));
});

test("an address that is none ends nothing but its own connection", async (t) => {
	const { at } = await site(t);
	const { port } = new URL(at);
	for (const path of ["//", "///encode", "http://[", "/%"]) {
		const socket = connect(Number(port), "127.0.0.1");
		socket.on("error", () => {});
		socket.write(`GET ${path} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\norigin: https://elsewhere.example\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n`);
		await soon(new Promise((done) => socket.resume().once("close", done)), `the end of ${path}`);
	}
	assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 404);
});

test("only pages of this server may ask", FFMPEG, async (t) => {
	const { at, encodes } = await site(t);
	const socket = new WebSocket(`${at}?width=320&height=180&fps=30&bitrate=1000000`, { headers: { origin: "https://elsewhere.example" } });
	const code = await new Promise((done) => {
		socket.onopen = () => done("open");
		socket.onerror = () => done("refused");
	});
	assert.equal(code, "refused");
	assert.equal(encodes.count, 0);
});
