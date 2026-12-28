// What a message of `model` needs, worked out beside the server (needs.js), and through the agents' way in:
//   CORE_WASM=core-check.wasm REEL_WASM=reel.wasm node --test blood/server/tests/needs.test.mjs
// `three` has to be where web/space finds it: `npm install` in blood/web/space.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { hall, person } from "../../check/space/made-up.mjs";
import { model, scene } from "../../check/space/scenes.mjs";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { needsOf } from "../needs.js";
import { Outside } from "../outside.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const REEL = process.env.REEL_WASM || "";
const beside = await import("../../web/space/parse.js").then(() => true, () => false);
const TIME = { timeout: 120000, skip: !beside ? "needs three beside web/space" : !REEL ? "needs the module of frames: set REEL_WASM" : false };
const filters = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { windowsHide: true, encoding: "utf8" }).stdout ?? "";
const MEASURES = { timeout: 120000, skip: !beside ? "needs three beside web/space" : filters.includes("vidstabdetect") ? false : "needs FFmpeg with vid.stab" };
const isWired = readFileSync(fileURLToPath(new URL("../agents.js", import.meta.url)), "utf8").includes("needsOf");

/** A scene with one who can act, and what `model.act` answers to "wave". */
async function stage(t) {
	const folder = await tempRoot(t);
	const path = join(folder, "ann.glb");
	await writeFile(path, person());
	const message = { actions: [{ who: "ann", do: "wave", when: 0.5 }] };
	return { folder, message, got: { needs: ["acted"], scene: "s1", people: ["ann"], actions: message.actions }, text: scene([model("ann", "m1")]), files: { m1: path }, core: REEL };
}
const refused = (why) => (error) => error.name === "Refusal" && error.kind === "call" && why.test(error.message);

test("people act without a page: the keyframes come, and what the sender should hear", TIME, async (t) => {
	const { got, ...rest } = await stage(t);
	const { fields, notes } = await needsOf(got, rest);
	assert.deepEqual(Object.keys(fields), ["acted"]);
	assert.deepEqual(notes, []);
	const arm = Object.entries(fields.acted.ann).filter(([setting]) => /^part\.(Arm|Forearm)R\.rotation/.test(setting));
	assert.ok(arm.some(([, rows]) => rows.length > 5), "an arm waves");
	assert.ok(Object.values(fields.acted.ann).every((rows) => rows.every(([second]) => second >= 0 && second <= 4)));
	// As bytes, as the host saves it.
	assert.deepEqual((await needsOf(got, { ...rest, text: new TextEncoder().encode(rest.text) })).fields, fields);
});

test("where a part is, in seconds and pixels of the scene", TIME, async (t) => {
	const { got: _, ...rest } = await stage(t);
	const { fields } = await needsOf({ needs: ["points"], scene: "s1", of: ["ann.HandR"], from: 1, until: 2 }, rest);
	assert.equal(fields.points["ann.HandR"].length, 21);
	assert.ok(fields.points["ann.HandR"].every((row) => row.length === 4 && row[1] < 0));
});

