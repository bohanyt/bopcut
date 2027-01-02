// The guide `short` is one list from an empty project to a finished short, and nothing in it has to be
// looked up: every message in it runs, in its order, with files a person has.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/short-guide.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { loadGuides } from "../guides.js";
import { Outside } from "../outside.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

/** The messages in a text, also several on a line and after other words. */
function messagesIn(text) {
	const out = [];
	for (let from = text.indexOf('{"do"'); from >= 0; from = text.indexOf('{"do"', from)) {
		let to = from;
		for (;;) {
			to = text.indexOf("}", to) + 1;
			assert.ok(to > 0, `no end: ${text.slice(from, from + 80)}`);
			try {
				out.push(JSON.parse(text.slice(from, to)));
				break;
			} catch {}
		}
		from = to;
	}
	// The files here are only names, with nothing in them to look at, and nobody draws the film.
	return out.filter((one) => one.do !== "media.look" && !(one.do === "view" && "at" in one));
}
/** Nobody listens here either: the words come from who heard them. */
const isHeard = (one) => one.do !== "text.hear" && one.do !== "media.said";

const probe = async (path) => (path.endsWith(".jpg") ? { kind: "image", width: 1600, height: 1200 } : path.endsWith(".mp3") ? { kind: "audio", duration: 180, audio: 1 } : { kind: "video", duration: 3600, width: 1920, height: 1080, fps: 30, audio: 1 });

test("the guide of a short is a list that runs from its first line to its last", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "short-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/take 1.mp4`, "a recording");
	await writeFile(`${folder}/song.mp3`, "a song");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe, still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const guides = loadGuides();
	const text = guides.get("short").text;
	const list = messagesIn(text).filter(isHeard);
	assert.ok(list.length >= 6, text);
	// The last one begins another short.
	const another = list.pop();
	for (const message of list) {
		const got = await agents.tool("do", { ops: [message] });
		assert.equal(got.ok, true, `${JSON.stringify(message)} -> ${got.text ?? got.why}`);
	}
	const read = (await agents.tool("read")).text;
	t.diagnostic(read);
	assert.match(read, /take-1 video 0-0\.5 of take-1 from 95 [^|]*fills the frame \| a1 image 0\.5-2\.5 of [^|]+ fills the frame \| a2 video 2\.5-8 of take-1 from 95\.5 /);
	assert.match(read, /song audio 0-23\.5 of song/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(another.do, "scenes.new");
	const next = await agents.tool("do", { ops: [another, list.find((message) => message.parts)] });
	assert.equal(next.ok, true, next.text);
	assert.match((await agents.tool("read")).text, /scene (?!s:)\w+: 1080 x 1920, /);
});

test("the guide of photos is such a list too: cuts on the beat, a label on each, a dark end with words over it, and a wide one", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "photos-")))).replaceAll("\\", "/");
	const names = ["photo 1.jpg", "photo 2.jpg", "photo 3.jpg", "beach.mp4", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("photos").text).flatMap((message) => {
		if (message.do === "new") return [message, ...names.map((path) => ({ do: "media.add", path }))];
		// Nobody hears the song here: a beat every half second.
		if (message.do === "sound.beats") return [{ ...message, at: Array.from({ length: 40 }, (_, i) => i / 2), bar: 0 }];
		return [message];
	});
	assert.ok(list.length >= 17, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /p-1 image 0-2\.5 of photo-1 .*\| p-2 video 2\.5-5 of beach .*muted.*\| p-3 image 5-7\.5 of photo-2 .*\| p-4 image 7\.5-10 of photo-3 /);
	assert.match(text, /compound 0-2\.5 .*"Ubud" at x 0 y 292\.5 of the frame.*compound 5-7\.5 .*"Kuta" at x 0 y 292\.5 of the frame/);
	// The last words lie over the dark end, which was there first.
	assert.match(text, /the first track lies on top\n[^]*"See you in 2027"[^]*dark graphic 8\.4-10/);
	const few = await agents.tool("do", { ops: [{ do: "text.template", template: "margin-place", clips: ["p-1", "p-2"], fields: [{ title: "Ubud" }] }] });
	const two = await agents.tool("do", { ops: [{ do: "text.add", clips: ["p-1", "p-3"], text: ["ONE", "TWO"], y: [100, 200], id: "n" }] });
	assert.equal(two.ok, true, two.text);
	for (const one of [/text 0-2\.5 "ONE" y 100 /, /text 5-7\.5 "TWO" y 200 /]) assert.match((await agents.tool("read")).text, one);
	assert.match(few.text ?? few.why, /"clips" has 2 and "fields" 1: send one of "fields" for each clip/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
	// An unknown file, and ids by name.
	const missing = await agents.tool("do", { ops: [{ do: "place", media: ["photo 1.jpg", "dragon"], duration: 1 }] });
	assert.match(missing.text, /There is no file "dragon"/);
});

