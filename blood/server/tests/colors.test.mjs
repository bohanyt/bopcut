// A very small picture of a file with its colors (colors.js), and the colors of a still:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/colors.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { colorsOf } from "../colors.js";
import { ffmpegStill, Files } from "../files.js";
import { Outside } from "../outside.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const ran = (...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { windowsHide: true });
/** `[width, height, colorAt]` of such a text. */
function read(text) {
	const [form, width, height, data] = text.split(":");
	assert.equal(form, "c1");
	const bytes = Buffer.from(data, "base64");
	assert.equal(bytes.length, width * height * 3);
	return [Number(width), Number(height), (x, y) => [...bytes.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)]];
}
const near = (color, wanted, what) => assert.ok(color.every((one, i) => Math.abs(one - wanted[i]) <= 5), `${what}: ${color} and not ${wanted}`);
const LEAF = [16, 192, 64];
const film = (to, size, matrix, ...more) => ran("-f", "lavfi", "-i", `color=c=0x10C040:s=${size}:r=10:d=1`, "-vf", `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,setparams=colorspace=unknown`, ...more, "-c:v", "libx264", to);

test("a picture is made small, upright and never larger, and what shows nothing is black", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	ran("-f", "lavfi", "-i", "color=c=0xC02010:s=100x100", "-vf", "format=rgba,pad=200:100:0:0:color=0x00FF0000", "-frames:v", "1", `${root}/half.png`);
	const [width, height, at] = read(await colorsOf(`${root}/half.png`, { kind: "image" }, {}));
	assert.deepEqual([width, height, at(63, 31)], [64, 32, [0, 0, 0]]);
	near(at(0, 0), [192, 32, 16], "its left side");
	ran("-f", "lavfi", "-i", "color=c=0xC02010:s=4x2", "-frames:v", "1", `${root}/tiny.png`);
	assert.deepEqual(read(await colorsOf(`${root}/tiny.png`, { kind: "image" }, {})).slice(0, 2), [4, 2]);
	await assert.rejects(colorsOf(`${root}/none.png`, { kind: "image" }, {}), { name: "Refusal" });
	await assert.rejects(colorsOf(`${root}/half.png`, { kind: "image" }, { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
	film(`${root}/lying.mp4`, "320x160", "bt601");
	ran("-display_rotation", "90", "-i", `${root}/lying.mp4`, "-c", "copy", `${root}/turned.mp4`);
	const part = `${root}/one.part`;
	assert.deepEqual(read(await colorsOf(`${root}/turned.mp4`, { kind: "video", time: 0.5, size: 40 }, { still: ffmpegStill, part })).slice(0, 2), [20, 40]);
	assert.ok(!existsSync(part));
});

test("a video that doesn't say how its colors were written has those the preview shows", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	for (const [size, matrix] of [["1280x720", "bt709"], ["640x360", "bt601"]]) {
		film(`${root}/${matrix}.mp4`, size, matrix);
		const [, , at] = read(await colorsOf(`${root}/${matrix}.mp4`, { kind: "video", time: 0.5 }, { still: ffmpegStill, part: `${root}/one.part` }));
		near(at(5, 5), LEAF, size);
	}
	// Where it says so, that counts, however large it is.
	film(`${root}/told.mp4`, "1280x720", "bt601", "-colorspace", "smpte170m", "-bsf:v", "h264_metadata=matrix_coefficients=6");
	near(read(await colorsOf(`${root}/told.mp4`, { kind: "video", time: 0.5 }, { still: ffmpegStill, part: `${root}/one.part` }))[2](5, 5), LEAF, "told");
});

test("a message that lacks the colors of a file gets them, and nobody sees that they were missing", { timeout: 60000, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	film(`${footage}/leaf.mp4`, "640x360", "bt601");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const heard = [];
	// The packages that ask are not needed here: this stands in for one message of theirs.
	const asking = () => {
		const host = makeHost();
		const message = host.message.bind(host);
		host.message = (name, fields, ...rest) => {
			if (name !== "looks.histogram") return message(name, fields, ...rest);
			if (!fields.colors) return { ok: true, seq: null, got: { needs: ["colors"], clip: fields.clip, media: fields.clip, time: 0.4, size: 64, send: { ...fields, do: name } } };
			heard.push(fields.colors);
			return { ok: true, seq: null, got: { dark: 0 } };
		};
		return host;
	};
	const agents = new Agents({ rooms, makeHost: asking, idleAfter: 0, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	await agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "media.add", path: "leaf.mp4" }] });
	const ask = async (clip) => (await agents.tool("do", { ops: [{ do: "looks.histogram", clip }] })).text;
	assert.match(await ask("leaf"), /^1 looks\.histogram: ok dark=0$/);
	near(read(heard[0])[2](3, 3), LEAF, "the film");
	assert.match(await ask("nothing"), /"nothing" is no file of this project/);
	assert.deepEqual((await readdir(outside.copies("film"))).filter((name) => name.endsWith(".part")), []);
});
