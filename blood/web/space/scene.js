// What a 3D space holds at a moment, as plain values: its camera, its lights, its ground, and what stands in it. Read
// from a frame of `web/frame/read.js`. Without three.js, so that a check can ask it in Node.
//
// Places are pixels of the canvas from its middle, x right, y down, z towards the viewer. The drawing counts in units
// of its own, in which a model that is fitted is 2 large: `unitsPerPixel` goes from one to the other.

const radians = (degrees) => (degrees * Math.PI) / 180;

/** The camera of a space without one, which sees exactly the canvas. */
const DISTANCE = 3.5;
const FOV = 45;
/** How high the canvas is in units. */
export const CANVAS_UNITS = 2 * DISTANCE * Math.tan(radians(FOV) / 2);
export const unitsPerPixel = (height) => CANVAS_UNITS / Math.max(1, height);
/** How large a fitted model stands, so that it is as large as on a flat canvas: there it is a square that fits. */
export const fittedScale = ({ width, height }) => Math.min(width, height) / Math.max(1, height);

/** More lights than these, and shadows of more than these, are left out. */
export const MOST_LIGHTS = 16;
export const MOST_SHADOWS = 3;

/** Reads settings of the reader: a number within limits, a colour without its opacity. */
const readerOf = (settings) => ({
	number(name, rest, least = -Infinity, most = Infinity) {
		const value = settings.get(name, rest);
		return Math.min(most, Math.max(least, Number.isFinite(value) ? value : rest));
	},
	color(name, rest) {
		const value = settings.get(name, rest);
		return typeof value === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value.slice(0, 7) : rest;
	},
	choice(name, first, ...others) {
		const value = settings.get(name, first);
		return others.includes(value) ? value : first;
	},
	flag: (name, rest) => (typeof settings.get(name, rest) === "boolean" ? settings.get(name, rest) : rest),
});

export const REST_CAMERA = Object.freeze({ orbit: 0, elevation: 0, roll: 0, distance: DISTANCE, fov: FOV, target: { x: 0, y: 0, z: 0 }, look: null, tone: null });

/** The camera that a layer `camera3d` is, with `look` for its place. It looks at that place, and its turn rolls it. `unit`: a pixel in units. */
export function cameraOf(layer, look, unit) {
	const { number, choice } = readerOf(look.settings?.size ? look.settings : layer.settings);
	const share = (name) => number(name, 0, 0, 100) / 100;
	const added = { blur: share("cameraBlur"), glow: share("cameraGlow"), corners: share("cameraCorners") };
	const tone = { kind: choice("cameraTone", "none", "natural", "film"), exposure: number("cameraExposure", 0, -5, 5) };
	const camera = {
		orbit: radians(number("cameraOrbit", 0)),
		elevation: radians(number("cameraElevation", 0, -89, 89)),
		roll: radians(number("cameraRoll", 0) + look.turn),
		distance: number("cameraDistance", DISTANCE, 0.1),
		fov: number("cameraFov", FOV, 5, 150),
		target: { x: look.x, y: look.y, z: look.z },
		look: added.blur + added.glow + added.corners > 0 ? added : null,
		tone: tone.kind !== "none" || tone.exposure !== 0 ? tone : null,
	};
	const [turn, up, roll, near] = ["turn", "up", "roll", "near"].map((name) => number(`held.${name}`, 0));
	return turn || up || roll || near ? inHands(camera, { turn, up, roll, near }, unit) : camera;
}

/**
 * A camera as hands hold it: it stays where it is and is turned about its own axes, so the place it looks at moves and
 * the picture goes the other way. Nearer is along the way it looks.
 */
