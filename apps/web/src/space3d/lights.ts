// The lights and the ground of a 3D scene: clips on the scene's own timeline that draw no picture. A clip's
// own position (transform.positionX, Y and Z, canvas pixels) is where the light shines from, or how high
// the ground lies, and its opacity fades it.
import type { ParamDefinition, ParamValues } from "@/params";
import type { ScenePicture } from "./scene-picture";
import { CANVAS_UNITS } from "./units";

/** The graphics a light clip and a ground clip are. */
export const LIGHT_3D_ID = "light3d";
export const GROUND_3D_ID = "ground3d";

const SOMEWHERE = [{ param: "lightKind", notEquals: "ambient" }, { param: "lightKind", notEquals: "surroundings" }] satisfies ParamDefinition["dependencies"];
const AIMED: ParamDefinition["dependencies"] = [{ param: "lightKind", notEquals: "point" }, ...SOMEWHERE];
const AROUND: ParamDefinition["dependencies"] = [{ param: "lightKind", equals: "surroundings" }];
const DRAWN_AROUND: ParamDefinition["dependencies"] = [...AROUND, { param: "lightRoom", notEquals: "photo" }];
const PHOTO: ParamDefinition["dependencies"] = [...AROUND, { param: "lightRoom", equals: "photo" }];
const SPOT: ParamDefinition["dependencies"] = [{ param: "lightKind", equals: "spot" }];
const SHADOW: ParamDefinition["dependencies"] = [...SOMEWHERE, { param: "lightShadow", equals: true }];

export const LIGHT_3D_PARAMS: ParamDefinition[] = [
	{
		key: "lightKind",
		labelKey: "params.lightKind",
		type: "select",
		default: "directional",
		keyframable: false,
		options: [
			{ value: "directional", labelKey: "params.lightDirectional" },
			{ value: "point", labelKey: "params.lightPoint" },
			{ value: "spot", labelKey: "params.lightSpot" },
			{ value: "ambient", labelKey: "params.ambientIntensity" },
			{ value: "surroundings", labelKey: "params.lightSurroundings" },
		],
	},
	{
		key: "lightRoom",
		labelKey: "params.lightRoom",
		type: "select",
		default: "sky",
		keyframable: false,
		options: [
			{ value: "sky", labelKey: "params.lightRoomSky" },
			{ value: "studio", labelKey: "params.lightRoomStudio" },
			{ value: "photo", labelKey: "params.lightRoomPhoto" },
		],
		dependencies: AROUND,
	},
	// A 360° photo of a place: an ordinary picture twice as wide as high, or an `.hdr` (model3d/hdr.ts).
	{ key: "mediaId", labelKey: "params.lightPhoto", type: "picture", default: "", keyframable: false, dependencies: PHOTO },
	{ key: "lightTurn", labelKey: "params.lightTurn", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 }, dependencies: PHOTO },
	{ key: "lightShown", labelKey: "params.lightShown", type: "boolean", default: false, keyframable: false, dependencies: PHOTO },
	{ key: "lightColor", labelKey: "params.lightColor", type: "color", default: "#ffffff" },
	{ key: "lightGround", labelKey: "params.lightGround", type: "color", default: "#8a7a68", dependencies: DRAWN_AROUND },
	{ key: "lightIntensity", labelKey: "params.lightIntensity", type: "number", default: 2, min: 0, max: 100, step: 0.1, slider: { max: 10, detent: 2 } },
	{ key: "lightTargetX", labelKey: "params.lightTargetX", type: "number", default: 0, min: -100_000, max: 100_000, step: 1, scrubPerPixel: 2, slider: { min: -2000, max: 2000, detent: 0 }, dependencies: AIMED },
	{ key: "lightTargetY", labelKey: "params.lightTargetY", type: "number", default: 0, min: -100_000, max: 100_000, step: 1, scrubPerPixel: 2, slider: { min: -2000, max: 2000, detent: 0 }, dependencies: AIMED },
	{ key: "lightTargetZ", labelKey: "params.lightTargetZ", type: "number", default: 0, min: -100_000, max: 100_000, step: 1, scrubPerPixel: 2, slider: { min: -2000, max: 2000, detent: 0 }, dependencies: AIMED },
	{ key: "lightAngle", labelKey: "params.lightAngle", type: "number", default: 45, min: 1, max: 160, step: 1, slider: { max: 120, detent: 45 }, dependencies: SPOT },
	{ key: "lightEdge", labelKey: "params.lightEdge", type: "number", default: 0.3, min: 0, max: 1, step: 0.01, slider: {}, dependencies: SPOT },
	{ key: "lightShadow", labelKey: "params.lightShadow", type: "boolean", default: false, keyframable: false, dependencies: SOMEWHERE },
	{ key: "shadowOpacity", labelKey: "params.modelShadowOpacity", type: "number", default: 0.5, min: 0, max: 1, step: 0.01, slider: {}, dependencies: SHADOW },
	{ key: "shadowSoftness", labelKey: "params.modelShadowSoftness", type: "number", default: 10, min: 0, max: 200, step: 1, slider: { max: 100 }, dependencies: SHADOW },
];

