// Sounds by name (sounds.js), hearing them first (sounds-http.js) and where recordings belong beside each
// other (places.js), with small servers in the place of the sites: no real site is asked.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/sounds.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { givenHandler } from "../given-http.js";
import { serve } from "../http.js";
import { Links } from "../links.js";
import { Outside } from "../outside.js";
import { placesOfFiles } from "../places.js";
import { Sounds } from "../sounds.js";
import { soundsHandler } from "../sounds-http.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const NEEDS = { timeout: 120000, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") };
const COMMAND = [process.execPath, fileURLToPath(new URL("./fake-ytdlp.mjs", import.meta.url))];
const BOOM = "11111111-2222-3333-4444-555555555555";
const SHUT = "99999999-2222-3333-4444-555555555555";

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { windowsHide: true });
const tone = (to, seconds = 1, volume = 0.1) => ffmpeg("-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-af", `volume=${volume}`, to);

/** Both sites in one: what they were asked is in `asked`. */
async function sites(t, root) {
	const asked = [];
	const sound = await readFile(`${root}/tone.mp3`);
	const site = http.createServer((request, response) => {
		const { pathname, searchParams } = new URL(request.url, "http://x");
		asked.push(request.url);
		const at = `http://${request.headers.host}`;
		const one = (id, title, licence, more = {}) => ({ id, title, url: `${at}/files/${id}.mp3`, creator: "Ana", license: licence, license_url: "https://licences.test/by/4.0/", foreign_landing_url: `https://sounds.test/${id}`, duration: 1000, tags: [{ name: "deep" }], ...more });
		if (pathname.startsWith("/files/") || pathname.startsWith("/media/sounds/")) return response.end(sound);
		if (pathname === "/v1/audio/") return response.end(JSON.stringify({ results: searchParams.get("q") === "down" ? null : [one(BOOM, "Movie boom", "by"), one("22222222-2222-3333-4444-555555555555", "Boom hall, an hour", "cc0", { duration: 3600000 })] }));
		if (pathname === `/v1/audio/${SHUT}/`) return response.end(JSON.stringify(one(SHUT, "Shut", "by-nc")));
		if (pathname === `/v1/audio/${BOOM}/`) return response.end(JSON.stringify(one(BOOM, "Movie boom", "by")));
		if (pathname === "/en/search/") return response.end(`<div class="instant"><button onclick="play('/media/sounds/vine-boom.mp3', 'x')"></button><a href="/en/instant/vine-boom-1/" class="instant-link">Vine &amp; boom</a></div>`);
		response.writeHead(404).end();
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const at = `http://127.0.0.1:${site.address().port}`;
	return { asked, sites: { myinstants: at, openverse: at } };
}

async function start(t) {
	const root = await tempRoot(t);
	await mkdir(`${root}/mine/booms`, { recursive: true });
	tone(`${root}/tone.mp3`);
	tone(`${root}/song.m4a`, 2);
	tone(`${root}/mine/booms/Big boom.wav`);
	process.env.FAKE_CALLS = `${root}/calls.txt`;
	process.env.FAKE_SOUND = `${root}/song.m4a`;
	const { asked, sites: both } = await sites(t, root);
	const links = new Links({ root, command: COMMAND });
	const sounds = new Sounds({ root, links, dirs: { effect: [`${root}/mine`], music: [] }, sites: both, anywhere: true });
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [`${root}/mine`] });
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files, links, sounds, patience: 30000 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = (...ops) => agents.tool("do", { ops }).then((got) => got.text ?? got.why);
	return { root, agents, rooms, sounds, asked, ask, bin: () => outside.kept("film", "media")?.files ?? [] };
}

const loudest = (path) => Number(/max_volume: ([-\d.]+) dB/.exec(execFileSync("sh", ["-c", 'ffmpeg -hide_banner -nostdin -i "$1" -af volumedetect -f null - 2>&1', "sh", path], { encoding: "utf8", windowsHide: true }))[1]);

