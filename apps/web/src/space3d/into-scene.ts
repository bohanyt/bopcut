// "Put in a 3D scene": clips that lay flat on top of each other stand in one space, and look as they did.
// The scene gets the camera and the light of its first 3D clip as clips of their own, what was under a
// model goes behind it and what was over it in front, as much larger or smaller as that takes. And back:
// a 3D scene whose clips lie flat where its camera saw them.
import { resolveAnimationPathValueAtTime } from "@/animation";
import { buildGraphicParamPath } from "@/animation/graphic-param-channel";
import { letGo } from "@/attach/links";
import { shiftAnimationTimes } from "@/animation/keyframes";
import { followingChannels } from "@/animation/follow";
import { bakeRules } from "@/animation/rule-edits";
import type { ChannelData, ElementAnimations } from "@/animation/types";
import { modelParamsAt } from "@/model3d/params-at-time";
import { model3dState } from "@/model3d/state";
import type { ParamValue, ParamValues } from "@/params";
import { is3dText, TEXT_3D_LIGHT } from "@/text3d/params";
import { calculateTotalDuration, type ElementRef, type GraphicElement, type ImageElement, type OverlayTrack, type TimelineElement, type TimelineTrack, type TScene } from "@/timeline";
import { buildCompoundFromElements, sceneHasVisualContent } from "@/timeline/compound";
import { viewAt } from "@/timeline/scene3d";
import { CAMERA_3D_ID, type SceneCamera, nearness, sceneCamera, START_CAMERA, viewDepth } from "./camera";
import { mapped, type Part, scalarOf, sumOf } from "./channels";
import { GROUND_3D_ID, LIGHT_3D_ID, startPlace } from "./lights";
import { PLACE_3D_PARAMS, readPlace3d } from "./place";
import { type Clip3dNames, scene3dTrack } from "./scene-clips";
import { isSceneClip } from "./scene-roles";
import { along, axesOf, dot, targetOf, turned, type Vec } from "./sight";
import { fittedModelScale, unitsPerPixel } from "./units";

type Size = { width: number; height: number };
/** A 3D model's clip. */
type ModelClip = ImageElement;

const DEGREES = 180 / Math.PI;
const CAMERA_KEYS = ["cameraOrbit", "cameraElevation", "cameraRoll", "cameraDistance", "cameraFov"] as const;
const TARGET_KEYS = ["cameraTargetX", "cameraTargetY", "cameraTargetZ"] as const;
/** How far from the middle of a model fitted to the frame the clips behind and in front of it are: it is 1 unit to its sides, and √3 to its corners. */
const CLEAR = 1.75;
/** A 3D clip's own shadow is softened in points of its map: how large those are, in units of a model fitted to the frame. */
const SOFT_STEP = 0.0037;

