import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CompoundElement, ImageElement, TScene, VideoElement, VideoTrack } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import { parseArgs } from "../../scripts/agent";
import { planGapClosing, type ReadFrames } from "./close-gaps";
import { formatDraftReport, inspectDraft } from "./draft-check";
import { MissingFfmpeg } from "./draft-check-pictures";
import { pictureBytes } from "./draft-picture-metrics";

const ticks = (seconds: number) => mediaTimeFromSeconds({ seconds });
const f = (frames: number) => frames / 30;
const video = (id: string, from: number, to: number, trim: { start?: number; end?: number } = {}): VideoElement => ({
	type: "video", id, name: id, mediaId: "clip", startTime: ticks(from), duration: ticks(to - from),
	trimStart: ticks(trim.start ?? 0), trimEnd: ticks(trim.end ?? 0), params: {}, isSourceAudioEnabled: false,
});
const image = (id: string, from: number, to: number): ImageElement => ({
	type: "image", id, name: id, mediaId: "still", startTime: ticks(from), duration: ticks(to - from),
	trimStart: ticks(0), trimEnd: ticks(0), params: {},
} as ImageElement);
const track = (id: string, elements: VideoTrack["elements"]): VideoTrack => ({ id, name: id, type: "video", elements, hidden: false, muted: true });
const scene = (id: string, elements: VideoTrack["elements"], overlay: VideoTrack[] = []): TScene => ({
	id, name: id, isMain: id === "root", bookmarks: [], tracks: { main: track(id + "-main", elements), overlay, audio: [] },
	createdAt: new Date(0), updatedAt: new Date(0),
});
const media = [{ id: "clip", diskFile: "clip.mkv", fileType: "video/x-matroska" }, { id: "still", diskFile: "still.png", fileType: "image/png" }];
const plan = (root: TScene, read: ReadFrames, scenes = [root]) => planGapClosing({ root, scenes, media, directory: "unused", from: 0, to: 20,
	fps: 30, cutDistance: 0.1, signal: new AbortController().signal, read });
/** Source frames at 30 fps, gray, with a scene cut to white from `cut` seconds on. */
const frames = (cut = Infinity): ReadFrames => async (_asset, from, to) => {
	const out = [];
	for (let i = Math.floor(from * 30); i / 30 < to; i++) out.push({ at: i / 30, rgb: new Uint8Array(pictureBytes).fill(i / 30 >= cut ? 250 : 60 + (i % 3)) });
	return out;
};

test("a gap closes by running the clip before it on, or else by starting the clip after it earlier", async () => {
	const stills = scene("root", [image("a", 0, 2), image("b", 2 + f(2), 4)]);
	expect(await plan(stills, frames())).toEqual({ missingFfmpeg: false, left: [], ops: [{ op: "set", match: { id: "a" }, duration: 2 + f(2) }],
		closed: [expect.objectContaining({ from: 2, to: 2.066667, frames: 2, how: "extend", clip: expect.objectContaining({ from: 0, to: 2 }) })] });
	// The source has frames after the clip's end, and none of them is a cut.
	const room = scene("root", [video("a", 0, 2, { start: 1, end: 3 }), video("b", 2 + f(3), 4, { start: 5 })]);
	expect((await plan(room, frames())).ops).toEqual([{ op: "set", match: { id: "a" }, duration: 2.1 }]);
	// The next scene starts one frame after the clip's end: the clip after the gap starts earlier instead.
	const cut = await plan(room, frames(3 + f(1)));
	expect(cut.ops).toEqual([{ op: "set", match: { id: "b" }, start: 2, trimStart: 5 - f(3), duration: 2 }]);
	expect(cut.closed[0].how).toBe("pull");
	const stuck = scene("root", [video("a", 0, 2, { start: 1 }), video("b", 2 + f(1), 4)]);
	expect(await plan(stuck, frames())).toMatchObject({ ops: [], left: [{ from: 2, frames: 1, reasons: [
		"a: its file has no more frames after its end", "b: its file has no more frames before its start"] }] });
});

