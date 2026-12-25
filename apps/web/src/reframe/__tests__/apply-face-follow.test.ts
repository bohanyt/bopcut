import { afterEach, expect, mock, test } from "bun:test";
import { fixture, getHost, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import type { VideoElement } from "@/timeline";
import type { GrayFrame } from "../point-track";
import type { SourceRect } from "../split-layout";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { applySplitLayout } = await import("../apply-split-layout");
const { followFace } = await import("../apply-face-follow");
afterEach(() => EditorCore.reset());

const facecam = { x: 0.73, y: 0.62, width: 0.25, height: 0.34 };
/**
 * Where the nose is at a time (seconds), in fractions of the facecam part: within the middle the
 * zoomed-in window can reach (near the facecam's edge the window stops and the nose moves off centre).
 */
const nose = (time: number) => ({ x: 0.5 + 0.05 * Math.sin(time), y: 0.5 + 0.04 * Math.cos(time / 2) });

function random(seed: number) {
	return () => {
		seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
		return seed / 2_147_483_648;
	};
}
const pattern = Array.from({ length: 13 * 13 }, (_, i) => {
	const x = (i % 13) - 6, y = Math.floor(i / 13) - 6, r = Math.hypot(x, y);
	return r < 2 ? 230 : r < 4 ? 40 : x > 2 && y < -2 ? 255 : 150 + 10 * Math.sin(x * y);
});
/** Frames of the facecam part as the editor would read them, with the nose drawn where `nose` says. */
const readFrames = async ({ crop, times }: { crop: SourceRect; times: number[] }): Promise<GrayFrame[]> => {
	expect(crop).toEqual(facecam);
	const width = 160, height = Math.round((160 * crop.height * 1080) / (crop.width * 1920));
	const next = random(5);
	const background = Uint8Array.from({ length: width * height }, () => 70 + next() * 70);
	return times.map((time) => {
		const data = background.slice();
		const at = nose(time);
		const cx = Math.round(at.x * width), cy = Math.round(at.y * height);
		for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) data[(cy - 6 + y) * width + cx - 6 + x] = pattern[y * 13 + x];
		return { time, width, height, data };
	});
};

function setup(flipped: { x?: boolean; y?: boolean } = {}) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	const stream = video("stream", 0, 8);
	host.tracks.main.elements = [{ ...stream, params: { ...stream.params, ...(flipped.x && { "transform.scaleX": -1 }), ...(flipped.y && { "transform.scaleY": -1 }) } }];
	host.tracks.overlay = [];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-stream", name: "Stream", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	const cam = applySplitLayout(editor, { clip: { trackId: host.tracks.main.id, elementId: "stream" }, facecam })!;
	return { editor, cam };
}
const camClip = (editor: ReturnType<typeof setup>["editor"], id: string) =>
	editor.timeline.getElementsWithTracks({ elements: [{ trackId: editor.scenes.getActiveScene().tracks.overlay[0].id, elementId: id }] })[0].element as VideoElement;

/** A point of the facecam part on the canvas, through the copy as the layout left it. */
function onCanvas(clip: VideoElement, point: { x: number; y: number }) {
	const shownW = 1080 * Number(clip.params["transform.scaleX"]), shownH = 607.5 * Number(clip.params["transform.scaleY"]);
	const left = 540 + Number(clip.params["transform.positionX"]) - shownW / 2;
	const top = 960 + Number(clip.params["transform.positionY"]) - shownH / 2;
	return { x: left + (facecam.x + point.x * facecam.width) * shownW, y: top + (facecam.y + point.y * facecam.height) * shownH };
}

