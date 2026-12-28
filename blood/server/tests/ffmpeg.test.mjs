// The still of a real video: FFmpeg makes videos whose pictures carry their own number, and the still
// has to have the number of the one that is shown then.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { Agents } from "../agents.js";
import { ffmpegStill, ffmpegVideo, ffprobe, Files, pictureAt } from "../files.js";
import { Outside } from "../outside.js";
import { FFMPEG, firstOf, make, numberOf } from "./numbered.mjs";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

test("which picture is shown at a moment, by what ffprobe says", () => {
	const packets = [0, 0.1, 0.067, 0.033, 0.5].map((at) => ({ pts_time: String(at + 1.4), flags: at === 0 || at === 0.1 ? "K__" : "___" }));
	const answer = { packets: [...packets, { pts_time: "1.6", flags: "_D" }], format: { start_time: "1.4", duration: "0.6" } };
	const at = (seconds, what = "start") => Math.round(pictureAt(answer, seconds)[what] * 1000);
	assert.deepEqual([0, 0.05, 0.0666, 0.3, 0.499, 0.5, 0.6].map((seconds) => at(seconds)), [0, 33, 67, 100, 500, 500, 500]);
	assert.deepEqual([0, 0.05, 0.3, 0.5].map((seconds) => at(seconds, "key")), [0, 0, 100, 100]);
	assert.equal(pictureAt(answer, 0.8), null);
	assert.deepEqual(pictureAt({ packets: [{ dts_time: "0.5" }] }, 0.2), { start: 0.5, after: undefined, key: undefined });
	assert.equal(pictureAt({ packets: [{ pts_time: "0" }, { pts_time: "1.001" }], format: { start_time: "-0.021" } }, 1.001).start, 1.001);
	assert.equal(pictureAt({}, 0), null);
	assert.equal(pictureAt(null, 0), null);
});

test("the still is the picture that is shown then, in every kind of file", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	const kinds = [
		{ name: "30.mp4", rate: "30" },
		{ name: "29.97.mp4", rate: "30000/1001" },
		{ name: "23.976.mkv", rate: "24000/1001" },
		// Moved so that nothing in it starts before zero: its first picture comes after the sound.
		{ name: "moved.mkv", rate: "24000/1001", more: ["-avoid_negative_ts", "make_zero"] },
		// Its clock does not start at zero, and a jump in it ends anywhere.
		{ name: "25.ts", rate: "25", more: ["-output_ts_offset", "5"] },
		// One keyframe at the start only, and pictures left out: some are shown for half a second.
		{ name: "uneven.mp4", rate: "30", filter: ",select='not(between(mod(n,40),10,24))'", more: ["-fps_mode", "vfr", "-g", "1000"], shown: (n) => (n % 40 >= 10 && n % 40 <= 24 ? n - (n % 40) + 9 : n) },
	];
	await Promise.all(
		kinds.map(async ({ name, rate, shown = (n) => n, ...how }) => {
			const video = `${root}/${name}`;
			make(video, { rate, ...how });
			const [over, under = 1] = rate.split("/").map(Number);
			const fps = over / under;
			const late = firstOf(video);
			const last = Math.ceil(3 * fps) - 1;
			for (const n of [0, 1, 23, 24, 25, 47, 60, last]) {
				// Where it starts, in its middle, and just before the next one.
				for (const part of n % 24 ? [0.5] : [0, 0.5, 0.9]) {
					const to = `${root}/${name} ${n} ${part}.png`;
					assert.equal(await ffmpegStill(video, (n + part) / fps + late, to), true);
					assert.equal(numberOf(to), shown(n), `${name}: picture ${n}, ${part} of it later`);
				}
			}
			await assert.rejects(ffmpegStill(video, 50, `${root}/none.png`), (error) => error.name === "Refusal" && /No picture could be taken out of ".*" at 50 s\./.test(error.message));
		}),
	);
});