export const GROUND_3D_PARAMS: ParamDefinition[] = [
	{
		key: "groundShow",
		labelKey: "params.groundShow",
		type: "select",
		default: "shadow",
		keyframable: false,
		options: [
			{ value: "shadow", labelKey: "params.groundShowShadow" },
			{ value: "color", labelKey: "params.groundShowColor" },
		],
	},
	{ key: "groundColor", labelKey: "params.groundColor", type: "color", default: "#e6e8ec", dependencies: [{ param: "groundShow", equals: "color" }] },
	{ key: "groundSize", labelKey: "params.groundSize", type: "number", default: 8000, min: 10, max: 100_000, step: 10, slider: { min: 100, max: 20_000, curve: "quadratic" }, dependencies: [{ param: "groundShow", equals: "color" }] },
	{ key: "groundShadowColor", labelKey: "params.modelShadowColor", type: "color", default: "#000000", dependencies: [{ param: "groundShow", equals: "shadow" }] },
	{ key: "groundWet", labelKey: "params.groundWet", type: "number", default: 0, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "groundShow", equals: "color" }] },
	{ key: "groundPuddles", labelKey: "params.groundPuddles", type: "number", default: 0, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "groundShow", equals: "color" }] },
	{ key: "groundPuddleSize", labelKey: "params.groundPuddleSize", type: "number", default: 600, min: 10, max: 100_000, step: 10, slider: { min: 50, max: 4000, curve: "quadratic" }, dependencies: [{ param: "groundShow", equals: "color" }] },
	// Where it is wet: white is, black is not. Stretched over the ground from edge to edge.
	{ key: "mediaId", labelKey: "params.groundMask", type: "picture", default: "", keyframable: false, dependencies: [{ param: "groundShow", equals: "color" }] },
];

/** Whether a graphic names a picture of the project in its settings (`mediaId`): a light's 360° photo, the picture of where the ground is wet. */
export const takesPicture = (definitionId: string): boolean => definitionId === LIGHT_3D_ID || definitionId === GROUND_3D_ID;

/**
 * Whether a light or ground clip with these settings (as stored: one of them may be animated) draws with the picture
 * it names: a light from a photo, a ground that can be wet.
 */
export function usesPicture(definitionId: string, params: ParamValues): boolean {
	if (definitionId === LIGHT_3D_ID) return params.lightKind === "surroundings" && params.lightRoom === "photo";
	return definitionId === GROUND_3D_ID && params.groundShow === "color";
}

/** A point of the scene: canvas pixels from the middle of the canvas, y down, z toward the viewer. */
export type ScenePoint = { x: number; y: number; z: number };

export type SceneLight = {
	kind: "directional" | "point" | "spot";
	color: string;
	/**
	 * How strong it is. A point or spot light is as strong as a directional one of this strength at one
	 * canvas height from it; at half of that it is four times as strong.
	 */
	strength: number;
	from: ScenePoint;
	/** What a directional or spot light shines at. */
	target: ScenePoint;
	/** A spot light's cone from side to side, in degrees, and how much of it is a soft edge (0 to 1). */
	angle: number;
	edge: number;
	/** How dark its shadows are (0 to 1) and how wide their soft edge is, in canvas pixels; null when it casts none. */
	shadow: { opacity: number; softness: number } | null;
};
/** Light that reaches every side alike. */
export type SceneAmbient = { color: string; strength: number };
/**
 * Light from everything around the scene: `color` from above, `ground` from below. Glossy things mirror it, an open sky
 * or a studio with lamps. As strong as an ambient light of its strength.
 */
export type SceneSurroundings = {
	color: string; ground: string; room: "sky" | "studio" | "photo"; strength: number;
	/**
	 * A 360° photo of a place in place of a drawn room: at strength 1 it lights as it was taken. `turn`: degrees it is
	 * turned about the scene, `shown`: whether it is seen behind the scene too. `color` and `ground` are then its own.
	 */
	photo?: { picture: ScenePicture; turn: number; shown: boolean };
};
/** What lights a frame, from the top track down. */
export type SceneLights = { lights: SceneLight[]; ambient: SceneAmbient[]; surroundings?: SceneSurroundings };
/** Whether a light clip's light comes from no place of its own. */
export const isEverywhere = (lightKind: unknown): boolean => lightKind === "ambient" || lightKind === "surroundings";

