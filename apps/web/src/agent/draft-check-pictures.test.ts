import { expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as processes from "@/retrieval/process";
import type { TScene, VideoElement } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import { inspectDraftPictures, PICTURE_WORKERS, pictureDefaults } from "./draft-check-pictures";
import { pictureBytes } from "./draft-picture-metrics";

test("preroll retains the active VFR frame and missing media does not stop other shots", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "draft-picture-timing-"));
	const projects = path.join(root, "projects"), directory = path.join(projects, "demo"), media = path.join(directory, "media");
	const ids = ["vanished", "vfr", "missing-tool"];
	await fs.mkdir(media, { recursive: true });
	const file = (id: string) => path.join(media, id + ".webm");
	const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
	const element = (id: string, start: number): VideoElement => ({
		id, type: "video", name: id, mediaId: id, params: {}, startTime: times(start), duration: times(0.2),
		trimStart: times(1.1), trimEnd: times(0),
	});
	const scene = (elements: VideoElement[]): TScene => ({
		id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "main", type: "video", name: "main", hidden: false, muted: true, elements }, overlay: [], audio: [] },
	});
	const inspect = (root: TScene) => inspectDraftPictures({ root, scenes: [root], directory, from: 0, to: 1,
		media: ids.map(id => ({ id, diskFile: id + ".webm", fileType: "video/webm" })),
		options: pictureDefaults, signal: new AbortController().signal, budgetMs: 5_000 });
	const seeks: number[] = [];
	const runner = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_exe, args) => {
		const input = args[args.indexOf("-i") + 1];
		if (input.endsWith("vanished.webm")) {
			await fs.unlink(input);
			await fs.stat(input); // The media disappeared after lookup, independently of FFmpeg availability.
		}
		if (input.endsWith("missing-tool.webm")) throw Object.assign(new Error("tool exited with code 127"), { code: "ENOENT" });
		seeks.push(Number(args[args.indexOf("-ss") + 1]));
		const raw = args.find(arg => arg.endsWith(".rgb"));
		if (!raw) throw new Error("missing decoder output");
		await fs.writeFile(raw, Buffer.alloc(3 * pictureBytes, 80));
		return { stdout: "#tb 0: 1/1000000\n0,0,200000,0,15552,0\n0,0,300000,33000,15552,0\n0,0,420000,0,15552,0\n", stderr: "" };
	});
	try {
		for (const id of ids) await fs.writeFile(file(id), `synthetic fixture ${id}`); // Files that are the same share one read.
		const report = await inspect(scene([element("vanished", 0), element("vfr", 0.2)]));
		expect(seeks).toHaveLength(1);
		expect(seeks[0]).toBeCloseTo(0.85);
		expect(report).toMatchObject({ sampled: 1, skipped: 1, missingFfmpeg: false,
			findings: [{ kind: "missing-picture-media", from: 0, to: 0.2, clips: [{ mediaId: "vanished" }] }] });
		expect(await inspect(scene([element("missing-tool", 0)]))).toMatchObject({ sampled: 0, skipped: 1, missingFfmpeg: true, findings: [] });
	} finally {
		runner.mockRestore();
		for (const id of ids.slice(1)) await fs.unlink(file(id));
		await fs.unlink(file(ids[0])).catch(() => {});
		for (const dir of [media, directory, projects, root]) await fs.rmdir(dir);
	}
});

test("a media file replaced during the picture pass is fingerprinted and decoded again", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "picture-file-change-"));
	const directory = path.join(root, "projects", "demo");
	const mediaDir = path.join(directory, "media");
	await fs.mkdir(mediaDir, { recursive: true });
	const mediaPath = path.join(mediaDir, "shared.webm");
	await fs.writeFile(mediaPath, "first version");
	const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
	// Three clips show the same source range, so one decode serves all of them while the file stays the same.
	const element = (id: string, start: number): VideoElement => ({
		id, type: "video", name: id, mediaId: "shared", params: {}, startTime: times(start), duration: times(2),
		trimStart: times(0), trimEnd: times(0),
	});
	const scene: TScene = {
		id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "main", type: "video", name: "main", hidden: false, muted: true,
			elements: [element("a", 0), element("b", 2), element("c", 4)] }, overlay: [], audio: [] },
	};
	let decodes = 0;
	const runner = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_exe, args) => {
		decodes++;
		const raw = args.find((arg) => typeof arg === "string" && arg.endsWith(".rgb"));
		if (!raw) throw new Error("missing decoder output");
		await fs.writeFile(raw, Buffer.alloc(3 * pictureBytes, 30 + decodes));
		// The file is replaced while the first clip is decoded.
		if (decodes === 1) await fs.writeFile(mediaPath, "second, longer version");
		return { stdout: "#tb 0: 1/1000000\n0,0,200000,0,15552,0\n0,0,300000,33000,15552,0\n0,0,420000,0,15552,0\n", stderr: "" };
	});
	try {
		const report = await inspectDraftPictures({
			root: scene, scenes: [scene], directory, from: 0, to: 6,
			media: [{ id: "shared", diskFile: "shared.webm", fileType: "video/webm" }],
			options: { ...pictureDefaults, limit: 10 },
			signal: new AbortController().signal,
			budgetMs: 5_000,
		});
		// The first decode read a file that changed, so it is not used: the new file is read once, and every
		// clip of that range (also the ones that waited on the first read) uses it.
		expect(decodes).toBe(2);
		expect(report.sampled).toBe(3);
	} finally {
		runner.mockRestore();
		await fs.rm(root, { recursive: true, force: true });
	}
});