test("a click on the nose makes the facecam follow it with editable keys, in one Undo step", async () => {
	const { editor, cam } = setup();
	const before = camClip(editor, cam.elementId);
	expect(before.reframe?.facecam).toEqual(facecam);
	const result = await followFace(editor, { clip: cam, point: onCanvas(before, nose(0)), readFrames });
	expect(result).toMatchObject({ ok: true, lostShare: 0, zoom: 1.15, replacedKeys: 0 });
	const after = camClip(editor, cam.elementId);
	expect(Number(after.params["transform.scaleX"])).toBeCloseTo(Number(before.params["transform.scaleX"]) * 1.15, 6);
	const keys = after.animations?.["transform.positionX"] as unknown as { keys?: unknown[] } | undefined;
	expect(result.ok && result.keys).toBeGreaterThan(2);
	expect(keys).toBeDefined();
	// Played back, the nose sits at the centre of the facecam window (540, 1536), within a few pixels.
	for (const seconds of [0.5, 2, 4.3, 7]) {
		const [entry] = getVisibleElementsWithBounds({
			tracks: editor.scenes.getActiveScene().tracks, currentTime: t(seconds), canvasSize: { width: 1080, height: 1920 },
			mediaAssets: editor.media.getAssets(), onlyElements: [cam],
		});
		const { cx, cy, width, height } = entry.bounds;
		const at = nose(seconds);
		const x = cx - Math.abs(width) / 2 + (facecam.x + at.x * facecam.width) * Math.abs(width);
		const y = cy - Math.abs(height) / 2 + (facecam.y + at.y * facecam.height) * Math.abs(height);
		expect(Math.abs(x - 540)).toBeLessThan(12);
		expect(Math.abs(y - 1536)).toBeLessThan(12);
	}
	// Undo puts the static layout back.
	editor.command.undo();
	expect(camClip(editor, cam.elementId).animations?.["transform.positionX"]).toBeUndefined();
	expect(camClip(editor, cam.elementId).params["transform.scaleX"]).toBe(before.params["transform.scaleX"]);
});

test("a flipped clip stays flipped, and its nose is kept at the centre too", async () => {
	for (const flipped of [{ x: true }, { y: true }, { x: true, y: true }]) {
		EditorCore.reset();
		const { editor, cam } = setup(flipped);
		const seen = (seconds: number) => {
			const [{ bounds: { cx, cy, width, height } }] = getVisibleElementsWithBounds({
				tracks: editor.scenes.getActiveScene().tracks, currentTime: t(seconds), canvasSize: { width: 1080, height: 1920 },
				mediaAssets: editor.media.getAssets(), onlyElements: [cam],
			});
			const at = nose(seconds);
			return { flipped: { x: width < 0, y: height < 0 }, x: cx - width / 2 + (facecam.x + at.x * facecam.width) * width, y: cy - height / 2 + (facecam.y + at.y * facecam.height) * height };
		};
		const same = { x: !!flipped.x, y: !!flipped.y };
		const first = seen(0);
		expect(first.flipped).toEqual(same);
		expect(await followFace(editor, { clip: cam, point: first, readFrames })).toMatchObject({ ok: true, zoom: 1.15 });
		for (const seconds of [0.5, 2, 4.3, 7]) {
			const { x, y, flipped: now } = seen(seconds);
			expect(now).toEqual(same);
			expect(Math.abs(x - 540)).toBeLessThan(12);
			expect(Math.abs(y - 1536)).toBeLessThan(12);
		}
	}
});

test("a clip trimmed while its frames are read gets the part of the plan it plays; one locked meanwhile stays as it is", async () => {
	const { editor, cam } = setup();
	const change = (patch: object) => async (request: { crop: SourceRect; times: number[] }) => {
		editor.timeline.updateElements({ updates: [{ ...cam, patch: patch as never }] });
		return readFrames(request);
	};
	const point = onCanvas(camClip(editor, cam.elementId), nose(0));
	const trimmed = { startTime: t(0), trimStart: t(3), duration: t(4), trimEnd: t(1) };
	expect(await followFace(editor, { clip: cam, point, readFrames: change(trimmed) })).toMatchObject({ ok: true });
	const [{ bounds: { cx, width } }] = getVisibleElementsWithBounds({
		tracks: editor.scenes.getActiveScene().tracks, currentTime: t(1.3), canvasSize: { width: 1080, height: 1920 }, mediaAssets: editor.media.getAssets(), onlyElements: [cam],
	});
	// 1.3 s into the clip it plays 4.3 s of the recording.
	expect(Math.abs(cx - width / 2 + (facecam.x + nose(4.3).x * facecam.width) * width - 540)).toBeLessThan(12);
	const before = camClip(editor, cam.elementId);
	expect(await followFace(editor, { clip: cam, point: onCanvas(before, nose(3)), readFrames: change({ locked: true }) })).toEqual({ ok: false, reason: "gone" });
	expect(camClip(editor, cam.elementId).animations).toEqual(before.animations);
});

