// Files from links (links.js, live.js, public.js), with a program in yt-dlp's place: no site is asked.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/links.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { busiest, chatOf } from "../chat.js";
import { ffmpegStill, Files } from "../files.js";
import { serve } from "../http.js";
import { setupHandler } from "../setup-http.js";
import { gapsIn, LinkWords } from "../link-words.js";
import { Links, wordsOf } from "../links.js";
import { readList, wantedOf } from "../live.js";
import { mediaHandler } from "../media-http.js";
import { Outside } from "../outside.js";
import { readWave } from "../speak.js";
import { fetchPublic, Gate, isPublic, linkOf } from "../public.js";
import { FFMPEG, make, numberOf } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot, until } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const COMMAND = [process.execPath, fileURLToPath(new URL("./fake-ytdlp.mjs", import.meta.url))];
const SITE = "https://videos.test";

async function start(t, { patience = 20000, lingers, speaker, ...more } = {}) {
	const root = await tempRoot(t);
	process.env.FAKE_CALLS = `${root}/calls.txt`;
	// A computer whose programs reach its own network without a proxy.
	process.env.no_proxy = "127.0.0.1,.test";
	process.env.FAKE_LIVE = `${root}/live.json`;
	process.env.FAKE_GO = `${root}/go`;
	const calls = () => (existsSync(process.env.FAKE_CALLS) ? readFileSync(process.env.FAKE_CALLS, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
	const links = new Links({ root, command: COMMAND, ...more });
	const outside = new Outside({ root });
	const probe = async (path) => ({ kind: path.endsWith(".m4a") ? "audio" : "video", duration: 20, width: 1920, height: 1080, fps: 30, audio: 1 });
	const files = new Files({ root, outside, probe });
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files, links, patience, lingers, ...(speaker && { speaker }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = (...ops) => agents.tool("do", { ops }).then((got) => got.text ?? got.why);
	const bin = () => outside.kept("film", "media")?.files ?? [];
	return { root, links, agents, rooms, ask, bin, calls };
}

test("only public addresses: numbers, names, redirects and what a program asks for", async (t) => {
	for (const good of ["8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"]) assert.equal(isPublic(good), true, good);
	for (const bad of ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255", "::1", "::", "fd00::1", "fe80::1%eth0", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:7f00:1::", "2001:db8::1", "ff02::1", "localhost"])
		assert.equal(isPublic(bad), false, bad);
	for (const bad of ["file:///etc/passwd", "ftp://a.test/x", "https://me:secret@a.test/", "http://127.0.0.1/", "http://[::1]:80/", "http://2130706433/", "http://0x7f.1/", "--exec", ""]) assert.throws(() => linkOf(bad), (error) => error.name === "Refusal", bad);
	assert.equal(linkOf(" https://a.test/v?x=1 ").href, "https://a.test/v?x=1");

	const site = http.createServer((request, response) => {
		if (request.url === "/away") response.writeHead(302, { location: "http://127.0.0.1:1/secret" }).end();
		else response.end("0123456789".repeat(request.url === "/large" ? 100000 : 1));
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const { port } = site.address();
	// Every name leads to this computer.
	const lookup = (host, options, done) => done(null, [{ address: "127.0.0.1", family: 4 }]);
	await assert.rejects(fetchPublic(`http://inside.test:${port}/`, { lookup }), /"inside\.test" is no public address/);

	/** What a program behind the gate gets: over http as it is asked, and over https through a tunnel. */
	const through = (proxy, path) =>
		new Promise((done) => {
			const asked = http.get({ host: "127.0.0.1", port: new URL(proxy).port, path, headers: { host: "a.test" } }, async (answer) => {
				let size = 0;
				try {
					for await (const part of answer) size += part.length;
				} catch {
					size = -1;
				}
				done([answer.statusCode, size]);
			});
			asked.on("error", () => done([0, 0]));
		});
	const tunnel = (proxy, path) =>
		new Promise((done) => {
			const asked = http.request({ host: "127.0.0.1", port: new URL(proxy).port, method: "CONNECT", path });
			asked.on("connect", (answer, socket) => {
				if (answer.statusCode !== 200) return done(answer.statusCode);
				let text = "";
				socket.on("data", (part) => (text += part)).on("close", () => done(text.split("\r\n\r\n")[1]));
				socket.write("GET / HTTP/1.1\r\nhost: a.test\r\nconnection: close\r\n\r\n");
			});
			asked.on("error", () => done(0));
			asked.end();
		});
	const shut = new Gate({ lookup });
	const open = new Gate({ lookup, allowed: () => true, most: 500000 });
	t.after(() => [shut, open].forEach((gate) => gate.close()));
	const [one, two] = [await shut.start(), await open.start()];
	assert.deepEqual(await through(one, `http://inside.test:${port}/`), [502, 0]);
	assert.equal(shut.why, 'it leads to "inside.test", which is no public address');
	assert.equal(await tunnel(one, `inside.test:${port}`), 502);
	assert.equal(await tunnel(one, `127.0.0.1:${port}`), 403);
	assert.deepEqual(await through(one, "/secret"), [403, 0]);
	assert.deepEqual(await through(two, `http://a.test:${port}/`), [200, 10]);
	assert.equal(await tunnel(two, `a.test:${port}`), "0123456789");
	// Too much data closes the gate.
	const [, size] = await through(two, `http://a.test:${port}/large`);
	assert.ok(size < 1000000);
	assert.equal(open.why, "it is larger than 0 MB");
});

test("captions become words with their times", () => {
	assert.deepEqual(wordsOf({ events: [{ tStartMs: 500, dDurationMs: 1000, segs: [{ utf8: "two words" }] }, { tStartMs: 0, dDurationMs: 9000, segs: [{ utf8: "Hm" }] }] }), [
		{ text: "Hm", start: 0, end: 0.5 },
		{ text: "two", start: 0.5, end: 0.9 },
		{ text: "words", start: 0.9, end: 1.5 },
	]);
	assert.deepEqual(wordsOf(null), []);
});

test("the list of a stream: its pieces, and which seconds it can give", () => {
	const text = `#EXTM3U\n#EXT-X-MAP:URI="head.mp4",BYTERANGE="10@0"\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:01:40.000Z\n#EXTINF:4.0,\na.m4s\n#EXTINF:4.0,\n#EXT-X-BYTERANGE:50@100\nb.m4s\n#EXT-X-BYTERANGE:20\n#EXTINF:2,\nb.m4s\n`;
	const list = readList(text, "https://a.test/live/x.m3u8");
	assert.deepEqual(list.pieces.map(({ url, start, from, to }) => [url, start, from, to]), [
		["https://a.test/live/a.m4s", 0, undefined, undefined],
		["https://a.test/live/b.m4s", 4, 100, 149],
		["https://a.test/live/b.m4s", 8, 150, 169],
	]);
	assert.deepEqual(list.pieces[0].head, { url: "https://a.test/live/head.mp4", from: 0, to: 9 });
	const began = Date.parse("2026-01-01T00:00:00Z") / 1000;
	assert.deepEqual(wantedOf(list, { last: 3 }, began), { from: 7, long: 3, start: 107, end: 110 });
	assert.deepEqual(wantedOf(list, { last: 60 }, null), { from: 0, long: 10 });
	assert.deepEqual(wantedOf(list, { start: 102, end: 105 }, began), { from: 2, long: 3, start: 102, end: 105 });
	assert.throws(() => wantedOf(list, { start: 90, end: 105 }, began), /can give 100 to 110 s now, not 90 to 105/);
	// Near enough: as much of it as is still there, and nothing when all of it is gone.
	assert.deepEqual(wantedOf(list, { start: 90, end: 105, near: true }, began), { from: 0, long: 5, start: 100, end: 105 });
	assert.deepEqual(wantedOf(list, { start: 90, end: 112, near: true }, began - 0.25), { from: 0, long: 10, start: 100.3, end: 110.3 });
	assert.throws(() => wantedOf(list, { start: 90, end: 95, near: true }, began), /can give 100 to 110 s now, not 90 to 95/);
	assert.throws(() => wantedOf(list, { start: 1, end: 2 }, null), /does not say when it began\. Send "last" for its last seconds, 10 at most/);
	assert.throws(() => readList('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:4,\na.ts', "https://a.test/"), /encrypted/);
	assert.throws(() => readList("<html>", "https://a.test/"), /does not answer with a list/);
	assert.deepEqual(readList("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5,RESOLUTION=1280x720\nhd.m3u8", "https://a.test/").lists, [{ url: "https://a.test/hd.m3u8", height: 720, rate: 5 }]);
});

test("a part of a video by what is said in it: found, fetched once, and placed", TIME, async (t) => {
	const { root, ask, bin, calls } = await start(t);
	await ask({ do: "new", name: "Film" });
	const url = `${SITE}/long?t=5`;
	assert.equal(await ask({ do: "media.link", url }), '1 media.link: ok duration=3725.5\n"Big: day?" by "Ann", 1:02:05 long. Fetch a part of it with "start" and "end", 30:00 at most.\nCaptions: en, auto id. media.said with this "url" shows what is said, "find" looks for words.\nIts chat was kept: media.chat shows where the most people wrote at once.');
	assert.equal(await ask({ do: "media.said", url, find: "GOAL" }), "1 media.said: ok lines=1\n1-3 The big goal");
	assert.equal(await ask({ do: "media.said", url, from: 5 }), "1 media.said: ok lines=1\n9-10 id-orig");
	assert.equal(await ask({ do: "media.said", url, from: 5, language: "en" }), "1 media.said: ok lines=1\n9-10 en");
	assert.equal(await ask({ do: "media.said", url, language: "fr" }), '1 media.said: There are no captions in "fr". There are: en, id.');
	assert.match(await ask({ do: "media.fetch", url }), /^1 media\.fetch: "Big: day\?" is 1:02:05 long, and 30:00 is the most at once\./);
	// The part, and what plays it, in one list.
	const made = await ask({ do: "media.fetch", url, end: "0:25" }, { do: "place", media: "big-day-5-25", duration: 10, id: "goal" });
	assert.equal(made, "1 media.fetch: ok media=big-day-5-25 name=Big_ day_ 5-25.mp4 kind=video duration=20 width=1920 height=1080 start=5 end=25\n2 place: ok clip=goal");
	const [file] = bin();
	assert.deepEqual([file.link, file.linkFrom, file.linkTo, file.copied], [`${SITE}/long`, 5, 25, true]);
	assert.equal(await readFile(file.path, "utf8"), "*5-25 of long");
	assert.deepEqual(await readdir(`${root}/film/media`), ["Big_ day_ 5-25.mp4"]);
	assert.deepEqual(await readdir(`${root}/.fetch`), []);
	// Only this computer's proxy is asked, nothing the link holds is an option, and the same part is there already.
	const count = calls().length;
	for (const args of calls()) {
		assert.match(args[args.indexOf("--proxy") + 1], /^http:\/\/127\.0\.0\.1:\d+$/);
		assert.deepEqual([args.at(-2), args.includes("--ignore-config"), args.includes("--no-playlist")], ["--", true, true]);
	}
	assert.match(await ask({ do: "media.fetch", url: `${SITE}/long`, start: 5, duration: 20 }), /ok media=big-day-5-25 /);
	assert.equal(calls().length, count);
	assert.equal(await ask({ do: "media.list" }), `1 media.list: ok files=1\nbig-day-5-25 video 20s 1920x1080 30fps "Big_ day_ 5-25.mp4" from ${SITE}/long 5-25`);
	// The sound alone, under a name and an id of one's own; and where a file is from can't be made up.
	assert.match(await ask({ do: "media.fetch", url, end: 25, audio: true, name: "Goal", id: "shout" }), /^1 media\.fetch: ok media=shout name=Goal\.m4a kind=audio duration=20/);
	assert.match(await ask({ do: "media.fetch", url: `${SITE}/clip` }), /^1 media\.fetch: ok media=clip name=Clip\.mp4 kind=video duration=20 width=1920 height=1080$/);
	assert.equal(await readFile(bin()[2].path, "utf8"), `${calls().at(-1)[0]} of clip`);
	assert.match(await ask({ do: "media.said", url: `${SITE}/clip` }), /This video has no captions\. Fetch the part/);
});

test("what nobody wrote down is heard: each second once, and a word that two pieces share once", async () => {
	assert.deepEqual(gapsIn([[20, 30], [5, 10]], 0, 40), [[0, 5], [10, 20], [30, 40]]);
	assert.deepEqual(gapsIn([[0, 30], [10, 39.5]], 5, 40), [], "less than a second");
	const asked = [];
	// A word every ten seconds, half a second long.
	const words = new LinkWords({
		info: async () => ({ duration: 1500 }),
		sound: async ({ start, end, live }) => {
			asked.push([start, end]);
			assert.equal(live, undefined);
			return { sound: [start, end], start, end: Math.min(end, 1500) };
		},
		hear: async ([start, end], { language }) => {
			assert.equal(language, "id");
			const all = Array.from({ length: 151 }, (_, i) => i * 10).filter((at) => at >= start && at < end);
			return { segments: [{ nobody: 0, sure: 0, words: all.map((at) => [`w${at}`, at - start, at - start + 0.5]) }] };
		},
	});
	const clean = async ({ segments, from, until }) => segments.flatMap((one) => one.words).filter(([, a, b]) => (a + b) / 2 >= from && (a + b) / 2 < until);
	const far = [];
	const heard = (part) => words.words(`${SITE}/clip`, { language: "id", ...part }, { clean, told: ({ part }) => far.push(part) });
	assert.deepEqual((await heard({ from: 100, to: 130 })).map(({ text, start, end }) => [text, start, end]), [["w100", 100, 100.5], ["w110", 110, 110.5], ["w120", 120, 120.5]]);
	assert.deepEqual(asked, [[98, 132]]);
	assert.deepEqual(far, [0.5]);
	// Two at the same time, one of them wider: what was heard is not heard again.
	const [all, some] = await Promise.all([heard({}), heard({ from: 100, to: 200 })]);
	assert.equal(all.length, 150);
	assert.equal(new Set(all.map((one) => one.text)).size, 150);
	assert.equal(some.length, 10);
	assert.ok(asked.every(([a, b]) => b - a <= 604), "no piece is longer than the service takes");
	assert.deepEqual([asked[1], asked.length], [[0, 102], 5], "the part before it, and the rest in three");
	for (const part of [{ from: 20, to: 10 }, { from: 1600 }]) await assert.rejects(heard(part), /nothing between these seconds/);
	const long = new LinkWords({ info: async () => ({ duration: 9000 }) });
	await assert.rejects(long.words("x", {}, { clean }), /An hour is the most/);
	const unknown = new LinkWords({ info: async () => ({ live: true, long: 60 }) });
	await assert.rejects(unknown.words("x", {}, { clean }), /does not say when it began/);
});

test("a long one goes on while the agent does something else, and a page sees how far it is", TIME, async (t) => {
	const { agents, rooms, ask, bin, calls, root } = await start(t, { patience: 700 });
	await ask({ do: "new", name: "Film" });
	const url = `${SITE}/slow`;
	const first = await agents.tool("do", { ops: [{ do: "media.fetch", url }, { do: "place", media: "slow", duration: 5 }] });
	assert.equal(first.ok, false);
	assert.match(first.text, /^1 media\.fetch: It is still being fetched.*\. Send this again, with what comes after it, to go on: nothing is fetched twice\.\nStopped at 1 of 2\. 1 after it was not run\.$/);
	assert.match(await ask({ do: "place", text: "Meanwhile", duration: 1 }), /^1 place: ok/);
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const post = async (body) => {
		const got = await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify(body) });
		return [got.status, await got.json()];
	};
	const [status, far] = await post({ do: "fetch", url });
	assert.equal(status, 202);
	assert.ok(far.fetching.part > 0 && far.fetching.part < 1 && far.fetching.left > 0 && far.fetching.bytes >= 1048576, JSON.stringify(far));
	// It comes into the bin also when nobody asks again, and then nothing is fetched for the same call.
	await until(() => bin().length === 1, "the file");
	const count = calls().length;
	assert.match(await ask({ do: "media.fetch", url }, { do: "place", media: "slow", duration: 5 }), /^1 media\.fetch: ok media=slow .*\n2 place: ok/);
	assert.equal(calls().length, count);
	// Stopped: nothing is left of it.
	assert.equal((await post({ do: "fetch", url, start: 1, end: 9 }))[0], 202);
	assert.match(await ask({ do: "media.fetch", url, start: 1, end: 9, stop: true }), /It is not fetched any further/);
	await until(async () => !(await readdir(`${root}/.fetch`)).length, "the folder to go");
	assert.match(await ask({ do: "media.fetch", url, start: 1, end: 9, stop: true }), /This is not being fetched|It is not fetched any further/);
	assert.equal(bin().length, 1);
});

test("a whole video comes small at once, and the full one takes its place without cutting off who reads", TIME, async (t) => {
	const { root, agents, rooms, ask, bin, calls } = await start(t, { patience: 4000, lingers: 700 });
	await ask({ do: "new", name: "Film" });
	const url = `${SITE}/big`;
	assert.match(await ask({ do: "media.fetch", url, start: 1, end: 9, light: true }), /"light" is for a whole video/);
	const first = await ask({ do: "media.fetch", url, light: true }, { do: "place", media: "trip", duration: 10, id: "trip" });
	assert.equal(first, "1 media.fetch: ok media=trip name=Trip.mp4 kind=video duration=20 width=1920 height=1080 light=true\n2 place: ok clip=trip");
	assert.deepEqual(await readdir(`${root}/film/media`), ["Trip light.mp4"]);
	assert.deepEqual([bin()[0].fps, bin()[0].light], [60, { height: 1080 }]);
	assert.match(await ask({ do: "media.list" }), /^1 media\.list: ok files=1\ntrip video 20s 1920x1080 60fps "Trip\.mp4" from \S+ LIGHT COPY, the full one is on its way$/);
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const read = async (tag) => {
		const got = await fetch(`${web.at}/media/film/trip`, { headers: tag ? { "if-match": tag } : {} });
		return { status: got.status, text: await got.text(), tag: got.headers.get("etag") };
	};
	const small = await read();
	assert.equal(small.text, "res:360");
	assert.equal((await (await fetch(`${web.at}/media/film`)).json()).files[0].light.height, 1080);
	// Asked for without "light", the full one is waited for.
	assert.match(await ask({ do: "media.fetch", url }), /It is still being fetched/);
	await writeFile(`${root}/go`, "");
	assert.equal(await ask({ do: "media.fetch", url }), "1 media.fetch: ok media=trip name=Trip.mp4 kind=video duration=20 width=1920 height=1080");
	assert.deepEqual([bin().length, bin()[0].light, bin()[0].fps, bin()[0].path.endsWith("/Trip.mp4")], [1, undefined, 30, true]);
	const count = calls().length;
	// Who began with the small one goes on with it as long as it reads; who begins now gets the full one.
	for (let i = 0; i < 6; i++) {
		assert.deepEqual(await read(small.tag), small);
		await new Promise((done) => setTimeout(done, 200));
	}
	const full = await read();
	assert.deepEqual([full.status, full.text, full.tag !== small.tag], [200, "res:1080", true]);
	await until(async () => (await readdir(`${root}/film/media`)).join() === "Trip.mp4", "the small one to go");
	assert.equal((await read(small.tag)).status, 412);
	assert.match(await ask({ do: "media.fetch", url, light: true }), /ok media=trip .* height=1080$/);
	assert.equal(calls().length, count);
	assert.match(await ask({ do: "media.full", media: "trip", path: "C:/other.mp4" }), /Only the server does that/);
});

test("the full version is stopped and asked for again", TIME, async (t) => {
	const { root, ask, bin } = await start(t);
	await ask({ do: "new", name: "Film" });
	const url = `${SITE}/big`;
	await ask({ do: "media.fetch", url, light: true });
	assert.match(await ask({ do: "media.fetch", url, stop: true }), /ok media=trip .* light=true$/);
	assert.deepEqual(bin()[0].light, { height: 1080, stopped: true });
	assert.match(await ask({ do: "media.list" }), / LIGHT COPY$/);
	await until(async () => !(await readdir(`${root}/.fetch`)).length, "the folder to go");
	await writeFile(`${root}/go`, "");
	assert.match(await ask({ do: "media.fetch", url }), /ok media=trip .* height=1080$/);
	assert.equal(bin()[0].light, undefined);
});

test("a page follows the full version, stops it and begins it again; one of another length does not take its place", TIME, async (t) => {
	const { root, agents, rooms, ask, bin, calls } = await start(t);
	await ask({ do: "new", name: "Film" });
	await ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const once = async (more = {}) => {
		const answer = await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify({ do: "full", ...more }) });
		return [answer.status, await answer.json()];
	};
	const says = (full) => [200, { ok: true, full }];
	/** As a page does: again and again while it is on its way. */
	const full = async () => {
		for (;;) {
			const got = await once();
			if (got[0] !== 202) return got;
		}
	};
	assert.deepEqual(await once(), [202, { ok: true, fetching: { full: { trip: { is: "coming" } } } }]);
	const waits = full();
	assert.deepEqual(await once({ media: "trip", stop: true }), [200, { ok: true, media: "trip" }]);
	assert.deepEqual(await waits, says({ trip: { is: "stopped" } }), "who waited hears of it");
	assert.deepEqual(bin()[0].light, { height: 1080, stopped: true });
	// Begun again, and the site has another video there by now.
	const facts = agents.files.facts.bind(agents.files);
	agents.files.facts = async (path) => ({ ...(await facts(path)), duration: 50 });
	await writeFile(`${root}/go`, "");
	assert.deepEqual(await once({ media: "trip" }), [200, { ok: true, media: "trip" }]);
	const why = "The full version is 50 s long and the small copy 20 s: the clips would not fit. The small copy stays.";
	assert.deepEqual(await full(), says({ trip: { is: "failed", why } }));
	assert.deepEqual([bin()[0].light, bin()[0].duration], [{ height: 1080, stopped: true, why }, 20]);
	assert.deepEqual(await readdir(`${root}/film/media`), ["Trip light.mp4"]);
	assert.match(await ask({ do: "media.list" }), / LIGHT COPY \(The full version is 50 s long .* stays\.\)$/);
	// It would be the same again: neither who follows nor who opens the project begins with it.
	const count = calls().length;
	await agents.tool("read", { project: "film" });
	assert.deepEqual(await full(), says({ trip: { is: "failed", why } }));
	assert.equal(calls().length, count);
	agents.files.facts = facts;
	// What was told of the last try is not told of this one.
	assert.deepEqual(await once({ media: "trip" }), [200, { ok: true, media: "trip" }]);
	assert.deepEqual(await full(), says({}));
	assert.equal(bin()[0].light, undefined);
	assert.deepEqual(await once({ media: "trip" }), [200, { ok: true, media: "trip" }], "it is there already");
	assert.match((await once({ media: "other" }))[1].why, /There is no file "other"/);
	// Taken out and brought in again, it comes again: what was known of the one before is forgotten.
	await ask({ do: "media.remove", media: "trip" });
	await ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	assert.deepEqual(await full(), says({}));
	assert.equal(bin()[0].light, undefined);
	// An agent has media.fetch for that.
	assert.match(await ask({ do: "media.full", media: "trip" }), /Only the server does that/);
});

