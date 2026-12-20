import type { ParamValues } from "@/params";
import { modelHolds } from "./hold";
import { partOffsets } from "./parts";

/**
 * Where a model sits. `fit`: centred on its bounding box and scaled to the frame, turned around its
 * middle. `file`: as stored in the file (its own units, position and origin), drawn over the whole
 * canvas, so models placed with the same camera line up as in the scene they came from.
 */
export type Model3dPlacement = "fit" | "file";
/** The file's own animation: played with the clip's time, or held on one frame (at `start`). */
export type Model3dAnimation = "play" | "still";
/** Past its end an animation holds its last frame (`once`), starts again (`loop`) or plays back (`pingpong`). */
export type Model3dLoop = "once" | "loop" | "pingpong";
/**
 * How faces are lit. `file`: the file's own materials and the scene's lights. `flat`: each face one color
 * from a single light, worked out in sRGB (see flat-light): the base color times `ambient + diffuse ×
 * max(0, n·l)` times `gain`, plus `tint` in what the light does not reach. `toon`: cel shading (see
 * toon-light), the light cut into a few bands with a shade color in the darkest, and an outline.
 * Turning the model relights it.
 */
export type Model3dShading = "file" | "flat" | "toon";
/**
 * Shadows the light casts. `ground`: on a ground under the model, which shows only its shadow (so it
 * falls on whatever is behind the clip). `all`: on the model itself too, with the file's own shading.
 */
export type Model3dShadow = "off" | "ground" | "all";
/** What is drawn behind the model: nothing (it sits on the clips below), a color, a gradient or a sky. */
export type Model3dBackground = "none" | "color" | "gradient" | "sky";
export type Model3dState = ReturnType<typeof model3dState> & {
	/** The letters of text in 3D, which the model is made of (model3d/text-model). */
	letters?: Letters3d;
};
/** Text in 3D at a moment: its letters and words in canvas pixels from the text's own middle (y down), and their look. */
export type Letters3d = {
	/** Each with the name of its shape (text3d/shapes) and where its pen starts; `grow` and `drop`: how it comes in (its size, and pixels under its place). */
	letters: { shape: string; x: number; y: number; middle: number; word: number; /** A shape wider than its place is narrowed. */ narrow?: number; grow: number; drop: number }[];
	words: { x: number; y: number; grow: number; drop: number }[];
	/** The font size and the thickness in canvas pixels, and how much of the edge is cut off in font sizes. */
	size: number;
	depth: number;
	edge: number;
	round: boolean;
	front: string;
	side: string;
	/** 0 to 1. */
	shine: number;
	metal: number;
	/** Units of the 3D code in a canvas pixel. */
	unit: number;
};