export type SceneGround = {
	/** Its middle; it is flat. */
	at: ScenePoint;
	/** Only the shadows that fall on it, or a surface of `color` that the lights light too. */
	show: "shadow" | "color";
	color: string;
	shadowColor: string;
	/** Canvas pixels from its middle to its edge, which fades out. */
	size: number;
	opacity: number;
	/**
	 * A wet or polished surface, which mirrors what stands on it: `amount` from damp (the mirror picture blurred) to 1
	 * (a mirror). `puddles`: how much of the wet gathers in puddles (0 evenly wet, 1 dry between them), each about
	 * `puddleSize` canvas pixels across; `mask`: a picture over the whole ground, wet where it is white.
	 */
	wet?: SceneWet & { mask?: ScenePicture };
};
export type SceneWet = { amount: number; puddles: number; puddleSize: number };

/** More lights than this at one moment are left out, and shadows of more than this many: each is drawn from its light. */
export const MOST_LIGHTS = 16;
export const MOST_SHADOWS = 3;

function reader(params: ParamValues) {
	return {
		number(key: string, fallback: number, min = -Infinity, max = Infinity) {
			const n = params[key];
			return Math.max(min, Math.min(max, typeof n === "number" && Number.isFinite(n) ? n : fallback));
		},
		color(key: string, fallback: string) {
			const hex = params[key];
			// With an alpha (the color picker's opacity) the color counts without it.
			return typeof hex === "string" && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex) ? hex.slice(0, 7) : fallback;
		},
	};
}

/** A light clip's settings at a moment, with its keyframes applied already; `opacity` is the clip's. */
export function sceneLight(params: ParamValues, from: ScenePoint, opacity: number, picture?: ScenePicture): SceneLight | ({ kind: "ambient" } & SceneAmbient) | ({ kind: "surroundings" } & SceneSurroundings) {
	const { number, color } = reader(params);
	const intensity = number("lightIntensity", 2, 0);
	const shared = { color: color("lightColor", "#ffffff"), strength: intensity * opacity };
	const kind = params.lightKind;
	if (kind === "ambient") return { kind, ...shared };
	if (kind === "surroundings") {
		// A photo that is not chosen, or could not be read, leaves the open sky.
		const photo = params.lightRoom === "photo" && picture?.pixels ? picture : undefined;
		if (!photo) return { kind, ...shared, ground: color("lightGround", "#8a7a68"), room: params.lightRoom === "studio" ? "studio" : "sky" };
		const { above, below } = photo.colors!;
		return { kind, color: above, strength: shared.strength, ground: below, room: "photo", photo: { picture: photo, turn: number("lightTurn", 0, -3600, 3600), shown: params.lightShown === true } };
	}
	return {
		kind: kind === "point" || kind === "spot" ? kind : "directional", ...shared, from,
		target: { x: number("lightTargetX", 0), y: number("lightTargetY", 0), z: number("lightTargetZ", 0) },
		angle: number("lightAngle", 45, 1, 160), edge: number("lightEdge", 0.3, 0, 1),
		// Its shadows go with it: a light that is out casts none, also where only the shadow shows.
		shadow: params.lightShadow === true && shared.strength > 0 ? { opacity: number("shadowOpacity", 0.5, 0, 1) * opacity * Math.min(1, intensity), softness: number("shadowSoftness", 10, 0, 200) } : null,
	};
}

/** A ground clip's settings at a moment, with its keyframes applied already. */
export function sceneGround(params: ParamValues, at: ScenePoint, opacity: number, picture?: ScenePicture): SceneGround {
	const { number, color } = reader(params);
	const show = params.groundShow === "color" ? "color" : "shadow";
	const amount = show === "color" ? number("groundWet", 0, 0, 1) : 0;
	return {
		at, opacity, show,
		color: color("groundColor", "#e6e8ec"), shadowColor: color("groundShadowColor", "#000000"),
		size: number("groundSize", 8000, 10),
		// A dry ground is written as it always was.
		...(amount > 0 && { wet: { amount, puddles: number("groundPuddles", 0, 0, 1), puddleSize: number("groundPuddleSize", 600, 10), ...(picture?.pixels && { mask: picture }) } }),
	};
}

/** The light a 3D clip starts with, for a moment of the scene without a light of its own. Only its direction counts. */
const START_LIGHT: SceneLight = { kind: "directional", color: "#ffffff", strength: 2, from: { x: 3, y: -4, z: 5 }, target: { x: 0, y: 0, z: 0 }, angle: 45, edge: 0.3, shadow: null };
const START_AMBIENT: SceneAmbient = { color: "#ffffff", strength: 0.5 };

/**
 * What lights a frame: the light clips shown then, from the top track down (of surroundings, the topmost). Without
 * an ambient one or surroundings it has the ambient light a 3D clip starts with, and without any other its light, which casts a shadow once there is a
 * ground for it.
 */