test("of several full versions one is stopped, and who only follows does not begin it again", TIME, async (t) => {
	const { root, agents, ask, bin, calls } = await start(t);
	await ask({ do: "new", name: "Film" });
	await ask({ do: "media.fetch", url: `${SITE}/big`, light: true, id: "one" });
	await ask({ do: "media.fetch", url: `${SITE}/big?v=2`, light: true, id: "two" });
	const follows = async () => {
		const got = await agents.fullFor("film", {});
		return Object.fromEntries(Object.entries((got.fetching ?? got.got).full).map(([id, { is }]) => [id, is]));
	};
	assert.deepEqual(await follows(), { one: "coming", two: "coming" });
	// Two pages look on, one of them in the middle of its ask, while the second one still waits for its turn.
	const late = [follows(), follows()];
	assert.equal((await agents.fullFor("film", { media: "two", stop: true })).ok, true);
	for (const answer of [...(await Promise.all(late)), await follows(), await follows()]) assert.deepEqual(answer, { one: "coming", two: "stopped" });
	// The same link again, as a small copy, is no wish for the full one either.
	assert.match(await ask({ do: "media.fetch", url: `${SITE}/big?v=2`, light: true }), /ok media=two .* light=true$/);
	assert.deepEqual(await follows(), { one: "coming", two: "stopped" });
	assert.deepEqual(bin().map(({ light }) => light), [{ height: 1080 }, { height: 1080, stopped: true }]);
	const asked = calls().length;
	// A press begins it, and everybody hears of it before its turn has come.
	assert.equal((await agents.fullFor("film", { media: "two" })).ok, true);
	assert.deepEqual(bin()[1].light, { height: 1080 });
	assert.deepEqual(await follows(), { one: "coming", two: "coming" });
	assert.equal(calls().length, asked, "one after the other");
	await writeFile(`${root}/go`, "");
	await until(() => bin().every(({ light }) => !light), "both full versions");
	assert.deepEqual(await follows(), {});
});