test("the guide of a reaction is one as well: two recordings that stay together, also where the film stands still and the person talks on", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "reaction-")))).replaceAll("\\", "/");
	for (const name of ["film.mp4", "me.mp4"]) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe, still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("reaction").text).flatMap((message) => (message.do === "new" ? [message, { do: "media.add", path: "film.mp4" }, { do: "media.add", path: "me.mp4" }] : [message]));
	assert.ok(list.length >= 10, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	// The film stands still for 3 s, the person is not cut there. Both go on together, now 7 s apart in their files.
	assert.match(text, /film-1 video 0-4 of film from 18 [^|]*\| \w+ image 4-7 of [^|]*\| \w+ video 7-11 of film from 22 [^|]*\| film-2 video 11-19 of film from 40 /);
	assert.match(text, /me-1 video 0-11 of me from 22 [^|]*\| me-2 video 11-19 of me from 47 /);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("the guide of a game with a face is one as well: a part told first, a stop at a word, and what happens then", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "game-")))).replaceAll("\\", "/");
	for (const name of ["stream.mp4", "boom.mp3", "cat.png"]) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe: async (path) => (path.endsWith(".mp3") ? { kind: "audio", duration: 2, audio: 1 } : probe(path)), still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("game").text).filter(isHeard).flatMap((message) => (message.do === "new" ? [message, ...["stream.mp4", "boom.mp3", "cat.png"].map((path) => ({ do: "media.add", path }))] : [message]));
	assert.ok(list.length >= 14, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	// The word ends at 4 s: there the picture stops for 1.5 s, above and below, and the cat comes, small.
	assert.match(text, /part-2 video 2-4 of stream from 4 [^|]*\| \w+ image 4-5\.5 of [^|]*\| \w+ video 5\.5-7\.5 of stream from 6 /);
	assert.match(text, /\w+ image 4-5 of cat scale 0\.4/);
	assert.match(got.text, /the zoom is on "\w+-face"/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("the guide of a tutorial is one as well: parts, a wait that plays fast, the whole screen, and an arrow at a word", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "screen-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/screen.mp4`, "a recording");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("screen").text).filter(isHeard).flatMap((message) => (message.do === "new" ? [message, { do: "media.add", path: "screen.mp4" }] : [message]));
	assert.ok(list.length >= 12, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	assert.doesNotMatch(got.text, /warnings=/);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /s-1 video 0-3 of screen from 1 .*s-2 video 3-7 of screen from 8 .*wait video 7-13 of screen from 24 speed 5.*end video 13-16 of screen from 55/);
	assert.match(text, /shape-1 graphic 3\.5-5\.5 /);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
	// Second 9 of the file plays at 4 s now. A file can be meant by its name.
	const timed = await agents.tool("do", { ops: [{ do: "text.title", text: "NINE", start: { second: 9, of: "screen.mp4" }, duration: 1 }, { do: "text.title", text: "NONE", start: { second: 20, of: "screen" }, duration: 1 }] });
	assert.match(timed.text, /No clip plays second 20 of "screen"\. What plays of it: 1 to 4, 8 to 12, 24 to 54, 55 to 58 s\./);
	assert.match((await agents.tool("read")).text, /text 4-5 "NINE"/);
});

test("the usual steps are a list that runs as well: two halves, a flash to a slow part, a picture in a corner, and a wide one", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "any-")))).replaceAll("\\", "/");
	const names = ["game.mp4", "me.mp4", "logo.jpg"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe, still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("any").text).flatMap((message) => (message.do === "new" ? [message, ...names.map((path) => ({ do: "media.add", path }))] : [message]));
	assert.ok(list.length >= 15, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /game video 0-15 of game .*moves with zoom fills the top half \| slow video 15-18 of game from 30 speed 0\.5 .*fills the frame/);
	assert.match(text, /me video 0-15 of me .*fills the bottom half/);
	assert.match(text, /logo image 5-7 of logo x [\d.]+ y -[\d.]+ scale 0\.25 turn 10/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("an ad is one as well: pictures in a row, the old price struck out, and a logo in its corner", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "ad-")))).replaceAll("\\", "/");
	const names = ["front.jpg", "side.jpg", "inside.jpg", "worn.mp4", "logo.jpg", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("ad").text).flatMap((message) => (message.do === "new" ? [message, ...names.map((path) => ({ do: "media.add", path }))] : [message]));
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /p-1 image 0-3 of front .*\| p-2 image 3-6 of side .*\| worn video 6-10 of worn from 2 .*\| last image 10-15 of inside /);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("the guide of a vlog is one call: slips cut out, who speaks is seen in time with the voice, a real clip, and chapters", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "vlog-")))).replaceAll("\\", "/");
	const names = ["me.mp4", "market.mp4", "eating.mp4", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const clips = async ({ clips }) => Object.fromEntries(clips.map((id) => [id, { lufs: -20, peak: -3 }]));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, clips, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const { ops } = JSON.parse(/^do (\{"ops":.*\})$/m.exec(loadGuides().get("vlog").text)[1]);
	const got = await agents.tool("do", { one: true, ops: ops.flatMap((one) => (one.do === "media.add" ? names.map((path) => ({ ...one, path })) : [one])) });
	assert.equal(got.ok, true, got.text);
	// The list is done again each time something had to be listened to. Its files came in by it all the same.
	assert.doesNotMatch(got.text, /nothingSeen|did not fit|a guess|already/);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	const voice = /say-2 audio ([\d.]+)-[\d.]+ of me from ([\d.]+)/.exec(text);
	const face = /show-2\S* video ([\d.]+)-[\d.]+ of me from ([\d.]+)/.exec(text);
	assert.ok(voice && face, text);
	assert.deepEqual(face.slice(1), voice.slice(1), "the lips and the voice");
	assert.match(text, /video [\d.]+-[\d.]+ of market/);
	const chapters = (await agents.tool("do", { ops: [{ do: "export.chapters" }] })).text;
	assert.match(chapters, /0:00 Start\n0:0\d Market\n0:0\d Food/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

/** The steps of a guide as one list, with the files it speaks of, and a beat every half second. */
const listOf = (topic, names) => messagesIn(loadGuides().get(topic).text).flatMap((message) => {
	// Nobody looks at a picture or listens here: the green is named.
	if (message.do === "looks.greenscreen") return [{ do: message.do, clip: message.clip, color: "#00b140" }];
	if (["text.hear", "sound.normalize"].includes(message.do)) return [];
	if (message.do === "new") return [message, ...names.map((path) => ({ do: "media.add", path }))];
	if (topic === "talk" && message.do === "text.caption") return [message, { ...message, media: "mic-b", color: "#ffb347" }];
	if (topic === "talk" && message.do === "text.template") return [message, { ...message, y: 200, fields: { title: "Ben" } }];
	// Ana talks up to 7.3 s, Ben from 9.5 s to the end: 2.2 s of silence between them.
	if (topic === "talk" && message.do === "media.words") return [{ ...message, words: spoken(0.2, "so today we talk about how the two of us began this little shop") }, { ...message, media: "mic-b", words: spoken(9.5, "yes and it nearly went wrong ".repeat(17).trim()) }];
	return [message.do === "sound.beats" ? { ...message, at: Array.from({ length: 60 }, (_, i) => i / 2), bar: 0 } : message];
});

for (const [topic, title, names, has] of [
	["countdown", "a countdown is such a list: a large number with a sound, then a small one with a name, and a slow end", ["fall.mp4", "win.mp4", "boom.mp3", "song.mp3"], [
		/five video 0-5 of fall from 10 .*\| one video 5-9 of win from 12 .*\| slow video 9-11 of win from 16 speed 0\.5 /,
		/text 0-0\.8 "5"/,
		/text 0\.8-5 "5 {1,2}fell off a chair"/,
	]],
	["tier", "a tier list is such a list: rows with letters, and each picture large first and then in its row", ["soup.jpg", "rice.jpg", "cake.jpg", "song.mp3"], [
		/p-1 image 0\.5-7 of soup/,
		/p-3 image 4\.5-7 of cake/,
		/text 0-7 "S"/,
		/text 0-7 "B"/,
		/graphic 0-7 [^\n]*color #ffe066/,
	]],
	["wish", "a wish is such a list: pictures, a count over the last one, and words when it is over", ["one.jpg", "two.jpg", "three.jpg", "four.jpg", "sparks.mp4", "song.mp3"], [
		/p-3 image 3-4\.5 of three [^|]*\| last image 4\.5-11 of four [^|]*\| end video 11-15 of sparks/,
		/text \S+-11 "/,
		/text 11-15 "HAPPY NEW YEAR 2027"/,
		/song audio 0-15 of song volume -12 dB fade out 2/,
	]],
	["trailer", "a trailer is such a list: black with words between the clips, and the title after the last of them", ["one.mp4", "two.mp4", "three.mp4", "four.mp4", "boom.mp3", "song.mp3"], [
		/a video 0-5 of one [^|]*\| b video 6\.5-10 of two [^|]*\| c video 11\.5-14 of three [^|]*\| d-1 video 14-16 of four from 2 [^|]*\| d-2 video 16-17\.5 [^|]*\| e-1 video 17\.5-18\.5 [^|]*\| e-2 video 18\.5-19\.1 of one from 9 /,
		/text 5-6\.5 "THIS YEAR"[^|]*\| \S+ text 10-11\.5 "DO NOT OPEN IT"/, /text 19\.4-23\.4 "ROOM 13"/, /song audio 0-19\.1 of song/,
	]],
	["tale", "a told story is such a list: lines that type themselves over photos, a light that goes out, and an end on black", ["house.jpg", "stairs.jpg", "boom.mp3", "rain.mp3"], [
		/a image 0-8 of house moves with zoom fills the frame \| b image 8-16 of stairs [^|]*crossfade/, /line-1 text 0-4 "I was alone that night\."[^|]*in "typewriter" out "fade"/, /text 16-19 "TO BE CONTINUED"/, /rain audio 0-19 of rain/,
	]],
	["rating", "a review is such a list: ticks and crosses beside what is good and not, a score and a price", ["front.jpg", "used.mp4", "song.mp3"], [
		/a image 0-3 of front/, /b video 3-13 of used/, /text 6\.3-8 "Bright" x -290 y -120/, /text 10-13 "No charger"/, /"8\/10"/, /"\$199"/, /audio 0-18 of song volume -10 dB/,
	]],
	["cast", "people are named by such a list: each stops without color, with a name and a sound", ["ann.mp4", "ben.mp4", "cat.mp4", "boom.mp3", "song.mp3"], [
		/p-1 video 0-3 of ann [^|]*\| stop-1 image 3-5\.5 of [^|]*black-white[^|]*\| p-2 video 5\.5-8\.5 of ben [^|]*\| stop-2 image 8\.5-11 [^|]*\| p-3 video 11-14 of cat [^|]*\| stop-3 image 14-16\.5 /, /text 8\.5-11 "BEN"/, /text 14-16\.5 "always late"/, /audio 0-16\.5 of song/,
	]],
	["reply", "an answer is such a list: a question on a card, a bar as long as the video, a moment closer", ["me.mp4", "song.mp3"], [
		/me video 0-16 of me [^|]*zoom/, /graphic 0-5 area 0\.12,0\.19,0\.76,0\.11 [^|]*#ffffff/, /text 0-5 "how do you stay so calm\?"/, /graphic 0-16 [^|]*#ffd60a/, /text 13-16 "PART 2 TOMORROW"/,
	]],
	["facts", "facts are such a list: a title, a photo with a number and a line for each, and a ring around a thing", ["one.jpg", "two.jpg", "three.jpg", "whoosh.mp3", "song.mp3"], [
		/top image 0-2\.5 of one [^|]*\| p-1 image 2\.5-6\.5 of one [^|]*\| p-2 image 6\.5-10\.5 of two [^|]*\| p-3 image 10\.5-14\.5 of three [^|]*\| end image 14\.5-17 of three /, /text 6\.5-10\.5 "2" x -370 y -620/, /text 10\.5-14\.5 "they jump 6 times their height"/, /graphic 6\.5-9\.5 /, /audio 0-17 of song/,
	]],
	["versus", "one against another is such a list: a half for each, rounds, and a score that grows", ["tea.jpg", "coffee.jpg", "ting.mp3", "song.mp3"], [
		/tea image 0-14 of tea [^|\n]*fills the left half/, /coffee image 0-14 of coffee [^|\n]*fills the right half/, /text 4-7 "TASTE: A DRAW"/, /text 3-14 "1" x -270/, /text 9-14 "1" x 270/,
	]],
	["meme", "a meme is such a list: a turn, a quick way closer, and a picture without color that ends it", ["cat.mp4", "boom.mp3"], [
		/cat video 0-3\.3 of cat from 3 [^|]*\| still image 3\.3-5\.3 of [^|]*black-white fills the frame\n/,
		/effect 3-5\.3 zoom on all below/,
		/text 0-3\.3 "POV: [^|]*\| \S+ text 3\.3-5\.3 "3 HOURS LATER"/,
		/audio 3-[\d.]+ of boom/,
	]],
	["before", "before and after is such a list: two halves, the work played fast, and a wipe on the beat", ["old.jpg", "new.jpg", "work.mp4", "tour.mp4", "song.mp3"], [
		/left image 0-3 of old .*\| work video 3-9 of work speed 40 .*\| was image 9-11 of old .*\| is image 11-14 of new .*\| tour video 14-19 of tour /,
		/song audio 0-19 of song/,
		/right image 0-3 of new /,
		/text 11-14 "IN 2 DAYS"/,
	]],
	["velocity", "a dance that turns slow on the beats is such a list: one ramp, a zoom on every beat", ["dance.mp4", "song.mp3"], [
		/dance video 0-12 of dance [^|]*ramped speed[^|]*with pulse on the beats/, /song audio 0-12 of song/,
	]],
	["news", "news are such a list: two strips, a headline on one, words that run on the other", ["me.mp4", "cat.jpg"], [
		/me video 0-16 of me/, /cat image 4-10 of cat x [\d.]+ y -[\d.]+/, /"BREAKING NEWS: CAT STEALS FISH"/, /ticker-1 text 0-16 "The price of fish[^|]* moves/,
	]],
	["beat", "pictures that jump to a song are such a list: cuts on the beats, a zoom on every one, a flash at every cut", ["photo-1.jpg", "photo-2.jpg", "photo-3.jpg", "photo-4.jpg", "song.mp3"], [
		/p-1 image 0-[^|]* with pulse on the beats/, /p-8 image [\d.]+-12 of photo-3 [^|]*with pulse on the beats/, /p-2 image [^|]*comes in by flash 0\.2 s/, /song audio 0-12 of song/,
	]],
	["day", "a day is such a list: clips in a row, a long one fast, the hour in the corner and below it what it was", ["wake.mp4", "work.mp4", "sleep.mp4", "song.mp3"], [
		/wake video 0-4 of wake from 2 volume -14 dB .*\| work video 4-9 of work speed 8 .*\| sleep video 9-13 of sleep /,
		/text 4-9 "09\.00" x -475 y -7\d\d left size 5/, /text 4-9 "at work" x -475 y -[56]\d\d left size 3/,
		/dark graphic 11-13 /, /song audio 0-13 of song volume -6 dB fade out 2/,
	]],
	["quote", "a quote is such a list: sentences that come and go over a darker picture", ["rain.mp4", "song.mp3"], [/bg video 0-9 of rain /, /q1 text 0-4 "You are not late\."/, /q2 text 4-9 /, /song audio 0-9 of song volume -12/]],
	["join", "several videos as one are such a list: whole, a soft cut between them, a name on each", ["one.mp4", "two.mp4", "three.mp4", "song.mp3"], [
		/v-1 video 0-([\d.]+) of one.*\| v-2 video \1-([\d.]+) of two .*comes in by crossfade 0\.6 s \| v-3 video \2-[\d.]+ of three .*comes in by crossfade 0\.6 s/,
		/text 0\.6-3\.6 "Leaving" x -860 y 430 left/,
		// The parts of a transition are told with the clip that comes in by it, and are no tracks of their own.
		/^(?![^]*~crossfade)[^]*, blur behind[,\n]/,
	]],
	["translate", "subtitles in another language are such a list: a line for each thing said, whole", ["speech.mp4"], [
		/take-1 video 0-4\.9 of speech from 3\.3 .*\| take-2 video 4\.9-11\.4 of speech from 20\.5 /,
		/text 0-1\.6 "Waktu umurku 19,"[^|]*\| cap-2 text 1\.6-4\.8 "aku tidur di lantai toko\."[^|]*\| cap-3 text 4\.9-8\.2 "Aku hampir nyerah\."/,
	]],
	["audio", "a recording without a video is such a list: a picture, a wave and large words", ["voice.mp3", "cover.jpg"], [
		/say-1 audio 0-7\.5 of voice from 2 .*\| say-2 audio 7\.5-20 of voice from 14/,
		/cover image 0-20 of cover /,
		/wave/,
		/text 0-20 "WHY I QUIT"/,
		/cap-1 text 0\.1-\S+ "Nobody told me"/,
	]],
	["quiz", "a quiz is such a list: each picture hidden and then seen, a countdown and the answer", ["one.jpg", "two.jpg", "tick.mp3", "ding.mp3", "song.mp3"], [
		/p-1 image 0-5 of one .*with blur.*\| p-2 image 5-8 of one .*\| p-3 image 8-13 of two .*with blur.*\| p-4 image 13-16 of two /,
		/text 2-3 "3"[^]*text 12-13 "1"/,
		/text 13-16 "CAT"/,
		/audio 12-13\.2 of tick/,
		/song audio 0-16 of song/,
	]],
	["chat", "a story in messages is such a list: theirs on the left, yours on the right, each stays", ["game.mp4", "ding.mp3", "song.mp3"], [
		/her-1 text 0\.5-14 "where are you\?" x -450 y -600 /,
		/me-2 text 6\.5-14 "\.\.\." x 380 y 20 /,
		/last text 9\.5-14 /,
		/audio 9\.5-10\.7 of ding/,
	]],
	["green", "a green screen is such a list: a person cut out, large and then small, over two pictures", ["studio.jpg", "game.mp4", "me.mp4"], [
		/bg-1 image 0-6 of studio .*\| bg-2 video 6-12 of game /,
		/me-1 video 0-6 of me .*scale 0\.8.*\| me-2 video 6-12 of me from 6 .*scale 0\.4/,
	]],
	["talk", "two people with a camera each are such a list: both in the picture at first, then whoever talks", ["cam-a.mp4", "cam-b.mp4", "mic-a.mp3", "mic-b.mp3"], [
		/video 0-5 of cam-b y 480 muted fills the bottom half/,
		/video 0-5 of cam-a y -480 muted fills the top half/,
		/angle 1 of 2 .*angle 2 of 2/,
	]],
	["steps", "a work in steps is such a list: what came out of it first, a fast part, words on each, and a song under its own sound", ["cook.mp4", "song.mp3"], [
		/look video 0-2 of cook from 150 .*\| cut video 2-7 of cook from 10 .*volume -6.*\| fry video 7-17 of cook from 40 speed 5 .*\| done video 17-23 of cook from 156 /,
		/text 7-9 "2\. Fry them"/,
		/song audio 0-23 of song volume -14/,
	]],
	["replay", "a goal is such a list: as it was, once more slowly, a ring around the ball, and a score that changes", ["match.mp4", "song.mp3"], [
		/live-1 video 0-3\.5 of match from 36 .*\| live-2 video 3\.5-7 of match from 39\.5 .*\| again video 7-12 of match from 40\.5 speed 0\.5 /,
		/text 0-5\.5 "3 - 2" .*\| \S+ text 5\.5-12 "4 - 2" /,
		/graphic 2-2\.8 /,
	]],
	["notice", "words alone are such a list: under each other on a color, one after the other, and they stay", [], [
		/, #7b1e28 behind/,
		/t-1 text 0-10 "CLOSED" y -\d+ size [\d.]+ color #fff3dc in "pop" out "fade"/,
		/t-4 text 6-10 "Thank you for this year!" y \d+ /,
	]],
	["invite", "a photo with words is such a list: the photo above, words below it, emoji that float", ["photo.jpg", "song.mp3"], [
		/photo image 0-12 of photo .*fills the top half/,
		/t-1 text 0-12 "MIA IS 5!" y \d+ /,
		/audio 0-12 of song volume -8 dB fade out 2/,
	]],
	["fix", "a recording put right is such a list: the parts that stay, upright over the whole frame, lighter and clearer, a name in the corner", ["take.mp4"], [
		/t-1 video 0-15 of take from 5 turn 90 volume 4 dB cleaned with color-adjust brightness 15 fills the frame .*\| t-2 video 15-29 of take from 26 turn 90 /,
		/text 0-29 "Grandma is 80" x -475 y -7\d\d left size 3/,
	]],
	["collage", "videos at once are such a list: each in its own quarter with its label, one after another, and a song", ["dawn.mp4", "noon.mp4", "dusk.mp4", "night.mp4", "song.mp3"], [
		/v-4 video 3-10 of night x 270 y 480 .*muted in "fade" .*fills the bottom right quarter/, /v-1 video 0-10 of dawn x -270 y -480 .*fills the top left quarter/,
		/text 3-10 "21\.00" x 270 y 5\d\d size 3\.6/, /text 0-10 "06\.00" x -270 y -7\d\d size 3\.6/,
	]],
	["censor", "a plate and two bad words are such a list: blocks over the one, a beep in place of the others", ["take.mp4"], [
		/t video 0-25 of take[^|]*, silent 12-12\.8 and 21\.5-22\.1(?! moves)/, /audio 12-12\.8 of [^|]*\| \S+ audio 21\.5-22\.1 of /,
	]],
	["catalog", "a menu is such a list: each thing above with its name and a larger price below", ["cake.jpg", "samosa.jpg", "tea.jpg", "song.mp3"], [
		/p-1 image 0-2\.5 of cake .*fills the top half.*\| p-2 image 2\.5-5 of samosa .*\| p-5 image 10-12\.5 of samosa /,
		/text 0-2\.5 "MAMA'S KITCHEN" y \d+ /,
		/text 2\.5-5 "SAMOSA" y 1\d\d size 6\.5 /, /text 2\.5-5 "\$2" y 4\d\d size 13 /, /text 10-12\.5 "ORDER NOW" y \d+ size 6 /, /text 10-12\.5 "0812 3456" y \d+ size 8 /,
		/audio 0-12\.5 of song volume -8 dB fade out 2/,
	]],
	["shorts", "several shorts are such a list: a cut for each, a word at a time and a title", ["talk.mp4"], [/b video 0-14\.8 of talk from 245\.2 /, /"MY FIRST MONEY"/, /"my"/, /"first"/]],
]) test(title, { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), `${topic}-`)))).replaceAll("\\", "/");
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const lengths = async (path) => (/(boom|tick|ding|ting|whoosh)\.mp3$/.test(path) ? { kind: "audio", duration: 1.2, audio: 1 } : probe(path));
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe: lengths, still }), wave: async () => `25:${"Az".repeat(4000)}` });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	// What lies in the folders is told before there is a project.
	const first = await agents.tool("do", { ops: [{ do: "media.list", folders: true }] });
	assert.equal(first.ok, true, first.why);
	for (const name of names) assert.ok(first.text.includes(JSON.stringify(name)), first.text);
	const got = await agents.tool("do", { ops: listOf(topic, names) });
	assert.equal(got.ok, true, got.text ?? got.why);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	for (const one of has) assert.match(text, one);
	if (topic === "join") {
		// The song is shorter than the videos: it plays as far as it goes, and the answer says how it goes on.
		assert.match(text, /song audio 0-180 of song/);
		const quiet = await agents.tool("do", { ops: [{ do: "sound.set", clip: "v-1", mute: true }, { do: "place", media: "one", duration: 2, insert: true, mute: true, id: "still" }] });
		assert.equal(quiet.ok, true, quiet.text);
		assert.doesNotMatch(quiet.text, /Not used/);
		const { text: after } = await agents.tool("read");
		assert.match(after, /v-1 video [^|]* muted/);
		assert.match(after, /still video [^|]* muted/);
		// Nothing but the song is heard there now, so the check says that it is as low as under a voice.
		assert.match((await agents.tool("do", { ops: [{ do: "export.check" }] })).text, /"song" plays at -24 dB, and next to nothing else is heard/);
		await agents.tool("do", { ops: [{ do: "sound.set", clip: "v-1", mute: false }] });
		assert.match(got.text, /The file is over at 180 s, not at 10800\. .*\{"do":"place","media":"song","start":180,"end":10800\}/);
	}
	if (topic === "fix") {
		// The same, asked for afterwards and in other words.
		const again = await agents.tool("do", { ops: [{ do: "transform", clips: ["t"], turn: 0, scale: 1 }, { do: "transform", clips: ["t"], turn: -90, fill: true }, { do: "rotate", clip: "t-1", degrees: 90 }] });
		assert.equal(again.ok, true, again.text);
		assert.match((await agents.tool("read")).text, /t-1 video .* turn 90 .*fills the frame.*\| t-2 video .* turn -90 .*fills the frame/);
	}
	if (topic === "collage") {
		// Two of them again, above each other; and more than fit.
		const two = await agents.tool("do", { ops: [{ do: "transform", clips: ["v-1", "v-2"], grid: true }] });
		assert.equal(two.ok, true, two.text);
		assert.match((await agents.tool("read")).text, /v-2 video .*fills the bottom half/);
		const back = await agents.tool("do", { ops: [{ do: "transform", clips: ["v-1", "v-2", "v-3", "v-4"], grid: true }] });
		assert.equal(back.ok, true, back.text);
		const five = await agents.tool("do", { ops: [{ do: "place", media: ["dawn", "noon", "dusk", "night", "dawn"], grid: true, duration: 2 }] });
		assert.match(five.text ?? five.why, /shares the frame among 2 to 4.* Here are 5/);
		// Put upright in its part, and seen through; "grid" of a picture of a moment is something else.
		const more = await agents.tool("do", { ops: [{ do: "transform", clips: ["v-1", "v-2"], turn: 90, grid: true }, { do: "transform", clips: ["v-1", "v-2"], opacity: 0.5 }] });
		assert.equal(more.ok, true, more.text);
		assert.match((await agents.tool("read")).text, /v-2 video .* turn 90 .*fills the bottom half/);
		const lines = await agents.tool("do", { ops: [{ do: "media.look", media: "dawn", at: [1, 2], grid: true }] });
		assert.doesNotMatch(lines.text ?? lines.why, /shares the frame/);
		assert.equal((await agents.tool("do", { ops: [{ do: "transform", clips: ["v-1", "v-2", "v-3", "v-4"], turn: 0, grid: true }, { do: "transform", clips: ["v-1", "v-2"], opacity: 1 }] })).ok, true);
	}
	if (topic === "catalog") {
		// One line with the sizes of a sample that has two, and a line that has none.
		const stack = (fields) => agents.tool("do", { ops: [{ do: "text.add", stack: "bottom", start: { clip: "p-3" }, end: { endOf: "p-3" }, ...fields }] });
		const one = await stack({ text: ["TEA"], size: [6.5, 13], color: ["#3b2314", "#d6336c"], id: "tea" });
		assert.match(one.text, /text\.add: ok clip=tea-1 .*size=6\.5/);
		const less = await stack({ text: ["TEA", "$1", "cold"], size: [6.5, 13] });
		assert.match(less.text ?? less.why, /"text" has 3 lines and "size" 2: send one for each line, or one "size" for all\./);
	}
	if (topic === "cast") {
		// A share where pixels are meant is said, and nothing is put on what stands in the middle.
		const share = await agents.tool("do", { ops: [{ do: "text.add", text: "late", start: 3, duration: 2, y: 0.12 }] });
		assert.match(share.text ?? share.why, /"y" is in pixels from the middle of the frame, not a share of it/);
		// A package by its other name; and what is done is counted as it was sent, not in the steps the editor makes of it.
		const near = await agents.tool("do", { ops: [{ do: "shape.add", kind: "circle", start: 3, duration: 1, id: "ring" }, { do: "place", media: "boom", start: [6, 7], track: "new" }, { do: "delete", clip: "nobody" }] });
		assert.match(near.text, /shapes\.add: ok clip=ring/);
		assert.equal(near.done, 2);
		assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
		assert.equal((await agents.tool("do", { ops: [{ do: "undo" }, { do: "undo" }] })).ok, true);
	}
	if (topic === "tier") {
		// At the end each one stands in its row, small.
		const { text } = await agents.tool("do", { ops: [{ do: "place.read", at: 6.5 }] });
		for (const [id, box] of [["p-1", "0.23"], ["p-3", "0.43"]]) assert.match(text, new RegExp(`${id}\\b[^\\n]*${box}`), text);
		// A share is no volume in dB, and what was meant is said.
		const loud = await agents.tool("do", { ops: [{ do: "place", media: "song", start: 0, duration: 2, volume: 0.3, id: "again" }, { do: "delete", clip: "again" }] });
		assert.match(loud.text, /0\.3 changes nothing\. For 30 % of it send -10/);
	}
	if (topic === "photos") {
		// The hour, and below it what is done then, both sent for the same corner: once as a list, and once by themselves.
		const at = { corner: "top left", start: { clip: "p-2" }, end: { endOf: "p-2" } };
		const hour = await agents.tool("do", { ops: [{ do: "text.title", text: ["06.15", "coffee"], size: [5, 3], stack: true, id: "h", ...at }] });
		assert.equal(hour.ok, true, hour.text);
		const next = { corner: "top left", start: { clip: "p-3" }, end: { endOf: "p-3" } };
		const apart = await agents.tool("do", { ops: [{ do: "text.title", text: "09.00", id: "i", ...next }, { do: "text.title", text: "work", size: 28, id: "j", ...next }] });
		assert.match(apart.text, /size 28 was taken as pixels, that is 3 here/);
		const { text } = await agents.tool("read");
		const down = (id) => Number(new RegExp(`${id} text .*? y (-?\\d+)`).exec(text)?.[1]);
		assert.ok(down("h-1") < down("h-2") - 80 && down("h-2") < -500, text);
		assert.ok(down("i") < down("j") - 60 && down("j") < -500, text);
	}
	if (topic === "day") {
		// All the hours at once, and a place for each.
		const clips = [...text.matchAll(/(\S+) text \S+ "\d\d\.\d\d"/g)].map(([, id]) => id);
		assert.equal(clips.length, 3, text);
		const looks = await agents.tool("do", { ops: [{ do: "text.style", clips, color: "#ffd60a" }, { do: "text.style", clips: clips.slice(0, 2), y: [-700] }] });
		assert.equal(looks.text.split("\n")[0], "1.1 to 1.3 text.style: ok texts=1 each", looks.text);
		assert.match(looks.text, /"clips" has 2 and "y" 1: send as many of both/);
	}
	if (topic === "quiz") {
		const wrong = await agents.tool("do", { ops: [{ do: "text.add", text: ["a", "b"], start: [1, 2, 3], duration: 1 }] });
		assert.match(wrong.text ?? wrong.why, /"start" has 3 times and "text" 2/);
	}
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
	if (topic === "notice") {
		// A timer is one text, also when several are asked for at once, or one in a corner.
		const timer = await agents.tool("do", { ops: [{ do: "text.add", count: [15, 1], start: [30, 47], size: 22, id: "timer" }, { do: "text.add", count: [15, 1], start: 30, corner: "top left", id: "small" }] });
		assert.equal(timer.ok, true, timer.text);
		const { text: after } = await agents.tool("read");
		assert.match(after, /timer-1 text 30-45 "15" size 22, "14" from 31, "13" from 32, and so on, "1" from 44/);
		assert.match(after, /timer-2 text 47-62 /);
		assert.match(after, /small text 30-45 "15".* x -475 /);
		// Titles of one list are as large as each other.
		await agents.tool("do", { ops: [{ do: "text.title", text: ["SQUAT", "MOUNTAIN CLIMBER"], start: [70, 90], duration: 2, id: "name" }] });
		const sizes = [...(await agents.tool("read")).text.matchAll(/name-\d text \S+ "[^"]*"[^|\n]*? size ([\d.]+)/g)].map((one) => one[1]);
		assert.ok(sizes.length === 2 && sizes[0] === sizes[1], String(sizes));
		const notes = await agents.tool("do", { ops: [{ do: "note", text: ["hook", "payoff"], start: [0, 5] }] });
		assert.equal(notes.ok, true, notes.text);
		// Words that change only later are not said before.
		assert.equal((await agents.tool("do", { ops: [{ do: "animation.keys", clip: "name-1", set: "content", keys: [[1, "PLANK"]] }] })).ok, true);
		assert.match((await agents.tool("read")).text, /name-1 text 70-72 "SQUAT" .*"PLANK" from 71/);
		// The second half of one begins with the number it shows.
		assert.equal((await agents.tool("do", { ops: [{ do: "split", clip: "timer-2", at: 52 }] })).ok, true);
		assert.match((await agents.tool("read")).text, /text 52-62 "10" from 5 size 22, "9" from 53, /);
	}
	if (topic !== "shorts") return;
	// The first cut is not the open one: which one has the clip is said, and how to get there.
	const other = await agents.tool("do", { ops: [{ do: "delete", clip: "a" }] });
	assert.match(other.text, /The clip "a" is in "Fear", which is not open\. Send \{"do":"scenes\.open","scene":"[^"]+"\} before this\./);
});

