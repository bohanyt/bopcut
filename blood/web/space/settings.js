// What the settings of a 3D model say, as plain numbers. The names are those of a project; the values are the ones
// of this moment, so nothing here knows of keyframes. Without three.js, so that a check can ask it in Node.

const radians = (degrees) => (degrees * Math.PI) / 180;
/** How wet a named part of a model is: in a space only. */
const WET = /^part\.(.+)\.(wet|puddles)$/;
const PART = /^part\.(.+)\.(visible|positionX|positionY|positionZ|rotationX|rotationY|rotationZ|scale)$/;

const HOLD = /^hold\.(.+)\.object$/;

/** Whether a layer is a 3D model: only those say how they are placed. */
export const isModel = (layer) => layer.source === "image" && layer.settings.has("modelPlacement");

/**
 * A model at a moment. `values` is an object with the settings by name; one that is missing counts as at rest.
 * Angles come in radians, except `fov`.
 */
export function modelOf(values) {
	const number = (name, rest, least = -Infinity, most = Infinity) => {
		const value = values[name];
		return Math.min(most, Math.max(least, typeof value === "number" && Number.isFinite(value) ? value : rest));
	};
	const choice = (name, first, ...others) => (others.includes(values[name]) ? values[name] : first);
	const color = (name, rest) => {
		// The opacity of a colour does not count.
		const value = values[name];
		return typeof value === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value.slice(0, 7) : rest;
	};
	return {
		/** `fit`: in the middle, 2 units large. `file`: as the file has it. */
		placement: choice("modelPlacement", "fit", "file"),
		animation: choice("modelAnimation", "play", "still"),
		/** One of the file's animations by its name; "" plays all of them together. */
		animationName: typeof values.modelAnimationName === "string" ? values.modelAnimationName : "",
		loop: choice("modelAnimationLoop", "once", "loop", "pingpong"),
		speed: number("modelAnimationSpeed", 1, 0, 10),
		/** The second of the animation that shows when the clip begins. */
		start: number("modelAnimationStart", 0, 0),
		shading: choice("modelShading", "file", "flat", "toon"),
		pixelTextures: values.modelTexture === "pixel",
		flat: {
			ambient: number("flatAmbient", 0.5, 0),
			diffuse: number("flatDiffuse", 0.62, 0),
			gain: number("flatGain", 1.06, 0),
			tint: color("flatTint", "#1a0f42"),
			tintAmount: number("flatTintAmount", 0.55, 0),
		},
		toon: {
			steps: Math.round(number("toonSteps", 3, 2, 5)),
			softness: number("toonSoftness", 0.1, 0, 1),
			shade: color("toonShade", "#7d82c4"),
			highlight: number("toonHighlight", 0, 0, 1),
			/** Pixels of the frame, as the soft edge. */
			outline: number("toonOutline", 3, 0),
			outlineColor: color("toonOutlineColor", "#1f1a2e"),
		},
		shadow: {
			mode: choice("modelShadow", "off", "ground", "all"),
			opacity: number("modelShadowOpacity", 0.45, 0, 1),
			softness: number("modelShadowSoftness", 2, 0, 20),
			color: color("modelShadowColor", "#000000"),
			/** Above the lowest point of the model, in its units. */
			ground: number("modelGround", 0),
		},
		background: {
			mode: choice("modelBackground", "none", "color", "gradient", "sky"),
			color: color("modelBackgroundColor", "#8ec5ff"),
			bottom: color("modelBackgroundBottom", "#f2f6fb"),
			clouds: number("skyClouds", 0.3, 0, 1),
			haze: number("skyHaze", 0, 0, 1),
		},
		softEdge: number("modelSoftEdge", 0, 0),
		parts: partsOf(values),
		holds: holdsOf(values),
		wetParts: wetPartsOf(values),
		rotation: [radians(number("rotationX", 0)), radians(number("rotationY", 0)), radians(number("rotationZ", 0))],
		scale: number("modelScale", 1, 0.01),
		camera: {
			orbit: radians(number("cameraOrbit", 0)),
			elevation: radians(number("cameraElevation", 0, -89, 89)),
			roll: radians(number("cameraRoll", 0)),
			distance: number("cameraDistance", 3.5, 0.1),
			fov: number("cameraFov", 45, 5, 150),
			target: [number("cameraTargetX", 0), number("cameraTargetY", 0), number("cameraTargetZ", 0)],
		},
		light: {
			intensity: number("lightIntensity", 2, 0),
			color: color("lightColor", "#ffffff"),
			from: [number("lightX", 3), number("lightY", 4), number("lightZ", 5)],
		},
		ambient: { intensity: number("ambientIntensity", 0.5, 0), color: color("ambientColor", "#ffffff") },
	};
}