test("a freeze of a real video holds the picture that was shown at that moment", { ...FFMPEG, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	make(`${footage}/count.mp4`, { rate: "30000/1001" });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const { results } = await agents.tool("do", {
		ops: [
			{ do: "new", name: "Count" },
			{ do: "media.add", path: "count.mp4" },
			{ do: "place", media: "count", id: "take", from: 0.5, duration: 2 },
			{ do: "freeze", clip: "take", at: 1 },
		],
	});
	assert.deepEqual(results.map((one) => one.ok), [true, true, true, true], JSON.stringify(results));
	const [video, image] = outside.kept("count", "media").files;
	assert.deepEqual([video.width, video.height, video.fps, video.audio], [160, 32, 29.97, 1]);
	assert.equal(image.kind, "image");
	// 1.5 s of the file: 1.5 * 30000 / 1001 = 44.96. The timeline's own pictures lie 1/30 s apart.
	assert.equal(numberOf(image.path), 44);
	assert.ok((await readFile(image.path)).length > 0);
});

test("a GIF becomes a video of its length; a still one, a cut-out and what can't be read stay as they are", FFMPEG, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	const gif = (name, picture, filter = "null") => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", picture, "-vf", filter, `${footage}/${name}.gif`], { windowsHide: true });
	// Odd sides, and a list of colours with a clear one for "as before".
	gif("party", "testsrc=s=81x47:r=10:d=1.2");
	gif("still", "testsrc=s=80x48:r=10:d=0.1");
	gif("sticker", "testsrc=s=80x48:r=10:d=0.5", "format=rgba,colorchannelmixer=aa=0:enable='lt(n,3)',split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse");
	assert.equal(await ffmpegVideo(`${footage}/party.gif`, `${root}/party.part`), true);
	const { kind, duration, width, height, fps } = await ffprobe(`${root}/party.part`);
	assert.deepEqual({ kind, duration, width, height, fps }, { kind: "video", duration: 1.2, width: 80, height: 46, fps: 10 });
	for (const name of ["still", "sticker", "none"]) assert.equal(await ffmpegVideo(`${footage}/${name}.gif`, `${root}/${name}.part`), false, name);
	assert.equal(await ffmpegVideo(`${footage}/party.gif`, `${root}/x.part`, "no-such-program", "no-such-program"), false);
	assert.deepEqual((await readdir(root)).filter((name) => name.endsWith(".part")), ["party.part"]);
	if (!REAL) return;

	const rooms = makeRooms(`${root}/projects`);
	const outside = new Outside({ root: `${root}/projects` });
	const agents = new Agents({ rooms, outside, files: new Files({ root: `${root}/projects`, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	await agents.tool("do", { ops: [{ do: "new", name: "Pictures" }] });
	const add = async (more) => {
		const said = await agents.tool("do", { ops: [{ do: "media.add", ...more }] });
		return said.results?.[0] ?? said;
	};
	const first = await add({ path: "party.gif" });
	assert.deepEqual([first.got?.name, first.got?.kind, first.got?.duration], ["party.mp4", "video", 1.2], JSON.stringify(first));
	// The same one again, by another name, is the same file.
	await copyFile(`${footage}/party.gif`, `${footage}/again.gif`);
	assert.equal((await add({ path: "again.gif" })).got.media, first.got.media);
	assert.equal((await add({ path: "sticker.gif" })).got.kind, "image");
	assert.equal((await add({ path: "party.gif", kind: "image" })).got.kind, "image");
	// One a page sends: only the video stays in the project's folder.
	const [project] = await rooms.list();
	const send = async (name) => {
		const part = await agents.files.place(project);
		await copyFile(`${footage}/${name}.gif`, part);
		return agents.received(project, part, `${name} of mine.gif`);
	};
	gif("dance", "testsrc=s=64x64:r=25:d=0.4");
	const sent = await send("dance");
	assert.deepEqual([sent.got?.name, sent.got?.kind], ["dance of mine.mp4", "video"], JSON.stringify(sent));
	assert.equal((await send("sticker")).got.kind, "image");
	assert.deepEqual((await agents.files.copies(project)).sort(), ["dance of mine.mp4", "party.mp4", "sticker of mine.gif"]);
});