test("a finished video in a wide and a shorter square shape is one list, and the first one stays", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "versions-")))).replaceAll("\\", "/");
	const names = ["me.mp4", "one.jpg", "two.jpg", "three.jpg", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const made = await agents.tool("do", { ops: [
		{ do: "new", name: "Shop", shape: "tall" },
		...names.map((path) => ({ do: "media.add", path })),
		{ do: "place", media: "me", duration: 8, fill: true, id: "me" },
		{ do: "place", media: ["one", "two", "three"], duration: 3, fill: true, insert: true, id: "p" },
		{ do: "text.title", text: "MY SHOP", start: 0, duration: 3, size: 9, id: "title" },
		{ do: "text.add", text: "Open every day\n08.00 - 21.00", start: 12, duration: 5, size: 6, y: 300, id: "hours" },
		{ do: "place", media: "song", duration: 17, id: "song" },
	] });
	assert.equal(made.ok, true, made.text);
	const { text: before } = await agents.tool("read");
	const got = await agents.tool("do", { ops: listOf("versions", []) });
	assert.equal(got.ok, true, got.text);
	assert.match(got.text, /1920 x 1080|1080 x 1080/);
	const read = async (scene) => (await agents.tool("read", { scene })).text;
	t.diagnostic(await read("Instagram"));
	assert.match(await read("YouTube"), /1920 x 1080, 17 s/);
	assert.match(await read("Instagram"), /1080 x 1080, 10 s[^]*hours text 6-10 [^]*me video 0-6 of me .*p-1 image 6-8 of one .*p-2 image 8-10 of two [^]*song audio 0-10 of song/);
	const own = (told) => told.split("\n").filter((line) => line.startsWith("track ")).join("\n");
	assert.equal(own(await read("s")), own(before));
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("what people ask for on a video that is there is one list as well, and changes nothing else", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "change-")))).replaceAll("\\", "/");
	const names = ["me.mp4", "one.jpg", "two.jpg", "three.jpg", "new.jpg", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const there = [
		{ do: "new", name: "Trip", shape: "tall" },
		...names.map((path) => ({ do: "media.add", path })),
		{ do: "place", media: "me", duration: 9, fill: true, id: "me" },
		{ do: "place", media: ["one", "two", "three"], duration: 4, fill: true, insert: true, id: "p" },
		{ do: "place", media: "song", duration: 21, id: "song" },
		{ do: "text.title", text: "trip", start: 0, duration: 3, size: 4, id: "title" },
	];
	const made = await agents.tool("do", { ops: there });
	assert.equal(made.ok, true, made.text);
	const got = await agents.tool("do", { ops: listOf("change", []) });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /first video 0-2 of me from 6 .*me video 2-7 of me .*video 7-9 of me from 7 .*p-1 image 9-13 of one .*p-2 image 13-17 of new .*p-3 image 17-19 of three /);
	assert.match(text, /song audio 0-19 of song/);
	assert.match(text, /title text 0-3 "JOGJA" .*size 9/);
	// Who names a clip that is gone is told those that are named like it.
	for (const op of [{ do: "delete", clip: "p-9" }, { do: "animation.zoom", clip: "p-9" }]) assert.match((await agents.tool("do", { ops: [op] })).text, /There is no clip "p-9"\. Send one of: p-\d, p-\d, p-\d\./);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("a joke in a video that is there is one list: the best first, a still, a picture and a sound at a word", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "joke-")))).replaceAll("\\", "/");
	const names = ["me.mp4", "cat.jpg", "boom.mp3", "song.mp3"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const lengths = async (path) => (path.endsWith("boom.mp3") ? { kind: "audio", duration: 1.2, audio: 1 } : probe(path));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe: lengths, still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const said = ["that", "was", "so", "easy"].map((text, i) => ({ text, start: 8 + i * 0.6, end: 8.5 + i * 0.6 }));
	const there = [
		{ do: "new", name: "Fall", shape: "tall" },
		...names.map((path) => ({ do: "media.add", path })),
		{ do: "media.words", media: "me", words: said },
		{ do: "place", media: "me", duration: 14, fill: true, id: "take" },
		{ do: "place", media: "song", duration: 14, id: "song" },
		{ do: "text.caption", media: "me", count: 4 },
	];
	const made = await agents.tool("do", { ops: there });
	assert.equal(made.ok, true, made.text);
	const before = await agents.tool("read");
	assert.match(before.text, /files on no track yet: cat \(image\), boom \(audio 1\.2 s\)/);
	const got = await agents.tool("do", { ops: listOf("joke", []) });
	assert.equal(got.ok, true, got.text);
	assert.match(got.text, /The pictures end at 16 s now, and the sound "song" at 14/);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /first video 0-2 of me from 6 .*take video 2-12\.3 of me .*image 12\.3-13\.3 of me-at-/);
	assert.match(text, /image 12\.3-13\.3 of cat scale 0\.4/);
	assert.match(text, /song audio 0-13\.3 of song/);
	assert.match(text, /"that was so easy".* marked "easy" #ff3b30/);
	assert.doesNotMatch(text, /on no track yet/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("a still in the middle of a word waits for its end, unless that is meant", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "still-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/me.mp4`, "me");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (_path, _seconds, to) => {
		await writeFile(to, "a picture");
		return true;
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe, still }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const words = [{ text: "so", start: 2, end: 2.5 }, { text: "easy", start: 3, end: 4 }];
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Still" }, { do: "media.add", path: "me.mp4" }, { do: "media.words", media: "me", words }, { do: "place", media: "me", duration: 8, id: "take" }, { do: "text.caption", media: "me", count: 2 }] });
	assert.equal(made.ok, true, made.text);
	for (const one of [false, true]) {
		const got = await agents.tool("do", { one, ops: [{ do: "freeze", clip: "take", at: 3.4, duration: 1 }] });
		assert.equal(got.ok, true, got.text);
		assert.match(got.text, /stands still from 4 s on, once "easy" is said: 3\.4 is in the middle/);
		assert.match((await agents.tool("read")).text, /take video 0-4 of me/);
		assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	}
	// Between two words nothing is moved, and "exact" stays where it was sent.
	for (const op of [{ do: "freeze", clip: "take", at: 2.8, duration: 1 }, { do: "freeze", clip: "take", at: 3.4, duration: 1, exact: true }]) {
		const got = await agents.tool("do", { ops: [op] });
		assert.equal(got.ok, true, got.text);
		assert.doesNotMatch(got.text, /in the middle/);
		assert.match((await agents.tool("read")).text, new RegExp(`take video 0-${op.at} of me`));
		assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	}
	// Without captions the words of the recording count, and those of the clip that is meant, not of the one before it.
	const said = await agents.tool("do", { ops: [{ do: "place", media: "me", start: 20, duration: 2, track: "new", id: "low", volume: -12, sparkle: 3 }] });
	assert.equal(said.ok, true, said.text);
	assert.match(said.text, /Not used: "sparkle"\. guide place tells what it reads/);
	assert.match((await agents.tool("read")).text, /low video 20-22 of me .*volume -12/);
	// A part of the video without captions: the words of the recording count there.
	const bare = await agents.tool("do", { ops: [{ do: "place", media: "me", start: 30, duration: 8, track: "new", id: "bare" }, { do: "freeze", clip: "bare", at: 33.4, duration: 1 }] });
	assert.equal(bare.ok, true, bare.text);
	assert.match(bare.text, /stands still from 34 s on, once "easy" is said/);
	// The whole name of the message does the same, and a half of the frame is read.
	const half = await agents.tool("do", { ops: [{ do: "agent.place", media: "me", start: 40, duration: 2, track: "new", id: "half", volume: -6, fadeOut: 1, top: true }] });
	assert.equal(half.ok, true, half.text);
	assert.doesNotMatch(half.text, /Not used/);
	assert.match((await agents.tool("read")).text, /half video 40-42 of me .*volume -6 dB fade out 1/);
	// Several parts are as loud as asked, each, and one is silent. A fade is for one clip.
	const several = await agents.tool("do", { ops: [{ do: "place", media: "me", start: 60, parts: [[1, 2], [4, 6]], track: "new", id: "row", volume: -6, fadeOut: 1 }, { do: "place", media: "me", start: 70, duration: 2, track: "new", id: "mute", muted: true }, { do: "place", media: "me", start: 74, parts: [[1, 3]], track: "new", id: "one", fadeOut: 1 }] });
	assert.equal(several.ok, true, several.text);
	assert.match(several.text, /Not used: "fadeOut"\. sound\.set takes/);
	const now = (await agents.tool("read")).text;
	assert.match(now, /row-1 video 60-61 of me from 1 volume -6 dB \| row-2 video 61-63 of me from 4 volume -6 dB/);
	assert.match(now, /mute video 70-72 of me .*muted/);
	assert.match(now, /one video 74-76 of me from 1 .*fade out 1/);
	assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	// Nobody gave it a name: how loud it is goes to the clip that was just made.
	for (const one of [false, true]) {
		const plain = await agents.tool("do", { one, ops: [{ do: "place", media: "me", start: 90, duration: 2, track: "new", volume: -7, fadeOut: 1 }, { do: "agent.place", media: "me", start: 93, parts: [[1, 2], [4, 6]], track: "new", volume: -9, muted: true }] });
		assert.equal(plain.ok, true, plain.text);
		assert.doesNotMatch(plain.text, /Not used/);
		const { text } = await agents.tool("read");
		assert.match(text, /\S+ video 90-92 of me volume -7 dB fade out 1/);
		assert.match(text, /\S+ video 93-94 of me from 1 volume -9 dB muted \| \S+ video 94-96 of me from 4 volume -9 dB muted/);
		assert.equal((await agents.tool("do", { ops: [{ do: "undo", ...(!one && { steps: 5 }) }] })).ok, true);
	}
	// Longer than the file: again from its beginning, each time as silent as asked.
	const again = await agents.tool("do", { ops: [{ do: "place", media: "me", start: 80, duration: 3605, loop: true, muted: true, track: "new", id: "again" }] });
	assert.equal(again.ok, true, again.text);
	assert.doesNotMatch(again.text, /Not used/);
	assert.match((await agents.tool("read")).text, /again-1 video 80-[\d.]+ of me .*muted.* \| again-2 video [\d.]+-[\d.]+ of me .*muted/);
	assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	// What became several is told by where it stood in the list that was sent.
	const stopped = await agents.tool("do", { ops: [{ do: "undo" }, { do: "place", text: ["A", "B", "C"], start: [50, "nobody", 54], duration: 1, id: "t" }, { do: "check" }] });
	assert.equal(stopped.ok, false);
	assert.match(stopped.text, /^1 undo: ok[^]*\n2\.1 place: ok[^]*\n2\.2 place: [^]*\nStopped at 2\.2 of 3\. 1 to 2\.1 are done\. The rest of 2 and 1 after it were not run\.$/);
	const quiet = await agents.tool("do", { ops: [
		{ do: "new", name: "Quiet" }, { do: "media.add", path: "me.mp4" }, { do: "media.words", media: "me", words },
		{ do: "place", media: "me", duration: 8, id: "take" },
		{ do: "place", media: "me", parts: [[2.9, 4.2]], start: 0, insert: true, id: "first" },
		{ do: "freeze", clip: "take", at: 4.7, duration: 1 },
		{ do: "place", text: "HA", start: { after: "easy", in: "take" }, duration: 1, id: "ha" },
	] });
	assert.equal(quiet.ok, true, quiet.text);
	assert.match(quiet.text, /stands still from 5\.3 s on, once "easy" is said/);
	const { text } = await agents.tool("read", { project: "quiet" });
	assert.match(text, /ha text 5\.3-6\.3 /);
	assert.match(text, /take video 1\.3-5\.3 of me/);
});

