import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { heldCurve, heldSeconds, heldShort } from "@/rendering/held";
import type { Runner } from "@/retrieval/server";
import { localizeErrorDetail } from "@/i18n/error-details";
import { createTranslator } from "@/i18n/translate";
import { heldOfVideo, type HeldInput, measureHeld } from "./held-measure";

let root: string;
const data = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-held-"));
	process.env.BOPENCUT_DATA = path.join(root, "data");
	for (const file of ["walk.mp4", "desk.mp4", "dark.mp4", "short.mp4", "torn.mp4", "photo.png", "sound.mp3"]) await fs.writeFile(path.join(root, file), file);
});
afterAll(async () => {
	if (data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = data;
	await fs.rm(root, { recursive: true, force: true });
});

const grid = Array.from({ length: 60 }, (_, i) => ({ x: 60 + 120 * (i % 10), y: 60 + 100 * Math.floor(i / 10) }));
/** The motions of a made-up video at 30 frames a second, as vid.stab writes them in text: `shift` pixels to the right at each frame, over `fields` places of it. */
const motions = (count: number, shift: (frame: number) => number, fields = grid.length) => `VID.STAB 1\n${Array.from({ length: count }, (_, i) => {
	const found = i ? grid.slice(0, fields) : [];
	return `Frame ${i + 1} (List ${found.length} [${found.map(({ x, y }) => `(LM ${Math.round(shift(i))} 0 ${x} ${y} 32 0.61 0.02)`).join(",")}])`;
}).join("\n")}\n`;

/** A stand-in for ffmpeg and ffprobe (CI has no ffmpeg): what each file is by its name. */
function tools({ vidstab = true } = {}) {
	const runs: string[][] = [];
	const runner: Runner = async (command, args) => {
		if (command === "ffprobe") {
			const file = args.at(-1)!, still = file.endsWith(".png"), sound = file.endsWith(".mp3");
			return { stdout: JSON.stringify({
				streams: sound ? [{ codec_type: "audio" }] : [{ codec_type: "video", width: 1280, height: 720, avg_frame_rate: "30/1" }],
				format: still ? { format_name: "png_pipe" } : { duration: file.includes("short") ? "3" : "30", format_name: "mov,mp4" },
			}), stderr: "" };
		}
		if (args.includes("-filters")) return { stdout: vidstab ? " .. vidstabdetect     V->V\n .. vidstabtransform  V->V\n" : " .. deshake V->V\n", stderr: "" };
		runs.push(args);
		const file = args[args.indexOf("-i") + 1], to = /result=([^:]+)/.exec(args[args.indexOf("-vf") + 1].replace(/\\+:/g, "|"))![1].replace("|", ":");
		const seconds = Number(args[args.indexOf("-t") + 1]), sway = (frame: number) => 12 * Math.sin(frame / 4);
		await fs.writeFile(to, file.includes("desk") ? motions(seconds * 30, () => 0) : file.includes("dark") ? motions(seconds * 30, sway, 2) : file.includes("torn") ? motions(4, sway) : motions(seconds * 30, sway));
		return { stdout: "", stderr: "" };
	};
	return { runs, with: { runner, ffmpeg: [vidstab ? "ffmpeg" : "ffmpeg-without"], ffprobe: ["ffprobe"] } };
}
const failed = (input: HeldInput, options?: Parameters<typeof tools>[0]) => measureHeld(input, root, AbortSignal.timeout(10_000), tools(options).with).then(() => "", (error: Error) => error.message);
const named = "or one of the movements calm, walk, run, jolt.";

test("the shake of a video is measured once and kept with the video's name", async () => {
	const { runs, with: fake } = tools();
	const measured = await measureHeld({ file: "walk.mp4", start: 2, seconds: 4 }, root, AbortSignal.timeout(10_000), fake);
	expect(measured).toMatchObject({ source: "walk.mp4", start: 2, seconds: 4, frames: 120 });
	expect(measured.most.turn).toBeGreaterThan(0.2);
	const curve = heldCurve(measured.curve)!;
	expect(curve.from).toEqual({ name: "walk.mp4", at: 2 });
	expect(heldSeconds(curve)).toBe(measured.loops);
	expect(heldShort(measured.curve)).toStartWith("walk.mp4 from 2 s #");
	expect(runs[0].slice(runs[0].indexOf("-ss"), runs[0].indexOf("-ss") + 4)).toEqual(["-ss", "2", "-t", "4"]);
	expect(await measureHeld({ file: "walk.mp4", start: 2, seconds: 4 }, root, AbortSignal.timeout(10_000), fake)).toBe(measured);
	expect(runs).toHaveLength(1);
});

test("a video that gives no movement says so in a plain sentence, with what to do instead", async () => {
	expect(await failed({ file: "gone.mp4" })).toBe("No file at gone.mp4 under AGENT_FILES_ROOT.");
	expect(await failed({ file: "sound.mp3" })).toBe("No video in sound.mp3.");
	expect(await failed({ file: "photo.png" })).toBe("photo.png is a picture: a picture does not move. Give a video, or one of the movements calm, walk, run, jolt.");
	expect(await failed({ file: "short.mp4", start: 2.5 })).toBe("short.mp4 has less than 1 s after 2.5 s: give an earlier start, or a longer video.");
	expect(await failed({ file: "desk.mp4", start: 1 })).toBe(`The camera of desk.mp4 does not shake from 1 s to 7 s, so there is no movement to take. Take a part that was filmed by hand, ${named}`);
	expect(await failed({ file: "dark.mp4" })).toBe(`There is too little to follow in dark.mp4: it is dark, blurred, or shows something plain. Take a brighter part with more in it, ${named}`);
	expect(await failed({ file: "torn.mp4" })).toBe("torn.mp4 has too few pictures there to measure (4): give an earlier start, or a longer video.");
	expect(await failed({ file: "walk.mp4", start: 9 }, { vidstab: false })).toStartWith("This FFmpeg has no vid.stab, which measures how a camera moves. Take one of the movements calm, walk, run, jolt,");
	// A person reads the same in the editor's language.
	const id = createTranslator("id"), shown = async (input: HeldInput, options?: Parameters<typeof tools>[0]) => localizeErrorDetail(await failed(input, options), id);
	expect(await shown({ file: "desk.mp4", start: 1 })).toBe(id("held.stands", { name: "desk.mp4" }));
	expect(await shown({ file: "dark.mp4" })).toBe(id("held.plain", { name: "dark.mp4" }));
	expect(await shown({ file: "short.mp4", start: 2.5 })).toBe(id("held.tooShort", { name: "short.mp4" }));
	expect(await shown({ file: "torn.mp4" })).toBe(id("held.tooShort", { name: "torn.mp4" }));
	expect(await shown({ file: "photo.png" })).toBe(id("held.picture", { name: "photo.png" }));
	expect(await shown({ file: "walk.mp4", start: 9 }, { vidstab: false })).toBe(id("held.noTool"));
	expect(await failed({ file: "walk.mp4", seconds: 0.5 })).toBe("held.seconds: how much of the video is taken, 1 to 20.");
});

test("a project's video is called by its name in Media, also when it is picked by its ID", async () => {
	const media = path.join(root, "data", "projects", "p1", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "m1.mp4"), "video");
	await fs.writeFile(path.join(media, "_metadata", "m1.json"), JSON.stringify({ id: "m1", name: "to school.mp4", type: "video", diskFile: "m1.mp4", fileType: "video/mp4" }));
	const signal = AbortSignal.timeout(10_000);
	expect(heldCurve((await measureHeld({ projectId: "p1", media: "m1" }, root, signal, tools().with)).curve)!.from).toEqual({ name: "to school.mp4", at: 0 });
	expect((await heldOfVideo({ video: "to school.mp4", start: 1 }, { filesRoot: root, projectId: "p1", signal }, tools().with)).source).toBe("to school.mp4");
	expect(await heldOfVideo({ video: "home.mp4" }, { filesRoot: root, projectId: "p1", signal }, tools().with).then(() => "", (error: Error) => error.message))
		.toBe("held.video: no file at home.mp4 under the agent files folder, and the project has no media of that name.");
});
