// The guide `talk`: its steps are taken out of its text and sent as they stand, so that the recipe
// and this proof can't part. Two cameras and two microphones that started together have to stay
// together, whatever is cut out:
//   CORE_WASM=path/to/core.wasm node --test blood/server/tests/talk.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { loadGuides } from "../guides.js";
import { Outside } from "../outside.js";
import { fileText, makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const SECOND = 120000;

/** What each says: from, to (seconds of the file), the words. */
const SAID = {
	"mic-a": [
		[1, 4, "so you left your job to bake bread"],
		[11.3, 13, "and your family"],
		[27, 29, "that is the best review"],
	],
	"mic-b": [
		[4.4, 5, "yeah"],
		[7.5, 11, "best decision I ever made honestly"],
		[16, 19.5, "my mother still asks when I go back"],
	],
};

const wordsOf = (lines) =>
	lines.flatMap(([from, to, line]) => {
		const words = line.split(" ");
		const each = (to - from) / words.length;
		return words.map((text, i) => ({ text, start: from + each * i, end: from + each * (i + 1) }));
	});

/** The operations in a text, in their order. */
function operationsIn(text) {
	const out = [];
	for (let from = text.indexOf('{"do"'); from >= 0; from = text.indexOf('{"do"', from)) {
		let depth = 0;
		let to = from;
		do {
			if (text[to] === "{") depth += 1;
			if (text[to] === "}") depth -= 1;
			to += 1;
		} while (depth);
		out.push(JSON.parse(text.slice(from, to)));
		from = to;
	}
	// Nobody listens here: the words come from who heard them.
	return out.filter((one) => one.do !== "text.hear");
}

/** The second of its file, or of the scene it shows, that a clip plays at `at`. */
const playedAt = (clip, at) => (at * SECOND - clip.startTime + clip.trimStart) / SECOND;
const isAt = (clip, at) => clip.startTime <= at * SECOND && at * SECOND < clip.startTime + clip.duration;

test("the steps of the guide `talk` run as they stand, and cameras, microphones and captions stay together", TIME, async (t) => {
	const root = await tempRoot(t);
	const footage = (await realpath(await mkdtemp(join(tmpdir(), "talk-")))).replaceAll("\\", "/");
	const names = ["cam-a.mp4", "cam-b.mp4", "mic-a.wav", "mic-b.wav"];
	for (const name of names) await writeFile(`${footage}/${name}`, name);
	const outside = new Outside({ root });
	const rooms = makeRooms(root);
	const probe = async (path) =>
		path.endsWith(".wav") ? { kind: "audio", duration: 60, audio: 1 } : { kind: "video", duration: 60, width: 1920, height: 1080, fps: 25, audio: 1 };
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(footage, { recursive: true, force: true });
	});

	const ops = operationsIn(loadGuides().get("talk").text).flatMap((op) => {
		if (op.do === "new") return [op, ...names.map((path) => ({ do: "media.add", path }))];
		if (op.do === "media.words") return Object.entries(SAID).map(([media, lines]) => ({ ...op, media, words: wordsOf(lines) }));
		if (op.do === "text.caption") return [op, { ...op, media: "mic-b", color: "#ffb347" }];
		return [op];
	});
	// A cut in another shape beside it has all of it as well.
	ops.push({ do: "scenes.new", name: "Wide", size: "16:9" });
	assert.ok(ops.length >= 18, `${ops.length} operations`);
	const got = await agents.tool("do", { ops });
	assert.equal(got.ok, true, got.text ?? got.why);
	// What it finds are the ends of files that go on after the last word, nothing else.
	const checked = await agents.tool("check");
	assert.equal(checked.problems, 0, checked.text);

	const room = await rooms.open(got.project);
	assert.equal((await room.flush()).ok, true);
	const project = JSON.parse(await fileText(root, got.project));
	const cuts = project.scenes.filter((scene) => scene.kind !== "compound");
	assert.deepEqual(
		cuts.map((scene) => scene.canvasSize ?? project.settings.canvasSize),
		[
			{ width: 1080, height: 1920 },
			{ width: 1920, height: 1080 },
		],
	);
	for (const scene of cuts) {
		// A piece that was cut off stands at the end of the list.
		const main = scene.tracks.main.elements.toSorted((a, b) => a.startTime - b.startTime);
		const sounds = scene.tracks.audio.flatMap((track) => track.elements);
		const texts = scene.tracks.overlay.flatMap((track) => track.elements).filter((clip) => clip.captionOf);
		const inner = project.scenes.find((one) => one.id === main[0].sceneId);
		const cameras = [inner.tracks.main, ...inner.tracks.overlay].flatMap((track) => track.elements);
		assert.ok(cameras.length === 2 && cameras.every((clip) => clip.params.muted === true), "the cameras are silent");
		const cameraOf = (angle) => [inner.tracks.main, ...inner.tracks.overlay].find((track) => track.id === angle).elements[0].mediaId;

		const end = main.at(-1).startTime + main.at(-1).duration;
		// Before the first word 1 s, and 2.5, 3 and 7.5 s without a word are gone, but for the breath that stays.
		assert.ok(end / SECOND < 60 - 12 && end / SECOND > 60 - 14.5, `${end / SECOND} s long: ${JSON.stringify(main.map((clip) => [clip.startTime / SECOND, clip.duration / SECOND, clip.trimStart / SECOND]))}`);
		// Both in the picture at first, each at the second that the cameras below are at.
		const two = scene.tracks.overlay.flatMap((track) => track.elements).filter((clip) => /^cam-[ab]$/.test(clip.mediaId ?? ""));
		for (const at of [0.25, 2, 4]) {
			const both = two.filter((clip) => isAt(clip, at));
			assert.deepEqual(both.map((clip) => clip.mediaId).toSorted(), ["cam-a", "cam-b"], `two at ${at}`);
			for (const clip of both) assert.ok(clip.params.muted === true && Math.abs(playedAt(clip, at) - playedAt(main.find((one) => isAt(one, at)), at)) < 0.001, `${clip.mediaId} at ${at}`);
		}
		let looked = 0;
		for (let at = 0.25; at < end / SECOND; at += 0.5) {
			const shown = main.find((clip) => isAt(clip, at));
			assert.ok(shown, `nothing shows at ${at}`);
			const second = playedAt(shown, at);
			for (const media of Object.keys(SAID)) {
				const heard = sounds.filter((clip) => clip.mediaId === media && isAt(clip, at));
				assert.equal(heard.length, 1, `${media} at ${at}`);
				assert.ok(heard[0].params.muted !== true && Math.abs(playedAt(heard[0], at) - second) < 0.001, `${media} at ${at}: ${playedAt(heard[0], at)}, the camera ${second}`);
				for (const [from, to, line] of SAID[media]) {
					if (second < from + 0.1 || second > to - 0.1) continue;
					looked += 1;
					const caption = texts.find((clip) => isAt(clip, at) && line.includes(clip.name.replace("...", "").trim()));
					assert.ok(caption, `no caption at ${at} for "${line}"`);
				}
			}
			assert.equal(cameraOf(shown.angle ?? inner.multicam?.angles?.[0] ?? inner.tracks.main.id), second < 7.5 ? "cam-a" : "cam-b", `who shows at ${at}`);
		}
		assert.ok(looked > 20, `${looked} moments with words`);
		// A colour for each.
		const colors = new Map(texts.map((clip) => [sounds.find((sound) => sound.id === clip.captionOf)?.mediaId, clip.params.color]));
		assert.equal(new Set(colors.values()).size, 2, JSON.stringify([...colors]));
	}
});
