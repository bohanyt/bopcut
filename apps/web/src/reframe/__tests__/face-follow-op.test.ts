import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { fixture, getHost, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import type { TScene, VideoElement } from "@/timeline";
import type { GrayFrame } from "../point-track";
import type { SourceRect } from "../split-layout";
import type { FollowedClip, FollowPlan, FrameReader } from "../follow-trace";
import * as frameReading from "../read-frames";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("@/agent/draft");
const { followForDraft } = await import("@/agent/face-follow-prep");
const { applyDraft } = await import("@/agent/bridge");
const { applySplitLayout } = await import("../apply-split-layout");
const { storageService } = await import("@/services/storage/service");

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	EditorCore.reset();
});

const facecam = { x: 0.73, y: 0.62, width: 0.25, height: 0.34 };
const canvas = { width: 1080, height: 1920 };
/** Where the nose is at a time (seconds), in fractions of the facecam part. */
const nose = (time: number) => ({ x: 0.5 + 0.05 * Math.sin(time), y: 0.5 + 0.04 * Math.cos(time / 2) });
/** The nose at a time, in fractions of the whole picture (what an agent reads off a frame). */
const inPicture = (time: number) => ({ x: facecam.x + nose(time).x * facecam.width, y: facecam.y + nose(time).y * facecam.height });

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
const flat = async ({ times }: { times: number[] }) => times.map((time) => ({ time, width: 160, height: 96, data: new Uint8Array(160 * 96).fill(120) }));

/** A vertical project whose stream clip is split into the game and a facecam copy behind a window. */
function setup() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [{ ...video("stream", 0, 8), agentId: "stream" }];
	host.tracks.overlay = [];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: canvas, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-stream", name: "Stream", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	const cam = applySplitLayout(editor, { clip: { trackId: host.tracks.main.id, elementId: "stream" }, facecam })!;
	const clip = () => getHost(editor.scenes.getScenes()).tracks.overlay[0].elements[0] as VideoElement;
	return { editor, cam, clip };
}

const plan: FollowPlan = { scale: 2, zoom: 1.2, keys: [{ time: 0, positionX: 10, positionY: 20 }, { time: 1, positionX: 30, positionY: 40 }], lostShare: 0.1, inWindow: true };
const run = (scenes: TScene[], op: Record<string, unknown>, followOf?: () => FollowedClip[] | string | undefined) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: [{ op: "face-follow", ...op }] as never, mediaFor: () => undefined, canvas,
	fps: { numerator: 30, denominator: 1 }, ripple: false, followOf,
});

test("the op writes the zoom and position keys the editor found, or says why it cannot", () => {
	const { editor, cam } = setup();
	const scenes = editor.scenes.getScenes();
	const camera = getHost(scenes).tracks.overlay[0].elements[0] as VideoElement;
	const out = run(scenes, { match: { id: cam.elementId }, point: inPicture(0) }, () => [{ clip: camera, plan }]);
	expect(out.results[0]).toMatchObject({ ok: true, follow: { keys: 2, zoom: 1.2, lost: 0.1, fills: false } });
	const followed = getHost(out.scenes).tracks.overlay[0].elements[0] as VideoElement;
	expect(followed.params).toMatchObject({ "transform.scaleX": 2, "transform.scaleY": 2, "transform.rotate": 0 });
	expect(followed.animations?.["transform.positionX"]).toBeDefined();
	expect(followed.masks).toEqual((getHost(scenes).tracks.overlay[0].elements[0] as VideoElement).masks);

	expect(run(scenes, { match: { id: cam.elementId }, point: inPicture(0) }, () => "too little detail at point to follow; point at the nose or an eye").results[0])
		.toMatchObject({ ok: false, error: "face-follow: too little detail at point to follow; point at the nose or an eye" });
	// Not followed before the draft ran: the clip was made by this draft, or the server applies it.
	expect(run(scenes, { match: { id: cam.elementId }, point: inPicture(0) }).results[0].error).toContain("must be on the timeline before this draft");
	// A clip without a window fills the frame; a clip that is not a video cannot follow.
	const plain = fixture();
	getHost(plain).tracks.main.elements = [{ ...video("stream", 0, 8), agentId: "stream" }];
	getHost(plain).tracks.overlay[0].elements = [{ ...text("title", 0, 3), agentId: "title" }];
	expect(run(plain, { match: { agentId: "stream" }, point: { x: 0.5, y: 0.5 } }, () => [{ clip: getHost(plain).tracks.main.elements[0] as VideoElement, plan: { ...plan, zoom: 1, inWindow: false } }]).results[0])
		.toMatchObject({ ok: true, follow: { zoom: 1, fills: true } });
	expect(run(plain, { match: { agentId: "title" }, point: { x: 0.5, y: 0.5 } }, () => []).results[0].error).toBe("face-follow needs a video clip");
});