test("the full version goes on after the server was started again", TIME, async (t) => {
	const { root, agents, rooms, ask, bin } = await start(t);
	await ask({ do: "new", name: "Film" });
	await ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	await agents.close();
	await rooms.close();
	assert.equal(bin()[0].light.height, 1080);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, probe: async () => ({ kind: "video", duration: 20, width: 1920, height: 1080, fps: 30, audio: 1 }) });
	const after = makeRooms(root);
	const next = new Agents({ rooms: after, makeHost, idleAfter: 0, outside, files, links: new Links({ root, command: COMMAND }) });
	t.after(async () => {
		await next.close();
		await after.close();
	});
	await writeFile(`${root}/go`, "");
	// Whoever opens the project first is enough.
	assert.equal((await next.tool("read", { project: "film" })).ok, true);
	await until(() => !outside.kept("film", "media").files[0].light, "the full version");
});

test("closing ends what is fetched, waits for what is just put into the project, and nothing is written after it", TIME, async (t) => {
	const everything = async (root) => (await readdir(root, { recursive: true })).filter((name) => !/calls\.txt$/.test(name)).sort();
	const rest = () => new Promise((done) => setTimeout(done, 150));
	// Still on its way: it is stopped, its folder is gone, and the light copy waits for the next start.
	const one = await start(t);
	await one.ask({ do: "new", name: "Film" });
	await one.ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	await one.agents.close();
	await one.rooms.close();
	assert.deepEqual([await readdir(`${one.root}/.fetch`), one.bin()[0].light], [[], { height: 1080 }]);
	let left = await everything(one.root);
	await writeFile(`${one.root}/go`, "");
	await rest();
	assert.deepEqual(await everything(one.root), [...left, "go"].sort());
	assert.match(await one.ask({ do: "media.fetch", url: `${SITE}/big` }), /The editor is closing/);
	assert.match((await one.agents.tool("read", { project: "film" })).why, /The editor is closing/);
	// It has come and gets its place in the project at this moment: that is done to its end.
	const two = await start(t);
	await two.ask({ do: "new", name: "Film" });
	const settle = two.agents.files.settle.bind(two.agents.files);
	let begun = false;
	two.agents.files.settle = async (...asked) => {
		if (two.bin().length) {
			begun = true;
			await rest();
		}
		return settle(...asked);
	};
	await two.ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	await writeFile(`${two.root}/go`, "");
	await until(() => begun, "the full version to come");
	await two.agents.close();
	await two.rooms.close();
	assert.equal(two.bin()[0].light, undefined);
	assert.deepEqual(await readdir(`${two.root}/film/media`), ["Trip.mp4"]);
	left = await everything(two.root);
	await rest();
	assert.deepEqual(await everything(two.root), left);
	// Deleting a project waits in the same way, and its folder stays away.
	const three = await start(t);
	await three.ask({ do: "new", name: "Film" });
	await three.ask({ do: "media.fetch", url: `${SITE}/big`, light: true });
	await three.agents.remove("film");
	await writeFile(`${three.root}/go`, "");
	await rest();
	assert.ok(!existsSync(`${three.root}/film`));
	assert.deepEqual(await readdir(`${three.root}/.fetch`), []);
});

