import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildBundleScenes } = await import("./importer");
const { getElementBounds } = await import("@/preview/element-bounds");
const { sceneCameraAt, sceneObjects } = await import("@/space3d/scene-objects");
const { project } = await import("@/space3d/sight");
const { SnapshotHistory } = await import("./stale");
const { shortDraftResult } = await import("./short-answers");

type Point = { x: number; y: number };
const canvas = { width: 1080, height: 1920 };
/** A wide photo, a tall cut-out head and a film. */
const SIZES: Record<string, { width: number; height: number }> = { photo: { width: 1600, height: 1200 }, head: { width: 800, height: 1000 }, film: { width: 1920, height: 1080 } };
const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const empty = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ops: object[], extra: object = {}) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: ops as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, sizeOf: (id) => SIZES[id],
	mediaFor: ({ mediaId }) => (mediaId && SIZES[mediaId] ? { id: mediaId, type: mediaId === "film" ? "video" : "image", duration: 60, ...SIZES[mediaId] } : undefined), ...extra,
});
const ok = (scenes: TScene[], ...ops: object[]) => {
	const out = run(scenes, ops);
	expect(out.results.map(({ error }) => error)).toEqual(ops.map(() => undefined));
	return out;
};
const error = (scenes: TScene[], op: object) => {
	const out = run(scenes, [op]);
	expect(out.scenes).toBe(scenes);
	return String(out.results[0].error);
};
const clipsOf = ({ tracks }: TScene): TimelineElement[] => [...tracks.overlay, tracks.main].flatMap((track) => track.elements as TimelineElement[]);
const named = (scenes: TScene[], agentId: string) => scenes.flatMap(clipsOf).find((element) => element.agentId === agentId)!;
const photo = (params: object = {}, extra: object = {}) => ({ op: "add", track: { name: "Photo", type: "video" }, element: { agent_id: "photo", name: "Photo", mediaId: "photo", start: 0, duration: 4, params, ...extra } });
const head = (place: object, extra: object = {}, params: object = {}) => ({ op: "add", track: { name: "Head", type: "video" }, element: { agent_id: "head", name: "Head", mediaId: "head", start: 0, duration: 4, params, place, ...extra } });
const set = (agentId: string, extra: object) => ({ op: "set", match: { agentId }, ...extra });

/**
 * Where a point of a clip's file is in the frame (pixels) at a second, worked out from the box the preview draws around
 * it: apart from the arithmetic that placed it.
 */
function drawn(scenes: TScene[], agentId: string, at: Point, seconds: number): Point {
	const scene = scenes.find((one) => clipsOf(one).some((element) => element.agentId === agentId))!, element = named(scenes, agentId);
	const media = SIZES[(element as unknown as { mediaId: string }).mediaId];
	const box = getElementBounds({ element, canvasSize: canvas, mediaAsset: media, localTime: T(seconds) - element.startTime, tracks: scene.tracks })!;
	let [width, height] = [box.width, box.height];
	if (element.params["box.shape"]) {
		// The picture covers its box, whose sides cut it off.
		const shape = Number(element.params["box.shape"]), wider = media.width / media.height > shape;
		if (element.params["box.fit"] === "cover") [width, height] = wider ? [(height * media.width) / media.height * Math.sign(width * height), height] : [width, (width * media.height) / media.width * Math.sign(width * height)];
		else [width, height] = wider ? [width, (width * media.height) / media.width] : [(height * media.width) / media.height, height];
	}
	const [x, y, turn] = [(at.x - 0.5) * width, (at.y - 0.5) * height, (box.rotation * Math.PI) / 180];
	return { x: box.cx + x * Math.cos(turn) - y * Math.sin(turn), y: box.cy + x * Math.sin(turn) + y * Math.cos(turn) };
}
const apart = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);
const FACE = { x: 0.68, y: 0.38 }, NOSE = { x: 0.52, y: 0.6 };
/** The nose of the head lies on the face of the photo. */
const onFace = (scenes: TScene[], seconds: number) => expect(apart(drawn(scenes, "head", NOSE, seconds), drawn(scenes, "photo", FACE, seconds))).toBeLessThan(0.5);
const widthOf = (scenes: TScene[], agentId: string, seconds = 0) => Math.abs(getElementBounds({
	element: named(scenes, agentId), canvasSize: canvas, mediaAsset: SIZES[(named(scenes, agentId) as unknown as { mediaId: string }).mediaId], localTime: T(seconds), tracks: scenes[0].tracks,
})!.width);