test("following finds the face from a point in the picture, and refuses a point it cannot follow", async () => {
	const { editor, clip } = setup();
	const asset = editor.media.getAssets()[0];
	const found = await followForDraft({ op: { point: inPicture(2), at: 2 }, clip: clip(), track: { elements: [clip()] }, media: asset, canvas, readFrames });
	expect(found).toMatchObject([{ plan: { zoom: 1.15, lostShare: 0 } }]);
	expect((found as FollowedClip[])[0].plan.keys.length).toBeGreaterThan(2);

	const reason = (op: { point?: unknown; at?: unknown }, read: FrameReader | null = readFrames) => followForDraft({ op, clip: clip(), track: { elements: [clip()] }, media: asset, canvas, readFrames: read });
	expect(await reason({ point: { x: 1.2, y: 0.5 } })).toBe("point must be {x, y} in fractions of the clip's picture, from its top left; or give seen {x, y}, in fractions of the frame that get_frames shows");
	expect(await reason({ point: inPicture(0), at: 9 })).toBe("at must be root timeline seconds inside the clip, from 0 to 8");
	expect(await reason({ point: inPicture(0) }, null)).toBe("the clip's media is not loaded");
	// The game part of the picture is outside what the facecam window may show.
	expect(await reason({ point: { x: 0.3, y: 0.3 } })).toContain("point is outside the part of the picture the clip may show");
	expect(await reason({ point: inPicture(0) }, flat)).toBe("too little detail at point to follow; point at the nose or an eye");
	expect(await reason({ point: inPicture(0) }, async () => { throw new Error("decoder closed"); })).toBe("the clip's frames could not be read: decoder closed");
});

test("the nose is given where it is seen in the frame, also of a clip that was made larger and moved, and is the same point of the video (L032)", async () => {
	const { editor } = setup();
	const media = editor.media.getAssets()[0];
	const wide = { ...video("stream", 0, 8), agentId: "stream" } as VideoElement;
	const placed = (params: Record<string, number>) => ({ ...wide, params: { ...wide.params, ...params } }) as VideoElement;
	let crops: unknown[] = [];
	const follow = (clip: VideoElement, op: Record<string, unknown>) => {
		crops = [];
		return followForDraft({ op, clip, track: { elements: [clip] }, media, canvas, readFrames: async ({ crop, times }) => {
			crops.push(crop);
			// The nose is at (0.72, 0.4) of the video: the frames show the part `crop` of it.
			return times.map((time) => {
				const width = 160, height = 90, next = random(5);
				const data = Uint8Array.from({ length: width * height }, () => 70 + next() * 70);
				const cx = Math.round(((0.72 - crop.x) / crop.width) * width), cy = Math.round(((0.4 - crop.y) / crop.height) * height);
				for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) data[(cy - 6 + y) * width + cx - 6 + x] = pattern[y * 13 + x];
				return { time, width, height, data };
			});
		} });
	};
	const byPoint = await follow(wide, { point: { x: 0.72, y: 0.4 } });
	expect(byPoint).toMatchObject([{ plan: { lostShare: 0 } }]);
	// As it is put in: 1080 wide and 607.5 high in the middle of the frame.
	expect(await follow(wide, { seen: { x: 0.72, y: (960 + (0.4 - 0.5) * 607.5) / 1920 } })).toEqual(byPoint);
	// Made to fill the frame and moved to the left: the nose is somewhere else in the frame, not in the video.
	const large = placed({ "transform.scaleX": 3.2, "transform.scaleY": 3.2, "transform.positionX": -400 });
	const seen = { x: (540 - 400 + 0.22 * 1080 * 3.2) / 1080, y: (960 - 0.1 * 607.5 * 3.2) / 1920 };
	const [there] = (await follow(large, { seen })) as FollowedClip[], [asPoint] = (await follow(large, { point: { x: 0.72, y: 0.4 } })) as FollowedClip[];
	expect(there.plan).toEqual(asPoint.plan);
	expect(await follow(wide, { seen: { x: 0.5, y: 0.1 } })).toBe("the clip does not show at seen; look at the picture of that second again");
	expect(crops).toEqual([]);
	expect(await follow(wide, { seen: { x: 0.5, y: 0.5 }, point: { x: 0.5, y: 0.5 } })).toContain("not both");
	expect(await follow(wide, { seen: { x: 50, y: 0.5 } })).toContain("seen must be {x, y} in fractions of the frame");
});