export function lightsOf(clips: readonly ReturnType<typeof sceneLight>[], ground: SceneGround | null): SceneLights {
	const ambient = clips.flatMap((clip) => (clip.kind === "ambient" ? [{ color: clip.color, strength: clip.strength }] : []));
	const lights = clips.filter((clip): clip is SceneLight => clip.kind !== "ambient" && clip.kind !== "surroundings").slice(0, MOST_LIGHTS);
	const around = clips.find((clip) => clip.kind === "surroundings");
	let shadows = 0;
	return {
		lights: lights.length === 0
			? [ground ? { ...START_LIGHT, shadow: { opacity: 0.5, softness: 10 } } : START_LIGHT]
			: lights.map((light) => (light.shadow && ++shadows > MOST_SHADOWS ? { ...light, shadow: null } : light)),
		ambient: ambient.length || around ? ambient : [START_AMBIENT],
		...(around && { surroundings: { color: around.color, ground: around.ground, room: around.room, strength: around.strength, ...(around.photo && { photo: around.photo }) } }),
	};
}

/** Which way a light is from what it lights, one unit long (x to the right, y up, z toward the viewer). */
export function towardLight(from: ScenePoint, target: ScenePoint): [number, number, number] {
	const [x, y, z] = [from.x - target.x, target.y - from.y, from.z - target.z];
	const length = Math.hypot(x, y, z);
	// A light at its own target shines as the starting one.
	return length > 1e-9 ? [x / length, y / length, z / length] : towardLight(START_LIGHT.from, START_LIGHT.target);
}

/** How strong a point or spot light still is at a point of the scene, next to its strength at one canvas height. */
export function reaches({ kind, from, target, angle, edge }: SceneLight, at: ScenePoint, canvasHeight: number): number {
	if (kind === "directional") return 1;
	const distance = Math.hypot(at.x - from.x, at.y - from.y, at.z - from.z) / Math.max(1, canvasHeight);
	const near = 1 / Math.max(distance * distance, 0.01 / (CANVAS_UNITS * CANVAS_UNITS));
	if (kind === "point") return near;
	const [a, b] = [towardLight(from, target), towardLight(from, at)];
	const cosine = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const half = (angle * Math.PI) / 360;
	const [outside, inside] = [Math.cos(half), Math.cos(half * (1 - edge))];
	const t = outside === inside ? Number(cosine >= inside) : Math.max(0, Math.min(1, (cosine - outside) / (inside - outside)));
	return near * t * t * (3 - 2 * t);
}

/** What flat and toon shading work from in a scene. Both strengths are 1 for lights as strong as the starting ones. */
export type ShadingLight = {
	/** Toward the light, one unit long. */
	direction: [number, number, number];
	color: string;
	strength: number;
	/** The ambient lights together: sRGB, each times its strength. */
	ambient: [number, number, number];
};

/**
 * The one light that flat and toon shading work from, for a model at `at`: the topmost directional light,
 * else the topmost other one as it reaches the model.
 */
export function shadingLight({ lights, ambient: even, surroundings }: SceneLights, at: ScenePoint, canvasHeight: number): ShadingLight {
	// They mirror nothing: of surroundings they get the light from above and below, evenly.
	// A photo at strength 1 lights as an even light of its colors at π.
	const around = surroundings ? surroundings.strength * (surroundings.photo ? Math.PI : 1) : 0;
	const ambient = surroundings ? [...even, ...[surroundings.color, surroundings.ground].map((color) => ({ color, strength: around / 2 }))] : even;
	const light = lights.find(({ kind }) => kind === "directional") ?? lights[0];
	const sum = (channel: number) => ambient.reduce((all, { color, strength }) => all + (Number.parseInt(color.slice(1 + channel * 2, 3 + channel * 2), 16) / 255) * (strength / START_AMBIENT.strength), 0);
	return {
		direction: towardLight(light.from, light.kind === "directional" ? light.target : at), color: light.color,
		strength: (light.strength * reaches(light, at, canvasHeight)) / START_LIGHT.strength, ambient: [sum(0), sum(1), sum(2)],
	};
}

/** Where a new light or ground clip goes: a light shines as the starting one does, the ground is under a model fitted to the frame. */
export function startPlace(definitionId: string, canvas: { width: number; height: number }): ParamValues {
	const { width, height } = canvas;
	if (definitionId === LIGHT_3D_ID) return { "transform.positionX": Math.round(height * 0.6), "transform.positionY": Math.round(height * -0.8), "transform.positionZ": height };
	if (definitionId === GROUND_3D_ID) return { "transform.positionY": Math.ceil(Math.min(width, height) / CANVAS_UNITS) };
	return {};
}