test("a follow stopped while its frames are read, or as they come in, changes nothing", async () => {
	const { editor, cam } = setup();
	const point = onCanvas(camClip(editor, cam.elementId), nose(0));
	const steps = () => (editor.command as unknown as { history: unknown[] }).history.length;
	const before = steps();
	// Stopped mid-read: the reader gives up, as the editor's does.
	const reading = new AbortController();
	const stopsMidRead = async ({ signal }: { signal?: AbortSignal }) => {
		reading.abort();
		signal?.throwIfAborted();
		return [];
	};
	expect(await followFace(editor, { clip: cam, point, readFrames: stopsMidRead, signal: reading.signal })).toEqual({ ok: false, reason: "stopped" });
	// Stopped just as the last frames came in.
	const late = new AbortController();
	const stopsAtEnd = async (request: { crop: SourceRect; times: number[] }) => {
		const frames = await readFrames(request);
		late.abort();
		return frames;
	};
	expect(await followFace(editor, { clip: cam, point, readFrames: stopsAtEnd, signal: late.signal })).toEqual({ ok: false, reason: "stopped" });
	expect(camClip(editor, cam.elementId).animations).toBeUndefined();
	expect(steps()).toBe(before);
	// Another failure while not stopped still throws.
	const broken = async () => { throw new Error("decoder gone"); };
	await expect(followFace(editor, { clip: cam, point, readFrames: broken, signal: new AbortController().signal })).rejects.toThrow("decoder gone");
});

test("a follow over a hand-made push-in or pan says at how many moments it replaced the clip's keyframes", async () => {
	const { editor, cam } = setup();
	const key = (id: string, time: number, value: number) => ({ id, time: t(time), value, segmentToNext: "linear", tangentMode: "auto" });
	const before = camClip(editor, cam.elementId);
	// A push-in from the layout's own size, so the clip is drawn as before at the playhead (0 s).
	const size = Number(before.params["transform.scaleX"]);
	editor.timeline.updateElements({ updates: [{ trackId: cam.trackId, elementId: cam.elementId, patch: { animations: {
		"transform.scaleX": { keys: [key("s1", 0, size), key("s2", 4, size * 1.3)] },
		"transform.scaleY": { keys: [key("s3", 0, size), key("s4", 4, size * 1.3)] },
		"transform.rotate": { keys: [key("r1", 2, 0), key("r2", 6, 5)] },
	} as never } }] });
	const result = await followFace(editor, { clip: cam, point: onCanvas(before, nose(0)), readFrames });
	// Zoom keyed on X and Y at 0 s and 4 s, rotation at 2 s and 6 s: four moments.
	expect(result).toMatchObject({ ok: true, replacedKeys: 4 });
	expect(camClip(editor, cam.elementId).animations?.["transform.scaleX"]).toBeUndefined();
	editor.command.undo();
	expect(camClip(editor, cam.elementId).animations?.["transform.rotate"]).toBeDefined();

	// A pan alone counts too (the follow writes its own position keys); a later follow replaces the first one's.
	editor.timeline.updateElements({ updates: [{ trackId: cam.trackId, elementId: cam.elementId, patch: { animations: {
		"transform.positionX": { keys: [key("p1", 1, Number(before.params["transform.positionX"])), key("p2", 5, Number(before.params["transform.positionX"]) + 40)] },
	} as never } }] });
	const panned = await followFace(editor, { clip: cam, point: onCanvas(before, nose(0)), readFrames });
	expect(panned).toMatchObject({ ok: true, replacedKeys: 2 });
	const again = await followFace(editor, { clip: cam, point: onCanvas(camClip(editor, cam.elementId), nose(0)), readFrames });
	expect(again.ok && again.replacedKeys).toBe(panned.ok && panned.keys);
});

test("a click on a flat part of the picture says there is nothing to follow", async () => {
	const { editor, cam } = setup();
	const flat = async ({ times }: { times: number[] }) => times.map((time) => ({ time, width: 160, height: 96, data: new Uint8Array(160 * 96).fill(120) }));
	const clip = camClip(editor, cam.elementId);
	expect(await followFace(editor, { clip: cam, point: onCanvas(clip, { x: 0.5, y: 0.5 }), readFrames: flat })).toEqual({ ok: false, reason: "no-detail" });
	expect(camClip(editor, cam.elementId).animations).toBeUndefined();
});

test("a click outside the facecam starts nothing", async () => {
	const { editor, cam } = setup();
	expect(await followFace(editor, { clip: cam, point: { x: 540, y: 300 }, readFrames })).toEqual({ ok: false, reason: "outside" });
	expect(editor.command.canUndo()).toBe(true);
	editor.command.undo();
	expect(editor.command.canUndo()).toBe(false);
});