test("videos by words: what they are and where, and nothing is fetched", TIME, async (t) => {
	const { agents, rooms, ask, bin, calls } = await start(t);
	await ask({ do: "new", name: "Film" });
	assert.equal(await ask({ do: "media.search", query: " rain " }), `1 media.search: ok found=2 runningLeftOut=1\n"Rain song" by "Ann", 0:02, 1200 views ${SITE}/song\n"Rain, ten hours" by "Ann", 10:00:00, a stream that is over ${SITE}/album`);
	await ask({ do: "media.search", query: "rain", limit: 25 });
	assert.deepEqual(calls().map((args) => args.at(-1)), ["ytsearch10:rain", "ytsearch25:rain"]);
	assert.match(await ask({ do: "media.search", query: "rain", limit: 200 }), /"limit" is how many videos to show, from 1 to 30/);
	assert.match(await ask({ do: "media.search" }), /"query" is missing/);
	// What a site has can't be made up.
	assert.match(await ask({ do: "media.search", query: "rain", found: { results: [{ ref: "https://bad.test/", name: "Mine" }] } }), /Rain song/);
	assert.equal(calls().length, 2);
	assert.equal(bin().length, 0);
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const got = await (await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify({ do: "search", query: "rain", person: true }) })).json();
	const said = await (await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify({ do: "said", url: `${SITE}/long`, person: true }) })).json();
	assert.deepEqual(said, { ok: true, lines: 2, said: [[1, 3, "The big goal"], [9, 10, "id-orig"]] }, "all that is said, for a page to pick from");
	assert.deepEqual(got.finding.results[0], { url: `${SITE}/song`, name: "Rain song", seconds: 2, by: "Ann", views: 1200, preview: "https://videos.test/small.jpg" });
});