export function inHands(camera, { turn, up, roll, near }, unit) {
	const far = (camera.distance * Math.exp(-near)) / unit;
	const { target } = camera;
	const mix = (a, b, cos, sin) => a.map((each, i) => each * cos + b[i] * sin);
	const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
	const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const level = (orbit) => [Math.cos(orbit), 0, -Math.sin(orbit)];
	// Its own axes: from what it looks at to it, to its right and up, with its roll.
	const back = towardCamera(camera);
	const flat = level(camera.orbit);
	const upright = cross(back, flat);
	const right = mix(flat, upright, Math.cos(camera.roll), Math.sin(camera.roll));
	const above = mix(upright, flat, Math.cos(camera.roll), -Math.sin(camera.roll));
	const eye = { x: target.x + back[0] * far, y: target.y - back[1] * far, z: target.z + back[2] * far };
	// To its right about what is up for it, then up about its new right, then clockwise about the way it looks.
	const [a, b, c] = [turn, up, roll].map(radians);
	const back1 = mix(back, right, Math.cos(a), -Math.sin(a));
	const right1 = mix(right, back, Math.cos(a), Math.sin(a));
	const back2 = mix(back1, above, Math.cos(b), -Math.sin(b));
	const above2 = mix(above, back1, Math.cos(b), Math.sin(b));
	const right3 = mix(right1, above2, Math.cos(c), -Math.sin(c));
	// The way back as the angles a camera is kept in. Over the top it looks down the other side; straight up or down is not one of them.
	const most = radians(89.9);
	const elevation = Math.max(-most, Math.min(most, Math.asin(Math.max(-1, Math.min(1, back2[1])))));
	const orbit = Math.atan2(back2[0], back2[2]);
	const held = { ...camera, orbit, elevation, distance: far * unit };
	const way = towardCamera(held);
	const flat3 = level(orbit);
	return { ...held, roll: Math.atan2(dot(right3, cross(way, flat3)), dot(right3, flat3)), target: { x: eye.x - way[0] * far, y: eye.y + way[1] * far, z: eye.z - way[2] * far } };
}

/** From what the camera looks at to the camera, one unit long: x right, y up, z towards the viewer. */
export const towardCamera = ({ orbit, elevation }) => [Math.sin(orbit) * Math.cos(elevation), Math.sin(elevation), Math.cos(orbit) * Math.cos(elevation)];

/** How far in front of the camera a place is, in units along the way it looks; below 0 behind it. */
export function depthOf(camera, { x, y, z }, unit) {
	const way = towardCamera(camera);
	const { target } = camera;
	return camera.distance - ((x - target.x) * way[0] - (y - target.y) * way[1] + (z - target.z) * way[2]) * unit;
}

/** How much larger something so far away is seen than on the flat canvas; 0 behind the camera. */
export const nearness = ({ fov }, depth) => (depth > 0 ? CANVAS_UNITS / (2 * depth * Math.tan(radians(fov) / 2)) : 0);

/** The light that a layer `light3d` is. Its opacity dims it. */
export function lightOf({ settings, look }) {
	const { number, color, choice, flag } = readerOf(settings);
	const intensity = number("lightIntensity", 2, 0);
	const kind = choice("lightKind", "directional", "point", "spot", "ambient", "surroundings");
	const light = { kind, color: color("lightColor", "#ffffff"), strength: intensity * look.opacity };
	if (kind === "ambient") return light;
	if (kind === "surroundings") {
		// A photo that is not chosen, or cannot be read, leaves the open sky.
		const name = choice("lightRoom", "sky", "studio", "photo") === "photo" ? settings.get("mediaId", "") : "";
		const photo = typeof name === "string" && name ? { name, turn: number("lightTurn", 0, -3600, 3600), isShown: flag("lightShown", false), picture: null } : null;
		return { ...light, ground: color("lightGround", "#8a7a68"), room: choice("lightRoom", "sky", "studio"), photo };
	}
	const isShown = flag("lightShadow", false) && light.strength > 0;
	return {
		...light,
		from: { x: look.x, y: look.y, z: look.z },
		target: { x: number("lightTargetX", 0), y: number("lightTargetY", 0), z: number("lightTargetZ", 0) },
		angle: number("lightAngle", 45, 1, 160),
		edge: number("lightEdge", 0.3, 0, 1),
		// A light that goes out takes its shadow along, also where only the shadow shows.
		shadow: isShown ? { opacity: number("shadowOpacity", 0.5, 0, 1) * look.opacity * Math.min(1, intensity), softness: number("shadowSoftness", 10, 0, 200) } : null,
	};
}

/** How large a puddle of the ground is when nothing says it, in pixels of the canvas. */
const PUDDLE = 600;

