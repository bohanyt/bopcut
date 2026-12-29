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

const probe = async (path) => (path.endsWith(".mp3") ? { kind: "audio", duration: 180, audio: 1 } : { kind: "video", duration: 3600, width: 1920, height: 1080, fps: 30, audio: 1 });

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
});