const numberAt = (params: ParamValues, key: string, fallback: number): number => {
	const value = params[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

/** The largest size a setting gets to, its keyframes counted. */
const largest = (clip: TimelineElement, key: string, path = key): number =>
	Math.max(Math.abs(numberAt(clip.params, key, 1)), ...(scalarOf(clip.animations, path)?.keys ?? []).map(({ value }) => Math.abs(value)));

const atStart = (clip: TimelineElement, path: string, fallback: number): number =>
	resolveAnimationPathValueAtTime({ animations: clip.animations, propertyPath: path, localTime: 0, fallbackValue: numberAt(clip.params, path, fallback) });

/** How many canvas pixels of the scene one unit of the model's own measures is. */
const modelPixels = (clip: TimelineElement, canvas: Size): number =>
	(clip.params.modelPlacement === "file" || is3dText(clip) ? 1 : fittedModelScale(canvas)) / unitsPerPixel(canvas.height);

/** The camera a 3D clip is seen with at its start, as the scene's. */
function cameraOf(clip: TimelineElement, canvas: Size): SceneCamera {
	const { camera, distance, fov } = model3dState(modelParamsAt({ params: clip.params, animations: clip.animations, localTime: 0 }));
	const [x, y, z] = camera.target;
	const pixels = modelPixels(clip, canvas);
	return { orbit: camera.orbit, elevation: camera.elevation, roll: camera.roll, distance, fov, target: { x: x * pixels, y: -y * pixels, z: z * pixels } };
}

const POSITION = ["transform.positionX", "transform.positionY", "transform.positionZ"] as const;
/** A model is drawn around its own middle: its clip's position is that of the middle. */
const MIDDLE = { x: 0, y: 0, z: 0 };

/** The clip with what it is made of instead: a setting without a value, or a channel without keys, goes. */
function changed<T extends TimelineElement>(clip: T, changes: Record<string, { value?: ParamValue; channel?: ChannelData }>): T {
	const params: ParamValues = { ...clip.params };
	const animations: ElementAnimations = { ...clip.animations };
	for (const [path, { value, channel }] of Object.entries(changes)) {
		if (value === undefined) delete params[path];
		else params[path] = value;
		if (channel) animations[path] = channel;
		else delete animations[path];
	}
	return { ...clip, params, ...((Object.keys(animations).length > 0 || clip.animations) && { animations }) };
}

/** No place in a scene: also not one it had in another scene before. */
const withoutPlace = (): Parameters<typeof changed>[1] => Object.fromEntries(PLACE_3D_PARAMS.map(({ key }) => [key, {}]));

/** The size of a flat clip `times` as large, and its turn `by` degrees further. */
function resized(clip: TimelineElement, times: number, by: number): Parameters<typeof changed>[1] {
	const part = (path: string, start: number, by: number, plus: number, parts: number) => {
		const channel = scalarOf(clip.animations, path);
		return { [path]: { value: rounded(numberAt(clip.params, path, start) * by + plus, parts), channel: channel && mapped(channel, by, plus) } };
	};
	return {
		...(Math.abs(times - 1) > 1e-6 && { ...part("transform.scaleX", 1, times, 0, 1e4), ...part("transform.scaleY", 1, times, 0, 1e4) }),
		...(Math.abs(by) > 1e-6 && part("transform.rotate", 0, 1, by, 100)),
	};
}

/** Where the camera sees a point of the scene, in canvas pixels from the middle of its picture, as `right` and `down` times its place and `plus`; `near`: how large it is there. */
function sightOf(camera: SceneCamera, point: SceneCamera["target"], canvas: Size) {
	// Behind the camera it is not seen: it keeps its size.
	const near = nearness(camera, viewDepth(camera, point, unitsPerPixel(canvas.height))) || 1;
	const { right, down } = axesOf(camera);
	const from = targetOf(camera);
	const axis = (way: Vec) => ({ times: way.map((value) => value * near), plus: -near * from.reduce((sum, at, i) => sum + at * way[i], 0) });
	return { near, axes: [axis(right), axis(down)] };
}

const partOf = (clip: TimelineElement, path: string, times: number, start = 0): Part => ({ value: numberAt(clip.params, path, start), channel: scalarOf(clip.animations, path), times });

/**
 * How far from its clip's position a 3D clip of its own shows the middle of its model, to the right and
 * down: its camera may look beside it, and the clip's size and turn count for that too.
 */
function besideOf(clip: TimelineElement, own: SceneCamera, canvas: Size, times = 1): Part[][] {
	const [x, y] = sightOf(own, MIDDLE, canvas).axes.map(({ plus }) => plus * times);
	const turn = atStart(clip, "transform.rotate", 0) / DEGREES;
	const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
	const scaled = (byX: number, byY: number) => [partOf(clip, "transform.scaleX", byX, 1), partOf(clip, "transform.scaleY", byY, 1)];
	return [scaled(x * cos, -y * sin), scaled(x * sin, y * cos)];
}

/** How a clip is turned to face the camera, as degrees of its setting; text in 3D has a camera of its own for the same. */
const facing = (camera: SceneCamera) => [
	["transform.rotateX", "cameraElevation", camera.elevation * DEGREES], ["transform.rotateY", "cameraOrbit", camera.orbit * DEGREES],
] as const;
/** The turns of something in the scene from where its right, its bottom and its front point. */
const turnsTo = ([right, down, toward]: Vec[]) => ({ x: Math.asin(Math.max(-1, Math.min(1, -toward[1]))) * DEGREES, y: Math.atan2(toward[0], toward[2]) * DEGREES, z: Math.atan2(right[1], down[1]) * DEGREES });
const waysOf = (camera: SceneCamera): Vec[] => { const { right, down, toward } = axesOf(camera); return [right, down, toward]; };
const XYZ = [0, 1, 2];

/**
 * What one of text in 3D's two kinds of turns becomes as the other: the clip's own in a 3D scene (`paths` 0), or where
 * its own camera sees it from on the flat canvas (1). `turn` is how much it is turned in the picture then. Keyframes
 * turn the other way around, each direction by itself.
 */
function turnedAs(clip: TimelineElement, paths: 0 | 1, camera: SceneCamera, exact: () => Vec[]): { changes: Parameters<typeof changed>[1]; turn: number | null } {
	const both: readonly (readonly [string, string, number])[] = facing(camera);
	if (!both.some((pair) => scalarOf(clip.animations, pair[paths === 0 ? 1 : 0]))) {
		const { x, y, z } = turnsTo(exact());
		// What a camera is rolled by turns its picture the other way.
		return { changes: { [both[0][paths]]: { value: rounded(x) || undefined }, [both[1][paths]]: { value: rounded(y) || undefined } }, turn: paths === 0 ? z : -z };
	}
	return { turn: null, changes: Object.fromEntries(both.map((pair) => {
		const [from, whole] = [pair[paths === 0 ? 1 : 0], pair[2]];
		const channel = scalarOf(clip.animations, from);
		return [pair[paths], { value: rounded(whole - numberAt(clip.params, from, 0)) || undefined, channel: channel && mapped(channel, -1, whole) }];
	})) };
}
/** The turn of a clip in the picture set to `to` degrees at its start, its keyframes as far apart as they were. */
const turnBy = (clip: TimelineElement, to: number | null, otherwise: number): number => (to === null ? otherwise : to - atStart(clip, "transform.rotate", 0));

/**
 * A flat clip that lay on the canvas, `depth` canvas pixels behind what the camera looks at (negative: in
 * front of it): in the same spot of its picture, as large there as it was, and flat to the camera. Text in 3D
 * that its own camera saw from the side is turned as far itself.
 */
function stands<T extends TimelineElement>(clip: T, camera: SceneCamera, canvas: Size, depth: number): T {
	const grows = 1 / nearness(camera, camera.distance + depth * unitsPerPixel(canvas.height));
	const { toward } = axesOf(camera);
	const own = is3dText(clip) ? cameraOf(clip, canvas) : null;
	const changes = { ...withoutPlace(), ...across(clip, camera, grows, own ? besideOf(clip, own, canvas) : [[], []], along(targetOf(camera), toward, -depth)) };
	if (!own) {
		for (const [path, , angle] of facing(camera)) changes[path] = { value: rounded(angle) || undefined };
		return changed(clip, { ...changes, ...resized(clip, grows, -camera.roll * DEGREES) });
	}
	// Each of its directions as its own camera had it in the picture, for the camera of the scene.
	const { changes: turns, turn } = turnedAs(clip, 0, camera, () => {
		const [ways, seen] = [waysOf(camera), waysOf({ ...own, roll: own.roll + atStart(clip, "transform.rotate", 0) / DEGREES })];
		return XYZ.map((axis) => ways.reduce<Vec>((sum, way, i) => along(sum, way, seen[i][axis]), [0, 0, 0]));
	});
	for (const key of [...CAMERA_KEYS, ...TARGET_KEYS]) changes[key] = {};
	return changed(clip, { ...changes, ...turns, ...resized(clip, grows * sightOf(own, MIDDLE, canvas).near, turnBy(clip, turn, (own.roll - camera.roll) * DEGREES)) });
}

/**
 * A 3D model that was seen by a camera of its own: where that showed it and as large, for the camera of the
 * scene. It is as far from that as the model that the scene got its camera from.
 */
function modelStands(clip: ModelClip, camera: SceneCamera, canvas: Size): ModelClip {
	const own = cameraOf(clip, canvas);
	const { near, axes } = sightOf(camera, MIDDLE, canvas);
	const { right, down } = axesOf(camera);
	// The middle of the scene is seen this far from the middle of the picture already.
	const away = right.map((_, i) => -(axes[0].plus * right[i] + axes[1].plus * down[i]) / near);
	return changed(clip, {
		...withoutPlace(), ...across(clip, camera, 1 / near, besideOf(clip, own, canvas), away), ...resized(clip, sightOf(own, MIDDLE, canvas).near / near, 0),
	});
}

/** The place in the scene of what was at the clip's position on the canvas, and `beside` it, when that is `grows` times as large there; from the point `from`. */
function across(clip: TimelineElement, camera: SceneCamera, grows: number, beside: Part[][], from: Vec): Parameters<typeof changed>[1] {
	const { right, down } = axesOf(camera);
	const ways = [[partOf(clip, POSITION[0], 1), ...beside[0]], [partOf(clip, POSITION[1], 1), ...beside[1]]];
	return Object.fromEntries(POSITION.map((path, i) => {
		const { value, channel } = sumOf(ways.flatMap((parts, way) => parts.map((part) => ({ ...part, times: part.times * [right, down][way][i] * grows }))), from[i]);
		return [path, { value: rounded(value) || path !== POSITION[2] ? rounded(value) : undefined, channel }];
	}));
}

/**
 * The other way: a clip of the scene flat on the canvas, in the spot and as large as the camera saw it when
 * the clip started; text in 3D also from the side it saw. A 3D model has a camera of its own again, which may show it smaller or beside the middle.
 */
function lies<T extends TimelineElement>(clip: T, { camera, own, canvas }: { camera: SceneCamera; own?: SceneCamera; canvas: Size }): T {
	const [x, y, z] = POSITION.map((path) => atStart(clip, path, 0));
	const { near, axes } = sightOf(camera, { x, y, z }, canvas);
	const grows = near / (own ? sightOf(own, MIDDLE, canvas).near : 1);
	const beside = own ? besideOf(clip, own, canvas, -grows) : [[], []];
	const changes = withoutPlace();
	for (const [i, { times, plus }] of axes.entries()) {
		const { value, channel } = sumOf([...POSITION.map((path, n) => partOf(clip, path, times[n])), ...beside[i]], plus);
		changes[POSITION[i]] = { value: rounded(value), channel };
	}
	// One that always lies flat to the camera is not turned by its roll, and a model's own camera has its own.
	const faces = clip.params["transform.faceCamera"] === true;
	let roll = own || faces ? 0 : camera.roll * DEGREES;
	if (is3dText(clip) && !faces) {
		const { changes: turns, turn } = turnedAs(clip, 1, camera, () => {
			const { rotateX, rotateY } = readPlace3d(clip.params);
			const own = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((way) => turned(way, { rotate: atStart(clip, "transform.rotate", 0), rotateX, rotateY }));
			return waysOf(camera).map((way) => own.map((each) => dot(way, each)));
		});
		Object.assign(changes, turns);
		roll = turnBy(clip, turn, roll);
	}
	return changed(clip, { ...changes, ...resized(clip, grows, roll) });
}

const rounded = (value: number, parts = 100): number => Math.round(value * parts) / parts + 0;

/** Settings of a 3D clip, and their keyframes, as a clip of the scene has them. */
function settingsOf(clip: TimelineElement, taken: readonly { from: string; to: string; times?: number }[]): { params: ParamValues; animations?: ElementAnimations } {
	const params: ParamValues = {};
	const animations: ElementAnimations = {};
	for (const { from, to, times = 1 } of taken) {
		const value: ParamValue | undefined = clip.params[from];
		const key = to.startsWith("transform.") ? to : buildGraphicParamPath({ paramKey: to });
		if (value !== undefined) params[to] = typeof value === "number" && times !== 1 ? rounded(value * times) : value;
		const channel = scalarOf(clip.animations, from);
		const data: ChannelData | undefined = channel && times !== 1 ? mapped(channel, times) : clip.animations?.[from];
		if (data) animations[key] = data;
	}
	const moved = shiftAnimationTimes({ animations: Object.keys(animations).length > 0 ? animations : undefined, offset: clip.startTime });
	return { params, ...(moved && { animations: moved }) };
}

/** The camera, the lights and, for a clip with a shadow, the ground that a 3D clip has within itself; `ground` is how high that is in the model's units. */
function clipsFrom(clip: TimelineElement, canvas: Size, names: Clip3dNames, ground: number | undefined): Pick<GraphicElement, "definitionId" | "name" | "params" | "animations">[] {
	const target = modelPixels(clip, canvas);
	const light = 1 / unitsPerPixel(canvas.height);
	const { light: from, shadow, ambient, placement, scale } = model3dState(clip.params);
	const under = ground ?? (placement === "fit" ? shadow.ground - scale : undefined);
	const startY = atStart(clip, "transform.positionY", 0);
	const shines = settingsOf(clip, [
		{ from: "lightColor", to: "lightColor" }, { from: "lightIntensity", to: "lightIntensity" },
		{ from: "lightX", to: "transform.positionX", times: light }, { from: "lightY", to: "transform.positionY", times: -light }, { from: "lightZ", to: "transform.positionZ", times: light },
		...(shadow.mode === "off" ? [] : [{ from: "modelShadowOpacity", to: "shadowOpacity" }]),
	]);
	const everywhere = settingsOf(clip, [{ from: "ambientColor", to: "lightColor" }, { from: "ambientIntensity", to: "lightIntensity" }]);
	return [
		{
			definitionId: CAMERA_3D_ID, name: names.camera,
			...settingsOf(clip, [
				...CAMERA_KEYS.map((key) => ({ from: key, to: key })),
				{ from: "cameraTargetX", to: "transform.positionX", times: target }, { from: "cameraTargetY", to: "transform.positionY", times: -target }, { from: "cameraTargetZ", to: "transform.positionZ", times: target },
			]),
		},
		{
			definitionId: LIGHT_3D_ID, name: names.light, ...shines,
			params: {
				...shines.params,
				"transform.positionX": rounded(from[0] * light), "transform.positionY": rounded(-from[1] * light), "transform.positionZ": rounded(from[2] * light),
				...(shadow.mode !== "off" && { lightShadow: true, shadowOpacity: shadow.opacity, shadowSoftness: rounded(shadow.softness * SOFT_STEP * target) }),
			},
		},
		...(everywhere.animations || ambient.intensity !== 0.5 || ambient.color.toLowerCase() !== "#ffffff"
			? [{ definitionId: LIGHT_3D_ID, name: names.ambient, animations: everywhere.animations, params: { lightKind: "ambient", lightColor: ambient.color, lightIntensity: ambient.intensity } }] : []),
		...(shadow.mode === "off" ? [] : [{ definitionId: GROUND_3D_ID, name: names.ground, params: {
			"transform.positionY": rounded(startY + (under === undefined ? numberAt(startPlace(GROUND_3D_ID, canvas), "transform.positionY", 0) : -under * target * Math.abs(atStart(clip, "transform.scaleY", 1)))),
			groundShadowColor: shadow.color,
		} }]),
	];
}

/** Text in 3D with the settings that a model does not start with the same. */
const asModel = (clip: TimelineElement): TimelineElement => ({ ...clip, params: { ...TEXT_3D_LIGHT, modelPlacement: "file", ...clip.params } }) as TimelineElement;

export type SceneOptions = {
	canvas: Size;
	/** Whether a media file is a 3D model. */
	isModel: (mediaId: string) => boolean;
	/** How high the ground under a model with these settings is, in its units, if known (see loadedGroundHeight). */
	groundUnder?: (mediaId: string, params: ParamValues) => number | undefined;
	names: Clip3dNames;
};

const PLACED = /^(transform\.|camera|light|ambient|modelScale|modelShadow)/;

/** The scene's clips with what rules do to their place, camera and light as keyframes: those can be worked out for another place. */
function withRulesAsKeys(scene: TScene): TScene {
	const played = (clip: TimelineElement): TimelineElement => {
		// What follows a place, a camera or a light does too, as that one gets other numbers.
		const followed = new Map(followingChannels(clip.animations).map(([path, { follow }]) => [path, follow.path]));
		const paths = Object.keys(clip.animations ?? {}).filter((path) => PLACED.test(path) || PLACED.test(followed.get(path) ?? ""));
		const still = modelParamsAt({ params: clip.params, animations: undefined, localTime: 0 });
		const animations = bakeRules({ animations: clip.animations, paths, duration: clip.duration, valueOf: (path) => still[path] ?? (path.startsWith("transform.scale") ? 1 : 0) });
		return animations === clip.animations ? clip : { ...clip, animations };
	};
	const { overlay, main } = scene.tracks;
	const of = <T extends TimelineTrack>(track: T): T => ({ ...track, elements: (track.elements as TimelineElement[]).map(played) }) as T;
	return { ...scene, tracks: { ...scene.tracks, overlay: overlay.map(of), main: of(main) } };
}

const modelsOnly = (isModel: SceneOptions["isModel"]) => (clip: TimelineElement): clip is ModelClip => clip.type === "image" && isModel(clip.mediaId);

/**
 * The scene with its clips standing in one 3D space. Without a 3D model that shows it gets the light of its first
 * text in 3D; without that too, only a camera. One that has a camera, a light or a ground already was a 3D scene before, and is that again.
 */
export function into3dScene(given: TScene, options: SceneOptions): TScene {
	const clips = [...given.tracks.overlay, given.tracks.main].flatMap((track): TimelineElement[] => track.elements);
	if (clips.some(isSceneClip)) return { ...given, space: "3d" };
	const modelOf = modelsOnly(options.isModel);
	// With something solid in it, clips go to other places and sizes to look the same: each by itself.
	return standing(clips.some((clip) => modelOf(clip) || is3dText(clip)) ? withRulesAsKeys({ ...given, tracks: letGo({ tracks: given.tracks }) }) : given, options);
}

function standing(scene: TScene, { canvas, isModel, groundUnder, names }: SceneOptions): TScene {
	const { overlay, main } = scene.tracks;
	const tracks: TimelineTrack[] = [...overlay, main];
	const modelOf = modelsOnly(isModel);
	const shown = tracks.map((track) => ("hidden" in track && track.hidden ? [] : (track.elements as TimelineElement[]).filter((clip): clip is ModelClip => modelOf(clip) && !clip.hidden)));
	const models = shown.flat();
	// The first one that shows, the topmost of those.
	const first = models.reduce<ModelClip | undefined>((before, clip) => (before && before.startTime <= clip.startTime ? before : clip), undefined);

	const solid = first ? undefined : tracks.flatMap((track) => ("hidden" in track && track.hidden ? [] : (track.elements as TimelineElement[]).filter((clip) => is3dText(clip) && !("hidden" in clip && clip.hidden))))
		.reduce<TimelineElement | undefined>((before, clip) => (before && before.startTime <= clip.startTime ? before : clip), undefined);

	const camera: SceneCamera | null = first ? cameraOf(first, canvas) : null;
	const clear = camera ? Math.max(...models.map((clip) => reach(clip, canvas, camera))) : 0;
	const lowest = shown.findLastIndex(({ length }) => length > 0);
	const highest = shown.findIndex(({ length }) => length > 0);
	// The shadow of a 3D clip fell on its own ground only, or also on the model itself.
	const shadowed = first !== undefined && model3dState(first.params).shadow.mode !== "off";
	// One without a shadow, as a sky or a backdrop, keeps the light off nothing: it would shade the whole scene.
	const lit = <T extends TimelineElement>(clip: T): T => {
		if (!shadowed || clip.params.modelShadow === "all") return clip;
		const shades = !modelOf(clip) || model3dState(clip.params).shadow.mode !== "off";
		return { ...clip, params: { ...clip.params, "transform.receiveShadow": false, ...(!shades && { "transform.castShadow": false }) } };
	};
	const placed = <T extends TimelineTrack>(track: T, index: number): T => {
		const depth = !camera ? 0 : (index > lowest ? clear : index < highest ? -Math.min(clear, camera.distance * 0.75) : 0) / unitsPerPixel(canvas.height);
		return { ...track, elements: (track.elements as TimelineElement[]).map((clip) => {
			if (clip.type === "effect" || clip.type === "audio") return clip;
			if (!camera) return is3dText(clip) ? stands(clip, START_CAMERA, canvas, 0) : changed(clip, withoutPlace());
			return lit(modelOf(clip) ? modelStands(clip, camera, canvas) : stands(clip, camera, canvas, depth));
		}) } as T;
	};
	const own = first && camera ? clipsFrom(modelStands(first, camera, canvas), canvas, names, groundUnder?.(first.mediaId, modelParamsAt({ params: first.params, animations: first.animations, localTime: 0 })))
		: solid ? clipsFrom(asModel(stands(solid, START_CAMERA, canvas, 0)), canvas, names, undefined)
			: [{ definitionId: CAMERA_3D_ID, name: names.camera, params: {} }];
	const length = calculateTotalDuration({ tracks: scene.tracks });
	return {
		...scene, space: "3d",
		tracks: {
			...scene.tracks,
			overlay: [...own.map((clip) => scene3dTrack(clip, length)), ...overlay.map(placed)],
			main: placed(main, overlay.length),
		},
	};
}

/**
 * The scene as flat layers again, each clip where the camera saw it when the clip started; the camera, the
 * lights and the ground go. A 3D model is seen by its own camera and light again.
 */
export function outOf3dScene(given: TScene, { canvas, isModel }: Pick<SceneOptions, "canvas" | "isModel">): TScene {
	const scene = withRulesAsKeys({ ...given, tracks: letGo({ tracks: given.tracks, space: true }) });
	const modelOf = modelsOnly(isModel);
	const flattened = <T extends TimelineTrack>(track: T): T => ({ ...track, elements: (track.elements as TimelineElement[]).flatMap((clip): TimelineElement[] => {
		if (clip.type === "effect" || clip.type === "audio") return [clip];
		if (isSceneClip(clip)) return [];
		const view = viewAt(scene, clip.startTime);
		const camera = sceneCamera(view, { position: { x: numberAt(view, POSITION[0], 0), y: numberAt(view, POSITION[1], 0) }, rotate: 0 }, numberAt(view, POSITION[2], 0));
		return [lies(clip, { camera, canvas, ...(modelOf(clip) && { own: cameraOf(clip, canvas) }) })];
	}) }) as T;
	const { space: _space, ...flat } = scene;
	const { overlay, main } = scene.tracks;
	const layers = overlay.map(flattened).filter((track, i) => track.elements.length > 0 || overlay[i].elements.length === 0) as OverlayTrack[];
	return { ...flat, tracks: { ...scene.tracks, overlay: layers, main: flattened(main) } };
}

/** Moves the clips into a 3D scene of their own (see into3dScene), a compound clip where they were (see buildCompoundFromElements). */
export function putIn3dScene({ scenes, hostSceneId, elements, name, ...options }: SceneOptions & {
	scenes: TScene[]; hostSceneId: string; elements: ElementRef[]; name?: string;
}): { scenes: TScene[]; compound: ElementRef; sceneId: string } {
	const built = buildCompoundFromElements({ scenes, hostSceneId, elements, name });
	if (!sceneHasVisualContent({ scenes: built.scenes, sceneId: built.sceneId })) throw new Error("A 3D scene needs a clip with a picture");
	return { ...built, scenes: built.scenes.map((scene) => (scene.id === built.sceneId ? into3dScene(scene, options) : scene)) };
}

/** How far a model comes out of the canvas at most, in the 3D code's units; one placed as in its file can be any size. */
function reach(clip: ModelClip, canvas: Size, camera: SceneCamera): number {
	if (clip.params.modelPlacement === "file") return camera.distance / 2;
	const size = fittedModelScale(canvas) * largest(clip, "modelScale") * Math.max(largest(clip, "transform.scaleX"), largest(clip, "transform.scaleY"));
	return Math.min(size * CLEAR, camera.distance * 4);
}
