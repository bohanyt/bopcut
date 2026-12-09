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
		for (const id of ids) await fs.writeFile(file(id), "synthetic fixture");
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