test("where the most people wrote at once, without a name of anybody", TIME, async (t) => {
	const line = (seconds, who, text) => JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: String(seconds * 1000), actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { message: { runs: [{ text }] }, authorName: { simpleText: "Somebody" }, authorExternalChannelId: who } } } }] } });
	const flood = (at, many, text) => Array.from({ length: many }, (_, i) => line(at + i / many, `w${i}`, text(i)));
	const chat = await chatOf([
		// One who writes a lot is one, and a prize is no moment.
		...Array.from({ length: 30 }, (_, i) => line(10 + i / 10, "same", `again ${i}`)),
		...flood(200, 20, () => "!join"),
		...flood(300, 5, (i) => (i < 2 ? "@some.body LOL" : `text ${i} ${"long ".repeat(20)}`)),
		...flood(330, 4, () => "too near"),
		...flood(500, 8, (i) => (i % 2 ? "Wow" : "wow")),
	]);
	assert.deepEqual(busiest(chat), [
		{ from: 500, to: 501, people: 8, said: ["wow"] },
		{ from: 300, to: 301, people: 5, said: ["LOL", ...[2, 3].map((i) => `${`text ${i} ${"long ".repeat(20)}`.slice(0, 60)}…`)] },
	]);
	assert.deepEqual(busiest([]), []);
	assert.equal(busiest(Array.from({ length: 60 }, (_, i) => [Math.floor(i / 3) * 100, i, "ok"])).length, 12, "no more than this");

	const { agents, rooms, ask, bin, calls } = await start(t);
	await ask({ do: "new", name: "Film" });
	const told = await ask({ do: "media.chat", url: `${SITE}/long?t=5` });
	assert.equal(told, '1 media.chat: ok moments=1\n61-64 3 people: "Wow", "what a goal"\nPeople write after they saw it: fetch from 25 s before.');
	const count = calls().length;
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const got = await (await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify({ do: "chat", url: `${SITE}/long`, person: true, busy: [{ from: 1 }] }) })).json();
	assert.deepEqual(got, { ok: true, moments: 1, busy: [{ from: 61, to: 64, people: 3, said: ["Wow", "what a goal"] }] });
	assert.equal(calls().length, count, "it is not asked for twice");
	assert.match(await ask({ do: "media.chat", url: `${SITE}/clip` }), /This video has no chat to read/);
	assert.match(await ask({ do: "media.chat" }), /"url" is missing/);
	assert.equal(bin().length, 0);
});