test("sounds by name: every source in one answer, and the one that is silent is named", NEEDS, async (t) => {
	const { sounds, asked } = await start(t);
	const { results, errors } = await sounds.find("effect", "boom");
	assert.deepEqual(errors, []);
	assert.deepEqual(results.map(({ source, ref, name, licence }) => [source, ref, name, licence]), [
		["library", "1/booms/Big boom.wav", "Big boom", undefined],
		["myinstants", "vine-boom-1", "Vine & boom", undefined],
		["openverse", BOOM, "Movie boom", "by"],
	]);
	assert.deepEqual([results[2].by, results[2].seconds, results[2].tags], ["Ana", 1, ["deep"]]);
	assert.ok(asked.some((url) => url.includes("license=cc0%2Cpdm%2Cby%2Cby-sa")), "only licences a video may use are asked for");
	const songs = await sounds.find("music", "rain song", ["online", "library"]);
	assert.deepEqual(songs.results.map(({ ref, name, seconds, by }) => [ref, name, seconds, by]), [["https://videos.test/song", "Rain song", 2, "Ann"]]);
	const broken = await sounds.find("effect", "down", ["openverse", "library"]);
	assert.deepEqual([broken.results.length, broken.errors.map((one) => one.source)], [0, ["openverse"]]);
});

test("a sound comes into the project once, as loud as it should be, with who made it", NEEDS, async (t) => {
	const { root, agents, asked, ask, bin } = await start(t);
	const got = await agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "sound.use", source: "openverse", ref: BOOM, at: 0 }] });
	assert.equal(got.ok, true, got.why ?? got.text);
	assert.match(got.text, /Movie boom.*by Ana/);
	const [file] = bin();
	assert.deepEqual([file.kind, file.copied, file.origin, file.credit], ["audio", true, `openverse ${BOOM}`, { licence: "by", licenceUrl: "https://licences.test/by/4.0/", by: "Ana", title: "Movie boom", page: `https://sounds.test/${BOOM}` }]);
	assert.ok(Math.abs(loudest(file.path) + 1) < 0.6, `the peak is ${loudest(file.path)} dB`);
	const fetched = () => asked.filter((url) => url.startsWith("/files/")).length;
	assert.equal(fetched(), 1);
	assert.match(await ask({ do: "sound.use", source: "openverse", ref: BOOM, at: 3 }), /ok/);
	assert.deepEqual([bin().length, fetched()], [1, 1], "the file that is there is taken");
	assert.match(await ask({ do: "sound.credits" }), /"Movie boom" by Ana, https:\/\/sounds\.test/);
	// Nobody outside can say what was found, or who made it.
	assert.match(await ask({ do: "sound.use", source: "openverse", ref: SHUT, at: 6, fetched: { id: file.id, name: "x", length: 1 } }), /licence of this sound \(by-nc\)/);
	const own = await ask({ do: "sound.use", source: "library", ref: "1/booms/Big boom.wav", at: 6 });
	assert.match(own, /ok/);
	assert.match(await ask({ do: "sound.use", source: "library", ref: "1/../tone.mp3", at: 6 }), /not in the library any more/);
	assert.match(await ask({ do: "sound.use", source: "online", ref: "https://videos.test/song", kind: "music", at: 0 }), /ok/);
	assert.equal(bin().length, 3);
	assert.deepEqual((await readdir(`${root}/.library`)).sort(), ["effects", "music"], "nothing half done is left");
	assert.match(await ask({ do: "sound.find", query: "movie boom", sources: ["library"] }), /CC BY 4\.0: needs a credit/);
});