test("what can't be worked out is said in words", TIME, async (t) => {
	const { got, ...rest } = await stage(t);
	await assert.rejects(needsOf(got, { ...rest, files: {} }), refused(/^The file of "ann" is not where it was\. Find it again first\.$/));
	await assert.rejects(needsOf({ ...got, actions: [{ who: "ann", do: "tap", at: "cid", when: 1 }] }, rest), refused(/no "cid"/));
	await assert.rejects(needsOf(got, { ...rest, files: { m1: join(rest.folder, "gone.glb") } }), refused(/^"gone\.glb" can't be read\. It may/));
	await assert.rejects(needsOf({ ...got, actions: [{ who: "ann", do: "wave", when: 5 }] }, rest), refused(/begins at 5 s|later than|scene/));
	await assert.rejects(needsOf({ needs: ["song"], scene: "s1" }, rest), refused(/^"song" cannot be worked out here yet\.$/));
	await assert.rejects(needsOf(got, { ...rest, core: join(rest.folder, "gone.wasm") }), refused(/gone\.wasm/));
});

test("it can be stopped, and nothing is waited for without end", TIME, async (t) => {
	const { got, ...rest } = await stage(t);
	const end = new AbortController();
	const work = needsOf(got, rest, { signal: end.signal });
	end.abort();
	await assert.rejects(work, refused(/^It was stopped\.$/));
	await assert.rejects(needsOf(got, rest, { signal: end.signal }), refused(/^It was stopped\.$/));
	await assert.rejects(needsOf(got, rest, { longest: 1 }), refused(/takes too long/));
});

test("the movement of a camera comes out of a video", MEASURES, async (t) => {
	const folder = await tempRoot(t);
	const path = join(folder, "walk.mp4");
	const film = (to, x) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc2=s=800x500:r=30,trim=end_frame=1,loop=loop=119:size=1,crop=640:360:x='80+${x}*sin(2*PI*1.7*t)':y='70+${x}*sin(2*PI*2.3*t)'`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", to], { windowsHide: true });
	film(path, 12);
	const got = { needs: ["curve"], video: "v1", start: 0.5, seconds: 3 };
	const { fields, notes } = await needsOf(got, { text: "", message: {}, files: { v1: path } });
	assert.match(fields.curve, /^h1:20:[A-Za-z0-9+/=]+:0\.5:walk\.mp4$/);
	assert.deepEqual(notes, []);
	film(join(folder, "stand.mp4"), 0);
	await assert.rejects(needsOf(got, { text: "", message: {}, files: { v1: join(folder, "stand.mp4") } }), refused(/^The camera of the video does not shake there/));
	await writeFile(join(folder, "note.mp4"), "no video");
	await assert.rejects(needsOf(got, { text: "", message: {}, files: { v1: join(folder, "note.mp4") } }), refused(/^FFmpeg can't read the video: /));
	await assert.rejects(needsOf(got, { text: "", message: {}, files: {} }), refused(/^The file "v1" is not where it was/));
	await assert.rejects(needsOf(got, { text: "", message: {}, files: { v1: join(folder, "gone.mp4") } }), refused(/^"gone\.mp4" can't be read\. It may have been moved or deleted: find it again first\.$/));
	await assert.rejects(needsOf(got, { text: "", message: {}, files: { v1: path } }, { ffmpeg: "no-such-program" }), refused(/FFmpeg is not installed/));
});

const SENDS = { ...TIME, skip: TIME.skip || (!REAL ? "needs the real module: set CORE_WASM" : isWired ? false : "the agents' way in does not ask needs.js yet") };

/** Agents who find these files, and how they send operations. */
async function agentsWith(t, files) {
	const root = await tempRoot(t);
	const footage = `${root}/footage`;
	await mkdir(footage);
	for (const [name, bytes] of Object.entries(files)) await writeFile(`${footage}/${name}`, bytes);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }), reel: REEL });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (ops, more = {}) => {
		const answer = await agents.tool("do", { ops, ...more }, "agent");
		return answer.text ?? answer.why;
	};
	return { rooms, agents, ask };
}

test("an agent sends a wave, and the keyframes are in the project", SENDS, async (t) => {
	const { rooms, agents, ask } = await agentsWith(t, { "ann.glb": person() });
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Stage", shape: "wide" }] }, "agent");
	const placed = await ask([
		{ do: "media.add", path: "ann.glb" },
		{ do: "model.add", media: "ann", start: 0, duration: 4, id: "ann" },
		{ do: "model.scene", clips: ["ann"], name: "Stage", id: "stage" },
	]);
	assert.doesNotMatch(placed, /can't|no such/i);
	const waved = await ask([{ do: "model.act", scene: "stage", actions: [{ who: "ann", do: "wave", when: 0.5 }] }]);
	assert.match(waved, /^1 model\.act: ok/);
	assert.doesNotMatch(waved, /needs/);
	// The text as a page gets it: the file is written later.
	const { text } = await (await rooms.open(made.project)).load();
	const keys = (new TextDecoder().decode(text).match(/:act"/g) ?? []).length;
	assert.ok(keys > 50, `${keys} keyframes`);
	// In one step with what comes before it.
	const both = await ask([{ do: "model.place", clip: "ann", x: -100 }, { do: "model.act", scene: "stage", actions: [{ who: "ann", do: "nod", when: 1 }] }], { one: true });
	assert.match(both, /2 model\.act: ok/);
});

// What agents needed several tries for in the editor before this one (docs/mistake-ledger.md, L050 to L052), with the
// shortest messages that do it here.
test("a ticket goes into a machine and comes out again, and the camera sees the hand, each with one message", SENDS, async (t) => {
	const machine = hall([["Body", [0.8, 1.6, 0.6], [0, 0.8, 0]], ["Slot", [0.3, 0.05, 0.04], [0, 1.2, 0.31]]], []);
	const { rooms, agents, ask } = await agentsWith(t, { "ann.glb": person(), "machine.glb": machine, "ticket.glb": hall([["Front", [0.17, 0.107, 0.005], [0, 0, 0]]], []) });
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Stage", shape: "wide" }] }, "agent");
	const placed = await ask([
		{ do: "media.add", path: "ann.glb" },
		{ do: "media.add", path: "machine.glb" },
		{ do: "media.add", path: "ticket.glb" },
		{ do: "model.scene", start: 0, duration: 8, id: "stage" },
		{ do: "model.add", scene: "stage", media: "ann", id: "ann", on: "ground" },
		{ do: "model.add", scene: "stage", media: "machine", id: "machine", on: "ground", x: 500 },
	]);
	assert.match(placed, /6 model\.add: ok/, placed);
	const acted = await ask([
		{
			do: "model.act",
			scene: "stage",
			things: [{ name: "Ticket", media: "ticket", size: 0.2 }],
			actions: [
				{ who: "ann", do: "take-out", what: "Ticket", when: 0.5 },
				{ who: "ann", do: "insert", at: "machine.Slot", when: 2.5 },
				{ who: "ann", do: "take", at: "machine", when: 5 },
			],
		},
	]);
	assert.match(acted, /^1 model\.act: ok/, acted);
	const text = async () => new TextDecoder().decode((await (await rooms.open(made.project)).load()).text);
	// Once until it is in, and once from when it comes out.
	assert.equal((await text()).match(/"model\.carried"/g)?.length, 2, acted);
	const seen = await ask([
		{ do: "model.shot", scene: "stage", shot: "hand", on: "ann", at: 2 },
		{ do: "model.shot", scene: "stage", shot: "thing", on: "machine", at: 4, seconds: 1 },
		{ do: "model.shot", scene: "stage", shot: "close", on: "ann", at: 6, via: "sweep" },
	]);
	for (const line of [1, 2, 3]) assert.match(seen, new RegExp(`^${line} model\\.shot: ok`, "m"), seen);
	assert.doesNotMatch(seen, /needs|hides most/, seen);
	// As short as it goes: what is put in is in the hand from the beginning, and a part goes by its own name.
	const short = await ask([
		{ do: "model.act", scene: "stage", things: [{ name: "Ticket", media: "ticket", size: 0.2 }], actions: [{ who: "ann", do: "insert", what: "Ticket", at: "machine", when: 2 }] },
		{ do: "model.shot", scene: "stage", shot: "detail", on: "slot", at: 2 },
	]);
	for (const line of [/^1 model\.act: ok/m, /^2 model\.shot: ok/m]) assert.match(short, line, short);
	// Who is not there yet is told how they come in, and nobody is made up in their place.
	const absent = await ask([{ do: "model.act", scene: "stage", actions: [{ who: "ben", do: "wave", when: 1 }] }]);
	assert.match(absent, /there is no "ben" in this scene/);
});