/** The ground that a layer `ground3d` is. */
export function groundOf({ settings, look }) {
	const { number, color, choice } = readerOf(settings);
	const amount = number("groundWet", 0, 0, 1);
	const mask = settings.get("mediaId", "");
	return {
		at: { x: look.x, y: look.y, z: look.z },
		opacity: look.opacity,
		show: choice("groundShow", "shadow", "color"),
		color: color("groundColor", "#e6e8ec"),
		shadowColor: color("groundShadowColor", "#000000"),
		size: number("groundSize", 8000, 10),
		// One that shows only shadows is never wet. `mask`: a picture of where it is.
		wet: amount > 0 && settings.get("groundShow", "") === "color" ? { amount, puddles: number("groundPuddles", 0, 0, 1), puddleSize: number("groundPuddleSize", PUDDLE, 10), mask: typeof mask === "string" && mask ? mask : null } : null,
	};
}

/** What shines when nothing else does. */
const REST_LIGHT = { kind: "directional", color: "#ffffff", strength: 2, from: { x: 3, y: -4, z: 5 }, target: { x: 0, y: 0, z: 0 }, angle: 45, edge: 0.3, shadow: null };
const REST_EVEN = { color: "#ffffff", strength: 0.5 };

/**
 * Hands the pictures over that a space names: `pictureOf(name)` answers one with its `colors`, or null when there is none,
 * and then the sky shines and the ground is wet all over.
 */
export function withPictures({ lights: { around }, ground }, pictureOf) {
	if (around?.photo) {
		const { photo } = around;
		photo.picture = pictureOf(photo.name);
		if (photo.picture) [around.color, around.ground] = [photo.picture.colors.above, photo.picture.colors.below];
		else around.photo = null;
	}
	if (ground?.wet?.mask) ground.wet.picture = pictureOf(ground.wet.mask);
}

/** All that lights a space, from its lights with the highest first. */
export function lightsOf(all, ground) {
	const even = all.filter(({ kind }) => kind === "ambient");
	const around = all.find(({ kind }) => kind === "surroundings") ?? null;
	const lights = all.filter(({ kind }) => kind !== "ambient" && kind !== "surroundings").slice(0, MOST_LIGHTS);
	let shadows = 0;
	return {
		lights: lights.length ? lights.map((light) => (light.shadow && ++shadows > MOST_SHADOWS ? { ...light, shadow: null } : light)) : [{ ...REST_LIGHT, shadow: ground ? { opacity: 0.5, softness: 10 } : null }],
		even: even.length || around ? even : [REST_EVEN],
		around,
	};
}

/** The way to a light from what it shines at, one unit long: x right, y up, z towards the viewer. */
export function towardLight(from, target) {
	const way = [from.x - target.x, target.y - from.y, from.z - target.z];
	const length = Math.hypot(...way);
	return length > 1e-9 ? way.map((each) => each / length) : towardLight(REST_LIGHT.from, REST_LIGHT.target);
}

/** How strong a lamp still is at a place, next to how strong it is a canvas height away. */
export function reaches({ kind, from, target, angle, edge }, at, height) {
	if (kind === "directional") return 1;
	const far = Math.hypot(at.x - from.x, at.y - from.y, at.z - from.z) / Math.max(1, height);
	const near = 1 / Math.max(far * far, 0.01 / (CANVAS_UNITS * CANVAS_UNITS));
	if (kind === "point") return near;
	const [shines, way] = [towardLight(from, target), towardLight(from, at)];
	const facing = shines[0] * way[0] + shines[1] * way[1] + shines[2] * way[2];
	const [outside, inside] = [Math.cos(radians(angle) / 2), Math.cos((radians(angle) / 2) * (1 - edge))];
	const share = outside === inside ? Number(facing >= inside) : Math.min(1, Math.max(0, (facing - outside) / (inside - outside)));
	return near * share * share * (3 - 2 * share);
}

const partOf = (color, i) => Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255;

/**
 * The one light that flat faces and cartoons are shaded by, for a model at `at`: the highest directional light, else
 * the highest lamp as strong as it is there. `strength` and `even` are 1 for lights as strong as the usual ones.
 */