test("a page finds, hears and is told to wait", NEEDS, async (t) => {
	const { agents, rooms, ask } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "sound.use", source: "library", ref: "1/booms/Big boom.wav", at: 0 }] });
	const web = await serve(rooms, { also: [soundsHandler(agents), givenHandler(agents)] });
	t.after(() => web.close());
	const at = `http://127.0.0.1:${web.port}`;
	const heard = await fetch(`${at}/sounds/preview?kind=effect&source=openverse&ref=${BOOM}`);
	assert.deepEqual([heard.status, heard.headers.get("content-type")], [200, "audio/mpeg"]);
	assert.ok((await heard.arrayBuffer()).byteLength > 1000);
	const part = await fetch(`${at}/sounds/preview?kind=effect&source=library&ref=${encodeURIComponent("1/booms/Big boom.wav")}`, { headers: { range: "bytes=0-9" } });
	assert.deepEqual([part.status, (await part.arrayBuffer()).byteLength], [206, 10]);
	assert.equal((await fetch(`${at}/sounds/preview?kind=effect&source=library&ref=1/booms/none.wav`)).status, 404);
	assert.equal((await fetch(`${at}/sounds/preview?kind=effect&source=library&ref=1/booms/Big%20boom.wav`, { headers: { origin: "http://elsewhere.test" } })).status, 403);
	const post = (body) => fetch(`${at}/given/film`, { method: "POST", headers: { "content-type": "application/json", origin: at }, body: JSON.stringify(body) }).then(async (answer) => [answer.status, await answer.json()]);
	const [status, found] = await post({ do: "sound.find", query: "boom", person: true, found: { results: [] } });
	assert.equal(status, 200, JSON.stringify(found));
	assert.equal(JSON.stringify(found).includes("Movie boom"), true);
	agents.patience = 0;
	assert.deepEqual((await post({ do: "sound.use", source: "myinstants", ref: "vine-boom-1", at: 1 }))[0], 202);
	agents.patience = 30000;
	assert.equal((await post({ do: "sound.use", source: "myinstants", ref: "vine-boom-1", at: 1 }))[0], 200);
	assert.match(await ask({ do: "media.list" }), /Vine/);
});

test("lining up hears the audio track that a clip plays", NEEDS, async (t) => {
	const { root, agents, ask } = await start(t);
	ffmpeg("-f", "lavfi", "-i", "anoisesrc=d=24:c=pink:r=8000:a=0.5:seed=7", "-af", "volume='0.1+0.9*gt(sin(t*t*0.9)+sin(t*3.1),0.4)':eval=frame", `${root}/mine/cam.wav`);
	ffmpeg("-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono:d=16", "-ss", "2", "-t", "16", "-i", `${root}/mine/cam.wav`, "-map", "0", "-map", "1", `${root}/mine/two.mka`);
	await agents.tool("do", { ops: [{ do: "new", name: "Film" }] });
	assert.match(await ask({ do: "media.add", path: `${root}/mine/cam.wav` }, { do: "media.add", path: `${root}/mine/two.mka` }, { do: "place", media: "cam", duration: 20, id: "cam" }, { do: "place", media: "two", duration: 10, id: "mic" }), /4 place: ok/);
	const lined = () => ask({ do: "sound.line_up", clips: ["cam", "mic"], move: false });
	assert.match(await lined(), /no-sound/);
	assert.match(await ask({ do: "sound.recording", clip: "mic", number: 1 }), /ok/);
	const heard = await lined();
	assert.match(heard, /"clip":"mic","by":(2|1\.9\d*|2\.0\d*),"confidence":1/);
});

test("where recordings of one moment belong", NEEDS, async (t) => {
	const root = await tempRoot(t);
	// Noise with a rhythm nobody else has; the second recorder began two seconds later.
	ffmpeg("-f", "lavfi", "-i", "anoisesrc=d=24:c=pink:r=8000:a=0.5:seed=7", "-af", "volume='0.1+0.9*gt(sin(t*t*0.9)+sin(t*3.1),0.4)':eval=frame", `${root}/cam.wav`);
	ffmpeg("-ss", "2", "-i", `${root}/cam.wav`, "-t", "16", `${root}/mic.wav`);
	ffmpeg("-f", "lavfi", "-i", "color=black:s=32x32:d=1", `${root}/mute.mp4`);
	const places = await placesOfFiles({ cam: `${root}/cam.wav`, mic: `${root}/mic.wav`, mute: `${root}/mute.mp4` });
	assert.equal(places.cam.at, 0);
	assert.ok(Math.abs(places.mic.at - 2) < 0.02 && places.mic.sure, JSON.stringify(places));
	assert.deepEqual(places.mute, { why: "no-sound" });
	// The microphone is the second audio track of a film whose first one is silent.
	ffmpeg("-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono:d=16", "-i", `${root}/mic.wav`, "-map", "0", "-map", "1", `${root}/two.mkv`);
	const second = await placesOfFiles({ cam: `${root}/cam.wav`, two: [`${root}/two.mkv`, 1] });
	assert.ok(Math.abs(second.two.at - 2) < 0.02 && second.two.sure, JSON.stringify(second));
	await writeFile(`${root}/none.txt`, "");
	await assert.rejects(placesOfFiles({ a: `${root}/cam.wav`, b: `${root}/mic.wav` }, { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
});