describe("place", () => {
	test("puts a point of a clip on a point of the frame, in shares of the frame or in pixels", () => {
		for (const [width, pixels] of [[0.5, 540], [300, 300]]) {
			const { scenes, results: [{ placed }] } = ok(empty(), head({ point: { x: 0.25, y: 0.7 }, its: NOSE, width }));
			expect(apart(drawn(scenes, "head", NOSE, 1), { x: 270, y: 1344 })).toBeLessThan(0.5);
			expect(widthOf(scenes, "head")).toBeCloseTo(pixels, 1);
			expect(placed).toMatchObject({ at: 0, x: 0.25, y: 0.7, width: pixels, height: pixels * 1.25 });
			expect(named(scenes, "head").attachedTo).toBeUndefined();
		}
		// [x, y] says the same, and without its the middle goes there, as large as it is.
		const { scenes } = ok(empty(), head({ point: [0.5, 0.25] }, {}, { "transform.scaleX": 0.4, "transform.scaleY": 0.4 }));
		expect(apart(drawn(scenes, "head", { x: 0.5, y: 0.5 }, 1), { x: 540, y: 480 })).toBeLessThan(0.5);
		expect(named(scenes, "head").params["transform.scaleX"]).toBe(0.4);
	});

	const LOOKS: Record<string, object> = {
		"as it is": {}, "moved and zoomed": { "transform.positionX": 130, "transform.positionY": -210, "transform.scaleX": 1.7, "transform.scaleY": 1.7 },
		turned: { "transform.rotate": 33, "transform.scaleX": 1.3, "transform.scaleY": 1.3 }, flipped: { "transform.scaleX": -1.2, "transform.scaleY": 1.2, "transform.rotate": -20 },
		"upside down": { "transform.scaleY": -1 }, "stretched and turned": { "transform.scaleX": 1.6, "transform.scaleY": 0.9, "transform.rotate": 15 },
		"cropped to a square": { "box.shape": 1, "box.fit": "cover", "transform.rotate": 10 }, "cropped tall": { "box.shape": 0.5625, "box.fit": "cover" }, "in a box with bars": { "box.shape": 0.8, "box.fit": "contain" },
	};
	for (const [look, params] of Object.entries(LOOKS)) test(`lands on a photo that is ${look}, and stays there as it is changed`, () => {
		const { scenes, results } = ok(empty(), photo(params), head({ on: "photo", point: FACE, its: NOSE, width: 0.25 }, {}, { "transform.rotate": 7, "transform.scaleX": -1 }));
		onFace(scenes, 2);
		const whole = apart(drawn(scenes, "photo", { x: 0, y: 0.5 }, 2), drawn(scenes, "photo", { x: 1, y: 0.5 }, 2));
		expect(widthOf(scenes, "head")).toBeCloseTo(whole * 0.25, 0);
		const at = drawn(scenes, "head", NOSE, 0);
		expect(results[1].placed).toMatchObject({ on: "photo", x: expect.closeTo(at.x / 1080, 3), y: expect.closeTo(at.y / 1920, 3), width: Math.round(whole * 0.25) });
		// Mirrored as it was, and turned as it was.
		expect(Number(named(scenes, "head").params["transform.scaleX"])).toBeLessThan(0);
		expect(named(scenes, "head").params["transform.rotate"]).toBe(7);
		const [x, y] = [Number(named(scenes, "photo").params["transform.scaleX"] ?? 1), Number(named(scenes, "photo").params["transform.scaleY"] ?? 1)];
		const after = ok(scenes, set("photo", { params: { "transform.positionX": -300, "transform.positionY": 420, "transform.rotate": 71, "transform.scaleX": x * 0.6, "transform.scaleY": y * 0.6 } })).scenes;
		onFace(after, 2);
		expect(widthOf(after, "head") / widthOf(scenes, "head")).toBeCloseTo(0.6, 3);
	});

	test("follows a photo with keyframes at every moment, and is put there at the second asked for", () => {
		const keyframes = [["scale", 1, 2.2], ["transform.positionX", 0, -260], ["transform.positionY", 0, 180], ["transform.rotate", 0, 25]].flatMap(([path, from, to]) => [{ path, time: 0, value: from }, { path, time: 4, value: to, easing: "ease-in-out" }]);
		for (const at of [undefined, 3]) {
			const { scenes, results } = ok(empty(), photo({}, { keyframes }), head({ on: "photo", point: FACE, its: NOSE, width: 0.2, ...(at && { at }) }, { start: 1, duration: 3 }));
			for (const seconds of [1, 1.7, 2.5, 3, 3.9]) onFace(scenes, seconds);
			expect(results[1].placed.at).toBe(at ?? 1);
			expect(named(scenes, "head").animations ?? {}).toEqual({});
		}
	});

	test("a clip that pops in is measured at its full size, and one that moves by itself says so", () => {
		const pop = [{ path: "scale", time: 0, value: 0 }, { path: "scale", time: 0.4, value: 1 }];
		const middle = ok(empty(), photo(), head({ on: "photo", point: FACE, width: 0.25 }, { keyframes: pop }));
		expect(widthOf(middle.scenes, "head", 2)).toBeCloseTo(270, 0);
		expect(apart(drawn(middle.scenes, "head", { x: 0.5, y: 0.5 }, 0.2), drawn(middle.scenes, "photo", FACE, 0.2))).toBeLessThan(0.5);
		expect(middle.results[1].warnings).toBeUndefined();
		const nose = ok(empty(), photo(), head({ on: "photo", point: FACE, its: NOSE, width: 0.25 }, { keyframes: pop }));
		onFace(nose.scenes, 2);
		expect(nose.results[1].warnings).toEqual([expect.stringContaining("also moves by itself")]);
		const moving = ok(empty(), photo(), head({ on: "photo", point: FACE, its: NOSE, at: 2 }, { keyframes: [{ path: "transform.positionX", time: 0, value: 0 }, { path: "transform.positionX", time: 4, value: 400 }] }));
		onFace(moving.scenes, 2);
		expect(drawn(moving.scenes, "head", NOSE, 3).x - drawn(moving.scenes, "head", NOSE, 2).x).toBeCloseTo(100, 1);
	});

	test("set puts a clip that is there on another, moves it to another point, and in the frame it goes on following", () => {
		const { scenes } = ok(empty(), photo({ "transform.rotate": 12 }), { ...head({}), element: { ...head({}).element, place: undefined, params: { "transform.positionX": 333 } } });
		const on = ok(scenes, set("head", { place: { on: "photo", point: FACE, its: NOSE, width: 0.3 } })).scenes;
		onFace(on, 1);
		const other = { x: 0.2, y: 0.8 };
		const again = ok(on, set("photo", { params: { "transform.positionX": 90 } }), set("head", { place: { on: "photo", point: other, its: NOSE } })).scenes;
		expect(apart(drawn(again, "head", NOSE, 1), drawn(again, "photo", other, 1))).toBeLessThan(0.5);
		expect(widthOf(again, "head")).toBeCloseTo(widthOf(on, "head"), 2);
		const framed = ok(again, set("head", { place: { point: [0.5, 0.1] } })).scenes;
		expect(apart(drawn(framed, "head", { x: 0.5, y: 0.5 }, 1), { x: 540, y: 192 })).toBeLessThan(0.5);
		expect(named(framed, "head").attachedTo?.to).toEqual([named(framed, "photo").id]);
		const free = ok(again, set("head", { attachTo: null, place: { point: [0.5, 0.1] } })).scenes;
		expect(named(free, "head").attachedTo).toBeUndefined();
		// Attached and placed in the frame in one op.
		const both = ok(scenes, set("head", { attachTo: "photo", place: { point: [0.5, 0.1] } })).scenes;
		expect(named(both, "head").attachedTo?.to).toEqual([named(both, "photo").id]);
		expect(apart(drawn(both, "head", { x: 0.5, y: 0.5 }, 1), { x: 540, y: 192 })).toBeLessThan(0.5);
	});

	test("works in a compound clip whatever the order, in a bundle, and on a chain of clips", () => {
		const { element: under } = photo({ "transform.rotate": 20 }), { element: over } = head({ on: "photo", point: FACE, its: NOSE, width: 0.25 });
		const compound = ok(empty(), { op: "compound", agent_id: "C", name: "Group", start: 0, duration: 4, elements: [{ ...over, track: { name: "Head", type: "video" } }, { ...under, track: { name: "Photo", type: "video" } }] });
		onFace(compound.scenes, 1);
		expect(compound.results[0].placed).toMatchObject({ on: "photo" });
		const bundle = buildBundleScenes({ sceneId: "main", media: new Map([["photo", { id: "photo", type: "image", ...SIZES.photo }], ["head", { id: "head", type: "image", ...SIZES.head }]]) as never, bundle: {
			...canvas, main: [{ ...under, mediaId: undefined, asset: "photo" }], audio: [], overlay: [{ name: "Head", type: "video", elements: [{ ...over, mediaId: undefined, asset: "head" }] }],
		} as never });
		onFace([{ ...empty()[0], tracks: bundle.tracks }], 1);
		// The photo lies on a film itself.
		const film = { op: "add", track: { name: "Main" }, element: { agent_id: "film", name: "Film", mediaId: "film", start: 0, duration: 4 } };
		const chain = ok(empty(), film, { ...photo(), element: { ...under, place: { on: "film", point: [0.3, 0.4], width: 0.5 } } }, head({ on: "photo", point: FACE, its: NOSE, width: 0.25 }), set("film", { params: { "transform.scaleX": 2, "transform.scaleY": 2, "transform.rotate": -30 } })).scenes;
		onFace(chain, 1);
		expect(apart(drawn(chain, "photo", { x: 0.5, y: 0.5 }, 1), drawn(chain, "film", { x: 0.3, y: 0.4 }, 1))).toBeLessThan(0.5);
	});

	test("in a 3D scene it lies in the photo's plane: on the point from every camera", () => {
		const camera = (params: object) => ({ op: "add", element: { agent_id: "cam", name: "Camera", graphic: { definitionId: "camera3d" }, start: 0, duration: 4, params }, track: { name: "Camera", type: "graphic", compound: { agentId: "C" } } });
		const tilted = { "transform.positionZ": -300, "transform.rotateX": 20, "transform.rotateY": -35, "transform.rotate": 12, "transform.scaleX": 1.4, "transform.scaleY": 1.4 };
		const inside = (place: object, params: object = {}) => ({ op: "compound", agent_id: "C", name: "Room", start: 0, duration: 4, space: "3d", elements: [
			{ ...photo({ ...tilted, ...params }).element, track: { name: "Photo", type: "video" } }, { ...head(place).element, track: { name: "Head", type: "video" } },
		] });
		const { scenes, results } = ok(empty(), inside({ on: "photo", point: FACE, its: NOSE, width: 0.25 }), camera({ cameraOrbit: 25, cameraElevation: 15 }));
		const check = (all: TScene[], seconds: number) => {
			const scene = all.find(({ space }) => space === "3d")!, sight = { camera: sceneCameraAt(scene.tracks, T(seconds)), canvas };
			const objects = sceneObjects({ tracks: scene.tracks, time: T(seconds), sight, mediaAssets: Object.entries(SIZES).map(([id, size]) => ({ id, ...size })) as never, isModel: () => false });
			const seen = (agentId: string, at: Point) => {
				const [topLeft, topRight, , bottomLeft] = objects.find(({ element }) => element.agentId === agentId)!.corners;
				return project(sight, topLeft.map((value, i) => value + (topRight[i] - value) * at.x + (bottomLeft[i] - value) * at.y))!;
			};
			expect(apart(seen("head", NOSE), seen("photo", FACE))).toBeLessThan(0.5);
			return seen("photo", FACE);
		};
		check(scenes, 1);
		const seen = check(ok(scenes, set("cam", { params: { cameraOrbit: -50 } }), set("photo", { params: { "transform.positionZ": 200, "transform.rotateY": 40 } })).scenes, 1);
		expect(apart(seen, check(scenes, 1))).toBeGreaterThan(100);
		expect(results[0].placed.on).toBe("photo");
		expect(error(empty(), inside({ point: [0.5, 0.5] }))).toContain("in a 3D scene the frame is what the camera sees");
		expect(error(empty(), inside({ on: "photo", point: FACE }, { "transform.faceCamera": true }))).toContain("always turns to the camera");
	});

	test("says what to send instead of what does not work", () => {
		const { scenes } = ok(empty(), photo(), { op: "add", track: { name: "Audio", type: "audio" }, element: { agent_id: "song", name: "Song", mediaId: "film", start: 0, duration: 4 } });
		const refused = (place: unknown, extra: object = {}) => error(scenes, head(place as object, extra));
		expect(refused({ on: "photo", point: { x: 612, y: 250 } })).toContain("612, 250 is not: divide pixels by the picture's width and height");
		expect(refused({ on: "photo" })).toContain('point is a point of the picture of photo, {"x", "y"} in fractions');
		expect(refused("photo")).toContain('it is an object such as {"on": "photo"');
		expect(refused({ on: "photo", at_point: [0, 0], point: [0, 0] })).toContain("no field at_point; it takes on");
		expect(refused({ on: "photo", point: [0.5, 0.5], width: 7 })).toContain("a share of the width of photo, such as 0.25, or pixels, such as 300");
		expect(refused({ on: "picture", point: [0.5, 0.5] })).toContain("place: no clip picture on this timeline");
		expect(refused({ on: "song", point: [0.5, 0.5] })).toContain("only clips with a place in the picture");
		expect(refused({ on: "photo", point: [0.5, 0.5] }, { attachTo: "song" })).toContain("leave attachTo out");
		expect(refused({ on: "photo", point: [0.5, 0.5], at: 9 })).toContain("at 9 is not a second at which both clips show; that is from 0 to 4");
		expect(refused({ on: "photo", point: [0.5, 0.5], width: 0.001 })).toContain("too small");
		expect(error(ok(scenes, head({ point: [0.5, 0.5] })).scenes, set("photo", { place: { on: "photo", point: [0.5, 0.5] } }))).toContain("follow itself");
		expect(String(run(scenes, [head({ on: "photo", point: FACE })], { sizeOf: () => undefined, mediaFor: () => ({ id: "head", type: "image" }) }).results[0].error)).toContain("is not known here");
	});

	test("warns of a point that is not seen, and of a clip that lies under the other", () => {
		const warnings = (...ops: object[]) => (ok(empty(), ...ops).results.at(-1).warnings ?? []).join("\n");
		expect(warnings(photo({ "box.shape": 0.5625, "box.fit": "cover" }), head({ on: "photo", point: [0.02, 0.5], width: 0.1 }))).toContain("its box crops away");
		expect(warnings(photo({ "transform.scaleX": 3, "transform.scaleY": 3 }), head({ on: "photo", point: [0.02, 0.5], width: 0.1 }))).toContain("outside the frame");
		expect(warnings(photo({ "transform.rotate": 30 }), head({ on: "photo", point: FACE }))).toContain('params {"transform.rotate": 30}');
		expect(warnings(photo(), head({ on: "photo", point: FACE }, { start: 5 }))).toContain("never show at the same time");
		const under = { ...head({ on: "photo", point: FACE }), track: { name: "Main" } };
		expect(warnings(photo(), under)).toContain("put it on a track above");
		expect(warnings(photo(), head({ on: "photo", point: FACE, width: 0.2 }))).toBe("");
		expect(warnings(photo(), head({ point: FACE, width: 0.2 }, {}, { "transform.rotate": 5 }))).toBe("");
	});

	test("does not undo what the person moved since, and keeps it with onConflict keep", () => {
		const { scenes } = ok(empty(), photo(), head({ on: "photo", point: FACE, its: NOSE, width: 0.25 }));
		const history = new SnapshotHistory();
		history.record("then", scenes);
		const moved = scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => element.agentId === "head" ? { ...element, params: { ...element.params, "transform.positionX": 5 }, humanFields: ["params.transform.positionX"] } : element) })) } })) as TScene[];
		const op = set("head", { place: { on: "photo", point: [0.1, 0.1] } });
		const refused = run(moved, [op], { base: history.get("then") });
		expect(String(refused.results[0].error)).toContain("params.transform.positionX");
		const kept = run(moved, [op], { onConflict: "keep" });
		expect(kept.results[0]).toMatchObject({ ok: true, kept: ["params.transform.positionX"] });
		expect(named(kept.scenes, "head").params["transform.positionX"]).toBe(5);
		const taken = ok(moved, op).scenes;
		expect(named(taken, "head").humanFields ?? []).toEqual([]);
		expect(apart(drawn(taken, "head", { x: 0.5, y: 0.5 }, 1), drawn(taken, "photo", { x: 0.1, y: 0.1 }, 1))).toBeLessThan(0.5);
	});

	/** A room in 3D with the head on the photo, and the head changed there by the person. */
	const room = (byPerson: object, params: object = {}) => {
		const { scenes } = ok(empty(), { op: "compound", agent_id: "C", name: "Room", start: 0, duration: 4, space: "3d", elements: [
			{ ...photo({ "transform.positionZ": -300, "transform.rotateY": -35 }).element, track: { name: "Photo", type: "video" } }, { ...head({ on: "photo", point: FACE, width: 0.25 }).element, track: { name: "Head", type: "video" } },
		] });
		const moved = scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => element.agentId === "head" ? { ...element, params: { ...element.params, ...params }, ...byPerson } : element) })) } })) as TScene[];
		return { scenes, moved };
	};

	test("in a 3D scene the depth and the tilt the person set are theirs too", () => {
		for (const [path, value] of [["transform.positionZ", 77], ["transform.rotateX", 8], ["transform.rotateY", 9]] as const) {
			const { scenes, moved } = room({ humanFields: [`params.${path}`] }, { [path]: value });
			const history = new SnapshotHistory();
			history.record("then", scenes);
			const op = set("head", { place: { on: "photo", point: [0.1, 0.1] } });
			expect(String(run(moved, [op], { base: history.get("then") }).results[0].error)).toContain(`params.${path}`);
			const kept = run(moved, [op], { onConflict: "keep" });
			expect(kept.results[0]).toMatchObject({ ok: true, kept: [`params.${path}`] });
			expect(named(kept.scenes, "head").params[path]).toBe(value);
			expect(named(kept.scenes, "head").humanFields).toEqual([`params.${path}`]);
		}
	});

	test("a compound the person moved, replaced under keep, stays there, and the clips in it are placed", () => {
		const { element: under } = photo({ "transform.rotate": 20 }), { element: over } = head({ on: "photo", point: FACE, its: NOSE, width: 0.25 });
		const { scenes } = ok(empty(), { op: "compound", agent_id: "C", name: "Group", start: 0, duration: 4, elements: [{ ...under, track: { name: "Photo", type: "video" } }] });
		const moved = scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => element.agentId === "C" ? { ...element, params: { ...element.params, "transform.positionX": 5 }, humanFields: ["params.transform.positionX"] } : element) })) } })) as TScene[];
		const { scenes: after, results } = run(moved, [{ op: "replace", match: { agentId: "C" }, element: { start: 0, duration: 4, place: { point: [0.1, 0.1] }, compound: {
			main: [], overlay: [{ name: "Head", type: "video", elements: [over] }, { name: "Photo", type: "video", elements: [under] }],
		} } }], { onConflict: "keep" });
		expect(results[0]).toMatchObject({ ok: true });
		expect(named(after, "C").params["transform.positionX"]).toBe(5);
		// What the old one held is still there as a scene.
		const inside = after.filter((scene) => clipsOf(scene).some(({ agentId }) => agentId === "head"));
		onFace(inside, 1);
		expect(named(inside, "head").attachedTo?.to).toEqual([named(inside, "photo").id]);
	});

	test("on a clip that was split, it goes by the piece that shows then", () => {
		const { scenes } = ok(empty(), photo({}, { duration: 2 }), photo({ "transform.positionX": 300 }, { agent_id: "later", start: 2, duration: 2 }), head({ on: "photo", point: FACE, its: NOSE, width: 0.2 }));
		// What a split leaves: the head follows both pieces.
		const pieces = [named(scenes, "photo").id, named(scenes, "later").id];
		const change = (all: TScene[], extra: (element: TimelineElement) => object) => all.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => element.agentId === "head" ? { ...element, ...extra(element) } : element) })) } })) as TScene[];
		const split = change(scenes, ({ attachedTo }) => ({ attachedTo: { ...attachedTo, to: pieces } }));
		const middle = (all: TScene[], seconds: number) => drawn(all, "head", { x: 0.5, y: 0.5 }, seconds);
		const later = ok(split, set("head", { place: { point: [0.5, 0.25], at: 3 } }));
		expect(apart(middle(later.scenes, 3), { x: 540, y: 480 })).toBeLessThan(0.5);
		expect(apart(middle(later.scenes, 1), { x: 240, y: 480 })).toBeLessThan(0.5);
		expect(later.results[0].placed).toMatchObject({ at: 3, x: 0.5, y: 0.25 });
		expect(named(later.scenes, "head").attachedTo?.to).toEqual(pieces);
		const first = ok(split, set("head", { place: { point: [0.5, 0.25] } })).scenes;
		expect(apart(middle(first, 1), { x: 540, y: 480 })).toBeLessThan(0.5);
		// It shows only with the second piece.
		const short = change(split, () => ({ startTime: T(2.5), duration: T(1) }));
		expect(apart(middle(ok(short, set("head", { place: { point: [0.5, 0.25] } })).scenes, 3), { x: 540, y: 480 })).toBeLessThan(0.5);
		expect(error(split, set("head", { place: { point: [0.5, 0.25], at: 9 } }))).toContain("that is from 0 to 4");
	});

	test("the guide's example runs, and lands where it says", async () => {
		const { JOBS } = await import("./guide/jobs");
		const { scenes, results } = run(empty(), JSON.parse(JOBS["put-on"].steps[1].replace(/^[^[]*/, "")), {
			mediaFor: ({ asset }: { asset: { path: string } }) => { const id = asset.path.replace(/\..*/, ""); return { id, type: "image", ...SIZES[id] }; },
		});
		expect(results.map(({ ok, warnings }) => [ok, warnings])).toEqual([[true, undefined], [true, undefined]]);
		expect(apart(drawn(scenes, "head", { x: 0.52, y: 0.55 }, 1), drawn(scenes, "photo", FACE, 1))).toBeLessThan(0.5);
	});

	test("the short answer to a long draft still says where each clip landed", () => {
		const { results } = ok(empty(), photo(), ...[1, 2, 3].map((i) => ({ ...head({ on: "photo", point: [i / 4, 0.5], width: 0.1 }), track: { name: `Head ${i}`, type: "video" }, element: { ...head({}).element, agent_id: `head${i}`, place: { on: "photo", point: [i / 4, 0.5], width: 0.1 } } })));
		const short = shortDraftResult({ applied: true, results }) as { placed: object[] };
		expect(short.placed).toHaveLength(3);
		expect(short.placed[0]).toMatchObject({ index: 1, agentId: "head1", on: "photo", x: 0.25, y: 0.5, width: 108 });
	});
});