test("how much was written in the chat of a stream comes with a message that wants it, by the seconds of the file", TIME, async (t) => {
	const { root, agents, ask, bin, calls } = await start(t);
	agents.wants.add("moments", "find: chat");
	await ask({ do: "new", name: "Film" });
	await ask({ do: "media.fetch", url: `${SITE}/long`, start: 60, end: 80 });
	await ask({ do: "media.fetch", url: `${SITE}/long`, start: 390, end: 410 });
	await ask({ do: "media.fetch", url: `${SITE}/clip` });
	const ids = bin().map((file) => file.id);
	assert.equal(ids.length, 3);
	const before = calls().length;
	for (const media of [...ids, ids[0]]) await ask({ do: "moments.find", media });
	const kept = (id) => JSON.parse(readFileSync(`${root}/film/chat/${id}.json`, "utf8"));
	assert.deepEqual(kept(ids[0]), { step: 5, counts: [4, 0, 1, 0], people: [3, 0, 1, 0], said: [[0, "wow", 3]] });
	assert.deepEqual(kept(ids[1]).counts, [0, 0, 1, 0]);
	assert.deepEqual(kept(ids[2]), {}, "this one has no chat, and is not asked for again");
	const asked = calls().slice(before);
	assert.equal(asked.filter((args) => args.includes("live_chat")).length, 1, "two parts of one stream share it");
	assert.ok(!readFileSync(`${root}/film/chat/${ids[0]}.json`, "utf8").includes("!"));
	const { fields } = await agents.givenTo("film", "moments.find", { media: ids[0], chat: { made: "up" } });
	assert.deepEqual(fields.chat, { [ids[0]]: kept(ids[0]) });
	assert.deepEqual((await readdir(`${root}/.fetch`)).filter((name) => !name.startsWith(".")), []);
});

test("what can't be fetched says why, and can be tried again", TIME, async (t) => {
	const { ask, bin } = await start(t);
	await ask({ do: "new", name: "Film" });
	const why = async (url, more) => (await ask({ do: "media.fetch", url, ...more })).replace("1 media.fetch: ", "");
	assert.equal(await why(`${SITE}/gone`), "This link can't be fetched: Video unavailable.");
	assert.equal(await why(`${SITE}/list`), "This is the link of a list of videos. Send the link of one video.");
	assert.equal(await why(`${SITE}/soon`), "This stream has not begun yet.");
	assert.match(await why("http://192.168.1.1/admin"), /no public address/);
	assert.match(await why("file:///C:/secret.mp4"), /begins with https/);
	assert.match(await why(undefined), /^Only the server fetches a link: send "url", as/);
	assert.equal(bin().length, 0);
	const none = await start(t, { command: ["no-such-program-here"] });
	await none.ask({ do: "new", name: "Film" });
	assert.match(await none.ask({ do: "media.link", url: `${SITE}/clip` }), /yt-dlp is not installed on this computer/);
});

