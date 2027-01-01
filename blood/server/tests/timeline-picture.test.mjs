// The picture of the timeline for an agent (timeline-picture.js), and that `view` comes with it:
//   CORE_WASM=core-check.wasm node --test blood/server/tests/timeline-picture.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { mcp } from "../mcp.js";
import { Outside } from "../outside.js";
import { drawn, LEGEND, levelsOf, rowsOf, silentIn } from "../timeline-picture.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const head = (image) => {
	const png = Buffer.from(image.data, "base64");
	assert.equal(png.toString("latin1", 1, 4), "PNG");
	return [png.readUInt32BE(16), png.readUInt32BE(20)];
};
/** Two takes with a hole between them, a title, and a song that stops for a second. */
const LANES = [
	{ track: "t2", kind: "text", clips: [{ id: "hook", kind: "text", from: 0, to: 2, says: "HELLO" }] },
	{ track: "main", kind: "main", clips: [{ id: "take", kind: "video", from: 0, to: 4, media: "rec", at: 30, until: 34, silent: true }, { id: "a2", kind: "image", from: 6, to: 10, media: "photo", at: 0, until: 4, silent: true }] },
	{ track: "music", kind: "audio", clips: [{ id: "song", kind: "audio", from: 0, to: 10, media: "song", at: 2, until: 12 }] },
];
/** Ten letters for a second: quiet from second 5 to 6 of the file. */
const WAVE = `10:${Array.from({ length: 200 }, (_, i) => (i >= 50 && i < 60 ? "A" : "z")).join("")}`;
const nowhere = async () => null;

test("a long part is drawn in rows, and how loud a file is is read at any second of it", () => {
	assert.deepEqual(rowsOf(0, 10), [[0, 10]]);
	assert.deepEqual(rowsOf(10, 40), [[10, 25], [25, 40]]);
	assert.equal(rowsOf(0, 3600).length, 4);
	const loud = levelsOf("2:A/z");
	assert.deepEqual([loud(0), loud(0.5), loud(1) > 0.5, loud(1.5), loud(-1)], [0, 1, true, 0, 0]);
	assert.equal(levelsOf(null), null);
});

test("the lines say where nothing is heard, in seconds of the timeline", async () => {
	const levels = new Map([["song/0", levelsOf(WAVE)]]);
	assert.deepEqual(silentIn(LANES, levels, 0, 10).map((one) => one.map((x) => Math.round(x * 10) / 10)), [[3, 4]]);
	// A track that is turned off is not heard at all.
	assert.deepEqual(silentIn(LANES.map((lane) => ({ ...lane, muted: true })), levels, 0, 10), [[0, 10]]);
	const { image, lines } = await drawn({ from: 0, to: 10, lanes: LANES }, { pathOf: nowhere, waveOf: async () => WAVE });
	assert.deepEqual(lines, ["No sound: 3-4.", LEGEND]);
	assert.deepEqual(head(image), [1280, 24 + 34 + 64 + 44 + 16]);
});

test("a hole is red, a cut is yellow, and a clip has the color of its kind", async () => {
	const { image } = await drawn({ from: 0, to: 10, lanes: [LANES[0], { ...LANES[1], clips: [...LANES[1].clips, { id: "end", kind: "video", from: 4, to: 5, silent: true }] }, LANES[2]] }, { pathOf: nowhere, waveOf: async () => WAVE });
	const at = pixelsOf(image);
	const xOf = (second) => Math.round(104 + (1160 * second) / 10);
	const main = 4 + 24 + 34;
	const reds = Array.from({ length: 12 }, (_, i) => at(xOf(5.5) + i, main + 30)).filter(([r, g, b]) => r > 180 && g < 90 && b < 90);
	assert.ok(reds.length >= 3, `${reds.length} red dots in the hole`);
	assert.deepEqual(at(xOf(4), main + 40), [255, 214, 90]);
	assert.deepEqual(at(xOf(2), main + 40), [52, 98, 156]);
	assert.deepEqual(at(xOf(8), main + 40), [44, 122, 128]);
});