test("gaps inside a compound clip, gaps that would need a cut, and gaps without FFmpeg stay open", async () => {
	const nested = scene("nested", [image("a", 0, 1), image("b", 1 + f(1), 2)]);
	const compound: CompoundElement = { type: "compound", id: "outer", name: "outer", sceneId: "nested", startTime: ticks(0), duration: ticks(2),
		params: {}, trimStart: ticks(0), trimEnd: ticks(0) };
	const root = scene("root", [compound]);
	expect(await plan(root, frames(), [root, nested])).toMatchObject({ ops: [], left: [{ reasons: [
		"a: it is inside a compound clip", "b: it is inside a compound clip"] }] });
	const blocked = scene("root", [video("a", 0, 2, { start: 1, end: 3 }), video("b", 2 + f(2), 4, { start: 5 })]);
	// Another scene from just after the first clip's end to just before the second clip's start.
	const cuts: ReadFrames = async (asset, from, to) => (await frames()(asset, from, to))
		.map(frame => ({ ...frame, rgb: frame.at > 3.01 && frame.at < 4.95 ? frame.rgb.fill(250) : frame.rgb }));
	expect((await plan(blocked, cuts)).left[0].reasons).toEqual(["a: a scene cut lies in the frames it would add", "b: a scene cut lies in the frames it would add"]);
	expect(await plan(blocked, async () => { throw new MissingFfmpeg(); })).toMatchObject({ missingFfmpeg: true, ops: [] });
	// The clip between two gaps starts earlier for the first, so the second moves the clip after it.
	const chain = scene("root", [video("a", 0, 1), video("b", 1 + f(1), 2, { start: 1, end: 1 }), image("c", 2 + f(1), 3)]);
	const both = await plan(chain, frames());
	expect(both.ops.map(op => op.match.id)).toEqual(["b", "c"]);
	expect(both.closed.map(row => row.how)).toEqual(["pull", "pull"]);
});

test("the report lists closed and open gaps and the draft ops in full", async () => {
	const root = scene("root", [image("a", 0, 2), image("b", 2 + f(2), 4), video("c", 4 + f(1), 6, { start: 1 })]);
	const closing = await plan(root, frames());
	const report = inspectDraft({ root, scenes: [root], from: 0, to: 6, canvas: { width: 1920, height: 1080 }, fps: 30, media: [],
		signal: new AbortController().signal });
	const text = String(formatDraftReport(report, false, false, undefined, closing));
	expect(text).toContain("Close gaps: 2 closed, 0 left.");
	expect(text).toContain('Draft ops: [{"op":"set","match":{"id":"a"},"duration":2.066666666666667},{"op":"set","match":{"id":"b"},"duration":1.9666666666666666}]');
	const json = formatDraftReport(report, true, false, undefined, closing);
	if (typeof json === "string") throw new Error("Expected JSON data");
	expect(json.closeGaps?.ops).toHaveLength(2);
	expect(json.flashes).toHaveLength(2);
});

test("--close-gaps runs on its own and takes a cut distance", () => {
	expect(parseArgs(["draft-check", "--project-id", "demo", "--close-gaps", "--cut-distance", "0.2"]))
		.toMatchObject({ closeGaps: { cutDistance: 0.2 }, timeoutMs: 55_000 });
	expect(parseArgs(["draft-check", "--project-id", "demo"])).not.toHaveProperty("closeGaps");
	expect(() => parseArgs(["draft-check", "--project-id", "demo", "--cut-distance", "0.2"])).toThrow("--pictures or --close-gaps");
});

const ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffmpeg)("checks the frames it would add in a decoded file", async () => {
	const folder = await fs.mkdtemp(path.join(tmpdir(), "close-gaps-"));
	const directory = path.join(folder, "projects", "demo"), mediaDir = path.join(directory, "media");
	await fs.mkdir(mediaDir, { recursive: true });
	try {
		// Two seconds of moving test pattern, then a blue scene, at 30 fps.
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=192x108:r=30:d=2",
			"-f", "lavfi", "-i", "color=c=blue:s=192x108:r=30:d=1", "-filter_complex", "[0][1]concat=n=2:v=1:a=0[v]",
			"-map", "[v]", "-c:v", "ffv1", path.join(mediaDir, "clip.mkv")]);
		expect(made.exitCode).toBe(0);
		const run = (root: TScene) => planGapClosing({ root, scenes: [root], media, directory, from: 0, to: 10, fps: 30, cutDistance: 0.1,
			signal: new AbortController().signal });
		// Running on reaches source 1.9; running on from 1.95 would show the blue scene from 2.0.
		const clean = await run(scene("root", [video("a", 0, 1, { start: 0.8, end: 1.2 }), video("b", 1 + f(3), 2, { start: 0.2 })]));
		expect(clean.ops).toEqual([{ op: "set", match: { id: "a" }, duration: 1.1 }]);
		const crossing = await run(scene("root", [video("a", 0, 1, { start: 0.95, end: 1.05 }), video("b", 1 + f(3), 2, { start: 0.2 })]));
		expect(crossing.closed).toEqual([expect.objectContaining({ how: "pull", op: { op: "set", match: { id: "b" }, start: 1, trimStart: 0.1, duration: 1 } })]);
	} finally {
		await fs.rm(folder, { recursive: true, force: true });
	}
});