test("the words of a song are such a list too: loops behind them, a chorus that is larger, and a title at the end", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "lyrics-")))).replaceAll("\\", "/");
	const names = ["song.mp3", "clip-1.mp4", "clip-2.mp4", "clip-3.mp4"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const list = messagesIn(loadGuides().get("lyrics").text).filter(isHeard).flatMap((message) => (message.do === "new" ? [message, ...names.map((path) => ({ do: "media.add", path }))] : [message]));
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /1080 x 1920/);
	assert.match(text, /song audio 0-24 of song/);
	assert.match(text, /bg-3 video 16-24 of clip-3 .*fills the frame/);
	assert.match(text, /"PAPER SUNS"/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
});

test("the right part of a cut may be called by the name an agent expects, in the same list", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "parts-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/take.mp4`, "a recording");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	for (const one of [true, false]) {
		const made = [{ do: "new", name: one ? "Parts" : "Parts by one" }, { do: "media.add", path: "take.mp4" }, { do: "media.words", media: "take", words: [["so", 1, 1.5], ["easy", 9, 9.4]] }, { do: "place", media: "take", duration: 12, id: "take" }];
		const began = await agents.tool("do", { ops: made });
		assert.equal(began.ok, true, JSON.stringify(began));
		// take is 0-4, take-2 is 4-8 and goes, take-3 is what comes after it.
		const project = one ? "parts" : "parts-by-one";
		const got = await agents.tool("do", { project, one, ops: [{ do: "split", clip: "take", at: 4 }, { do: "split", clip: "take-2", at: 8 }, { do: "delete", clip: "take-2" }, { do: "volume", clip: "take-3", db: -6 }] });
		assert.equal(got.ok, true, JSON.stringify(got));
		assert.match(got.text, /"take-2" is called "[^"]+"\./);
		const { text, why } = await agents.tool("read", { project });
		assert.ok(text, why);
		assert.match(text, /video 0-4 of take/);
		assert.match(text, /video 4-8 of take from 8 /);
		// In the next list they have the names they were given: what was meant is not guessed.
		assert.match((await agents.tool("do", { project, ops: [{ do: "delete", clip: "take-9" }] })).text, /There is no clip "take-9"/);
		// Several parts under one name: the name alone is all of them, in a list of clips.
		const parts = await agents.tool("do", { project, one, ops: [{ do: "place", media: "take", parts: [[20, 21], [30, 31]], id: "bg" }, { do: "looks.opacity", clips: ["bg", "bg-2"], opacity: 0.5 }] });
		assert.equal(parts.ok, true, parts.text);
		assert.match(parts.text, /"bg" is bg-1, bg-2\./);
		assert.match((await agents.tool("do", { project, ops: [{ do: "looks.opacity", clips: ["b"], opacity: 0.5 }] })).text, /There is no clip "b"/);
		await agents.tool("do", { project, ops: [{ do: "delete", clip: "bg-2" }, { do: "delete", clip: "bg-1" }] });
		// A time by a word that is said, without a caption.
		const word = await agents.tool("do", { project, one, ops: [{ do: "split", clip: "take", at: { after: "so" } }, { do: "split", clip: "a2", at: "easy" }] });
		assert.equal(word.ok, true, word.text);
		const cut = (await agents.tool("read", { project })).text;
		assert.match(cut, /video 0-1\.5 of take/);
		assert.match(cut, /video 5-8 of take from 9 /);
	}
});