test("what is not there is told, and what is not known yet is no silence", async () => {
	const lines = async (wave) => (await drawn({ from: 0, to: 10, lanes: LANES }, { pathOf: nowhere, waveOf: async () => wave })).lines;
	assert.deepEqual(await lines(null), ["How loud it is was not read yet: song. Send view again in a moment.", LEGEND]);
	assert.deepEqual(await lines(false), ["These files are missing, so nothing of them is drawn: song. check says what to send.", LEGEND]);
	const many = Array.from({ length: 15 }, (_, i) => ({ track: `t${i}`, kind: "text", clips: [{ id: `x${i}`, kind: "text", from: 0, to: 2, says: "x" }] }));
	assert.deepEqual((await drawn({ from: 0, to: 2, lanes: many }, { pathOf: nowhere, waveOf: nowhere })).lines, ["No clip has a sound.", "3 tracks are not in the picture: there are too many.", LEGEND]);
	// The sounds lie under all others: they are drawn, and heard also where there is no room for them.
	const loud = [...many, LANES[1], ...Array.from({ length: 6 }, (_, i) => ({ ...LANES[2], track: `s${i}` }))];
	const { image, lines: told } = await drawn({ from: 0, to: 10, lanes: loud }, { pathOf: nowhere, waveOf: async () => WAVE });
	assert.deepEqual(told, ["No sound: 3-4.", "10 tracks are not in the picture: there are too many.", LEGEND]);
	assert.equal(head(image)[1], 24 + 7 * 34 + 64 + 4 * 44 + 16);
});

test("a compound clip and a sound of the library are heard, though nobody knows how loud", async () => {
	const lanes = [{ track: "main", kind: "main", clips: [{ id: "intro", kind: "compound", from: 0, to: 4 }, { id: "quiet", kind: "compound", from: 4, to: 6, silent: true }] }, { track: "music", kind: "audio", clips: [{ id: "boom", kind: "audio", from: 7, to: 10 }] }];
	const lines = async (all) => (await drawn({ from: 0, to: 10, lanes: all }, { pathOf: nowhere, waveOf: nowhere })).lines;
	assert.deepEqual(await lines(lanes), ["No sound: 4-7.", "These have sound, and how loud is not drawn: intro, boom.", LEGEND]);
	assert.deepEqual(await lines([{ ...lanes[0], clips: [lanes[0].clips[1]] }, { ...lanes[1], muted: true }]), ["No clip has a sound.", LEGEND]);
});

test("an agent's view comes with a picture, over the protocol as well", { ...FFMPEG, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc=s=160x90:d=4:r=10", "-f", "lavfi", "-i", "sine=440:d=4", "-af", "volume='if(between(t,2,3),0,1)':eval=frame", "-pix_fmt", "yuv420p", `${footage}/film.mp4`], { windowsHide: true });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Seen" }, { do: "media.add", path: "film.mp4" }, { do: "place", media: "film", id: "take" }, { do: "split", clip: "take", at: 1 }, { do: "view" }] });
	assert.equal(made.ok, true, made.text);
	assert.match(made.text, /5 view: ok .*\n0 to 4 s, left to right\..*\nCuts on the main track: 1\.\nNo sound: 2(\.0\d)?-(2\.9\d*|3)\.\nBlue is video/);
	assert.ok(!made.text.includes("lanes"), "the lanes are for the picture alone");
	assert.equal(head(made.results[4].image)[0], 1280);
	const { result } = await mcp(agents)({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "do", arguments: { ops: [{ do: "view", from: 1, to: 2 }] } } });
	assert.deepEqual(result.content.map(({ type }) => type), ["text", "image"]);
	assert.equal(result.content[1].mimeType, "image/png");
	// One that is refused has none.
	const none = await agents.tool("do", { ops: [{ do: "view", from: 9 }] });
	assert.equal(none.ok, false);
	assert.equal(none.results[0].image, undefined);
});

/** Reads the dots of a PNG with four bytes each and no filters but those of its kind. */
function pixelsOf(image) {
	const png = Buffer.from(image.data, "base64");
	const wide = png.readUInt32BE(16);
	const parts = [];
	for (let at = 8; at < png.length; ) {
		const size = png.readUInt32BE(at);
		if (png.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(png.subarray(at + 8, at + 8 + size));
		at += size + 12;
	}
	const raw = inflateSync(Buffer.concat(parts));
	const each = png[25] === 6 ? 4 : 3;
	const line = wide * each;
	const out = Buffer.alloc((raw.length / (line + 1)) * line);
	for (let y = 0; y * (line + 1) < raw.length; y += 1) {
		const filter = raw[y * (line + 1)];
		for (let x = 0; x < line; x += 1) {
			const left = x >= each ? out[y * line + x - each] : 0;
			const up = y ? out[(y - 1) * line + x] : 0;
			const corner = y && x >= each ? out[(y - 1) * line + x - each] : 0;
			const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
			const guess = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
			out[y * line + x] = raw[y * (line + 1) + 1 + x] + guess;
		}
	}
	return (x, y) => [...out.subarray(y * line + x * each, y * line + x * each + 3)];
}