test("a split layout takes the facecam where it is seen in the frame, of the picture from before the draft (L032)", () => {
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [{ ...video("stream", 2, 8), agentId: "stream" }];
	getHost(scenes).tracks.overlay = [];
	const split = (...ops: Record<string, unknown>[]) => computeAgentDraft({
		scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas, sizeOf: () => ({ width: 1920, height: 1080 }),
		fps: { numerator: 30, denominator: 1 }, ripple: false,
	});
	const cam = (out: ReturnType<typeof split>) => getHost(out.scenes).tracks.overlay[0].elements[0] as VideoElement & { reframe?: { facecam: SourceRect } };
	const inFrame = { x: facecam.x, y: (960 + (facecam.y - 0.5) * 607.5) / 1920, width: facecam.width, height: (facecam.height * 607.5) / 1920 };
	const seen = split({ op: "split-layout", match: { agentId: "stream" }, seen: inFrame, at: 3 });
	expect(seen.results[0]).toMatchObject({ ok: true });
	for (const [key, value] of Object.entries(facecam)) expect(cam(seen).reframe!.facecam[key as keyof SourceRect]).toBeCloseTo(value, 3);
	// Moved in the same draft first: the picture that was looked at is the one from before it.
	const moved = split({ op: "set", match: { agentId: "stream" }, params: { "transform.positionY": 300 } }, { op: "split-layout", match: { agentId: "stream" }, seen: inFrame });
	expect(cam(moved).reframe!.facecam).toEqual(cam(seen).reframe!.facecam);
	const error = (op: Record<string, unknown>) => split({ op: "split-layout", match: { agentId: "stream" }, ...op }).results[0].error;
	expect(error({ seen: { x: 0.1, y: 0.02, width: 0.3, height: 0.1 } })).toContain("the clip does not show at seen");
	expect(error({ seen: inFrame, at: 1 })).toContain("at must be a second of the timeline inside the clip");
	expect(error({ seen: inFrame, facecam })).toContain("not both");
	expect(error({})).toContain("or give seen");
});