test("shots of different files are read side by side, and the report keeps shot order", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "picture-workers-"));
	const directory = path.join(root, "projects", "demo");
	const mediaDir = path.join(directory, "media");
	await fs.mkdir(mediaDir, { recursive: true });
	const ids = ["one", "two", "three", "four", "five", "six"];
	// Different content per file, so no two shots share a read.
	for (const id of ids) await fs.writeFile(path.join(mediaDir, id + ".webm"), "clip " + id);
	const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
	const elements = ids.map((id, index): VideoElement => ({ id, type: "video", name: id, mediaId: id, params: {},
		startTime: times(index), duration: times(1), trimStart: times(0), trimEnd: times(0) }));
	const scene: TScene = {
		id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "main", type: "video", name: "main", hidden: false, muted: true, elements }, overlay: [], audio: [] },
	};
	let running = 0, most = 0;
	const runner = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_exe, args) => {
		running++;
		most = Math.max(most, running);
		await new Promise((resolve) => setTimeout(resolve, 20));
		const raw = args.find((arg) => typeof arg === "string" && arg.endsWith(".rgb"));
		if (!raw) throw new Error("missing decoder output");
		await fs.writeFile(raw, Buffer.alloc(4 * pictureBytes, 40));
		running--;
		// Frames across the whole second, so every sample point of a 1 s shot has one.
		return { stdout: "#tb 0: 1/1000000\n0,0,0,0,15552,0\n0,0,300000,0,15552,0\n0,0,600000,0,15552,0\n0,0,900000,0,15552,0\n", stderr: "" };
	});
	try {
		const report = await inspectDraftPictures({
			root: scene, scenes: [scene], directory, from: 0, to: 6,
			media: ids.map((id) => ({ id, diskFile: id + ".webm", fileType: "video/webm" })),
			options: { ...pictureDefaults, limit: 10 }, signal: new AbortController().signal, budgetMs: 10_000,
		});
		expect(report.sampled).toBe(6);
		expect(most).toBe(Math.min(PICTURE_WORKERS, ids.length));
		// Each decode wrote its own file: none is left behind in the scratch folder.
		expect(report.findings.map(({ from }) => from)).toEqual([...report.findings.map(({ from }) => from)].sort((a, b) => a - b));
	} finally {
		runner.mockRestore();
		await fs.rm(root, { recursive: true, force: true });
	}
});

const ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffmpeg)("finds the stray frames of the neighbouring scenes at both edges of a decoded B-roll clip", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "draft-edge-cuts-"));
	const directory = path.join(root, "projects", "demo"), media = path.join(directory, "media");
	await fs.mkdir(media, { recursive: true });
	const evidence = new Set<string>();
	try {
		// Three red frames, two seconds of moving test pattern, then two blue frames, at 30 fps.
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y",
			"-f", "lavfi", "-i", "color=c=red:s=192x108:r=30:d=0.1", "-f", "lavfi", "-i", "testsrc2=s=192x108:r=30:d=2",
			"-f", "lavfi", "-i", "color=c=blue:s=192x108:r=30:d=0.0667", "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0[v]",
			"-map", "[v]", "-c:v", "ffv1", path.join(media, "broll.mkv")]);
		expect(made.exitCode).toBe(0);
		const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
		const element = (id: string, start: number, trim: number, length: number): VideoElement => ({ id, type: "video", name: id,
			mediaId: "broll", params: {}, startTime: times(start), duration: times(length), trimStart: times(trim), trimEnd: times(0) });
		const scene: TScene = { id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "main", type: "video", name: "main", hidden: false, muted: true,
				elements: [element("whole", 0, 0, 2.1667), element("clean", 3, 0.1, 2)] }, overlay: [], audio: [] } };
		const report = await inspectDraftPictures({ root: scene, scenes: [scene], directory, from: 0, to: 5,
			media: [{ id: "broll", diskFile: "broll.mkv", fileType: "video/x-matroska" }],
			options: pictureDefaults, signal: new AbortController().signal, budgetMs: 20_000 });
		for (const finding of report.findings) if (finding.picture) evidence.add(path.dirname(finding.picture));
		const cuts = report.findings.filter(finding => finding.kind === "entry-cut" || finding.kind === "exit-cut");
		expect(cuts).toEqual([
			expect.objectContaining({ kind: "entry-cut", from: 0, to: 0.1, frames: 3, sourceCut: 0.1 }),
			expect.objectContaining({ kind: "exit-cut", from: 2.1, to: 2.1667, frames: 2, sourceCut: 2.1 }),
		]);
		// Cutting the scene at the right moment leaves the second use clean, and the range end is no clip edge.
		const inner = await inspectDraftPictures({ root: scene, scenes: [scene], directory, from: 0, to: 2.13,
			media: [{ id: "broll", diskFile: "broll.mkv", fileType: "video/x-matroska" }],
			options: pictureDefaults, signal: new AbortController().signal, budgetMs: 20_000 });
		for (const finding of inner.findings) if (finding.picture) evidence.add(path.dirname(finding.picture));
		expect(inner.findings.filter(finding => finding.kind === "exit-cut")).toEqual([]);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
		for (const folder of evidence) await fs.rm(folder, { recursive: true, force: true });
	}
});

test.skipIf(!ffmpeg)("a screen recording placed on a vertical canvas: small, covered and clipped text, and a blank screen", async () => {
	const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
	const installed = new Set(GlobalFonts.families.map((font) => font.family));
	const font = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? "sans-serif";
	const root = await fs.mkdtemp(path.join(tmpdir(), "draft-screens-"));
	const directory = path.join(root, "projects", "demo"), media = path.join(directory, "media");
	await fs.mkdir(media, { recursive: true });
	try {
		// A 1080p desktop with two columns of 13 px interface text, and a plain webcam picture.
		const desk = createCanvas(1920, 1080);
		const ctx = desk.getContext("2d");
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, 1920, 1080);
		ctx.fillStyle = "#333333";
		ctx.font = `13px "${font}"`;
		ctx.textBaseline = "top";
		for (let row = 0; row < 10; row++) for (const x of [300, 1200]) ctx.fillText("src/agent/screen-text.ts  modified 2 minutes ago", x, 200 + row * 21);
		await fs.writeFile(path.join(root, "desk.png"), desk.toBuffer("image/png"));
		const cam = createCanvas(640, 480);
		const camera = cam.getContext("2d");
		camera.fillStyle = "#556070";
		camera.fillRect(0, 0, 640, 480);
		await fs.writeFile(path.join(media, "cam.png"), cam.toBuffer("image/png"));
		for (const [input, name] of [[["-loop", "1", "-framerate", "5", "-i", path.join(root, "desk.png")], "screen"],
			[["-f", "lavfi", "-i", "color=c=white:s=1920x1080:r=5"], "blank"]] as const) {
			const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", ...input, "-t", "2",
				"-pix_fmt", "yuv420p", "-c:v", "ffv1", path.join(media, `${name}.mkv`)]);
			expect(made.exitCode).toBe(0);
		}
		const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
		const clip = (id: string, mediaId: string, start: number, params: Record<string, number> = {}): VideoElement => ({ id, type: "video", name: id,
			mediaId, params, startTime: times(start), duration: times(2), trimStart: times(0), trimEnd: times(0) });
		// The webcam sits over the left column of the desktop shown across the width of the canvas.
		const webcam = { id: "webcam", type: "image" as const, name: "webcam", mediaId: "cam", startTime: times(0), duration: times(2),
			trimStart: times(0), trimEnd: times(0), params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.positionX": -260, "transform.positionY": -140 } };
		const scene: TScene = { id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: {
				main: { id: "main", type: "video", name: "main", hidden: false, muted: true, elements: [
					clip("desk", "screen", 0), clip("zoom", "screen", 2, { "transform.scaleX": 2.2, "transform.scaleY": 2.2 }), clip("loading", "blank", 4)] },
				overlay: [{ id: "cams", type: "video", name: "cams", hidden: false, muted: true, elements: [webcam] }], audio: [],
			} };
		const report = await inspectDraftPictures({ root: scene, scenes: [scene], directory, from: 0, to: 6,
			media: [{ id: "screen", diskFile: "screen.mkv", fileType: "video/x-matroska", width: 1920, height: 1080 },
				{ id: "blank", diskFile: "blank.mkv", fileType: "video/x-matroska", width: 1920, height: 1080 },
				{ id: "cam", diskFile: "cam.png", fileType: "image/png", width: 640, height: 480 }],
			options: pictureDefaults, signal: new AbortController().signal, budgetMs: 30_000, canvas: { width: 1080, height: 1920 } });
		const screens = report.findings.filter((finding) => ["small-text", "clipped-text", "under-cover", "blank-screen"].includes(finding.kind))
			.map(({ kind, from, clips, lines, textHeight, edges, coveredBy, seconds }) =>
				({ kind, from, clip: clips[0].address.id, lines, textHeight, edges, coveredBy: coveredBy?.map(({ id }) => id), seconds }));
		expect(screens).toEqual([
			{ kind: "small-text", from: 0, clip: "desk", lines: 10, textHeight: expect.any(Number), edges: undefined, coveredBy: undefined, seconds: undefined },
			{ kind: "under-cover", from: 0, clip: "desk", lines: 10, textHeight: undefined, edges: undefined, coveredBy: ["webcam"], seconds: undefined },
			// Both columns run off the canvas once zoomed in.
			{ kind: "clipped-text", from: 2, clip: "zoom", lines: 20, textHeight: undefined, edges: ["left", "right"], coveredBy: undefined, seconds: undefined },
			{ kind: "blank-screen", from: 4, clip: "loading", lines: undefined, textHeight: undefined, edges: undefined, coveredBy: undefined, seconds: 2 },
		]);
		expect(screens[0].textHeight!).toBeLessThan(0.01);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
}, 60_000);

