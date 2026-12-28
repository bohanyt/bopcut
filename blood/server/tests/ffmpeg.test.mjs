// The still of a real video: FFmpeg makes videos whose pictures carry their own number, and the still
// has to have the number of the one that is shown then.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Agents } from "../agents.js";
import { ffmpegStill, Files, pictureAt } from "../files.js";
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

/** What the file says around a moment, and which pictures FFmpeg gives after jumps of different lengths. */
function told(video, seconds) {
	const probe = (...more) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-select_streams", "v:0", ...more, "-show_entries", "packet=pts_time,flags:format=start_time,duration", video]));
	const all = probe();
	const zero = Number(all.format.start_time);
	const near = probe("-read_intervals", `${(seconds + zero).toFixed(6)}%${(seconds + zero + 1).toFixed(6)}`);
	const { start, after, key } = pictureAt(all, seconds);
	const middle = (start + after) / 2;
	const jumps = [0, 0.3, 0.6, 1, 1.5, key, key - 1].filter((jump) => jump >= 0 && jump < middle).map((jump) => {
		execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-ss", String(jump), "-i", video, "-ss", String(middle - jump), "-map", "0:v:0", "-frames:v", "1", `${video}.png`]);
		return `${jump}: ${numberOf(`${video}.png`)}`;
	});
	const line = ({ packets }) => packets.map((one) => `${(Number(one.pts_time) - zero).toFixed(3)}${one.flags[0]}`).join(" ");
	return JSON.stringify({ seconds, zero, whole: pictureAt(all, seconds), near: pictureAt(near, seconds), jumps, all: line(all), nearby: line(near) });
}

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
					if (numberOf(to) !== shown(n)) assert.equal(numberOf(to), shown(n), `${name}: picture ${n}, ${part} of it later; ${told(video, (n + part) / fps + late)}`);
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
		agents.close();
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
