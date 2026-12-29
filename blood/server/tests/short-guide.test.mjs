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
	return out;
}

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
	const list = messagesIn(text);
	assert.ok(list.length >= 6, text);
	// The last one begins another short.
	const another = list.pop();
	for (const message of list) {
		const got = await agents.tool("do", { ops: [message] });
		assert.equal(got.ok, true, `${JSON.stringify(message)} -> ${got.text ?? got.why}`);
	}
	const read = (await agents.tool("read")).text;
	t.diagnostic(read);
	assert.match(read, /take-1 video 0-0\.5 of take-1 from 95 scale [\d.]+ fills the frame \| a1 image 0\.5-2\.5 of [^|]+ fills the frame \| a2 video 2\.5-8 of take-1 from 95\.5 /);
	assert.match(read, /song audio 0-23\.5 of song/);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(another.do, "scenes.new");
	const next = await agents.tool("do", { ops: [another, list.find((message) => message.parts)] });
	assert.equal(next.ok, true, next.text);
	assert.match((await agents.tool("read")).text, /scene (?!s:)\w+: 1080 x 1920, /);
});

test("the guide of photos is such a list too: cuts on the beat, a video that keeps its length, a dark end, and a tall one", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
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
	assert.match(text, /p-1 image 0-2 of photo-1 .*\| beach video 2-6 of beach .*\| p-2 image 6-8 of photo-2 .*\| p-3 image 8-10 of photo-3 /);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
	// An unknown file, and ids by name.
	const missing = await agents.tool("do", { ops: [{ do: "place", media: ["photo 1.jpg", "dragon"], duration: 1 }] });
	assert.match(missing.text, /There is no file "dragon"/);
});

test("the guide of a reaction is one as well: two recordings that stay together, also where both stand still", { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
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
	assert.ok(list.length >= 11, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	// Held for as long, each then goes on 4 s apart in its file as before.
	for (const [name, from] of [["film", 40], ["me", 44]]) {
		assert.match(text, new RegExp(`${name}-2 video 8-12 of ${name} from ${from} [^|]*\\| \\w+ image 12-14 of [^|]*\\| \\w+ video 14-18 of ${name} from ${from + 4} `));
	}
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
	const list = messagesIn(loadGuides().get("screen").text).flatMap((message) => (message.do === "new" ? [message, { do: "media.add", path: "screen.mp4" }] : [message]));
	assert.ok(list.length >= 12, `${list.length} operations`);
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	assert.doesNotMatch(got.text, /warnings=/);
	const { text } = await agents.tool("read");
	t.diagnostic(text);
	assert.match(text, /s-1 video 0-3 of screen from 1 .*s-2 video 3-7 of screen from 8 .*wait-1 video 7-13 of screen from 24 speed 5.*end-1 video 13-16 of screen from 55/);
	assert.match(text, /shape-1 graphic 3\.5-5\.5 /);
	const check = await agents.tool("check");
	assert.equal(check.problems, 0, check.text);
	assert.equal(check.findings ?? 0, 0, check.text);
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
	// Here nobody listens, so the words come from who heard them; the voice is a recording and is not spoken anew.
	const list = messagesIn(loadGuides().get("script").text)
		.filter((message) => !["sound.speak", "media.add", "media.words"].includes(message.do))
		.flatMap((message) => {
			if (message.do === "new") return [message, ...names.map((path) => ({ do: "media.add", path }))];
			return message.do === "text.hear" ? Object.entries(said).map(([media, words]) => ({ do: "media.words", media, words })) : [message];
		});
	const tall = list.pop();
	assert.equal(tall.do, "scenes.new");
	const story = list.find((message) => message.do === "story.make");
	const got = await agents.tool("do", { ops: list });
	assert.equal(got.ok, true, got.text);
	t.diagnostic(got.text);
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
	// The tall one beside it: which one is open, and how the way back goes, is said.
	const cut = await agents.tool("do", { ops: [tall] });
	assert.match(cut.text, /stays as it is\. Back to it with/);
	assert.match((await agents.tool("read")).text, /This is the open cut, "Tall"\. There are also: \S+ /);
});