test("a face-follow draft reads the frames in the editor and keeps the nose centred, in one Undo step", async () => {
	const { editor, cam, clip } = setup();
	const reading = spyOn(frameReading, "readGrayFrames").mockImplementation(readFrames as never);
	const applied: any[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") applied.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	(storageService as any).saveProject = async () => {};
	cleanups.push(() => { reading.mockRestore(); globalThis.fetch = realFetch; delete (storageService as any).saveProject; });
	const before = clip();

	await applyDraft({ schema: "opencut-agent-draft-1", rev: "follow", ops: [{ op: "face-follow", match: { id: cam.elementId }, point: inPicture(0) }] } as never);
	expect(applied.at(-1)).toMatchObject({ applied: true, results: [{ ok: true, follow: { zoom: 1.15, lost: 0 } }] });
	expect(reading).toHaveBeenCalledTimes(1);
	for (const seconds of [0.5, 4.3, 7]) {
		const [entry] = getVisibleElementsWithBounds({
			tracks: editor.scenes.getActiveScene().tracks, currentTime: t(seconds), canvasSize: canvas,
			mediaAssets: editor.media.getAssets(), onlyElements: [cam],
		});
		const { cx, cy, width, height } = entry.bounds;
		const at = inPicture(seconds);
		expect(Math.abs(cx - Math.abs(width) / 2 + at.x * Math.abs(width) - 540)).toBeLessThan(12);
		expect(Math.abs(cy - Math.abs(height) / 2 + at.y * Math.abs(height) - 1536)).toBeLessThan(12);
	}
	editor.command.undo();
	expect(clip().animations).toEqual(before.animations);
	expect(clip().params["transform.scaleX"]).toBe(before.params["transform.scaleX"]);

	// A point it cannot follow fails that op alone.
	reading.mockImplementation(flat as never);
	await applyDraft({ schema: "opencut-agent-draft-1", rev: "flat", ops: [{ op: "face-follow", match: { id: cam.elementId }, point: inPicture(0) }] } as never);
	expect(applied.at(-1)).toMatchObject({ applied: false, results: [{ ok: false, error: "face-follow: too little detail at point to follow; point at the nose or an eye" }] });
});

/** Where a talking head's nose is at a time (seconds), in fractions of the whole picture. */
const speaker = (time: number) => ({ x: 0.5 + 0.12 * Math.sin(time), y: 0.42 + 0.02 * Math.cos(time) });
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

test("an agent turns a landscape talking head into a 9:16 Mix that keeps the speaker centred", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [{ ...video("talk", 0, 6), agentId: "talk" }];
	getHost(scenes).tracks.overlay = [];
	const landscape = { width: 1920, height: 1080 };
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: landscape, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "media-talk", name: "Talk", type: "video", width: 1920, height: 1080, file: new File(["v"], "v.mp4") }] });
	const reading = spyOn(frameReading, "readGrayFrames").mockImplementation(readWhole as never);
	const applied: any[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") applied.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	(storageService as any).saveProject = async () => {};
	cleanups.push(() => { reading.mockRestore(); globalThis.fetch = realFetch; delete (storageService as any).saveProject; });

	await applyDraft({ schema: "opencut-agent-draft-1", rev: "short", ops: [{ op: "mix", name: "Short", width: 1080, height: 1920 }] } as never);
	const sceneId = applied.at(-1).results[0].sceneId as string;
	expect(sceneId).toBeString();
	await applyDraft({ schema: "opencut-agent-draft-1", rev: "follow", sceneId, ops: [{ op: "face-follow", match: { agentId: "talk" }, point: speaker(0) }] } as never);
	expect(applied.at(-1)).toMatchObject({ applied: true, results: [{ ok: true, follow: { zoom: 1, lost: 0, fills: true } }] });

	const short = editor.scenes.getScenes().find(({ id }) => id === sceneId)!;
	const talk = short.tracks.main.elements[0] as VideoElement;
	expect(Number(talk.params["transform.scaleX"])).toBeCloseTo(1920 / 607.5, 6);
	for (const seconds of [0.5, 2, 4.7]) {
		const [entry] = getVisibleElementsWithBounds({
			tracks: short.tracks, currentTime: t(seconds), canvasSize: canvas, mediaAssets: editor.media.getAssets(),
			onlyElements: [{ trackId: short.tracks.main.id, elementId: talk.id }],
		});
		const { cx, width } = entry.bounds;
		const left = cx - Math.abs(width) / 2;
		expect(left).toBeLessThanOrEqual(0.5);
		expect(left + Math.abs(width)).toBeGreaterThanOrEqual(1079.5);
		expect(Math.abs(left + speaker(seconds).x * Math.abs(width) - 540)).toBeLessThan(16);
	}
	// The landscape cut is untouched.
	const main = getHost(editor.scenes.getScenes()).tracks.main.elements[0] as VideoElement;
	expect(main.params["transform.scaleX"]).toBeUndefined();
	expect(main.animations).toBeUndefined();
});

/** A talking head cut in pieces in a tall frame, and how far from its middle the nose is at a second of the timeline. */
function pieces(scenes: TScene[]) {
	const clips = [...getHost(scenes).tracks.main.elements].sort((a, b) => a.startTime - b.startTime) as VideoElement[];
	const offCentre = (seconds: number) => {
		const clip = clips.find((each) => each.startTime <= t(seconds) && each.startTime + each.duration > t(seconds))!;
		const [{ bounds: { cx, width } }] = getVisibleElementsWithBounds({
			tracks: getHost(scenes).tracks, currentTime: t(seconds), canvasSize: canvas, mediaAssets: [{ id: "media-talk", name: "Talk", type: "video", width: 1920, height: 1080 } as never],
			onlyElements: [{ trackId: getHost(scenes).tracks.main.id, elementId: clip.id }],
		});
		const shown = (clip.trimStart - 0) / t(1) + seconds - clip.startTime / t(1);
		return Math.abs(cx - Math.abs(width) / 2 + speaker(shown).x * Math.abs(width) - 540);
	};
	return { clips, offCentre };
}