/** A stream that runs, of 8 seconds from 1:40 on, with its pieces on this computer. `asked` is what was fetched of it. */
/** `late`: so many times the list comes without its last piece. */
async function runningStream(t, root, { late = 0, ...more } = {}) {
	make(`${root}/whole.mp4`, { rate: "30", seconds: 8, more: ["-g", "60", "-keyint_min", "60", "-sc_threshold", "0"] });
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", `${root}/whole.mp4`, "-c", "copy", "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_segment_filename", `${root}/p%d.ts`, `${root}/live.m3u8`], { windowsHide: true });
	// As a site writes it while the stream runs: no end, and the time of day of the first piece.
	const list = readFileSync(`${root}/live.m3u8`, "utf8").replace("#EXT-X-ENDLIST", "").replace("#EXTINF", "#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:01:40.000Z\n#EXTINF");
	const asked = [];
	const site = http.createServer(async (request, response) => {
		asked.push(request.url);
		const isShort = request.url.endsWith(".m3u8") && late-- > 0;
		response.end(isShort ? list.replace(/#EXTINF[^\n]*\r?\np3\.ts/, "") : request.url.endsWith(".m3u8") ? list : await readFile(`${root}${request.url}`));
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const at = `http://127.0.0.1:${site.address().port}`;
	const formats = [{ protocol: "m3u8_native", url: `${at}/large.m3u8`, tbr: 4000, acodec: "aac" }, { protocol: "m3u8_native", url: `${at}/silent.m3u8`, tbr: 90, acodec: "none" }, { protocol: "m3u8_native", url: `${at}/small.m3u8`, tbr: 200, acodec: "aac" }];
	await writeFile(process.env.FAKE_LIVE, JSON.stringify({ url: `${at}/live.m3u8`, formats, release_timestamp: Date.parse("2026-01-01T00:00:00Z") / 1000, ...more }));
	return { asked };
}

test("the last seconds of a stream that still runs, cut to the picture", FFMPEG, async (t) => {
	const { root, links } = await start(t, { anywhere: true });
	const { asked } = await runningStream(t, root);
	assert.deepEqual(await links.info(`${SITE}/live`), { title: "Now", live: true, long: 8, from: 100, to: 108 });
	const got = await links.fetch({ url: `${SITE}/live`, live: true, last: 3 });
	assert.deepEqual([got.start, got.end], [105, 108]);
	assert.deepEqual(asked.filter((one) => one.endsWith(".ts")), ["/p2.ts", "/p3.ts"], "only the pieces of these seconds");
	const at = async (second) => {
		await ffmpegStill(got.path, second, `${root}/at.png`);
		return numberOf(`${root}/at.png`);
	};
	assert.deepEqual([await at(0), await at(1.51), await at(2.98)], [150, 195, 239]);
	await got.drop();
	const part = await links.fetch({ url: `${SITE}/live`, live: true, start: 101, end: 102, audio: true });
	assert.match(part.path, /\.m4a$/);
	await part.drop();
	await assert.rejects(links.fetch({ url: `${SITE}/live`, live: true, start: 10, end: 20 }), /can give 100 to 108 s now/);
	assert.deepEqual(await readdir(`${root}/.fetch`), []);
});

test("the end of a stream that is not listed yet is waited for, and one that is over brings nothing else", FFMPEG, async (t) => {
	const { root, links } = await start(t, { anywhere: true, soon: 20 });
	const { asked } = await runningStream(t, root, { late: 2 });
	assert.deepEqual(await links.info(`${SITE}/live`), { title: "Now", live: true, long: 6, from: 100, to: 106 });
	// Ten seconds later, as far as anybody knows.
	const now = Date.now;
	t.mock.method(Date, "now", () => now() + 10000);
	const { from, to } = await links.info(`${SITE}/live`, { isNow: true });
	assert.ok(from >= 110 && from < 115 && to - from === 6, `${from} to ${to}`);
	t.mock.restoreAll();
	const got = await links.fetch({ url: `${SITE}/live`, live: true, start: 105, end: 108 });
	assert.deepEqual([got.start, got.end, asked.filter((one) => one.endsWith(".m3u8")).length], [105, 108, 3]);
	await got.drop();
	// A site that keeps less than the part: the end is waited for, and what is still there of the rest comes.
	await runningStream(t, root, { late: 2 });
	const rest = await links.fetch({ url: `${SITE}/live`, live: true, start: 90, end: 108, near: true });
	assert.deepEqual([rest.start, rest.end], [100, 108]);
	await rest.drop();
	// The beginning of a stream that keeps all of it stays where it is.
	await runningStream(t, root, { release_timestamp: Date.parse("2026-01-01T00:01:40Z") / 1000 });
	await links.useCookies("");
	assert.deepEqual([(await links.info(`${SITE}/live`)).from, (await links.info(`${SITE}/live`)).to], [0, 8]);
	t.mock.method(Date, "now", () => now() + 10000);
	const all = await links.info(`${SITE}/live`, { isNow: true });
	assert.ok(all.from === 0 && all.to >= 18, `${all.from} to ${all.to}`);
	t.mock.restoreAll();
	await writeFile(process.env.FAKE_LIVE, JSON.stringify({ is_live: false, duration: 60 }));
	await assert.rejects(links.fetch({ url: `${SITE}/live`, live: true, last: 3 }), /This stream is over by now/);
	assert.deepEqual(await readdir(`${root}/.fetch`), []);
});

test("each press for the last seconds is a file of its own, where a stream does not say when it began", { ...FFMPEG, skip: FFMPEG.skip || TIME.skip }, async (t) => {
	// Nobody waits for the file, so the next ask comes while it is still fetched.
	const { root, agents, ask, bin } = await start(t, { anywhere: true, patience: 1 });
	await runningStream(t, root, { release_timestamp: undefined });
	await ask({ do: "new", name: "Film" });
	for (const press of [1, 2, 2, 1]) assert.match(await ask({ do: "media.fetch", url: `${SITE}/live`, last: 3, press }), /It is still being fetched/);
	await until(async () => bin().length >= 2 && !(await readdir(`${root}/.fetch`)).length, "both files");
	assert.equal(bin().length, 2, "a file for each press, however often it is asked for");
	// A press that names its seconds, of which the first ones are gone: the file says which it has.
	await runningStream(t, root);
	await agents.links.useCookies("");
	const press = { do: "media.fetch", url: `${SITE}/live`, start: 95, end: 103, near: true };
	await until(async () => !/still being fetched/.test(await ask(press)), "the rest of the part");
	const { name, linkFrom, linkTo } = bin().at(-1);
	assert.deepEqual([name, linkFrom, linkTo], ["Now 100-103.mp4", 100, 103]);
});

test("the page gets no picture from an address that is not public", async (t) => {
	const { links } = await start(t);
	const shown = async (thumbnail, name) => {
		await writeFile(process.env.FAKE_LIVE, JSON.stringify({ is_live: false, thumbnail }));
		return (await links.info(`${SITE}/live?${name}`)).picture;
	};
	assert.equal(await shown("https://pictures.test/a.jpg", "a"), "https://pictures.test/a.jpg");
	for (const [name, bad] of Object.entries({ b: "https://192.168.1.1/a.jpg", c: "https://2130706433/a.jpg", d: "https://[::1]/a.jpg", e: "http://pictures.test/a.jpg", f: "https://me:secret@pictures.test/a.jpg" })) assert.equal(await shown(bad, name), undefined, bad);
});

test("what is said in a stream that still runs is heard, when the person gave a key for it", { ...FFMPEG, skip: FFMPEG.skip || TIME.skip }, async (t) => {
	let by = null;
	const heard = [];
	const speaker = {
		wordsState: async () => ({ by }),
		async hear(sound, { language }) {
			const { seconds, rate, channels } = readWave(sound);
			heard.push([Math.round(seconds), rate, channels, language]);
			return { segments: [{ nobody: 0, sure: 0, words: [["one", 0.5, 0.9], ["two", 2, 2.4], ["three", 5, 5.4]] }] };
		},
	};
	const { root, ask, bin } = await start(t, { anywhere: true, speaker });
	const { asked } = await runningStream(t, root);
	await ask({ do: "new", name: "Film" });
	const url = `${SITE}/live`;
	assert.match(await ask({ do: "media.said", url }), /^1 media\.said: A stream that still runs has no captions yet\..* pastes a key for captions under Setup/);
	assert.doesNotMatch(await ask({ do: "media.link", url }), /heard/);
	by = "somebody";
	assert.match(await ask({ do: "media.link", url }), /has its last 10 minutes heard/);
	// What is heard begins two seconds before, or where the stream does; a word outside of the part is not given.
	assert.equal(await ask({ do: "media.said", url, from: 101, to: 104, language: "id" }), "1 media.said: ok lines=1\n102-102.4 two");
	assert.deepEqual(heard, [[6, 16000, 1, "id"]]);
	assert.ok(asked.includes("/small.m3u8") && !asked.includes("/large.m3u8"), "the smallest version with sound");
	// Only the new seconds, up to the end of what there is.
	assert.equal(await ask({ do: "media.said", url, last: 600, language: "id" }), "1 media.said: ok lines=4\n100.5-100.9 one\n102-102.4 two\n104-104.4 two\n107-107.4 three");
	assert.deepEqual(heard.map(([seconds]) => seconds), [6, 3, 6]);
	assert.match(await ask({ do: "media.said", url, from: "soon" }), /"from", "to" and "last" are seconds/);
	assert.match(await ask({ do: "media.said", url, from: 101, to: 104, language: "id", stop: true }), /not listened to any further/);
	assert.equal(bin().length, 0);
	assert.deepEqual(await readdir(`${root}/.fetch`), []);
});

test("the logins of a browser are picked, tried without going online, and kept", async (t) => {
	const root = await tempRoot(t);
	process.env.FAKE_CALLS = `${root}/calls.txt`;
	const calls = () => readFileSync(process.env.FAKE_CALLS, "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const links = new Links({ root, command: COMMAND, cookies: "edge" });
	const handle = setupHandler({ links });
	const server = http.createServer((request, response) => handle(request, response).then((was) => was || response.end()));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => {
		links.close();
		server.close();
	});
	const at = `http://127.0.0.1:${server.address().port}`;
	const ask = async (message, headers = { origin: at }) => {
		const response = await fetch(`${at}/setup`, message && { method: "POST", headers, body: JSON.stringify(message) });
		return [response.status, await response.json()];
	};
	assert.deepEqual((await ask())[1].cookies, { browser: "edge", from: "setting" });
	const [status, { why }] = await ask({ test: "cookies" });
	assert.equal(status, 422);
	assert.equal(why, `Its cookies can't be read: could not find edge cookies database in "somewhere"`);
	assert.deepEqual((await ask({ cookies: "firefox" }))[1].cookies, { browser: "firefox", from: "here" });
	assert.deepEqual(await ask({ test: "cookies" }), [200, { ok: true, browser: "firefox", count: 1234, shut: 0 }]);
	assert.equal(calls().at(-1).at(-1), "file:///blood-cookies");
	assert.equal((await links.info(`${SITE}/clip`)).title, "Clip");
	assert.equal(calls().at(-1)[calls().at(-1).indexOf("--cookies-from-browser") + 1], "firefox");
	await ask({ cookies: "chrome" });
	assert.deepEqual((await ask({ test: "cookies" }))[1], { ok: true, browser: "chrome", count: 9, shut: 9 });
	// None at all, also against the setting, and after a restart.
	await ask({ cookies: "" });
	assert.deepEqual(await new Links({ root, command: COMMAND, cookies: "edge" }).cookiesNow(), { browser: "", from: "here" });
	assert.equal((await ask({ test: "cookies" }))[1].why, "Pick a browser first.");
	await links.info(`${SITE}/slow`);
	assert.equal(calls().at(-1).includes("--cookies-from-browser"), false);
	assert.equal((await ask({ cookies: "firefox --exec x" }))[0], 422);
	// A program that is no page of the editor does not take them.
	assert.equal((await ask({ cookies: "firefox" }, {}))[0], 403);
	assert.equal((await links.cookiesNow()).browser, "");
});