/** Words that follow each other from `from` on, one every 0.4 s. */
const spoken = (from, line) => line.split(" ").map((text, i) => ({ text, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));

test("the guide of a narrated video is one as well: one message makes it, and once more changes only what is new", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "script-")))).replaceAll("\\", "/");
	const names = ["vo.mp3", "calm.mp3", "map.jpg", "phone.mp4", "meeting.mp4"];
	for (const name of names) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const heard = [];
	const clips = async ({ text, clips }) => {
		heard.push({ project: JSON.parse(text), clips });
		return Object.fromEntries(clips.map((id) => [id, { lufs: -20, peak: -3 }]));
	};
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, clips, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const said = { vo: [...spoken(1, "so okay"), ...spoken(6, "they planned it for weeks but one of them talked"), ...spoken(15, "nobody came")], meeting: spoken(52.6, "we go tonight") };
	// One call holds the whole job, from the new project to the check. Here nobody listens, so the words come from who
	// heard them, and the guide shows one file for each kind.
	const guide = loadGuides().get("script").text;
	const { ops } = JSON.parse(/^do (\{"ops":.*\})$/m.exec(guide)[1]);
	assert.deepEqual(ops.map((one) => one.do), ["new", "media.add", "media.words", "story.make", "check"]);
	const list = ops.flatMap((one) => {
		if (one.do === "media.add") return names.map((path) => ({ ...one, path }));
		return one.do === "media.words" ? Object.entries(said).map(([media, words]) => ({ ...one, media, words })) : [one];
	});
	const later = messagesIn(guide).slice(ops.length);
	assert.deepEqual(later.map((one) => one.do), ["text.hear", "sound.speak", "animation.zoom", "text.mark", "transform", "scenes.new"]);
	const [, , closer, mark, change, wide] = later;
	const story = list.find((message) => message.do === "story.make");
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	t.diagnostic(got.text);
	assert.doesNotMatch(got.text, /did not fit|music stops|a guess/);
	const changed = await agents.tool("do", { ops: [closer, mark, change] });
	assert.equal(changed.ok, true, changed.text);
	// What was heard was a small project of its own with the sounds of the story, before any of it was placed.
	assert.equal(heard.length, 1);
	assert.deepEqual(heard[0].clips, ["sound-1", "sound-2", "sound-3", "sound-4"]);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /show-1 image 0-2\.1 of map/);
	assert.match(text, /clip-2 video 4\.3-7 of meeting from 52\.3/);
	assert.match(text, /say-1 audio 0-4\.3 of vo from 5\.88/);
	assert.match(text, /text-1 text 1\.7-4\.3 "WEEKS" y -400/);
	// A picture is still wanted, and check says where.
	assert.match(text, /need-3 text 7-8\.1 "an empty street"/);
	assert.match((await agents.tool("check")).text, /A picture is still wanted from 7 to 8\.1 s, .*"an empty street"/);
	const same = await agents.tool("do", { ops: [story] });
	assert.match(same.text ?? same.why, /^1 story\.make: ok, nothing changed/);
	// Here nobody listens: the answer says what to do instead.
	assert.match((await agents.tool("do", { ops: [{ do: "text.hear", file: "vo", again: true }] })).text, /nobody can listen here but the open editor.*media\.words/);
	// The picture that was missing is there now.
	const next = structuredClone(story);
	next.parts[2].show = "map";
	assert.equal((await agents.tool("do", { ops: [next] })).ok, true);
	const last = (await agents.tool("read")).text;
	assert.match(last, /show-3 image 7-8\.1 of map/);
	assert.match(last, /text-1 text 1\.7-4\.3 "WEEKS" y -400/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
	// What a text has already is answered with what it has.
	assert.match((await agents.tool("do", { ops: [{ do: "text.style", clip: "text-1", y: -400 }] })).text, /^1 text\.style: ok, nothing changed: it was so already\n"text-1" has "size":12, "x":0, "y":-400, /);
	// The wide one beside it: which one is open, and how the way back goes, is said.
	const cut = await agents.tool("do", { ops: [wide] });
	assert.match(cut.text, /The new cut "\w+" is open now: what you send next goes there\. The cut "\w+" is as it was\. To go back to it send \{"do":"scenes\.open"/);
	assert.match((await agents.tool("read")).text, /This is the open cut, "Wide"\. There are also: \S+ /);
});

