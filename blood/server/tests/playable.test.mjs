// Videos that the browser can't play, made into ones it can (playable.js, `Agents.remade`): the colours of a phone's bright
// recording, one after the other, how far it is, a stop, a file that was made before, and one that is made again.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/playable.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { inTurn, playableOf } from "../playable.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const has = (program) => !spawnSync(program, ["-version"], { windowsHide: true }).error;
const TOOLS = { timeout: 180000, skip: has("ffmpeg") && has("ffprobe") ? false : "needs FFmpeg" };
const WHOLE = { ...TOOLS, skip: TOOLS.skip || (REAL ? false : "needs the real module: set CORE_WASM") };

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { windowsHide: true, maxBuffer: 64 << 20 });
const HEVC = ["-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1"];
/** What stands beside each other in the picture, as a screen shows it: skin, leaves, sky, grey and nearly white. */
const COLOURS = [[200, 120, 90], [60, 140, 60], [70, 110, 190], [128, 128, 128], [235, 235, 235]];
const hex = (rgb) => `0x${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

async function folder(t) {
	const made = (await realpath(await mkdtemp(join(tmpdir(), "playable-")))).replaceAll("\\", "/");
	t.after(() => rm(made, { recursive: true, force: true }));
	return made;
}

/** The colours as a phone records them: bright light written as `light`, in ten bits. */
function bright(path, light) {
	const sources = COLOURS.flatMap((rgb) => ["-f", "lavfi", "-i", `color=${hex(rgb)}:s=128x256:r=30:d=1,format=gbrp`]);
	const linear = "zscale=tin=iec61966-2-1:pin=bt709:min=gbr:rin=pc:p=bt709:t=linear:m=gbr:npl=203,format=gbrpf32le";
	const filter = `hstack=${COLOURS.length},${linear},zscale=tin=linear:t=${light}:p=bt2020:m=bt2020nc:r=tv:npl=203,format=yuv420p10le`;
	ffmpeg(...sources, "-filter_complex", filter, ...HEVC, "-x265-params", `log-level=none:colorprim=bt2020:transfer=${light}:colormatrix=bt2020nc`, "-color_primaries", "bt2020", "-color_trc", light, "-colorspace", "bt2020nc", "-color_range", "tv", "-f", "mp4", path);
}

/** The colour in the middle of each part, read as an ordinary HD video is. */
function coloursOf(path) {
	const bytes = ffmpeg("-i", path, "-frames:v", "1", "-vf", `scale=${COLOURS.length}:1:flags=area:in_color_matrix=bt709:in_range=tv,format=rgb24`, "-f", "rawvideo", "pipe:1");
	return COLOURS.map((_, i) => [...bytes.subarray(i * 3, i * 3 + 3)]);
}

const aboutVideo = (path) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_streams", path], { windowsHide: true })).streams.find(({ codec_type }) => codec_type === "video");

for (const light of ["arib-std-b67", "smpte2084"])
	test(`a bright recording (${light}) has the colours of an ordinary screen afterwards, and is not washed out`, TOOLS, async (t) => {
		const at = await folder(t);
		bright(`${at}/phone.mov`, light);
		const before = aboutVideo(`${at}/phone.mov`);
		assert.deepEqual([before.codec_name, before.pix_fmt, before.color_transfer], ["hevc", "yuv420p10le", light]);
		assert.equal(await playableOf(`${at}/phone.mov`, `${at}/made.mp4`, "phone.mov"), ".mp4");
		const after = aboutVideo(`${at}/made.mp4`);
		assert.deepEqual([after.codec_name, after.pix_fmt, after.color_space, after.color_transfer, after.color_primaries], ["h264", "yuv420p", "bt709", "bt709", "bt709"]);
		const seen = coloursOf(`${at}/made.mp4`);
		t.diagnostic(`seen: ${seen.join(" | ")}`);
		const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb);
		for (const [i, wanted] of COLOURS.entries()) {
			const off = Math.max(...wanted.map((v, k) => Math.abs(v - seen[i][k])));
			assert.ok(off <= 24, `${wanted} became ${seen[i]}`);
			// The mark of a washed-out picture: the colours come closer to grey.
			assert.ok(spread(seen[i]) >= spread(wanted) * 0.85 - 4, `${wanted} lost its colour: ${seen[i]}`);
		}
	});

test("what the phone only marked as turned stands afterwards, and a file that is none is refused by its name", TOOLS, async (t) => {
	const at = await folder(t);
	ffmpeg("-f", "lavfi", "-i", "testsrc2=s=322x180:r=30:d=1", "-f", "lavfi", "-i", "sine=300:d=1", ...HEVC, "-x265-params", "log-level=none", "-pix_fmt", "yuv420p", "-c:a", "aac", `${at}/lying.mp4`);
	ffmpeg("-display_rotation", "90", "-i", `${at}/lying.mp4`, "-c", "copy", `${at}/turned.mp4`);
	const far = [];
	await playableOf(`${at}/turned.mp4`, `${at}/made.mp4`, "turned.mp4", { told: (one) => far.push(one) });
	const { width, height } = aboutVideo(`${at}/made.mp4`);
	assert.deepEqual([width, height], [180, 322]);
	assert.ok(far.at(-1).part > 0.5 && far.every(({ part }) => part >= 0 && part <= 1), JSON.stringify(far));
	await assert.rejects(playableOf(`${at}/nothing.mov`, `${at}/no.mp4`, "holiday.mov"), /"holiday\.mov" can't be read as a video/);
	await assert.rejects(playableOf(`${at}/turned.mp4`, `${at}/no.mp4`, "holiday.mov", { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
});

test("one is made at a time, and one that is stopped while it waits gives its turn away", async () => {
	let now = 0;
	let most = 0;
	const work = async () => {
		most = Math.max(most, ++now);
		await new Promise((done) => setTimeout(done, 20));
		now--;
		return "made";
	};
	const stop = new AbortController();
	const all = [inTurn(work), inTurn(work, stop.signal), inTurn(work)];
	const stopped = assert.rejects(all[1], /It was stopped/);
	stop.abort();
	await stopped;
	assert.deepEqual([await all[0], await all[2], most], ["made", "made", 1]);
});

test("a project has one of it, another project takes that one, and it can be stopped and made again", WHOLE, async (t) => {
	const root = await tempRoot(t);
	const at = await folder(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [] });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	for (const name of ["One", "Two"]) assert.equal((await agents.tool("do", { ops: [{ do: "new", name }] })).ok, true);
	ffmpeg("-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", ...HEVC, "-x265-params", "log-level=none", "-pix_fmt", "yuv420p", `${at}/IMG_1.MOV`);
	const of = "0123456789abcdef";
	const bin = (project) => outside.kept(project, "media")?.files ?? [];
	/** As the page does: it asks, sends the bytes when they are wanted, and asks until it is done. */
	const bring = async (project, mark = of) => {
		const about = { of: mark, name: "IMG_1.MOV", original: `${at}/IMG_1.MOV` };
		let got = await agents.remade(project, about);
		const wasWanted = !!got.got?.wanted;
		if (wasWanted) {
			const part = await files.place(project);
			await copyFile(`${at}/IMG_1.MOV`, part);
			got = await agents.remade(project, about, part);
		}
		while (got.fetching) got = await agents.remade(project, about);
		return { ...got.got, why: got.why, wasWanted };
	};
	const first = await bring("one");
	assert.equal(first.wasWanted, true, first.why);
	const [file] = bin("one");
	assert.deepEqual([file.id, file.name, file.width, file.original], [first.media, "IMG_1.mp4", 320, `${at}/IMG_1.MOV`]);
	// The same once more: nothing is sent, and nothing is made.
	assert.deepEqual(await bring("one"), { media: first.media, same: true, why: undefined, wasWanted: false });
	assert.equal(bin("one").length, 1);
	const second = await bring("two");
	assert.deepEqual([second.wasWanted, bin("two").length, bin("two")[0].origin], [false, 1, file.origin]);
	// An agent hears nothing of where the person has it, and can't name a place.
	assert.doesNotMatch((await agents.tool("do", { project: "one", ops: [{ do: "media.list" }] })).text, /IMG_1\.MOV/);

	// Another one is stopped: nothing of it stays.
	const about = { of: "fedcba9876543210", name: "IMG_2.MOV" };
	ffmpeg("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=60:d=20", "-c:v", "libx264", "-preset", "ultrafast", `${at}/long.mov`);
	const part = await files.place("one");
	await copyFile(`${at}/long.mov`, part);
	const busy = await agents.remade("one", about, part);
	assert.ok(busy.fetching, JSON.stringify(busy));
	assert.match((await agents.remade("one", { ...about, stop: true })).why, /It was stopped/);
	assert.equal(bin("one").length, 1);
	assert.deepEqual(readdirSync(outside.copies("one")).filter((name) => name.endsWith(".part") || /IMG_2/.test(name)), []);

	// Its copy is gone: it is made again of the file the person has, under the same id.
	const before = file.path;
	await rm(before);
	const ask = { media: file.id, again: true };
	let got = await agents.remade("one", ask);
	while (got.fetching) got = await agents.remade("one", ask);
	assert.equal(got.ok, true, got.why);
	assert.equal(bin("one").length, 1);
	assert.ok(existsSync(bin("one")[0].path) && (await stat(bin("one")[0].path)).size > 0);
	await rm(`${at}/IMG_1.MOV`);
	assert.match((await agents.remade("one", ask)).why, /"IMG_1\.MOV" is not where it was/);
});
