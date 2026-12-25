import { describe, expect, test } from "bun:test";
import { getRule, resolveAnimationPathValueAtTime, setRule } from "@/animation";
import { registerDefaultGraphics } from "@/graphics/definitions";
import { buildTransformFromParams } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type { CompoundElement, GraphicElement, ImageElement, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { audio, rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { ungroupCompoundElement } from "@/timeline/compound";
import { nearness, type SceneCamera, sceneCamera, viewDepth } from "./camera";
import { into3dScene, outOf3dScene, putIn3dScene } from "./into-scene";
import { LIGHT_PRESETS, presetLights } from "./light-presets";
import { GROUND_3D_ID, LIGHT_3D_ID, sceneLight, startPlace, towardLight } from "./lights";
import { place3dAt } from "./place-at-time";
import { readPlace3d } from "./place";
import { addSceneClip, SCENE_CLIP_NAMES, withLights } from "./scene-clips";
import { isSceneClip } from "./scene-roles";
import { turned } from "./sight";
import { fittedModelScale, unitsPerPixel } from "./units";

registerDefaultGraphics();

type Params = Record<string, number | string | boolean>;
const canvas = { width: 1920, height: 1080 };
const unit = unitsPerPixel(canvas.height);

const model = (id: string, start: number, duration: number, params: Params = {}): ImageElement =>
	({ id, type: "image", name: id, mediaId: `model-${id}`, startTime: t(start), duration: t(duration), trimStart: t(0), trimEnd: t(0), params }) as ImageElement;
/** Keyframes of a number: seconds and values, with a curve between them. */
const keys = (...points: [number, number][]) => ({ keys: points.map(([time, value], i) => ({
	id: `k${i}`, time: t(time), value, segmentToNext: "bezier" as const, tangentMode: "broken" as const,
	leftHandle: { dt: t(-0.3), dv: value * -0.1 }, rightHandle: { dt: t(0.3), dv: value * 0.2 },
})) });
const isModel = (id: string) => id.startsWith("model-");
const withParams = <T extends TimelineElement>(clip: T, params: Params, animations?: Record<string, ReturnType<typeof keys>>): T => ({ ...clip, params: { ...clip.params, ...params }, ...(animations && { animations }) });

const track = (type: "text" | "graphic" | "video" | "effect", id: string, ...elements: TimelineElement[]) => ({ id, name: id, type, hidden: false, muted: false, elements }) as TimelineTrack;
function project(overlay: TimelineTrack[], main: TimelineElement[] = [], sound: TimelineElement[] = []): TScene[] {
	return [scene("main", { overlay, main: track("video", "main-track", ...main), audio: sound.length ? [{ id: "sound", name: "sound", type: "audio", muted: false, elements: sound }] : [] } as SceneTracks)];
}
const clipsOf = ({ tracks }: TScene): TimelineElement[] => [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((each) => each.elements as TimelineElement[]);

/** Puts every clip of the main scene in a 3D scene. */
function into(scenes: TScene[], size = canvas, groundUnder?: (id: string, params: Params) => number) {
	const elements = [...scenes[0].tracks.overlay, scenes[0].tracks.main, ...scenes[0].tracks.audio].flatMap((each) => each.elements.map(({ id }) => ({ trackId: each.id, elementId: id })));
	const built = putIn3dScene({ scenes, hostSceneId: "main", elements, canvas: size, isModel, groundUnder, names: SCENE_CLIP_NAMES });
	const made = built.scenes.find(({ id }) => id === built.sceneId)!;
	const clip = <T extends TimelineElement = TimelineElement>(id: string) => clipsOf(made).find((each) => each.id === id) as T;
	const own = (name: string) => clipsOf(made).find((each) => each.name === name) as GraphicElement | undefined;
	return { built, made, clip, own };
}

const at = (clip: TimelineElement, seconds: number, size = canvas) => ({
	...resolveTransformAtTime({ baseTransform: buildTransformFromParams({ params: clip.params }), animations: clip.animations, localTime: t(seconds) }),
	place: place3dAt(readPlace3d(clip.params), clip.animations, t(seconds)), size,
});

function cameraAt(clip: GraphicElement, seconds: number): SceneCamera {
	const { place, ...transform } = at(clip, seconds);
	const params = Object.fromEntries(Object.entries({ cameraOrbit: 0, cameraElevation: 0, cameraRoll: 0, cameraDistance: 3.5, cameraFov: 45 }).map(([key, start]) =>
		[key, resolveAnimationPathValueAtTime({ animations: clip.animations, propertyPath: `params.${key}`, localTime: t(seconds), fallbackValue: Number(clip.params[key] ?? start) })]));
	return sceneCamera(params, transform, place.z);
}

/** Where a point of the scene is in the camera's picture, in canvas pixels from its middle. */
function seen(camera: SceneCamera, { x, y, z }: { x: number; y: number; z: number }, size = canvas): [number, number] {
	const scale = nearness(camera, viewDepth(camera, { x, y, z }, unitsPerPixel(size.height)));
	const [dx, dy, dz] = [x - camera.target.x, -(y - camera.target.y), z - camera.target.z];
	const [so, co, se, ce, sr, cr] = [Math.sin(camera.orbit), Math.cos(camera.orbit), Math.sin(camera.elevation), Math.cos(camera.elevation), Math.sin(camera.roll), Math.cos(camera.roll)];
	const right = dx * co - dz * so;
	const up = dx * -so * se + dy * ce + dz * -co * se;
	return [(right * cr + up * sr) * scale, -(up * cr - right * sr) * scale];
}
/** A point of a flat clip (pixels from its middle, at its own size), in the scene. */
function onCard(clip: TimelineElement, seconds: number, [px, py]: [number, number]) {
	const { position, scaleX, scaleY, rotate, place } = at(clip, seconds);
	const radians = (degrees: number) => (degrees * Math.PI) / 180;
	const [x, y] = [px * scaleX, -py * scaleY];
	const [sz, cz, sx, cx, sy, cy] = [Math.sin(radians(-rotate)), Math.cos(radians(-rotate)), Math.sin(radians(-place.rotateX)), Math.cos(radians(-place.rotateX)), Math.sin(radians(place.rotateY)), Math.cos(radians(place.rotateY))];
	const turned = [x * cz - y * sz, x * sz + y * cz];
	const tipped = [turned[0], turned[1] * cx, turned[1] * sx];
	const [wx, wy, wz] = [tipped[0] * cy + tipped[2] * sy, tipped[1], -tipped[0] * sy + tipped[2] * cy];
	return { x: position.x + wx, y: position.y - wy, z: place.z + wz };
}
/** The same point on the flat canvas. */
function onCanvas(clip: TimelineElement, seconds: number, [px, py]: [number, number]): [number, number] {
	const { position, scaleX, scaleY, rotate } = at(clip, seconds);
	const angle = (rotate * Math.PI) / 180;
	const [x, y] = [px * scaleX, py * scaleY];
	return [position.x + x * Math.cos(angle) - y * Math.sin(angle), position.y + x * Math.sin(angle) + y * Math.cos(angle)];
}

/** The camera a 3D clip is seen with on its own. */
function ownCamera(clip: TimelineElement): SceneCamera {
	const pixels = fittedModelScale(canvas) / unit;
	const target = (axis: string) => Number(clip.params[`cameraTarget${axis}`] ?? 0) * pixels;
	return sceneCamera(clip.params, { position: { x: target("X"), y: -target("Y") }, rotate: 0 }, target("Z"));
}
/** The middle of a 3D clip's model on the flat canvas, and how large it is there. */
function modelOnCanvas(clip: TimelineElement, seconds: number) {
	const camera = ownCamera(clip);
	const [x, y] = onCanvas(clip, seconds, seen(camera, { x: 0, y: 0, z: 0 }));
	return { x, y, size: at(clip, seconds).scaleX * nearness(camera, viewDepth(camera, { x: 0, y: 0, z: 0 }, unit)) };
}
/** The same in a 3D scene. */
function modelInScene(clip: TimelineElement, seconds: number, camera: SceneCamera) {
	const { position, place, scaleX } = at(clip, seconds);
	const middle = { ...position, z: place.z };
	const [x, y] = seen(camera, middle);
	return { x, y, size: scaleX * nearness(camera, viewDepth(camera, middle, unit)) };
}
function expectNear(one: { x: number; y: number; size: number }, other: { x: number; y: number; size: number }) {
	expect(Math.hypot(one.x - other.x, one.y - other.y)).toBeLessThan(1);
	expect(one.size / other.size).toBeCloseTo(1, 2);
}

const SIDE = { cameraOrbit: 35, cameraElevation: 20, cameraRoll: 12, cameraDistance: 5, cameraFov: 50, cameraTargetX: 0.5, cameraTargetY: -0.3, cameraTargetZ: 0.2 };

describe("clips put in a 3D scene", () => {
	const views: [string, Params][] = [
		["the starting camera", {}],
		["one from the side, above, rolled, nearer and wider", { cameraOrbit: 35, cameraElevation: 20, cameraRoll: 12, cameraDistance: 2.8, cameraFov: 60 }],
		["one that looks beside the model", { cameraOrbit: -60, cameraElevation: -15, cameraTargetX: 0.4, cameraTargetY: -0.2, cameraTargetZ: 0.3, cameraDistance: 6 }],
	];
	test("a clip that wiggles and loops stays where it was too, and gets keyframes for that", () => {
		const still = withParams(video("bg", 0, 4), { "transform.positionY": 40 }, { "transform.positionX": keys([0, -100], [1, 100]), opacity: keys([0, 0.5], [1, 1]) });
		const ruled = [["transform.positionX", { kind: "loop", mode: "mirror" }], ["transform.positionY", { kind: "wiggle", amount: 60, perSecond: 2, seed: 3 }], ["opacity", { kind: "loop", mode: "mirror" }]] as const;
		const moving = { ...still, animations: ruled.reduce((animations, [propertyPath, rule]) => setRule({ animations, propertyPath, rule })!, still.animations as NonNullable<TimelineElement["animations"]>) };
		const { clip, own } = into(project([track("video", "b", model("hero", 0, 4, SIDE))], [moving]));
		const camera = cameraAt(own("Camera")!, 0);
		for (let seconds = 0; seconds <= 4; seconds += 0.1) {
			const [x, y] = seen(camera, onCard(clip("bg"), seconds, [0, 0]));
			const [flatX, flatY] = onCanvas(moving, seconds, [0, 0]);
			expect(Math.hypot(x - flatX, y - flatY)).toBeLessThan(1);
		}
		expect(getRule({ animations: clip("bg").animations, propertyPath: "transform.positionY" })).toBeUndefined();
		// What has nothing to do with its place keeps its rule.
		expect(getRule({ animations: clip("bg").animations, propertyPath: "opacity" })).toEqual({ kind: "loop", mode: "mirror" });
	});

	for (const [name, view] of views) test(`stay where they were in the picture, with ${name}`, () => {
		const title = withParams(text("title", 0, 4), { "transform.positionX": 300, "transform.positionY": -200, "transform.scaleX": 0.8, "transform.scaleY": 1.2, "transform.rotate": 25 });
		const moving = withParams(video("bg", 0, 4), { "transform.positionY": 40 }, {
			"transform.positionX": keys([0, -400], [2, 500], [4, 100]), "transform.scaleX": keys([0, 1], [4, 2]), "transform.scaleY": keys([0, 1], [4, 2]), "transform.rotate": keys([0, 0], [4, 90]),
		});
		const { clip, own, made } = into(project([track("text", "a", title), track("video", "b", model("hero", 0, 4, view))], [moving]));
		expect(made.space).toBe("3d");
		const camera = cameraAt(own("Camera")!, 0);
		for (const before of [title, moving]) for (const seconds of [0, 0.7, 2, 3.1, 4]) for (const point of [[0, 0], [200, -100], [-300, 250]] as [number, number][]) {
			const [x, y] = seen(camera, onCard(clip(before.id), seconds, point));
			const [flatX, flatY] = onCanvas(before, seconds, point);
			expect(Math.hypot(x - flatX, y - flatY)).toBeLessThan(1);
		}
		// What was under the model is behind it now, what was over it in front, with room for the model between them.
		const depth = (id: string) => { const { position, place } = at(clip(id), 0); return viewDepth(camera, { ...position, z: place.z }, unit); };
		expect(depth("bg")).toBeGreaterThan(camera.distance + 1);
		expect(depth("title")).toBeLessThan(camera.distance - 1);
		expect(depth("title")).toBeGreaterThan(0);
	});

	test("with both directions keyframed, also at different times, follow the same path", () => {
		const view = { cameraOrbit: 30, cameraRoll: 20 };
		const same = withParams(rect("same", 0, 4), {}, { "transform.positionX": keys([0, 0], [4, 400]), "transform.positionY": keys([0, 100], [4, -300]) });
		const apart = withParams(rect("apart", 0, 4), {}, { "transform.positionX": keys([0, 0], [4, 400]), "transform.positionY": keys([1, 100], [3, -300]) });
		const { clip, own } = into(project([track("graphic", "a", same), track("graphic", "b", apart), track("video", "c", model("hero", 0, 4, view))]));
		const camera = cameraAt(own("Camera")!, 0);
		for (const seconds of [0, 0.5, 2, 3.5, 4]) {
			const [x, y] = seen(camera, onCard(clip("same"), seconds, [0, 0]));
			expect(Math.hypot(x - onCanvas(same, seconds, [0, 0])[0], y - onCanvas(same, seconds, [0, 0])[1])).toBeLessThan(1);
		}
		for (const seconds of [0, 0.5, 1, 1.4, 2, 2.7, 3, 3.5, 4]) {
			const [x, y] = seen(camera, onCard(clip("apart"), seconds, [0, 0]));
			expect(Math.hypot(x - onCanvas(apart, seconds, [0, 0])[0], y - onCanvas(apart, seconds, [0, 0])[1])).toBeLessThan(1);
		}
	});

	test("a place that is held until it jumps does so while the other direction moves", () => {
		const held = keys([0, -200], [1, 100], [3, 300]);
		const moving = withParams(rect("held", 0, 4), {}, { "transform.positionX": { keys: held.keys.map((key) => ({ ...key, segmentToNext: "step" as never })) }, "transform.positionY": keys([0.5, 100], [3.4, -300]) });
		const { clip, own } = into(project([track("graphic", "a", moving), track("video", "c", model("hero", 0, 4, SIDE))]));
		const camera = cameraAt(own("Camera")!, 0);
		for (const seconds of [0, 0.4, 0.9, 0.99, 1, 1.7, 2.95, 3, 3.2, 4]) {
			const [x, y] = seen(camera, onCard(clip("held"), seconds, [0, 0]));
			expect(Math.hypot(x - onCanvas(moving, seconds, [0, 0])[0], y - onCanvas(moving, seconds, [0, 0])[1])).toBeLessThan(1);
		}
	});

	test("a model stands at its spot and keeps its size and its own settings", () => {
		const hero = withParams(model("hero", 0, 4), { "transform.positionX": 250, "transform.positionY": -80, "transform.scaleX": 1.3, "transform.scaleY": 1.3, rotationY: 40, cameraOrbit: 25, cameraDistance: 5 });
		const { clip, own } = into(project([track("video", "a", hero)]));
		const after = clip("hero");
		expect(after.params).toMatchObject({ "transform.scaleX": 1.3, "transform.scaleY": 1.3, rotationY: 40 });
		expect(after.params["transform.rotateY"]).toBeUndefined();
		const { position, place } = at(after, 0);
		const [x, y] = seen(cameraAt(own("Camera")!, 0), { ...position, z: place.z });
		expect([x, y].map(Math.round)).toEqual([250, -80]);
	});

	test("models stay where their own cameras showed them, as large, and only the camera is rolled", () => {
		const place = { "transform.positionX": 250, "transform.positionY": -80, "transform.scaleX": 0.6, "transform.scaleY": 0.6, "transform.rotate": 20 };
		const hero = withParams(model("hero", 0, 4, SIDE), place, { "transform.scaleX": keys([0, 0.6], [4, 1.2]), "transform.scaleY": keys([0, 0.6], [4, 1.2]) });
		const other = model("other", 1, 3, { "transform.positionX": -300, cameraTargetX: -0.4, cameraDistance: 9 });
		const { clip, own } = into(project([track("video", "a", hero), track("video", "b", other)]));
		const camera = cameraAt(own("Camera")!, 0);
		for (const [before, seconds] of [[hero, 0], [hero, 2], [hero, 4], [other, 0]] as const) expectNear(modelInScene(clip(before.id), seconds, camera), modelOnCanvas(before, seconds));
		expect([clip("hero"), clip("other")].map(({ params }) => params["transform.rotate"])).toEqual([20, undefined as never]);
	});

	test("a hidden model has no say, and a place from another 3D scene is forgotten", () => {
		const seenBefore = withParams(text("title", 0, 4), { "transform.positionZ": 500, "transform.rotateY": 40, "transform.faceCamera": true }, { "transform.positionZ": keys([0, 0], [4, 900]) });
		const hidden = { ...model("hidden", 0, 4, { cameraOrbit: 80 }), hidden: true };
		const { clip, own } = into(project([track("video", "a", hidden), track("text", "b", seenBefore), track("video", "c", model("hero", 1, 3, { cameraOrbit: 10 }))]));
		expect(own("Camera")?.params.cameraOrbit).toBe(10);
		const { params, animations } = clip("title");
		expect([params["transform.rotateY"], params["transform.faceCamera"], animations]).toEqual([10, undefined, {}]);
		expect(params["transform.positionZ"]).toBeGreaterThan(0);
		expect(params["transform.positionZ"]).not.toBe(500);
	});

	test("the camera and the light of the first model become clips that last as long as the scene, keyframes at the same moments", () => {
		const animations = { cameraOrbit: keys([0, -30], [3, 30]), cameraTargetX: keys([0, 0], [3, 1]), lightIntensity: keys([0, 2], [3, 5]), lightX: keys([0, 1], [3, -1]) };
		const first = withParams(model("first", 1, 3), { cameraFov: 30, lightColor: "#ff8800", lightY: 2, lightZ: 1 }, animations);
		const { made, own } = into(project([track("video", "a", model("later", 2, 4, { cameraFov: 90 })), track("video", "b", first)], [video("bg", 0.5, 6)]));
		const camera = own("Camera")!;
		const light = own("Light")!;
		expect(made.tracks.overlay.slice(0, 2).map((each) => each.elements[0].id)).toEqual([camera.id, light.id]);
		expect([camera, light].map(({ startTime, duration }) => [startTime, duration])).toEqual([[t(0), t(6)], [t(0), t(6)]]);
		expect(camera.params).toMatchObject({ cameraFov: 30 });
		// The scene starts at 0.5 s, the model at 1 s.
		expect((camera.animations?.["params.cameraOrbit"] as ReturnType<typeof keys>).keys.map(({ time, value }) => [time, value])).toEqual([[t(0.5), -30], [t(3.5), 30]]);
		expect(cameraAt(camera, 3.5).target.x * unit).toBeCloseTo(1, 3);
		const shines = sceneLight({ ...light.params, lightIntensity: 5 }, { ...at(light, 3.5).position, z: at(light, 3.5).place.z }, 1);
		if (shines.kind === "ambient" || shines.kind === "surroundings") throw new Error("an aimed light");
		const length = Math.hypot(-1, 2, 1);
		for (const [i, value] of towardLight(shines.from, shines.target).entries()) expect(value).toBeCloseTo([-1, 2, 1][i] / length, 2);
		expect(shines.color).toBe("#ff8800");
		// The usual ambient light needs no clip, and there is no ground without a shadow.
		expect(clipsOf(made).filter(isSceneClip).length).toBe(2);
	});

	test("ambient light of another color or strength, and a shadow with its ground, come along", () => {
		const { own, made } = into(project([track("video", "a", model("hero", 0, 4, { ambientColor: "#203050", ambientIntensity: 0.2, modelShadow: "ground", modelShadowOpacity: 0.7, modelShadowColor: "#101010" }))]));
		expect(own("Ambient light")?.params).toMatchObject({ lightKind: "ambient", lightColor: "#203050", lightIntensity: 0.2 });
		expect(own("Light")?.params).toMatchObject({ lightShadow: true, shadowOpacity: 0.7 });
		expect(own("Ground")?.params).toMatchObject({ groundShow: "shadow", groundShadowColor: "#101010" });
		// Under a model fitted to the frame, as a new ground is.
		expect(Math.ceil(Number(own("Ground")?.params["transform.positionY"]))).toBe(Number(startPlace(GROUND_3D_ID, canvas)["transform.positionY"]));
		expect(made.tracks.overlay.map(({ name }) => name)).toEqual(["Camera", "Light", "Ambient light", "Ground", "a"]);
	});

	test("the ground is as high as it was under the model, where that is known", () => {
		const hero = model("hero", 0, 4, { modelShadow: "ground", "transform.positionY": 100, "transform.scaleY": 0.5 });
		const { own, clip } = into(project([track("video", "a", hero)], [video("bg", 0, 4)]), canvas, () => -0.6);
		// 0.6 units under the middle of a model drawn half as large, which is 100 pixels below the middle of the canvas.
		expect(own("Ground")?.params["transform.positionY"]).toBeCloseTo(100 + (0.6 * 0.5) / unit, 1);
		// The shadow stays off what is behind, as before.
		expect([clip("bg"), clip("hero")].map(({ params }) => params["transform.receiveShadow"])).toEqual([false, false]);
		// One that also fell on the model itself still does.
		expect(into(project([track("video", "a", model("hero", 0, 4, { modelShadow: "all" }))])).clip("hero").params["transform.receiveShadow"]).toBeUndefined();
		// A model that cast none (a sky) does not shade the others now.
		const under = into(project([track("video", "a", hero)], [model("sky", 0, 4), video("bg", 0, 4)]));
		expect(["hero", "sky", "bg"].map((id) => under.clip(id).params["transform.castShadow"] ?? "as usual")).toEqual(["as usual", false, "as usual"]);
		expect(into(project([track("video", "a", model("hero", 0, 4))], [video("bg", 0, 4)])).clip("bg").params["transform.receiveShadow"]).toBeUndefined();
	});

	test("the ground of a model that moves is where it was at the start", () => {
		const hero = withParams(model("hero", 0, 4, { modelShadow: "ground" }), {}, { "transform.positionY": keys([0, 200], [4, -200]), rotationX: keys([0, 30], [4, 90]) });
		const asked: Params[] = [];
		const { own } = into(project([track("video", "a", hero)]), canvas, (_, params) => { asked.push(params); return -0.5; });
		expect(own("Ground")?.params["transform.positionY"]).toBeCloseTo(200 + 0.5 / unit, 1);
		expect(asked.map(({ rotationX }) => rotationX)).toEqual([30]);
	});

	test("with sound alone there is nothing to put in one", () => {
		expect(() => into(project([], [], [audio("music", 0, 4)]))).toThrow("picture");
	});

	test("without a model they stay as they are, with a camera that sees the canvas", () => {
		const title = withParams(text("title", 0, 4), { "transform.positionX": 10 });
		const { clip, made, own } = into(project([track("text", "a", title)], [video("bg", 0, 4)], [audio("music", 0, 4)]));
		expect(clip("title")).toEqual(title);
		expect(clipsOf(made).map(({ name }) => name)).toEqual(["Camera", "title", "bg", "music"]);
		expect(cameraAt(own("Camera")!, 0)).toEqual(sceneCamera({}, { position: { x: 0, y: 0 }, rotate: 0 }, 0));
	});

	test("on a tall canvas a title in front is where it was", () => {
		const tall = { width: 1080, height: 1920 };
		const title = withParams(text("title", 0, 4), { "transform.positionY": 700 });
		const { clip, own } = into(project([track("text", "a", title), track("video", "b", model("hero", 0, 4, { modelScale: 2 }))]), tall);
		const { position, place } = at(clip("title"), 0);
		expect(seen(cameraAt(own("Camera")!, 0), { ...position, z: place.z }, tall)[1]).toBeCloseTo(700, 0);
	});

});

describe("text in 3D put in a 3D scene", () => {
	const solid = (params: Params, animations?: Record<string, ReturnType<typeof keys>>) => withParams(text("title", 0, 4), { "text3d.enabled": true, ...params }, animations);
	/** Where its own camera shows a spot of it (pixels from its middle, y down and z toward the viewer), on the flat canvas. */
	function onFlat(clip: TimelineElement, [x, y, z]: number[]): [number, number] {
		const [u, v] = seen(sceneCamera(clip.params, { position: { x: 0, y: 0 }, rotate: 0 }, 0), { x, y, z });
		const { position, scaleX, rotate } = at(clip, 0);
		const angle = (rotate * Math.PI) / 180;
		return [position.x + scaleX * (u * Math.cos(angle) - v * Math.sin(angle)), position.y + scaleX * (u * Math.sin(angle) + v * Math.cos(angle))];
	}
	/** The same spot in the scene, as its camera shows it. */
	function inScene(clip: TimelineElement, camera: SceneCamera, [x, y, z]: number[]): [number, number] {
		const { position, scaleX, rotate, place } = at(clip, 0);
		const [dx, dy, dz] = turned([x * scaleX, y * scaleX, z * scaleX], { rotate, rotateX: place.rotateX, rotateY: place.rotateY });
		return seen(camera, { x: position.x + dx, y: position.y + dy, z: place.z + dz });
	}
	const spots = [[0, 0, 0], [200, -90, 30], [-250, 60, -30], [120, 110, 0]];
	const expectSame = (one: [number, number], other: [number, number], by = 0.5) => expect(Math.hypot(one[0] - other[0], one[1] - other[1])).toBeLessThan(by);

	test("on its own is seen from the same side: turned itself, with a camera that sees the canvas", () => {
		const before = solid({ cameraOrbit: 35, cameraElevation: 20, cameraRoll: 12, "transform.rotate": 15 });
		const { clip, own } = into(project([track("text", "a", before)]));
		const after = clip("title");
		const camera = cameraAt(own("Camera")!, 0);
		expect([camera.orbit, camera.elevation, camera.roll]).toEqual([0, 0, 0]);
		for (const spot of spots) expectSame(onFlat(before, spot), inScene(after, camera, spot));
		expect(Object.keys(after.params).filter((key) => key.startsWith("camera"))).toEqual([]);
		// Back on the canvas it is as it was, its turn in the picture as one number.
		const again = clipsOf(outOf3dScene(into(project([track("text", "a", before)])).made, { canvas, isModel }))[0];
		for (const spot of spots) expectSame(onFlat(before, spot), onFlat(again, spot));
		expect(Object.keys(again.params).filter((key) => key.startsWith("transform.rotateX") || key.startsWith("transform.rotateY"))).toEqual([]);
	});

	test("next to a model is turned for the model's camera, which looks from the side", () => {
		const before = solid({ cameraOrbit: -30, cameraElevation: 10, "transform.scaleX": 0.5, "transform.scaleY": 0.5 });
		const { clip, own } = into(project([track("video", "b", model("hero", 0, 4, { cameraOrbit: 50, cameraElevation: 25 })), track("text", "a", before)]));
		const camera = cameraAt(own("Camera")!, 0);
		// Farther behind the model it is flatter: nearly the same spots.
		for (const spot of spots) expectSame(onFlat(before, spot), inScene(clip("title"), camera, spot), 12);
		expectSame(onFlat(before, spots[0]), inScene(clip("title"), camera, spots[0]));
	});

	test("that its camera goes around turns the other way, with the same keyframes", () => {
		const before = solid({ cameraElevation: 0 }, { cameraOrbit: keys([0, -40], [2, 20]) });
		const { clip, made } = into(project([track("text", "a", before)]));
		const turns = (clip("title").animations?.["transform.rotateY"] as { keys: { time: number; value: number }[] }).keys;
		expect(turns.map(({ time, value }) => [time, value])).toEqual([[t(0), 40], [t(2), -20]]);
		expect(clip("title").animations?.cameraOrbit).toBeUndefined();
		const back = clipsOf(outOf3dScene(made, { canvas, isModel }))[0];
		expect((back.animations?.cameraOrbit as { keys: { value: number }[] }).keys.map(({ value }) => value)).toEqual([-40, 20]);
	});

	test("without a model gives the scene its light, which is brighter than a model's", () => {
		const { own } = into(project([track("text", "a", solid({ lightColor: "#ffd0a0", lightX: -4 }))]));
		expect(own("Light")?.params).toMatchObject({ lightIntensity: 3.5, lightColor: "#ffd0a0", "transform.positionX": Math.round((-4 / unit) * 100) / 100 });
		expect(own("Ambient light")?.params).toMatchObject({ lightKind: "ambient", lightIntensity: 1.2 });
		const { own: flat } = into(project([track("text", "a", text("title", 0, 4))]));
		expect(flat("Light")).toBeUndefined();
	});
});

describe("a 3D scene laid flat again", () => {
	const title = withParams(text("title", 0, 4), { "transform.positionX": 300, "transform.positionY": -200, "transform.scaleX": 0.8, "transform.scaleY": 1.2, "transform.rotate": 25 });
	const moving = withParams(video("bg", 0, 4), { "transform.positionY": 40 }, {
		"transform.positionX": keys([0, -400], [2, 500], [4, 100]), "transform.scaleX": keys([0, 1], [4, 2]), "transform.scaleY": keys([0, 1], [4, 2]), "transform.rotate": keys([0, 0], [4, 90]),
	});
	const hero = withParams(model("hero", 0, 4, { ...SIDE, modelShadow: "ground" }), { "transform.positionX": 250, "transform.scaleX": 0.6, "transform.scaleY": 0.6 });
	const all = () => project([track("text", "a", title), track("video", "b", hero)], [moving], [audio("music", 0, 4)]);
	/** Every clip is where it was, as large, and has no place in a scene. */
	function expectAsBefore(clips: TimelineElement[]) {
		const find = (id: string) => clips.find((clip) => clip.id === id)!;
		for (const before of [title, moving]) for (const seconds of [0, 0.7, 2, 4]) for (const point of [[0, 0], [200, -100]] as [number, number][]) {
			const [was, is] = [before, find(before.id)].map((clip) => onCanvas(clip, seconds, point));
			expect(Math.hypot(was[0] - is[0], was[1] - is[1])).toBeLessThan(1);
		}
		expectNear(modelOnCanvas(find("hero"), 0), modelOnCanvas(hero, 0));
		expect(clips.flatMap(({ params, animations }) => [...Object.keys(params), ...Object.keys(animations ?? {})]).filter((key) => /Z$|rotate[XY]|Shadow$/.test(key) && key.startsWith("transform."))).toEqual([]);
	}

	test("is what it was before, without the camera, the lights and the ground", () => {
		const { made } = into(all());
		const back = outOf3dScene(made, { canvas, isModel });
		expect(back.space).toBeUndefined();
		expect(back.tracks.overlay.map(({ name }) => name)).toEqual(["a", "b"]);
		expect(clipsOf(back).map(({ name }) => name)).toEqual(["title", "hero", "bg", "music"]);
		expectAsBefore(clipsOf(back));
		// And a 3D scene once more.
		const again = into3dScene(back, { canvas, isModel, names: SCENE_CLIP_NAMES });
		expect(again.space).toBe("3d");
		expect(again.tracks.overlay.map(({ name }) => name)).toEqual(made.tracks.overlay.map(({ name }) => name));
	});

	test("broken apart, its clips are where they were seen", () => {
		const { built } = into(all());
		const back = ungroupCompoundElement({ scenes: built.scenes, hostSceneId: "main", ref: built.compound, flat: (made) => outOf3dScene(made, { canvas, isModel }) });
		expect(clipsOf(back.scenes[0]).map(({ name }) => name).sort()).toEqual(["bg", "hero", "music", "title"]);
		expect(back.elements.length).toBe(4);
		expectAsBefore(clipsOf(back.scenes[0]));
	});

	test("shows clips placed by hand where each was seen when it started, from the camera of that moment", () => {
		const clips = [
			withParams(rect("near", 0, 4), { "transform.positionX": 100, "transform.positionZ": 400 }),
			withParams(rect("late", 3, 1), { "transform.positionX": 100, "transform.positionZ": -600, "transform.faceCamera": true, "transform.rotate": 5 }),
			withParams(model("hero", 0, 4), { "transform.positionX": -200, "transform.positionZ": -900 }),
		];
		const flat = project(clips.map((clip, i) => track("graphic", `t${i}`, clip)))[0];
		let made: TScene = { ...flat, space: "3d" };
		const cameras = [[0, {}], [2, { cameraOrbit: 40, cameraRoll: 15, "transform.positionX": 50 }]] as const;
		for (const [start, params] of cameras) made = addSceneClip(made, { definitionId: "camera3d", name: `Camera ${start}`, params }, canvas, t(start)).scene;
		const back = clipsOf(outOf3dScene(made, { canvas, isModel }));
		const looks = cameras.map(([, params]) => sceneCamera(params, { position: { x: Number((params as Params)["transform.positionX"] ?? 0), y: 0 }, rotate: 0 }, 0));
		for (const [i, camera] of [looks[0], looks[1], looks[0]].entries()) {
			const before = at(clips[i], 0);
			const middle = { ...before.position, z: before.place.z };
			const [x, y] = seen(camera, middle);
			const after = at(back[i], 0);
			expect(Math.hypot(after.position.x - x, after.position.y - y)).toBeLessThan(1);
			expect(after.scaleX).toBeCloseTo(nearness(camera, viewDepth(camera, middle, unit)), 2);
		}
		expect(back.map(({ params }) => params["transform.rotate"] ?? 0)).toEqual([0, 5, 0]);
	});

	test("a scene with a camera of its own only stands in one space again, with every clip where it is", () => {
		const { made } = into(all());
		const { space: _space, ...left } = made;
		expect(into3dScene(left, { canvas, isModel, names: SCENE_CLIP_NAMES })).toEqual(made);
	});
});

describe("a 3D scene's own clips", () => {
	const base = () => { const { made } = into(project([track("video", "a", model("hero", 0, 4))], [video("bg", 0, 6)])); return made; };

	test("a new one goes on top, from a moment to the end, where it is of use", () => {
		const { scene: lit, added } = addSceneClip(base(), { definitionId: LIGHT_3D_ID, name: "Lamp", params: { lightKind: "point", "transform.positionX": 5 } }, canvas, t(2));
		const [top] = lit.tracks.overlay;
		expect([top.id, top.elements[0].id]).toEqual([added.trackId, added.elementId]);
		expect(top.elements[0]).toMatchObject({ name: "Lamp", startTime: t(2), duration: t(4), params: { ...startPlace(LIGHT_3D_ID, canvas), lightKind: "point", "transform.positionX": 5 } });
		// At the end of the scene nothing would be left of it: it starts with the scene.
		expect(addSceneClip(base(), { definitionId: GROUND_3D_ID, name: "Ground", params: {} }, canvas, t(6)).scene.tracks.overlay[0].elements[0]).toMatchObject({ startTime: t(0), duration: t(6) });
	});

	test("a light preset takes the place of the lights, under the cameras", () => {
		let made = base();
		for (const preset of LIGHT_PRESETS) {
			made = withLights(made, presetLights(preset, canvas, (key) => key));
			const lights = clipsOf(made).filter((clip): clip is GraphicElement => clip.type === "graphic" && clip.definitionId === LIGHT_3D_ID);
			expect(lights.map(({ name }) => name)).toEqual(preset.lights.map(({ nameKey }) => nameKey));
			expect(lights.every(({ startTime, duration }) => startTime === t(0) && duration === t(6))).toBe(true);
			// One shadow, from the light that flat and toon models are shaded by.
			expect(lights.map(({ params }) => params.lightShadow === true)).toEqual(lights.map((_, i) => i === 0));
			expect(made.tracks.overlay[0].name).toBe("Camera");
		}
		// A lamp carried by a light goes on where that light took it, by itself.
		const lamp = { ...rect("lamp", 0, 6), params: { "transform.positionX": 100 }, attachedTo: { to: ["sun"], rest: { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 } } } as unknown as GraphicElement;
		const sun = { ...rect("sun", 0, 6), definitionId: LIGHT_3D_ID, params: {}, animations: { "transform.positionX": { keys: keys([0, 0], [6, 300]).keys.map((key) => ({ ...key, segmentToNext: "linear" })) } } } as unknown as GraphicElement;
		const scene3d = { ...project([track("graphic", "lamps", lamp), track("graphic", "suns", sun)])[0], space: "3d" } as TScene;
		const relit = clipsOf(withLights(scene3d, presetLights(LIGHT_PRESETS[0], canvas, (key) => key))).find(({ id }) => id === "lamp")!;
		expect(relit.attachedTo).toBeUndefined();
		expect([0, 3, 6].map((seconds) => Math.round(at(relit, seconds).position.x))).toEqual([100, 250, 400]);
		expect((clipsOf(made).find(({ type }) => type === "compound") as CompoundElement | undefined)).toBeUndefined();
	});
});