test("the pieces cut off a clip follow the face with it, cut before the draft or in it (L021)", async () => {
	const start = fixture();
	getHost(start).tracks.main.elements = [{ ...video("talk", 0, 12), agentId: "talk" }];
	getHost(start).tracks.overlay = [];
	const cuts = [{ op: "cut", start: 8, end: 9 }, { op: "cut", start: 5, end: 5.5 }, { op: "cut", start: 2, end: 3 }];
	const follow = { op: "face-follow", match: { agentId: "talk" }, point: speaker(1), at: 1 };
	const draft = async (scenes: TScene[], ops: unknown[]) => {
		const track = getHost(scenes).tracks.main;
		const clip = track.elements.find(({ agentId }) => agentId === "talk") as VideoElement;
		const found = await followForDraft({ op: follow, clip, track, media: { width: 1920, height: 1080 }, canvas, readFrames: readWhole });
		return computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, followOf: () => found });
	};
	const cutFirst = await draft((await draft(start, cuts)).scenes, [follow]);
	const cutInIt = await draft(start, [...cuts, follow]);
	for (const [name, out] of Object.entries({ cutFirst, cutInIt })) {
		expect([name, out.results.at(-1)]).toMatchObject([name, { ok: true, follow: { clips: 4, fills: true, lost: 0 } }]);
		const { clips, offCentre } = pieces(out.scenes);
		expect(clips).toHaveLength(4);
		expect(new Set(clips.map(({ params }) => params["transform.scaleX"])).size).toBe(1);
		for (const seconds of [0.5, 1.9, 2.1, 3.8, 4.2, 6, 7, 9]) expect([name, seconds, offCentre(seconds) < 20]).toEqual([name, seconds, true]);
	}

	// Something else in the picture that looks like the nose does not take it over at a cut.
	const decoy = async (request: Parameters<typeof readWhole>[0]) => (await readWhole(request)).map((frame) => {
		for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) frame.data[(10 + y) * frame.width + 8 + x] = pattern[y * 13 + x];
		return frame;
	});
	const cut = getHost((await draft(start, cuts)).scenes).tracks.main;
	const beside = await followForDraft({ op: follow, clip: cut.elements.find(({ agentId }) => agentId === "talk") as VideoElement, track: cut, media: { width: 1920, height: 1080 }, canvas, readFrames: decoy });
	const alone = await followForDraft({ op: follow, clip: cut.elements.find(({ agentId }) => agentId === "talk") as VideoElement, track: cut, media: { width: 1920, height: 1080 }, canvas, readFrames: readWhole });
	expect(beside).toEqual(alone);

	// One piece by its own name, and a name no piece has.
	const { scenes } = await draft(start, cuts);
	const names = pieces(scenes).clips.map(({ agentId }) => agentId);
	const one = names[2]!;
	const track = getHost(scenes).tracks.main;
	const piece = track.elements.find(({ agentId }) => agentId === one) as VideoElement;
	const found = await followForDraft({ op: { point: speaker(6), at: 4.5 }, clip: piece, track, media: { width: 1920, height: 1080 }, canvas, readFrames: readWhole });
	expect(found).toHaveLength(1);
	expect(run(scenes, { match: { agentId: "talk~after9" }, point: speaker(0) }).results[0].error).toContain(names.slice(0, 2).join(", "));

	// A locked piece stays as it is, and is named.
	const locked = structuredClone(scenes);
	getHost(locked).tracks.main.elements = getHost(locked).tracks.main.elements.map((element) => (element.agentId === one ? { ...element, locked: true } : element)) as never;
	const out = await draft(locked, [follow]);
	expect(out.results[0]).toMatchObject({ ok: true, follow: { clips: 3, skipped: [one] } });
	expect(pieces(out.scenes).clips.find(({ agentId }) => agentId === one)?.animations).toBeUndefined();
});