export function model3dState(params: ParamValues) {
	const value = (key: string, fallback: number) => {
		const n = params[key];
		return typeof n === "number" && Number.isFinite(n) ? n : fallback;
	};
	const radians = (degrees: number) => degrees * Math.PI / 180;
	const color = (key: string, fallback: string) => {
		// With an alpha (the color picker's opacity) the color counts without it.
		const hex = params[key];
		return typeof hex === "string" && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex) ? hex.slice(0, 7) : fallback;
	};
	return {
		placement: (params.modelPlacement === "file" ? "file" : "fit") as Model3dPlacement,
		animation: (params.modelAnimation === "still" ? "still" : "play") as Model3dAnimation,
		/** Which of the file's animations plays, by name; "" plays them all together. */
		animationName: typeof params.modelAnimationName === "string" ? params.modelAnimationName : "",
		loop: (params.modelAnimationLoop === "loop" || params.modelAnimationLoop === "pingpong" ? params.modelAnimationLoop : "once") as Model3dLoop,
		/** How fast it plays (1: as stored; 0: held at `start`). */
		speed: Math.max(0, Math.min(10, value("modelAnimationSpeed", 1))),
		/** Seconds into the animation shown at the start of the clip's source. */
		start: Math.max(0, value("modelAnimationStart", 0)),
		shading: (params.modelShading === "flat" || params.modelShading === "toon" ? params.modelShading : "file") as Model3dShading,
		/** Textures sampled at their nearest texel (crisp pixel art), or as the file filters them. */
		pixelTextures: params.modelTexture === "pixel",
		flat: {
			ambient: Math.max(0, value("flatAmbient", 0.5)),
			diffuse: Math.max(0, value("flatDiffuse", 0.62)),
			gain: Math.max(0, value("flatGain", 1.06)),
			tint: color("flatTint", "#1a0f42"),
			tintAmount: Math.max(0, value("flatTintAmount", 0.55)),
		},
		toon: {
			/** Bands of light, 2 to 5: the darkest takes `shade`, the brightest the base color. */
			steps: Math.round(Math.max(2, Math.min(5, value("toonSteps", 3)))),
			/** How soft the edge between two bands is, as a part of a band (0: a hard edge). */
			softness: Math.max(0, Math.min(1, value("toonSoftness", 0.1))),
			/** Multiplies the base color in the darkest band (sRGB). */
			shade: color("toonShade", "#7d82c4"),
			/** A small bright spot where the light reflects toward the camera (0: none). */
			highlight: Math.max(0, Math.min(1, value("toonHighlight", 0))),
			/** The outline's width in canvas pixels (0: none), and its color. */
			outline: Math.max(0, value("toonOutline", 3)),
			outlineColor: color("toonOutlineColor", "#1f1a2e"),
		},
		shadow: {
			mode: (params.modelShadow === "ground" || params.modelShadow === "all" ? params.modelShadow : "off") as Model3dShadow,
			/** How dark a full shadow is (0 to 1). */
			opacity: Math.max(0, Math.min(1, value("modelShadowOpacity", 0.45))),
			/** How soft its edge is, in shadow-map texels (0: hard). */
			softness: Math.max(0, Math.min(20, value("modelShadowSoftness", 2))),
			/** The shadow's color on the ground. */
			color: color("modelShadowColor", "#000000"),
			/** The ground's height above the model's lowest point, in the model's units. */
			ground: value("modelGround", 0),
		},
		background: {
			mode: (["color", "gradient", "sky"].includes(params.modelBackground as string) ? params.modelBackground : "none") as Model3dBackground,
			/** The color, or the gradient's top. */
			color: color("modelBackgroundColor", "#8ec5ff"),
			/** The gradient's bottom. */
			bottom: color("modelBackgroundBottom", "#f2f6fb"),
			/** How much of the sky clouds cover (0 to 1). */
			clouds: Math.max(0, Math.min(1, value("skyClouds", 0.3))),
			/** How hazy the sky is (0: clear and deep blue, 1: pale). */
			haze: Math.max(0, Math.min(1, value("skyHaze", 0))),
		},
		/** A same-color edge around the model, its full width in canvas pixels (0: none). */
		softEdge: Math.max(0, value("modelSoftEdge", 0)),
		/** Named nodes moved on their own (see parts). */
		parts: partOffsets(params),
		/** Hands that hold a part (see hold); undefined without one. */
		holds: modelHolds(params),
		rotation: [radians(value("rotationX", 0)), radians(value("rotationY", 0)), radians(value("rotationZ", 0))] as const,
		scale: Math.max(0.01, value("modelScale", 1)),
		distance: Math.max(0.1, value("cameraDistance", 3.5)),
		fov: Math.max(5, Math.min(150, value("cameraFov", 45))),
		/**
		 * Where the camera is, `distance` from the point it looks at (`target`, in the model's units):
		 * turned `orbit` around it (to the right, toward +x) and raised `elevation` above it, in radians,
		 * then rolled about the line it looks along. All 0: on +z, looking at the origin.
		 */
		camera: {
			orbit: radians(value("cameraOrbit", 0)),
			elevation: radians(Math.max(-89, Math.min(89, value("cameraElevation", 0)))),
			roll: radians(value("cameraRoll", 0)),
			target: [value("cameraTargetX", 0), value("cameraTargetY", 0), value("cameraTargetZ", 0)] as const,
		},
		intensity: Math.max(0, value("lightIntensity", 2)),
		light: [value("lightX", 3), value("lightY", 4), value("lightZ", 5)] as const,
		lightColor: color("lightColor", "#ffffff"),
		/** The light that reaches every side alike. */
		ambient: { intensity: Math.max(0, value("ambientIntensity", 0.5)), color: color("ambientColor", "#ffffff") },
	};
}