/** Where a talking head's nose is at a time (seconds), in fractions of the whole picture. */
const speaker = (time: number) => ({ x: 0.5 + 0.12 * Math.sin(time), y: 0.42 + 0.02 * Math.cos(time) });
/** The whole picture as the editor would read it, with the nose drawn where `speaker` says. */
const readWhole = async ({ crop, times }: { crop: SourceRect; times: number[] }): Promise<GrayFrame[]> => {
	expect(crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
	const width = 160, height = 90;
	const next = random(9);
	const background = Uint8Array.from({ length: width * height }, () => 70 + next() * 70);
	return times.map((time) => {
		const data = background.slice();
		const at = speaker(time);
		const cx = Math.round(at.x * width), cy = Math.round(at.y * height);
		for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) data[(cy - 6 + y) * width + cx - 6 + x] = pattern[y * 13 + x];
		return { time, width, height, data };
	});
};

/** A 16:9 talking head on a 9:16 frame, fitted as it lands there (black bars above and below). */
function talkingHead(canvas = { width: 1080, height: 1920 }) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [video("talk", 0, 6)];
	host.tracks.overlay = [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [text("title", 0, 3)] }];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: canvas, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-talk", name: "Talk", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	const talk = { trackId: host.tracks.main.id, elementId: "talk" };
	const clip = () => editor.timeline.getElementsWithTracks({ elements: [talk] })[0].element as VideoElement;
	return { editor, talk, clip };
}

test("a talking head without a window fills the vertical frame and keeps the nose at its centre", async () => {
	const { editor, talk, clip } = talkingHead();
	// Fitted: 1080 × 607.5, from y 656.25.
	const click = { x: speaker(0).x * 1080, y: 656.25 + speaker(0).y * 607.5 };
	const result = await followFace(editor, { clip: talk, point: click, readFrames: readWhole });
	expect(result).toMatchObject({ ok: true, lostShare: 0, zoom: 1, inWindow: false });
	// It covers the frame: the picture's height is the frame's, so it only moves sideways.
	expect(Number(clip().params["transform.scaleX"])).toBeCloseTo(1920 / 607.5, 6);
	for (const seconds of [0.5, 1.6, 3, 4.7, 5.9]) {
		const [entry] = getVisibleElementsWithBounds({
			tracks: editor.scenes.getActiveScene().tracks, currentTime: t(seconds), canvasSize: { width: 1080, height: 1920 },
			mediaAssets: editor.media.getAssets(), onlyElements: [talk],
		});
		const { cx, cy, width, height } = entry.bounds;
		const left = cx - Math.abs(width) / 2, top = cy - Math.abs(height) / 2;
		expect(left).toBeLessThanOrEqual(0.5);
		expect(left + Math.abs(width)).toBeGreaterThanOrEqual(1079.5);
		expect(Math.abs(top)).toBeLessThan(0.5);
		expect(Math.abs(Math.abs(height) - 1920)).toBeLessThan(0.5);
		// Within a pixel of the frames read (1/160 of the picture is 21 canvas pixels here).
		expect(Math.abs(left + speaker(seconds).x * Math.abs(width) - 540)).toBeLessThan(16);
	}
	editor.command.undo();
	expect(clip().animations).toBeUndefined();
	expect(clip().params["transform.scaleX"]).toBeUndefined();

	// Off the picture (the black bar above it), or a clip that is not a video.
	expect(await followFace(editor, { clip: talk, point: { x: 540, y: 300 }, readFrames: readWhole })).toEqual({ ok: false, reason: "outside" });
	expect(await followFace(editor, { clip: { trackId: "t-text", elementId: "title" }, point: { x: 540, y: 960 }, readFrames: readWhole })).toEqual({ ok: false, reason: "not-video" });
});

test("a clip as wide as its frame zooms in a little to have room to follow", async () => {
	const { editor, talk, clip } = talkingHead({ width: 1920, height: 1080 });
	const result = await followFace(editor, { clip: talk, point: { x: speaker(0).x * 1920, y: speaker(0).y * 1080 }, readFrames: readWhole });
	expect(result).toMatchObject({ ok: true, zoom: 1.15, inWindow: false });
	expect(Number(clip().params["transform.scaleX"])).toBeCloseTo(1.15, 6);
	const y = clip().animations?.["transform.positionY"] as unknown as { keys?: unknown[] } | undefined;
	expect(y).toBeDefined();
});
