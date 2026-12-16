import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { guessKeyColor } from "./key-color";
import { ffmpegPicture } from "./picture-server";

const ffmpeg = Bun.which("ffmpeg");

describe.skipIf(!ffmpeg)("a clip's picture read with ffmpeg on the server", () => {
	let dir: string;
	beforeAll(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "screen-picture-")); });
	afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

	/** Black for half a second, then one color, made with a color matrix that the file names or not. */
	const makeVideo = ({ name, size, matrix, named }: { name: string; size: string; matrix: "bt709" | "bt601"; named: boolean }) => {
		const file = path.join(dir, name);
		const made = spawnSync(ffmpeg!, ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x10a848:s=${size}:r=10:d=2,format=rgb24`,
			"-vf", `drawbox=t=fill:c=black:enable='lt(t,0.5)',scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,setparams=colorspace=${named ? (matrix === "bt709" ? "bt709" : "smpte170m") : "unknown"}`,
			"-c:v", "libx264", "-qp", "4", file], { windowsHide: true });
		expect(made.stderr.toString()).toBe("");
		return file;
	};
	const channels = (color: string | null) => [1, 3, 5].map((at) => Number.parseInt((color ?? "").slice(at, at + 2), 16));

	test.each([
		["an HD video that names no matrix", { name: "hd.mp4", size: "1280x720", matrix: "bt709", named: false }],
		["an HD video that names its matrix", { name: "hd-named.mp4", size: "1280x720", matrix: "bt709", named: true }],
		["an SD video", { name: "sd.mp4", size: "640x360", matrix: "bt601", named: false }],
	] as const)("the colors of %s are the ones the browser shows", async (_case, video) => {
		const file = makeVideo(video);
		const [width, height] = video.size.split("x").map(Number);
		const picture = await ffmpegPicture({ file, media: { width, height }, video: true, seconds: 1 });
		expect([picture.width, picture.height]).toEqual([320, 180]);
		for (const [index, value] of channels(guessKeyColor(picture)).entries()) expect(Math.abs(value - [0x10, 0xa8, 0x48][index])).toBeLessThanOrEqual(3);
		// The moment asked for, not the file's first frame.
		expect(guessKeyColor(await ffmpegPicture({ file, media: { width, height }, video: true, seconds: 0.1 }))).toBeNull();
	});

	test("an image keeps its colors, and a file without a picture is an error in a few words", async () => {
		const file = path.join(dir, "still.png");
		spawnSync(ffmpeg!, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x10a848:s=1280x720,format=rgb24", "-frames:v", "1", file], { windowsHide: true });
		expect(guessKeyColor(await ffmpegPicture({ file, media: { width: 1280, height: 720 }, video: false, seconds: 0 }))).toBe("#10a848");
		const missing = await ffmpegPicture({ file: path.join(dir, "gone.mp4"), media: { width: 1280, height: 720 }, video: true, seconds: 0 }).catch((error: Error) => error.message);
		expect(missing).toContain("ffmpeg failed");
		expect(String(missing).length).toBeLessThan(600);
	});
});