test("the card of a wanted picture and a large title are clear of the captions, in every shape and in a second one", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "cards-")))).replaceAll("\\", "/");
	for (const name of ["vo.mp3", "map.jpg"]) await writeFile(`${folder}/${name}`, name);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const clips = async ({ clips }) => Object.fromEntries(clips.map((id) => [id, { lufs: -20, peak: -3 }]));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, clips, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const parts = [
		{ say: "This one flashes every eleven seconds", show: ["map", { text: "11 SECONDS", when: "eleven", size: 14 }] },
		{ say: "one man counted by hand for forty years", show: { need: "picture of the man who counted" } },
		{ say: "nobody came to help him with that", show: { need: "the old tower in the evening, with nobody on the stairs" } },
	];
	const words = spoken(1, parts.map((part) => part.say).join(" "));
	for (const [shape, other] of [["tall", "16:9"], ["wide", "9:16"], ["square", "9:16"]]) {
		const made = await agents.tool("do", {
			ops: [{ do: "new", name: shape, shape }, { do: "media.add", path: "vo.mp3" }, { do: "media.add", path: "map.jpg" }, { do: "media.words", media: "vo", words }, { do: "story.make", voice: "vo", parts }],
		});
		assert.equal(made.ok, true, made.text);
		for (const second of [false, true]) {
			if (second) assert.equal((await agents.tool("do", { project: shape, ops: [{ do: "scenes.new", name: "Other", size: other, open: true }] })).ok, true);
			const { text } = await agents.tool("do", { project: shape, ops: [{ do: "export.check" }] });
			assert.match(text, /findings=2\n/, `${shape}${second ? ` as ${other}` : ""}: ${text}`);
			assert.equal(text.match(/A picture is still wanted/g).length, 2, text);
		}
	}
});

test("the words of a recording stay when a later message of the list fails", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "short-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/stream.mp4`, "a recording");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const failed = await agents.tool("do", {
		one: true,
		ops: [
			{ do: "new", name: "Three", shape: "tall" },
			{ do: "media.add", path: "stream.mp4" },
			{ do: "place", media: "stream", parts: [[60, 68], [298, 306], [697, 705]], id: "highlights" },
			{ do: "media.words", media: "stream", words: [{ text: "wait where did he go", start: 61, end: 64 }, { text: "hahaha", start: 705.5, end: 707 }] },
			{ do: "text.caption", media: "stream" },
			{ do: "freeze", clip: "highlights", at: { after: "hahaha" }, duration: 2 },
		],
	});
	assert.equal(failed.ok, false, failed.text);
	const again = await agents.tool("do", { ops: [{ do: "trim", clip: "highlights-3", end: 30 }, { do: "text.caption", media: "stream", replace: true }] });
	assert.equal(again.ok, true, again.text);
});