export function shadingLight({ lights, even, around }, at, height) {
	// They mirror nothing: of the light from all around they take the colours above and below, half each. A photo at
	// strength 1 lights as an even light of π does.
	const all = around ? [...even, ...[around.color, around.ground].map((color) => ({ color, strength: (around.strength * (around.photo ? Math.PI : 1)) / 2 }))] : even;
	const light = lights.find(({ kind }) => kind === "directional") ?? lights[0];
	return {
		from: towardLight(light.from, light.kind === "directional" ? light.target : at),
		color: light.color,
		strength: (light.strength * reaches(light, at, height)) / REST_LIGHT.strength,
		even: [0, 1, 2].map((i) => all.reduce((sum, { color, strength }) => sum + partOf(color, i) * (strength / REST_EVEN.strength), 0)),
	};
}

const BLENDS = ["plus-lighter", "screen", "multiply"];
/** How a layer goes over what is behind it: the modes a graphics card can do by itself, and `normal` for the rest. */
export const blendOf = (name) => (BLENDS.includes(name) ? name : "normal");

/** Whether a layer draws nothing itself: the camera, a light or the ground. */
export const isTool = (layer) => layer.source === "graphic" && (layer.name === "camera3d" || layer.name === "light3d" || layer.name === "ground3d");

/** How a layer stands with this look of it, as a copy: the reader writes into its own again. */
export const placeOf = ({ x, y, z, turn, turnX, turnY, scaleX, scaleY, opacity }, facesCamera) => ({ x, y, z, turn, turnX, turnY, scaleX, scaleY, opacity, facesCamera });

/**
 * What stands in a space: `things` from the lowest up, each with its places, one for each moment of a motion blur and
 * else just one; and its camera for each of these moments, its lights and its ground. `isSolid(layer)` tells what is
 * drawn in 3D itself.
 *
 * Of two flat clips at a cut the transition plays where the one after it stands: that thing has `cut`. Anything else
 * goes by fading.
 */
export function sceneOf(frame, isSolid) {
	const things = [];
	const lights = [];
	let [camera, ground] = [null, null];
	const thing = (layer, { fade = 1, cut = null } = {}) => {
		const switched = (name) => {
			const value = layer.settings.get(name);
			return typeof value === "boolean" ? value : undefined;
		};
		const solid = isSolid(layer);
		const facesCamera = !solid && switched("transform.faceCamera") === true;
		const places = (layer.motion.length ? layer.motion : [layer.look]).map((look) => placeOf(look, facesCamera));
		for (const place of places) {
			place.opacity *= fade;
			// The picture of a cut has the size and the opacity of both clips in it.
			if (cut) Object.assign(place, { scaleX: 1, scaleY: 1, opacity: 1 });
		}
		things.push({ layer, cut, isSolid: solid, blend: blendOf(layer.blend), casts: switched("transform.castShadow") ?? solid, receives: switched("transform.receiveShadow") ?? true, places, drawnAt: cut ? { scaleX: 1, scaleY: 1 } : { scaleX: layer.look.scaleX, scaleY: layer.look.scaleY } });
	};
	for (const item of frame.items) {
		if (item.kind === "transition") {
			const isMixed = !isSolid(item.from) && !isSolid(item.to);
			if (!isMixed) thing(item.from, { fade: 1 - item.share });
			thing(item.to, { cut: isMixed ? item : null });
			continue;
		}
		if (item.kind !== "layer") continue;
		const { layer } = item;
		if (!isTool(layer)) thing(layer);
		else if (layer.name === "camera3d") camera = layer;
		else if (layer.name === "light3d") lights.unshift(lightOf(layer));
		else ground = groundOf(layer);
	}
	const cameras = camera ? (camera.motion.length ? camera.motion : [camera.look]).map((look) => cameraOf(camera, look, unitsPerPixel(frame.height))) : [REST_CAMERA];
	return { things, cameras, ground, lights: lightsOf(lights, ground), moments: Math.max(cameras.length, ...things.map(({ places }) => places.length)) };
}

/** The one of `all` for a moment out of `moments`, when it has fewer or just one. */
export const atMoment = (all, moment, moments) => all[Math.min(all.length - 1, Math.floor(((moment + 0.5) * all.length) / moments))];