/**
 * The parts of a model that are not at rest: `part.<name>.<what>`, where the name is one of the file as three.js reads
 * it (spaces are `_`; no dots, colons, slashes or brackets). Pairs of a name and what is changed.
 */
export function partsOf(values) {
	const parts = new Map();
	for (const key in values) {
		const found = PART.exec(key);
		if (!found) continue;
		const [, name, what] = found;
		const value = values[key];
		const isAtRest = what === "visible" ? value !== false : typeof value !== "number" || !Number.isFinite(value) || value === (what === "scale" ? 1 : 0);
		if (isAtRest) continue;
		if (!parts.has(name)) parts.set(name, { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, isHidden: false });
		const part = parts.get(name);
		const axis = "XYZ".indexOf(what.at(-1));
		if (what === "visible") part.isHidden = true;
		else if (what === "scale") part.scale = Math.max(0, value);
		else if (what.startsWith("rotation")) part.rotation[axis] = radians(value);
		else part.position[axis] = value;
	}
	return [...parts];
}

/**
 * The hands that hold a part: pairs of the hand and `{ object, position, strength, elbow, forearm, upperArm }`, where
 * `position` is the place on the part for the hand's own middle, in the part's directions and units, and `elbow` is degrees.
 */
export function holdsOf(values) {
	const holds = [];
	for (const key in values) {
		const [, hand] = HOLD.exec(key) ?? [];
		const object = values[key];
		if (!hand || typeof object !== "string" || !object) continue;
		const number = (name, rest) => {
			const value = values[`hold.${hand}.${name}`];
			return typeof value === "number" && Number.isFinite(value) ? value : rest;
		};
		const text = (name) => (typeof values[`hold.${hand}.${name}`] === "string" ? values[`hold.${hand}.${name}`] : "");
		holds.push([hand, { object, position: ["X", "Y", "Z"].map((axis) => number(`position${axis}`, 0)), strength: Math.min(1, Math.max(0, number("strength", 1))), elbow: number("elbow", 0), forearm: text("forearm"), upperArm: text("upperArm") }]);
	}
	return holds;
}

/** The parts of a model that are wet, or polished as if they were: pairs of a name and `{ amount, puddles }`, 0 to 1. */
export function wetPartsOf(values) {
	const parts = new Map();
	for (const key in values) {
		const [, name, what] = WET.exec(key) ?? [];
		const value = values[key];
		if (!name || typeof value !== "number" || !(value > 0)) continue;
		if (!parts.has(name)) parts.set(name, { amount: 0, puddles: 0 });
		parts.get(name)[what === "wet" ? "amount" : "puddles"] = Math.min(1, value);
	}
	return [...parts].filter(([, { amount }]) => amount > 0);
}

/** The second of the file's animation when its clip has run for `seconds`, not looking at where the animation ends. */
export const animationClock = (model, seconds) => (model.animation === "play" ? model.start + Math.max(0, seconds) * model.speed : model.start);

/** Where an animation of this length is at that second: at its end, begun again, or on its way back. */
export function animationTime(clock, length, loop) {
	if (!(length > 0)) return 0;
	const time = Math.max(0, clock);
	if (loop === "once") return Math.min(time, length);
	if (loop === "loop") return time % length;
	const way = time % (2 * length);
	return way > length ? 2 * length - way : way;
}

/** The animations of a file that play: the one of that name, or all when there is no such one. */
export function shownOf(animations, name) {
	const named = name ? animations.find((animation) => animation.name === name) : null;
	return named ? [named] : animations;
}

/** How large the picture of a model alone is, in pixels of the frame: a square that fits, or all of the frame. */
export function sizeOf(placement, frame) {
	const side = Math.min(frame.width, frame.height);
	return placement === "file" ? [frame.width, frame.height] : [side, side];
}