test.skipIf(!ffmpeg)("a pan that glides across a switch to another screen is found; one that ends before it is not", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "draft-glides-"));
	const directory = path.join(root, "projects", "demo"), media = path.join(directory, "media");
	await fs.mkdir(media, { recursive: true });
	try {
		// One second of a white screen, then one of colour bars: a switch to another screen at 1 s.
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y",
			"-f", "lavfi", "-i", "color=c=white:s=192x108:r=30:d=1", "-f", "lavfi", "-i", "smptebars=s=192x108:r=30:d=1",
			"-filter_complex", "[0][1]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "ffv1", path.join(media, "demo.mkv")]);
		expect(made.exitCode).toBe(0);
		const times = (seconds: number) => mediaTimeFromSeconds({ seconds });
		const key = (id: string, time: number, value: number) => ({ id, time: times(time), value, segmentToNext: "linear" as const, tangentMode: "auto" as const });
		const pan = (id: string, start: number, keys: [number, number][]): VideoElement => ({ id, type: "video", name: id, mediaId: "demo",
			params: {}, startTime: times(start), duration: times(2), trimStart: times(0), trimEnd: times(0),
			animations: { "transform.positionX": { keys: keys.map(([time, value], i) => key(`${id}${i}`, time, value)) } } } as VideoElement);
		const scene: TScene = { id: "scene", name: "scene", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "main", type: "video", name: "main", hidden: false, muted: true,
				elements: [pan("across", 0, [[0.2, 0], [1.8, 300]]), pan("before", 2, [[0.1, 0], [0.8, 300], [1.9, 300]])] }, overlay: [], audio: [] } };
		const report = await inspectDraftPictures({ root: scene, scenes: [scene], directory, from: 0, to: 4,
			media: [{ id: "demo", diskFile: "demo.mkv", fileType: "video/x-matroska" }],
			options: pictureDefaults, signal: new AbortController().signal, budgetMs: 20_000 });
		const glides = report.findings.filter((finding) => finding.kind === "move-across-cut");
		expect(glides).toEqual([expect.objectContaining({ from: 0.2, to: 1.8, at: 1, sourceCut: 1, properties: ["transform.positionX"],
			clips: [expect.objectContaining({ address: expect.objectContaining({ id: "across" }) })] })]);
		for (const finding of report.findings) if (finding.picture) await fs.rm(path.dirname(finding.picture), { recursive: true, force: true });
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
}, 60_000);
