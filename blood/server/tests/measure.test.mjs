// Measuring in the pictures of a file beside the server (measure.js): the made-up films of `check/measure`, whose true
// ways are known, written as files and read by FFmpeg, within the bounds the page is held to.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/measure.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { behind, faces, followed, FPS, frameOf, H, passed, scenes, shaken, W } from "../../check/measure/films.mjs";
import { behindErrors, behindText, cutErrors, cutText, faceText, followErrors, followText, noseOff, shakeErrors, shakeText } from "../../check/measure/judge.mjs";
import { LIMITS } from "../../check/measure/limits.mjs";
import { Agents } from "../agents.js";
import { behindOf } from "../behind.js";
import { readPng } from "../blocks/read-png.js";
import { Files } from "../files.js";
import { keep, known, rowsOf } from "../measure.js";
import { Outside } from "../outside.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot, textOf } from "./setup.mjs";

const TOOLS = { timeout: 180000, skip: FFMPEG.skip || (REAL ? false : "once is enough: with the real module") };
const named = (list, part) => Object.entries(list).find(([name]) => name.includes(part))[1];
const going = named(followed, "grows and turns");

/** Writes a film as a camera would: key frames every two seconds, others that lean on later ones. */
async function write(film, path, { times = 1, more = [] } = {}) {
	const args = ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${W * times}x${H * times}`, "-r", String(FPS), "-i", "-", ...more, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", path];
	const maker = spawn("ffmpeg", args, { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
	const over = new Promise((done, fail) => maker.once("error", fail).once("close", (code) => (code ? fail(Error(`ffmpeg ends with ${code}`)) : done())));
	for (let i = 0; i < film.count; i++) if (!maker.stdin.write(frameOf(film, i, times).data)) await new Promise((next) => maker.stdin.once("drain", next));
	maker.stdin.end();
	await over;
}
const ran = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { windowsHide: true });
const wishOf = (film, first = 0) => {
	const { i, box } = film.pick;
	const { x, y } = film.way(i);
	return { at: first + (i + 0.5) / FPS, x: x / W + 0.5, y: y / H + 0.5, ...(box && { width: box[0] / W, height: box[1] / H }) };
};
const pointsOf = (rows, first = 0) => rows.map(([time, x, y, size, turn]) => ({ i: Math.round((time - first) * FPS), seen: x !== undefined, x, y, size, turn, sure: 1 }));

test("a sign is followed as exactly as in a page: in a file that begins later, that is turned, and in a part", TOOLS, async (t) => {
	const root = await tempRoot(t);
	await write(going, `${root}/going.mp4`);
	ran("-i", `${root}/going.mp4`, "-c", "copy", "-output_ts_offset", "5", `${root}/later.mkv`);
	ran("-i", `${root}/going.mp4`, "-vf", "transpose=2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", `${root}/lying.mp4`);
	ran("-display_rotation", "-90", "-i", `${root}/lying.mp4`, "-c", "copy", `${root}/turned.mp4`);
	for (const [name, first] of [["going.mp4", 0], ["later.mkv", 5], ["turned.mp4", 0]]) {
		const shares = [];
		const rows = await rowsOf("path", `${root}/${name}`, wishOf(going, first), { told: ({ part }) => shares.push(part) });
		const errors = followErrors(going, pointsOf(rows, first));
		t.diagnostic(`${name}: ${followText(errors)}`);
		assert.ok(rows.length === going.count && LIMITS.follow(errors), `${name}: ${rows.length} of ${going.count}, ${followText(errors)}`);
		assert.ok(shares.length && shares.every((share, i) => share <= 1 && (!i || share >= shares[i - 1])));
	}
	const rows = await rowsOf("path", `${root}/going.mp4`, { ...wishOf(going), from: 0.5, to: 2 });
	assert.ok(rows.length === 46 && Math.abs(rows[0][0] - 0.5) < 0.02 && Math.abs(rows.at(-1)[0] - 2) < 0.02, `${rows.length} from ${rows[0][0]} to ${rows.at(-1)[0]}`);
	await assert.rejects(rowsOf("path", `${root}/going.mp4`, { at: 90, x: 0.5, y: 0.5 }), /The moment of the pick is not in the part to follow\./);
});

test("the shake of a camera held by hand and of one that swings, as exactly as in a page", TOOLS, async (t) => {
	const root = await tempRoot(t);
	for (const part of ["somebody goes by", "swings fast"]) {
		const film = named(shaken, part);
		await write(film, `${root}/film.mp4`);
		const rows = await rowsOf("shake", `${root}/film.mp4`, {});
		const errors = shakeErrors(film, rows.map(([time, x = 0, y = 0, turn = 0, scale = 1]) => ({ time, x, y, turn, scale, sure: 1 })));
		t.diagnostic(`${part}: ${shakeText(errors)}`);
		assert.ok(rows.length === film.count && LIMITS.shakeFile(errors), `${part}: ${rows.length} of ${film.count}, ${shakeText(errors)}`);
	}
});

test("scene changes: none is missing and none too many, and it is over at once when it is stopped", TOOLS, async (t) => {
	const root = await tempRoot(t);
	await write(scenes, `${root}/scenes.mp4`);
	const rows = await rowsOf("cuts", `${root}/scenes.mp4`, {});
	// The faint ones are told too, for who asks for them.
	const errors = cutErrors(scenes, rows.filter(([, sure]) => sure >= 0.5).map(([time, sure, lasts]) => ({ time, sure, lasts })));
	t.diagnostic(cutText(errors));
	assert.equal(errors.missing.length + errors.wrong.length, 0, cutText(errors));
	const stop = new AbortController();
	const began = rowsOf("shake", `${root}/scenes.mp4`, {}, { signal: stop.signal, told: () => stop.abort() });
	await assert.rejects(began, /It was stopped\./);
	await assert.rejects(rowsOf("cuts", `${root}/none.mp4`, {}), /This file can't be read as a video\./);
	await assert.rejects(rowsOf("cuts", `${root}/scenes.mp4`, {}, { ffprobe: "no-such-program" }), /FFmpeg is not installed/);
});

test("what was measured serves every part of it, until the file is another one", () => {
	const rows = [[1, 0, 0, 0, 1], [1.5, 0.1, 0, 0, 1], [2], [2.5, 0.2, 0, 0, 1], [3, 0.3, 0, 0, 1]];
	const kept = keep(null, "shake", { from: 1, to: 3 }, "a", rows);
	assert.deepEqual(known(kept, "shake", { from: 1, to: 3 }, "a"), rows);
	assert.deepEqual(known(kept, "shake", { from: 1.7, to: 2.6 }, "a"), [[1.5, 0, 0, 0, 1], [2], [2.5, 0.2, 0, 0, 1]]);
	for (const [wish, stamp] of [[{ from: 0.5, to: 3 }, "a"], [{ from: 1 }, "a"], [{ from: 1, to: 3 }, "b"]]) assert.equal(known(kept, "shake", wish, stamp), null);
	const pick = { from: 1, to: 3, at: 2, x: 0.5, y: 0.5 };
	const both = keep(kept, "path", pick, "a", rows);
	assert.equal(known(both, "path", { ...pick, x: 0.6 }, "a"), null);
	assert.equal(known(both, "path", { ...pick, to: 2 }, "a").length, 3);
	// A face, and one in a part of the picture, is another way.
	const face = { ...pick, face: true, area: [0.75, 0.6, 0.25, 0.4] };
	const faced = keep(both, "path", face, "a", rows);
	assert.equal(known(both, "path", face, "a"), null);
	assert.equal(known(faced, "path", JSON.parse(JSON.stringify(face)), "a").length, rows.length);
	for (const other of [{ ...face, area: undefined }, { ...face, area: [0.7, 0.6, 0.25, 0.4] }, { ...face, face: undefined }]) assert.equal(known(faced, "path", other, "a"), null);
	assert.deepEqual(keep(both, "shake", { from: 0, to: 9 }, "a", rows).map(({ what, from }) => [what, from]), [["shake", 0], ["path", 1]]);
	assert.equal(keep(both, "shake", { from: 0, to: 9 }, "b", rows).length, 1);
});

test("an agent without an open page steadies a clip and follows a thing, and the second time nothing is measured", TOOLS, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	await write(going, `${footage}/going.mp4`);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let count = 0;
	const measure = (...sent) => ((count += 1), rowsOf(...sent));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }), measure, patience: 60000 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	const long = going.count / FPS;
	assert.match(await ask({ do: "new", name: "Film" }, { do: "media.add", path: "going.mp4" }, { do: "place", media: "going", duration: long, id: "take" }, { do: "text.title", id: "hat", text: "Hat", start: 0, duration: long }), /4 text\.title: ok clip=hat/);
	assert.match(await ask({ do: "place.stabilize", clip: "take" }), /^1 place\.stabilize: ok/);
	assert.match(await ask({ do: "place.stabilize", clip: "take", strength: "strong" }), /^1 place\.stabilize: ok/);
	assert.equal(count, 1);
	const { i } = going.pick;
	const { x, y } = going.way(i);
	const follow = { do: "place.follow", clip: "hat", video: "take", at: (i + 0.5) / FPS, point: [x / W + 0.5, y / H + 0.5] };
	assert.match(await ask(follow), /^1 place\.follow: ok/);
	assert.equal(count, 2);
	assert.match(await ask({ do: "undo" }, follow), /2 place\.follow: ok/);
	assert.equal(count, 2);
	const kept = JSON.parse(await readFile(`${root}/film/measured/going.json`, "utf8"));
	assert.deepEqual(kept.map(({ what }) => what).sort(), ["path", "shake"]);
	assert.ok(existsSync(`${footage}/going.mp4`));
});

test("an agent hears where a video would be cut into its shots, leaves a cut out, and has it cut; the pictures are read once", TOOLS, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	await write(scenes, `${footage}/scenes.mp4`);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let count = 0;
	const measure = (...sent) => ((count += 1), rowsOf(...sent));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }), measure, patience: 60000 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	assert.match(await ask({ do: "new", name: "Film" }, { do: "media.add", path: "scenes.mp4" }, { do: "place", media: "scenes", duration: (scenes.count - 1) / FPS, id: "take" }), /3 place: ok/);
	const told = await ask({ do: "moments.shots", clip: "take", try: true });
	const seconds = scenes.cuts.map((at) => String(Math.round((at / FPS) * 1000) / 1000));
	assert.deepEqual([...told.matchAll(/([\d.]+) sure/g)].map(([, at]) => at), seconds, told);
	const done = await ask({ do: "moments.shots", clip: "take", skip: [Number(seconds[1])] });
	assert.match(done, /^1 moments\.shots: ok/);
	assert.equal((await ask({ do: "moments.shots", clip: "take", try: true })).match(/ sure/g), null);
	assert.match(await ask({ do: "undo" }, { do: "moments.shots", clip: "take", sensitivity: 20 }), /2 moments\.shots: ok/);
	assert.equal(count, 1);
});

test("a face is followed by its nose: past something before it, and in the small camera over a game", TOOLS, async (t) => {
	const root = await tempRoot(t);
	// Drawing the second one in full takes a minute, and its first half says as much.
	const [gone, small] = [named(faces, "behind something"), { ...named(faces, "small camera"), count: 75 }];
	await Promise.all([write(gone, `${root}/gone.mp4`), write(small, `${root}/small.mp4`, { times: 2 })]);
	await Promise.all(
		[[gone, "gone"], [small, "small"]].map(async ([film, name]) => {
			const rows = await rowsOf("path", `${root}/${name}.mp4`, { ...wishOf(film), face: true, area: film.area });
			const errors = followErrors(film, pointsOf(rows));
			t.diagnostic(`${name}: ${faceText(errors)}`);
			assert.ok(Math.abs(rows.length - film.count / 3) <= 1 && LIMITS.face(errors), `${name}: ${rows.length} looks, ${faceText(errors)}`);
		}),
	);
	await assert.rejects(rowsOf("path", `${root}/small.mp4`, { ...wishOf(small), x: 0.2, face: true, area: small.area }), /outside of the part to look at/);
});

test("an agent keeps a face in the middle of a tall frame with one message, and undo takes it back", TOOLS, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	const film = named(faces, "behind something");
	await write(film, `${footage}/talk.mp4`);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let count = 0;
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }), measure: (...sent) => ((count += 1), rowsOf(...sent)), patience: 60000 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	assert.match(await ask({ do: "new", name: "Film", shape: "tall" }, { do: "media.add", path: "talk.mp4" }, { do: "place", media: "talk", duration: film.count / FPS, id: "take" }), /3 place: ok/);
	const room = await rooms.open("film");
	const before = textOf(room.host);
	const { at, x, y } = wishOf(film);
	const said = await ask({ do: "place.face", clip: "take", at, point: [x, y] });
	assert.match(said, /^1 place\.face: ok/);
	assert.equal(count, 1);
	const [clip] = JSON.parse(textOf(room.host)).scenes[0].tracks.main.elements;
	const [off, picture] = noseOff(film, clip, 1080, (i) => i < 46 || i >= 150);
	t.diagnostic(`${said} The nose is ${off.toFixed(1)} of 1080 pixels off the middle at most (picture ${picture}), with ${clip.animations["transform.positionX"].keys.length} keys.`);
	assert.ok(off < 14, `${off} pixels at picture ${picture}`);
	assert.match(await ask({ do: "undo" }), /^1 undo: ok/);
	assert.deepEqual(JSON.parse(textOf(room.host)), JSON.parse(before));
});

test("what is behind somebody who goes by: made once, kept as a file of the project, and shown in the box", TOOLS, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	const [goes, trembles] = Object.values(passed);
	await Promise.all([write(goes, `${footage}/goes.mp4`), write(trembles, `${footage}/trembles.mp4`)]);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let count = 0;
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }), behind: (...sent) => ((count += 1), behindOf(...sent)), patience: 60000 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	const area = [0.4, 0.2, 0.2, 0.6];
	await ask({ do: "new", name: "Film" }, { do: "media.add", path: "goes.mp4" }, { do: "media.add", path: "trembles.mp4" }, { do: "place", media: "goes", duration: 4, id: "one" }, { do: "place", media: "trembles", duration: 4, id: "two" });
	assert.match(await ask({ do: "looks.erase", clip: "one", area, fill: "behind" }), /^1 looks\.erase: ok .*steady=true/);
	const kept = () => outside.kept("film", "media").files.filter((file) => file.for === "plate");
	assert.deepEqual(kept().map(({ name, kind, width, height }) => [name, kind, width, height]), [["goes behind.png", "image", W, H]]);
	const errors = behindErrors(readPng(await readFile(kept()[0].path)).rgba, behind());
	t.diagnostic(behindText(errors));
	assert.ok(LIMITS.behind(errors), behindText(errors));
	// One more box on the same clip takes the same picture, and the list of files is the person's alone.
	assert.match(await ask({ do: "looks.erase", clip: "one", new: true, area: [0, 0, 0.1, 0.1], fill: "behind" }), /^1 looks\.erase: ok/);
	assert.equal(count, 1);
	assert.doesNotMatch(await ask({ do: "media.list" }), /behind/);
	assert.match(await ask({ do: "looks.erase", clip: "two", area, fill: "behind" }), /^1 looks\.erase: ok .*steady=false/);
});
