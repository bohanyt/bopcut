// "Put in a 3D scene": clips that lay flat on top of each other stand in one space, and look as they did.
// The scene gets the camera and the light of its first 3D clip as clips of their own, what was under a
// model goes behind it and what was over it in front, as much larger or smaller as that takes.
import { resolveAnimationPathValueAtTime } from "@/animation";
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import { buildGraphicParamPath } from "@/animation/graphic-param-channel";
import { shiftAnimationTimes } from "@/animation/keyframes";
import type { ChannelData, ElementAnimations, ScalarAnimationChannel, ScalarAnimationKey } from "@/animation/types";
import { modelParamsAt } from "@/model3d/params-at-time";
import { model3dState } from "@/model3d/state";
import type { ParamValue, ParamValues } from "@/params";
import type { ElementRef, GraphicElement, ImageElement, OverlayTrack, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { buildCompoundFromElements } from "@/timeline/compound";
import type { MediaTime } from "@/wasm";
import { CAMERA_3D_ID, type SceneCamera, nearness } from "./camera";
import { GROUND_3D_ID, LIGHT_3D_ID, startPlace } from "./lights";
import { type Clip3dNames, scene3dTrack } from "./scene-clips";
import { fittedModelScale, unitsPerPixel } from "./units";

type Size = { width: number; height: number };
/** A 3D model's clip. */
type ModelClip = ImageElement;

const DEGREES = 180 / Math.PI;
const CAMERA_KEYS = ["cameraOrbit", "cameraElevation", "cameraRoll", "cameraDistance", "cameraFov"] as const;
/** How far from the middle of a model fitted to the frame the clips behind and in front of it are: it is 1 unit to its sides. */
const CLEAR = 1.25;

const numberAt = (params: ParamValues, key: string, fallback: number): number => {
	const value = params[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

function scalarOf(animations: ElementAnimations | undefined, path: string): ScalarAnimationChannel | undefined {
	const data = animations?.[path];
	return isLeafChannelData(data) && isScalarChannel(data) && data.keys.length > 0 ? data : undefined;
}

/** A channel with every value put through `value × times + plus`; its curves go along. */
function mapped(channel: ScalarAnimationChannel, times: number, plus = 0): ScalarAnimationChannel {
	const handle = (side: ScalarAnimationKey["leftHandle"]) => side && { dt: side.dt, dv: side.dv * times };
	return normalizeScalarChannel({ channel: { ...channel, keys: channel.keys.map((key) => ({
		...key, value: key.value * times + plus,
		...(key.leftHandle && { leftHandle: handle(key.leftHandle) }), ...(key.rightHandle && { rightHandle: handle(key.rightHandle) }),
	})) } });
}

/** The largest size a setting gets to, its keyframes counted. */
const largest = (clip: TimelineElement, key: string, path = key): number =>
	Math.max(Math.abs(numberAt(clip.params, key, 1)), ...(scalarOf(clip.animations, path)?.keys ?? []).map(({ value }) => Math.abs(value)));

/** How many canvas pixels of the scene one unit of the model's own measures is. */
const modelPixels = (clip: ModelClip, canvas: Size): number =>
	(clip.params.modelPlacement === "file" ? 1 : fittedModelScale(canvas)) / unitsPerPixel(canvas.height);

/** The camera a 3D clip is seen with at its start, as the scene's. */
function cameraOf(clip: ModelClip, canvas: Size): SceneCamera {
	const { camera, distance, fov } = model3dState(modelParamsAt({ params: clip.params, animations: clip.animations, localTime: 0 }));
	const [x, y, z] = camera.target;
	const pixels = modelPixels(clip, canvas);
	return { orbit: camera.orbit, elevation: camera.elevation, roll: camera.roll, distance, fov, target: { x: x * pixels, y: -y * pixels, z: z * pixels } };
}

/** Which way the camera's picture goes in the scene: its right, its bottom, and from what it looks at to the camera (canvas pixels, y down). */
function axesOf({ orbit, elevation, roll }: SceneCamera): { right: number[]; down: number[]; toward: number[] } {
	const [so, co, se, ce, sr, cr] = [Math.sin(orbit), Math.cos(orbit), Math.sin(elevation), Math.cos(elevation), Math.sin(roll), Math.cos(roll)];
	// Without its roll; y up in the first part of each line, so y is turned around.
	const right = [co, 0, -so];
	const up = [-so * se, -ce, -co * se];
	return {
		right: right.map((value, i) => value * cr + up[i] * sr),
		down: right.map((value, i) => value * sr - up[i] * cr),
		toward: [so * ce, -se, co * ce],
	};
}

/**
 * A clip that lay flat on the canvas, `depth` canvas pixels behind the point `origin` (negative: in front of
 * it) and in the same spot of the camera's picture; a flat one also lies flat to the camera.
 */
function stands<T extends TimelineElement>(clip: T, { camera, origin, depth, canvas, flat }: { camera: SceneCamera; origin: SceneCamera["target"]; depth: number; canvas: Size; flat: boolean }): T {
	const grows = 1 / nearness(camera, camera.distance + depth * unitsPerPixel(canvas.height));
	const { right, down, toward } = axesOf(camera);
	const params: ParamValues = { ...clip.params };
	const animations: ElementAnimations = { ...clip.animations };
	const [x, y] = [numberAt(clip.params, "transform.positionX", 0), numberAt(clip.params, "transform.positionY", 0)];
	const [xs, ys] = [scalarOf(clip.animations, "transform.positionX"), scalarOf(clip.animations, "transform.positionY")];
	delete animations["transform.positionX"];
	delete animations["transform.positionY"];
	for (const [i, axis] of (["X", "Y", "Z"] as const).entries()) {
		const path = `transform.position${axis}`;
		const from = [origin.x, origin.y, origin.z][i] - toward[i] * depth;
		const [ofX, ofY] = [right[i] * grows, down[i] * grows].map((value) => (Math.abs(value) < 1e-9 ? 0 : value));
		const value = rounded(from + x * ofX + y * ofY);
		if (value !== 0 || axis !== "Z") params[path] = value;
		const channel = together(xs && ofX ? { channel: xs, times: ofX } : x * ofX, ys && ofY ? { channel: ys, times: ofY } : y * ofY, from);
		if (channel) animations[path] = channel;
	}
	// A model stands as large as before where it is; a flat clip, further or nearer, is larger or smaller.
	for (const path of ["transform.scaleX", "transform.scaleY"]) {
		if (!flat || Math.abs(grows - 1) < 1e-6) break;
		params[path] = rounded(numberAt(clip.params, path, 1) * grows, 1e4);
		const channel = scalarOf(clip.animations, path);
		if (channel) animations[path] = mapped(channel, grows);
	}
	if (flat) {
		const turns = [["transform.rotateX", camera.elevation], ["transform.rotateY", camera.orbit]] as const;
		for (const [path, angle] of turns) if (rounded(angle * DEGREES)) params[path] = rounded(angle * DEGREES);
	}
	if (camera.roll) {
		params["transform.rotate"] = rounded(numberAt(clip.params, "transform.rotate", 0) - camera.roll * DEGREES);
		const channel = scalarOf(clip.animations, "transform.rotate");
		if (channel) animations["transform.rotate"] = mapped(channel, 1, -camera.roll * DEGREES);
	}
	return { ...clip, params, ...(Object.keys(animations).length > 0 || clip.animations ? { animations } : {}) };
}

const rounded = (value: number, parts = 100): number => Math.round(value * parts) / parts + 0;

type Part = number | { channel: ScalarAnimationChannel; times: number };
/** Two settings of a clip as one, plus `plus`: a channel when one of them is keyframed. */
function together(a: Part, b: Part, plus: number): ScalarAnimationChannel | undefined {
	if (typeof a === "number") return typeof b === "number" ? undefined : mapped(b.channel, b.times, plus + a);
	if (typeof b === "number") return mapped(a.channel, a.times, plus + b);
	const [first, second] = [mapped(a.channel, a.times, plus), mapped(b.channel, b.times)];
	const at = (channel: ScalarAnimationChannel, time: number) => resolveAnimationPathValueAtTime({ animations: { value: channel }, propertyPath: "value", localTime: time, fallbackValue: 0 });
	const keyAt = (channel: ScalarAnimationChannel, time: number) => channel.keys.find((key) => key.time === time);
	const times = [...new Set([...first.keys, ...second.keys].map((key) => key.time))].sort((one, other) => one - other);
	return normalizeScalarChannel({ channel: { ...first, keys: times.map((time): ScalarAnimationKey => {
		const [one, other] = [keyAt(first, time), keyAt(second, time)];
		const base = (one ?? other) as ScalarAnimationKey;
		// Both have a key here: their curves add up. Elsewhere the one that moves on its own gives the curve.
		const added = (side: "leftHandle" | "rightHandle") => {
			const [mine, theirs] = [one?.[side], other?.[side]];
			return mine && theirs ? { [side]: { dt: mine.dt, dv: mine.dv + theirs.dv } } : mine ?? theirs ? { [side]: mine ?? theirs } : {};
		};
		return { ...base, value: at(first, time) + at(second, time), ...added("leftHandle"), ...added("rightHandle") };
	}) } });
}

/** Settings of a 3D clip, and their keyframes, as a clip of the scene has them. */
function settingsOf(clip: ModelClip, taken: readonly { from: string; to: string; times?: number }[]): { params: ParamValues; animations?: ElementAnimations } {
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
function clipsFrom(clip: ModelClip, canvas: Size, names: Clip3dNames, ground: number | undefined): Pick<GraphicElement, "definitionId" | "name" | "params" | "animations">[] {
	const target = modelPixels(clip, canvas);
	const light = 1 / unitsPerPixel(canvas.height);
	const { light: from, shadow, ambient, placement, scale } = model3dState(clip.params);
	const under = ground ?? (placement === "fit" ? shadow.ground - scale : undefined);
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
				...(shadow.mode !== "off" && { lightShadow: true, shadowOpacity: shadow.opacity }),
			},
		},
		...(everywhere.animations || ambient.intensity !== 0.5 || ambient.color.toLowerCase() !== "#ffffff"
			? [{ definitionId: LIGHT_3D_ID, name: names.ambient, animations: everywhere.animations, params: { lightKind: "ambient", lightColor: ambient.color, lightIntensity: ambient.intensity } }] : []),
		...(shadow.mode === "off" ? [] : [{ definitionId: GROUND_3D_ID, name: names.ground, params: {
			...startPlace(GROUND_3D_ID, canvas),
			...(under !== undefined && { "transform.positionY": rounded(numberAt(clip.params, "transform.positionY", 0) - under * target * Math.abs(numberAt(clip.params, "transform.scaleY", 1))) }),
			groundShadowColor: shadow.color,
		} }]),
	];
}

const overlaysAndMain = (scene: TScene): TimelineTrack[] => [...scene.tracks.overlay, scene.tracks.main];

/**
 * Moves the clips into a 3D scene of their own, a compound clip where they were (see
 * buildCompoundFromElements). Without a 3D model among them the scene only gets a camera.
 */
export function putIn3dScene({ scenes, hostSceneId, elements, name, canvas, isModel, groundUnder, names }: {
	scenes: TScene[]; hostSceneId: string; elements: ElementRef[]; name?: string; canvas: Size;
	/** Whether a media file is a 3D model. */
	isModel: (mediaId: string) => boolean;
	/** How high the ground under a model with these settings is, in its units, if known (see loadedGroundHeight). */
	groundUnder?: (mediaId: string, params: ParamValues) => number | undefined;
	names: Clip3dNames;
}): { scenes: TScene[]; compound: ElementRef; sceneId: string } {
	const built = buildCompoundFromElements({ scenes, hostSceneId, elements, name, space: "3d" });
	const scene = built.scenes.find(({ id }) => id === built.sceneId)!;
	const { overlay, main } = scene.tracks;
	const modelOf = (clip: TimelineElement): clip is ModelClip => clip.type === "image" && isModel(clip.mediaId);
	const tracks = overlaysAndMain(scene);
	const models = tracks.flatMap((track) => (track.elements as TimelineElement[]).filter(modelOf));
	// The first one that shows, the topmost of those.
	const first = models.reduce<ModelClip | undefined>((before, clip) => (before && before.startTime <= clip.startTime ? before : clip), undefined);

	const camera: SceneCamera | null = first ? cameraOf(first, canvas) : null;
	const unit = unitsPerPixel(canvas.height);
	const clear = camera ? Math.max(...models.map((clip) => reach(clip, canvas, camera))) : 0;
	const lowest = tracks.findLastIndex((track) => (track.elements as TimelineElement[]).some(modelOf));
	const highest = tracks.findIndex((track) => (track.elements as TimelineElement[]).some(modelOf));
	// The shadow of a 3D clip fell on its own ground only.
	const shadeless = first && model3dState(first.params).shadow.mode !== "off" ? { "transform.receiveShadow": false } : {};
	const placed = <T extends TimelineTrack>(track: T, index: number): T => {
		if (!camera) return track;
		const depth = index > lowest ? clear : index < highest ? -Math.min(clear, camera.distance * 0.75) : 0;
		return { ...track, elements: track.elements.map((clip) => {
			if (clip.type === "effect" || clip.type === "audio") return clip;
			return modelOf(clip)
				? stands(clip, { camera, origin: { x: 0, y: 0, z: 0 }, depth: 0, canvas, flat: false })
				: stands({ ...clip, params: { ...clip.params, ...shadeless } }, { camera, origin: camera.target, depth: depth / unit, canvas, flat: true });
		}) } as T;
	};
	const own = first && camera ? clipsFrom(stands(first, { camera, origin: { x: 0, y: 0, z: 0 }, depth: 0, canvas, flat: false }), canvas, names, groundUnder?.(first.mediaId, first.params)) : [{ definitionId: CAMERA_3D_ID, name: names.camera, params: {} }];
	const length = built.scenes.flatMap((each) => overlaysAndMain(each)).flatMap((track) => track.elements as TimelineElement[]).find(({ id }) => id === built.compound.elementId)!.duration as MediaTime;
	const next: TScene = {
		...scene,
		tracks: {
			...scene.tracks,
			overlay: [...own.map((clip) => scene3dTrack(clip, length)), ...overlay.map((track, index) => placed(track, index) as OverlayTrack)],
			main: placed(main, overlay.length),
		},
	};
	return { ...built, scenes: built.scenes.map((each) => (each === scene ? next : each)) };
}

/** How far a model comes out of the canvas at most, in the 3D code's units; one placed as in its file can be any size. */
function reach(clip: ModelClip, canvas: Size, camera: SceneCamera): number {
	if (clip.params.modelPlacement === "file") return camera.distance / 2;
	const size = fittedModelScale(canvas) * largest(clip, "modelScale") * Math.max(largest(clip, "transform.scaleX"), largest(clip, "transform.scaleY"));
	return Math.min(size * CLEAR, camera.distance * 4);
}
