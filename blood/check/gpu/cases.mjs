// The frames the checks draw, each once by the new drawer and once by the editor before this one. A case is a
// frame as the drawer takes it (see web/gpu/README.md), except that a source is the name of a made-up picture.
//
// `settings` here are whole: every setting of the kind, as `picture` hands them out.

import { HEIGHT, WIDTH } from "./pictures.mjs";

export const CANVAS = { width: WIDTH, height: HEIGHT };

/** The size a picture has on the canvas before its place scales it. */
const FULL = [WIDTH, HEIGHT];
const CARD = [WIDTH, (WIDTH * 120) / 200];

const look = (more = {}) => ({ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [], ...more });
const layer = (name, more = {}, rest = {}) => ({
	source: name,
	size: name === "card" ? CARD : FULL,
	blend: "normal",
	looks: [look(more)],
	...rest,
});

export const BLENDS = [
	"normal",
	"multiply",
	"screen",
	"overlay",
	"darken",
	"lighten",
	"color-dodge",
	"color-burn",
	"hard-light",
	"soft-light",
	"difference",
	"exclusion",
	"hue",
	"saturation",
	"color",
	"luminosity",
	"plus-lighter",
];

const DEFAULTS = {
	blur: { intensity: 15 },
	"color-adjust": { brightness: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0 },
	curves: { master: "0/0 1/1", red: "0/0 1/1", green: "0/0 1/1", blue: "0/0 1/1" },
	lut: { mediaId: "", strength: 100 },
	sharpen: { intensity: 50, radius: 1 },
	grain: { intensity: 30, size: 1.5, colored: false },
	glow: { intensity: 50, radius: 15, threshold: 60 },
	zoom: { amount: 120, ease: 0.2, centerX: 50, centerY: 50 },
	vignette: { intensity: 60, size: 50 },
	"black-white": { intensity: 100, contrast: 10 },
	"old-film": { intensity: 80, wear: 50 },
	"rgb-split": { distance: 10, angle: 0 },
	pixelate: { size: 24 },
	mirror: { side: "left", position: 50 },
	"green-screen": { color: "#00b140", similarity: 45, softness: 60, spill: 100, showMask: false },
	outline: { width: 12, color: "#ffffff", softness: 0 },
};

/** An effect with all its settings. Half a second after its clip began, where the cases are drawn. */
export const effect = (kind, settings = {}) => ({ kind, settings: { ...DEFAULTS[kind], ...settings }, seconds: 0.5 });

const MASK = {
	centerX: 0,
	centerY: 0,
	width: 0.6,
	height: 0.6,
	rotation: 0,
	scale: 1,
	strokeAlign: "center",
	feather: 0,
	strokeWidth: 0,
	strokeColor: "#ffffff",
	inverted: false,
};
const SPLIT = { centerX: 0, centerY: 0, rotation: 0, feather: 0, strokeWidth: 0, strokeColor: "#ffffff", inverted: false };

export const mask = (kind, settings = {}, mode = "add") => ({
	kind,
	mode,
	settings: { ...(kind === "split" ? SPLIT : MASK), ...settings },
});

const cases = [];
const add = (name, group, items, more = {}) => cases.push({ name, group, frame: { ...CANVAS, background: [0, 0, 0, 1], items }, ...more });
const one = (name, group, ...layers) => add(name, group, layers.map((l) => ({ layer: l })));

// Places, sizes, turns and opacity.
one("place-plain", "place", layer("scene"));
one("place-turned", "place", layer("under"), layer("card", { x: 40, y: -100, turn: 30, opacity: 0.8 }));
one("place-stretched", "place", layer("under"), layer("card", { x: -60, y: 200, turn: -75, scaleX: 0.9, scaleY: 0.5 }));
one("place-mirrored", "place", layer("under"), layer("card", { x: 33.3, y: 77.7, scaleX: -0.55, scaleY: 0.55 }));
one("place-small", "place", layer("under"), layer("card", { x: -100, y: -300, scaleX: 0.137, scaleY: 0.137, turn: 10 }));
one("place-soft", "place", layer("under"), layer("over-soft"));
one("place-shapes", "place", layer("under"), layer("shapes", { opacity: 0.7 }));

// Blend modes, each at three opacities over the same two pictures. The upper one is see-through in steps.
for (const blend of BLENDS) {
	[1, 0.6, 0.3].forEach((opacity, i) => {
		one(`blend-${blend}-${i + 1}`, "blend", layer("under"), layer("over-soft", { opacity }, { blend }));
	});
}
one("blend-multiply-solid", "blend", layer("under"), layer("over", {}, { blend: "multiply" }));
one("blend-overlay-solid", "blend", layer("under"), layer("over", {}, { blend: "overlay" }));
one("blend-soft-light-solid", "blend", layer("under"), layer("over", {}, { blend: "soft-light" }));
one("blend-hue-solid", "blend", layer("scene"), layer("over", {}, { blend: "hue" }));

// Effects on a clip, three strengths each.
const fx = (name, picture, list, more = {}) => one(name, "effect", layer(picture, { effects: list, ...more }));
[5, 15, 60].forEach((intensity, i) => fx(`blur-${i + 1}`, "step", [effect("blur", { intensity })]));
fx("blur-scene", "scene", [effect("blur", { intensity: 15 })]);
fx("blur-shapes", "shapes", [effect("blur", { intensity: 15 })]);
one("blur-card", "effect", layer("under"), layer("card", { scaleX: 0.5, scaleY: 0.5, effects: [effect("blur", { intensity: 15 })] }));
one("blur-card-turned", "effect", layer("under"), layer("card", { scaleX: 0.25, scaleY: 0.25, turn: 20, effects: [effect("blur", { intensity: 15 })] }));

for (const key of ["brightness", "contrast", "saturation", "temperature", "tint"]) {
	[-50, 50, 100].forEach((value, i) => fx(`color-${key}-${i + 1}`, "chart", [effect("color-adjust", { [key]: value })]));
	fx(`color-${key}-ramp`, "ramp", [effect("color-adjust", { [key]: 50 })]);
}
fx("color-brightness-down-ramp", "ramp", [effect("color-adjust", { brightness: -100 })]);
fx("color-contrast-down-ramp", "ramp", [effect("color-adjust", { contrast: -50 })]);
fx("color-contrast-full-ramp", "ramp", [effect("color-adjust", { contrast: 100 })]);
fx("color-saturation-none", "chart", [effect("color-adjust", { saturation: -100 })]);
fx("color-all", "chart", [effect("color-adjust", { brightness: 20, contrast: 30, saturation: 40, temperature: -30, tint: 25 })]);

fx("curves-1", "ramp", [effect("curves", { master: "0/0 0.25/0.15 0.75/0.84 1/1" })]);
fx("curves-2", "ramp", [effect("curves", { red: "0/0.2 0.5/0.7 1/0.9", blue: "0.2/0 0.8/1" })]);
fx("curves-3", "chart", [effect("curves", { master: "0/0 0.3/0.5 0.6/0.55 1/1", green: "0/1 1/0" })]);

[100, 60, 30].forEach((strength, i) => fx(`lut-${i + 1}`, "chart", [effect("lut", { mediaId: "turn", strength })]));
fx("lut-scene", "scene", [effect("lut", { mediaId: "turn", strength: 100 })]);

[
	[50, 1],
	[100, 2],
	[30, 5],
].forEach(([intensity, radius], i) => {
	fx(`sharpen-${i + 1}`, "scene", [effect("sharpen", { intensity, radius })]);
	fx(`sharpen-step-${i + 1}`, "step", [effect("sharpen", { intensity, radius })]);
});

[
	[30, 1.5, false],
	[60, 4, false],
	[100, 1.5, true],
].forEach(([intensity, size, colored], i) => fx(`grain-${i + 1}`, "chart", [effect("grain", { intensity, size, colored })]));

[
	[50, 15, 60],
	[100, 40, 30],
	[30, 5, 0],
].forEach(([intensity, radius, threshold], i) => {
	fx(`glow-${i + 1}`, "scene", [effect("glow", { intensity, radius, threshold })]);
	fx(`glow-ramp-${i + 1}`, "ramp", [effect("glow", { intensity, radius, threshold })]);
});
fx("glow-step", "step", [effect("glow", { intensity: 100, radius: 15, threshold: 50 })]);

[
	[120, 50, 50],
	[200, 30, 70],
	[400, 50, 50],
].forEach(([amount, centerX, centerY], i) => fx(`zoom-${i + 1}`, "scene", [effect("zoom", { amount, centerX, centerY })]));
fx("zoom-easing", "scene", [effect("zoom", { amount: 200, ease: 2 })]);

[
	[60, 50],
	[100, 20],
	[30, 80],
].forEach(([intensity, size], i) => {
	fx(`vignette-${i + 1}`, "under", [effect("vignette", { intensity, size })]);
	fx(`vignette-chart-${i + 1}`, "chart", [effect("vignette", { intensity, size })]);
});

[
	[100, 10],
	[50, 0],
	[100, -50],
].forEach(([intensity, contrast], i) => fx(`black-white-${i + 1}`, "chart", [effect("black-white", { intensity, contrast })]));
fx("black-white-ramp", "ramp", [effect("black-white", { intensity: 100, contrast: 60 })]);

[
	[100, 0],
	[50, 0],
	[80, 50],
].forEach(([intensity, wear], i) => fx(`old-film-${i + 1}`, "chart", [effect("old-film", { intensity, wear })], { noisy: wear > 0 }));
fx("old-film-ramp", "ramp", [effect("old-film", { intensity: 100, wear: 0 })]);
fx("old-film-worn", "scene", [effect("old-film", { intensity: 0, wear: 100 })], { noisy: true });

[
	[10, 0],
	[40, 90],
	[120, 30],
].forEach(([distance, angle], i) => fx(`rgb-split-${i + 1}`, "scene", [effect("rgb-split", { distance, angle })]));
fx("rgb-split-shapes", "shapes", [effect("rgb-split", { distance: 40, angle: 0 })]);

[24, 8, 100].forEach((size, i) => fx(`pixelate-${i + 1}`, "scene", [effect("pixelate", { size })]));
fx("pixelate-shapes", "shapes", [effect("pixelate", { size: 24 })]);

[
	["left", 50],
	["right", 30],
	["top", 50],
	["bottom", 70],
	["quarter", 50],
	["quarter", 30],
].forEach(([side, position], i) => fx(`mirror-${i + 1}`, "scene", [effect("mirror", { side, position })]));

[
	{},
	{ similarity: 20, softness: 20, spill: 0 },
	{ similarity: 80, softness: 100, spill: 50 },
].forEach((settings, i) => {
	one(`green-screen-${i + 1}`, "effect", layer("under"), layer("screen", { effects: [effect("green-screen", settings)] }));
	fx(`green-screen-mask-${i + 1}`, "screen", [effect("green-screen", { ...settings, showMask: true })]);
});
fx("green-screen-chart", "chart", [effect("green-screen", {})]);
fx("green-screen-chart-plain", "chart", [effect("green-screen", { spill: 0 })]);
fx("green-screen-chart-mask", "chart", [effect("green-screen", { showMask: true })]);
fx("green-screen-blue", "chart", [effect("green-screen", { color: "#2040ff", showMask: true })]);

[
	[12, "#ffffff", 0],
	[30, "#ff2000", 50],
	[60, "#00ff00", 100],
].forEach(([width, color, softness], i) =>
	one(`outline-${i + 1}`, "effect", layer("under"), layer("shapes", { effects: [effect("outline", { width, color, softness })] })),
);
one("outline-card", "effect", layer("under"), layer("card", { scaleX: 0.5, scaleY: 0.5, effects: [effect("outline", { width: 30, color: "#ff00ff" })] }));

// A layer that doesn't fill the canvas: a wide one in a tall canvas, a small turned one, one that is larger. What an
// effect measures by the picture it measures by the canvas, and what it spreads goes on past the layer's edge.
const onFrame = (name, list, more = {}, rest = {}, picture = "card") => one(`frame-${name}`, "effect", layer("under"), layer(picture, { effects: list, ...more }, rest));
const SMALL = { x: 60, y: -130, scaleX: 0.5, scaleY: 0.5, turn: 20 };
for (const [name, list] of [
	["vignette", [effect("vignette", { intensity: 70 })]],
	["blur", [effect("blur", { intensity: 40 })]],
	["glow", [effect("glow", { intensity: 100, radius: 40, threshold: 30 })]],
	["zoom", [effect("zoom", { amount: 160, centerX: 30, centerY: 60 })]],
	["mirror", [effect("mirror", { side: "left", position: 40 })]],
	["pixelate", [effect("pixelate", { size: 100 })]],
	["rgb-split", [effect("rgb-split", { distance: 100, angle: 30 })]],
	["old-film", [effect("old-film", { intensity: 100, wear: 0 })]],
]) {
	onFrame(`${name}-wide`, list);
	onFrame(`${name}-small`, list, SMALL);
}
onFrame("vignette-large", [effect("vignette", { intensity: 100 })], { x: 80, scaleX: 1.6, scaleY: 1.6 }, {}, "scene");
onFrame("vignette-flipped", [effect("vignette", { intensity: 100 })], { x: 80, scaleX: -1, scaleY: 1 });
onFrame("vignette-screen", [effect("vignette", { intensity: 100, size: 80 })], { ...SMALL, opacity: 0.7 }, { blend: "screen" });
onFrame("grey-vignette", [effect("black-white", {}), effect("vignette", { intensity: 100 })], SMALL);
onFrame("sharpen-small", [effect("sharpen", { intensity: 100, radius: 10 })], { scaleX: 0.5, scaleY: 0.5 });
onFrame("blur-text", [effect("blur", { intensity: 20 })], { scaleX: 0.5, scaleY: 0.5 }, { kind: "text" });
onFrame("split-text", [effect("rgb-split", { distance: 60 })], { scaleX: 0.5, scaleY: 0.5 }, { kind: "text" });
onFrame("blur-mask", [effect("blur", { intensity: 40 })], { ...SMALL, scaleX: -0.8, scaleY: 0.8, masks: [mask("heart", { centerX: 0.1, rotation: 20, feather: 10 })] });
onFrame("blur-mask-inverted", [effect("blur", { intensity: 40 })], { ...SMALL, scaleX: 0.8, scaleY: 0.8, masks: [mask("ellipse", { inverted: true, feather: 10 })] });
onFrame("vignette-mask-split", [effect("vignette", { intensity: 100 })], { x: 30, masks: [mask("split", { rotation: 30, feather: 20 })] });
onFrame("blur-mask-line", [effect("blur", { intensity: 40 })], { ...SMALL, masks: [mask("rectangle", { width: 1, height: 1, strokeWidth: 30, strokeColor: "#ff4000", strokeAlign: "outside" })] });
// A little less high than the canvas, as a video whose own shape is not quite that of the frame: still the canvas, or not
// any more, and the same at half the size. The picture has no fine lines: to shrink it by so little softens those.
onFrame("near-vignette", [effect("vignette", { intensity: 100 })], {}, { size: [WIDTH, HEIGHT - 0.4] }, "under");
onFrame("near-blur", [effect("blur", { intensity: 60 })], {}, { size: [WIDTH, HEIGHT - 0.4] }, "under");
onFrame("nearly-blur", [effect("blur", { intensity: 60 })], {}, { size: [WIDTH, HEIGHT - 0.8] }, "under");
const drift = [-60, 0, 60].map((x) => look({ x, scaleX: 0.5, scaleY: 0.5, effects: [effect("vignette", { intensity: 100 })] }));
add("own-frame-motion", "own", [{ layer: layer("under") }, { layer: { ...layer("card"), looks: [drift[1], ...drift] } }], { own: true });

// Two effects in a row, and an effect over all that is under it.
fx("chain", "scene", [effect("color-adjust", { saturation: -60 }), effect("blur", { intensity: 8 }), effect("vignette", {})]);
add("adjust-blur", "adjust", [
	{ layer: layer("under") },
	{ layer: layer("card", { scaleX: 0.5, scaleY: 0.5 }) },
	{ adjust: effect("blur", { intensity: 15 }) },
]);
add("adjust-color", "adjust", [
	{ layer: layer("card", { scaleX: 0.8, scaleY: 0.8, y: -200 }) },
	{ adjust: effect("color-adjust", { brightness: 50, saturation: -100 }) },
	{ layer: layer("card", { scaleX: 0.8, scaleY: 0.8, y: 200 }) },
]);
add("adjust-blur-small", "adjust", [{ layer: layer("card", { scaleX: 0.5, scaleY: 0.5 }) }, { adjust: effect("blur", { intensity: 15 }) }]);

// Masks: each shape hard, soft and softer; then the ways they turn, line and combine.
const masked = (name, picture, masks, more = {}) => one(name, "mask", layer("under"), layer(picture, { masks, ...more }));
for (const kind of ["rectangle", "ellipse", "heart", "diamond", "star", "split", "cinematic-bars"]) {
	[0, 20, 100].forEach((feather, i) => masked(`mask-${kind}-${i + 1}`, "scene", [mask(kind, { feather, rotation: i === 1 ? 25 : 0 })]));
}
masked("mask-rectangle-inverted", "scene", [mask("rectangle", { inverted: true, feather: 10, centerX: 0.2, centerY: -0.1 })]);
masked("mask-ellipse-wide", "scene", [mask("ellipse", { width: 0.9, height: 0.3, rotation: 40 })]);
masked("mask-ellipse-scaled", "scene", [mask("ellipse", { scale: 1.5 })]);
masked("mask-star-scaled", "scene", [mask("star", { scale: 0.6, rotation: 15 })]);
masked("mask-split-turned", "scene", [mask("split", { rotation: 60, centerX: 0.1, centerY: 0.2, feather: 30 })]);
masked("mask-split-inverted", "scene", [mask("split", { rotation: 90, inverted: true })]);
masked("mask-bars-narrow", "scene", [mask("cinematic-bars", { height: 0.3, centerY: 0.2, rotation: 10 })]);
["inside", "center", "outside"].forEach((strokeAlign, i) => {
	masked(`mask-line-${i + 1}`, "scene", [mask("rectangle", { strokeWidth: 20, strokeColor: "#ff4000", strokeAlign, rotation: 10 })]);
	masked(`mask-line-ellipse-${i + 1}`, "scene", [mask("ellipse", { strokeWidth: 40, strokeColor: "#00c0ff", strokeAlign, feather: i * 20 })]);
});
masked("mask-line-split", "scene", [mask("split", { strokeWidth: 20, strokeColor: "#ffff00", rotation: 30 })]);
masked("mask-line-heart", "scene", [mask("heart", { strokeWidth: 20, strokeColor: "#ffff00" })]);
masked("mask-line-star", "scene", [mask("star", { strokeWidth: 20, strokeColor: "#ffff00" })]);
masked("mask-two-add", "scene", [mask("ellipse", { centerX: -0.15, feather: 30 }), mask("rectangle", { centerX: 0.2, centerY: 0.2, feather: 30 }, "add")]);
masked("mask-two-subtract", "scene", [mask("ellipse", { width: 0.9, height: 0.6, feather: 30 }), mask("ellipse", { width: 0.4, height: 0.3, feather: 30 }, "subtract")]);
masked("mask-two-intersect", "scene", [mask("ellipse", { centerX: -0.15, feather: 30 }), mask("rectangle", { centerX: 0.1, feather: 30 }, "intersect")]);
masked("mask-first-subtract", "scene", [mask("ellipse", { feather: 10 }, "subtract")]);
masked("mask-card", "card", [mask("ellipse", { feather: 20 })], { x: 50, y: -150, turn: 30, scaleX: 0.7, scaleY: 0.7 });
masked("mask-card-mirrored", "card", [mask("heart", { centerX: 0.2, rotation: 20 })], { scaleX: -0.8, scaleY: 0.8, y: 100 });
masked("mask-after-blur", "scene", [mask("ellipse", {})], { effects: [effect("blur", { intensity: 30 })] });
masked("mask-text", "scene", [
	{ kind: "text", mode: "add", settings: { centerX: 0, centerY: 0, fontSize: 15, rotation: 0, scale: 1, feather: 0, strokeWidth: 0, strokeColor: "#ffffff", inverted: false, content: "AB", fontFamily: "Arial" } },
]);

// A free shape. The editor before this one gets it in the step after the import, see references.mjs.
const FREE = [
	{ x: -0.3, y: -0.2 },
	{ x: 0.3, y: -0.3 },
	{ x: 0.1, y: 0.3 },
	{ x: -0.25, y: 0.2 },
];
masked("mask-freeform", "scene", [
	{ kind: "freeform", mode: "add", settings: { centerX: 0, centerY: 0, rotation: 0, scale: 1, feather: 0, strokeWidth: 0, strokeColor: "#ffffff", inverted: false, path: FREE, closed: true } },
]);

// Transitions between two pictures, each at three moments. `at` are frames after the cut, of 30 in all.
const MOMENTS = [7, 15, 23];
const mixes = [
	["wipe", "wipe-left", { direction: "left", feather: 20 }, [-1, 0, 0.2]],
	["wipe", "wipe-up-hard", { direction: "up", feather: 0 }, [0, -1, 0]],
	["wipe", "wipe-right-soft", { direction: "right", feather: 60 }, [1, 0, 0.6]],
	["wipe", "wipe-down", { direction: "down", feather: 100 }, [0, 1, 1]],
	["circle", "circle-open", { direction: "open", feather: 30 }, [1, 0.3]],
	["circle", "circle-close", { direction: "close", feather: 0 }, [0, 0]],
	["circle", "circle-open-soft", { direction: "open", feather: 100 }, [1, 1]],
	["cross-zoom", "cross-zoom", { intensity: 40 }, [0.4]],
	["cross-zoom", "cross-zoom-full", { intensity: 100 }, [1]],
	["cross-zoom", "cross-zoom-none", { intensity: 0 }, [0]],
	["warp", "warp-left", { direction: "left", feather: 10 }, [-1, 0, 0.1]],
	["warp", "warp-down", { direction: "down", feather: 50 }, [0, 1, 0.5]],
	["pixelize", "pixelize", { size: 50 }, [0.5]],
	["pixelize", "pixelize-fine", { size: 10 }, [0.1]],
	["ripple", "ripple", { intensity: 50 }, [0.5]],
	["ripple", "ripple-full", { intensity: 100 }, [1]],
	["burn", "burn", { color: "#ff8000" }, [1, 128 / 255, 0]],
	["burn", "burn-blue", { color: "#2060ff" }, [0x20 / 255, 0x60 / 255, 1]],
	["cube", "cube", {}, []],
	["glitch", "glitch", {}, []],
	["film-burn", "film-burn", {}, []],
];
for (const [kind, name, params, numbers] of mixes) {
	MOMENTS.forEach((frames, i) => {
		add(
			`mix-${name}-${i + 1}`,
			"transition",
			[{ transition: { kind, numbers, share: frames / 29, from: layer("scene"), to: layer("scene-2") } }],
			{ mix: { kind, params, frames }, noisy: kind === "film-burn" || kind === "burn" },
		);
	});
}

// At their start the picture that goes is as it was: the cube shows no side that faces away, the rings swell from nothing.
for (const [kind, numbers] of [["cube", []], ["ripple", [0.5]]]) for (const frames of [0, 1, 3]) add(`own-${kind}-begins-${frames}`, "own", [{ transition: { kind, numbers, share: frames / 29, from: layer("scene"), to: layer("scene-2") } }], { own: true });

// What the editor before this one is not asked for: `own` cases are only compared with the worked-out answer.
const moments = [-60, -40, -20, 0, 20, 40, 60].map((x) => look({ x, y: x / 3, turn: x / 6, scaleX: 0.5, scaleY: 0.5 }));
add("own-motion", "own", [{ layer: layer("under") }, { layer: { ...layer("card"), looks: [look({ scaleX: 0.5, scaleY: 0.5 }), ...moments] } }], { own: true });
// So many that a share of a colour is less than a step of 8 bits: rounded each time, it would come out in other colours.
const many = Array.from({ length: 48 }, (_, i) => look({ x: (i - 24) * 2, scaleX: 0.5, scaleY: 0.5 }));
add("own-motion-many", "own", [{ layer: layer("under") }, { layer: { ...layer("card"), looks: [look({ scaleX: 0.5, scaleY: 0.5 }), ...many] } }], { own: true });
add("own-motion-blend", "own", [{ layer: layer("under") }, { layer: { ...layer("card"), blend: "screen", looks: [look({ scaleX: 0.5, scaleY: 0.5 }), ...moments] } }], { own: true });
const inner = { ...CANVAS, background: null, items: [{ layer: layer("card", { y: -200, turn: 15, scaleX: 0.8, scaleY: 0.8 }) }, { layer: layer("shapes", { opacity: 0.8 }, { blend: "multiply" }) }] };
add("own-compound", "own", [{ layer: layer("under") }, { layer: { source: { frame: inner }, size: FULL, blend: "normal", looks: [look({ x: 40, turn: -20, scaleX: 0.6, scaleY: 0.6, opacity: 0.9 })] } }], { own: true });
// A compound clip shown in another shape than its own: what is turned inside it keeps its own angles.
add("own-compound-wide", "own", [{ layer: layer("under") }, { layer: { source: { frame: inner }, size: [WIDTH, HEIGHT / 2], blend: "normal", looks: [look({ y: 60, turn: 10, opacity: 0.9 })] } }], { own: true });
add("own-colour", "own", [{ layer: layer("under") }, { layer: { source: { color: [1, 0.5, 0, 0.5] }, size: [300, 200], blend: "normal", looks: [look({ x: 30.5, y: -100, turn: 33 })] } }], { own: true });
add("own-crop", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [0.25, 0.25, 0.5, 0.5] }, size: [270, 480], blend: "normal", looks: [look({ turn: 10 })] } }], { own: true });
// A mark taken out: the three fills, a box partly outside, one on a part of a picture, on a small turned layer, with others.
const erase = (settings) => effect("erase", { x: 0.4, y: 0.35, width: 0.3, height: 0.12, fill: "around", ...settings });
const gone = (name, picture, list, more = {}) => add(`own-erase-${name}`, "own", [{ layer: layer("under") }, { layer: layer(picture, { effects: list, ...more }) }], { own: true });
for (const fill of ["around", "blur", "pixelate"]) {
	gone(fill, "scene", [erase({ fill })]);
	gone(`${fill}-corner`, "scene", [erase({ fill, x: 0.95, y: 0.03 })]);
	gone(`${fill}-card`, "card", [erase({ fill })], { scaleX: 0.5, scaleY: 0.5, turn: 15 });
}
// The same place in another picture of the file: as fine, coarser, on a small turned layer; and none yet.
for (const [name, plate] of [["fine", "scene-2"], ["coarse", "kept"]]) gone(`behind-${name}`, "scene", [erase({ fill: "behind", plate })]);
gone("behind-corner", "scene", [erase({ fill: "behind", plate: "scene-2", x: 0.95, y: 0.03 })]);
gone("behind-card", "card", [erase({ fill: "behind", plate: "scene-2" })], { scaleX: 0.5, scaleY: 0.5, turn: 15 });
gone("behind-coming", "scene", [erase({ fill: "behind" })]);
gone("then-grey", "scene", [erase({}), effect("black-white", {})]);
gone("outside", "scene", [erase({ x: 1.4 })]);
add("own-erase-crop", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [0.25, 0.25, 0.5, 0.5] }, size: [270, 480], blend: "normal", looks: [look({ effects: [erase({ x: 0.5, y: 0.5, width: 0.2, height: 0.2 })] })] } }], { own: true });
// The layer and the box are on whole pixels at half the size, too.
add("own-erase-behind-crop", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [134 / 540, 0.25, 272 / 540, 0.5] }, size: [272, 480], blend: "normal", looks: [look({ effects: [erase({ x: 0.5, y: 0.5, width: 0.2, height: 0.2, fill: "behind", plate: "scene" })] })] } }], { own: true });
// A cutout: by one as fine as the picture and by a coarser one, on a part, small and turned, with others before and after.
const cutout = (mask = "step") => effect("cutout", { mask });
const cut = (name, picture, list, more = {}) => add(`own-cutout-${name}`, "own", [{ layer: layer("under") }, { layer: layer(picture, { effects: list, ...more }) }], { own: true });
cut("fine", "scene", [cutout()]);
cut("coarse", "scene", [cutout("kept")]);
cut("card", "card", [cutout("kept")], { x: 40, scaleX: 0.5, scaleY: 0.5, turn: 15 });
cut("mirrored", "scene", [cutout("kept")], { scaleX: -1, opacity: 0.8 });
cut("after-erase", "scene", [erase({}), cutout()]);
cut("before-steady", "scene", [cutout("kept"), effect("steady", { x: 0.031, y: -0.017, turn: 1.7, scale: 1.13 })]);
cut("before-blur", "scene", [cutout("kept"), effect("blur", { intensity: 10 })]);
cut("before-outline", "scene", [cutout("kept"), effect("outline", { width: 14, softness: 0, color: "#ffffff" })]);
add("own-cutout-crop", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [0.25, 0.25, 0.5, 0.5] }, size: [270, 480], blend: "normal", looks: [look({ effects: [cutout("kept")] })] } }], { own: true });
// A picture moved against the shake: alone, with its edges to be seen, small and turned, after a box, before others.
const steady = (settings) => effect("steady", { x: 0.031, y: -0.017, turn: 1.7, scale: 1.13, ...settings });
const kept = (name, picture, list, more = {}) => add(`own-steady-${name}`, "own", [{ layer: layer("under") }, { layer: layer(picture, { effects: list, ...more }) }], { own: true });
kept("alone", "scene", [steady({})]);
kept("edges", "scene", [steady({ x: -0.1, y: 0.06, turn: -9, scale: 1 })]);
kept("small", "card", [steady({})], { x: 40.5, scaleX: 0.5, scaleY: 0.5, turn: 15 });
kept("mirrored", "scene", [steady({ x: 0.08, turn: 6 })], { scaleX: -1 });
kept("after-erase", "scene", [erase({}), steady({})]);
kept("before-grey", "scene", [steady({ turn: 4, scale: 1 }), effect("black-white", {})]);
kept("before-blur", "scene", [erase({}), steady({ turn: 4, scale: 1 }), effect("blur", { intensity: 10 })]);
kept("not-moved", "scene", [steady({ x: 0, y: 0, turn: 0, scale: 1 })]);
add("own-steady-crop", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [0.25, 0.25, 0.5, 0.5] }, size: [270, 480], blend: "normal", looks: [look({ effects: [steady({ turn: 8 })] })] } }], { own: true });
add("own-crop-blur", "own", [{ layer: layer("under") }, { layer: { source: { name: "over", crop: [0.25, 0.25, 0.5, 0.5] }, size: [270, 480], blend: "normal", looks: [look({ effects: [effect("blur", { intensity: 10 })] })] } }], { own: true });
cases.push({ name: "own-gradient", group: "own", own: true, frame: { ...CANVAS, background: "linear-gradient(135deg, #ff0000 0%, #00ff00 50%, #0000ff 100%)", items: [{ layer: layer("shapes") }] } });
cases.push({ name: "own-round-gradient", group: "own", own: true, frame: { ...CANVAS, background: "radial-gradient(ellipse at 25% 40%, #ff0000 0%, #00ff00 50%, #0000ff 100%)", items: [{ layer: layer("shapes") }] } });
cases.push({ name: "own-blurred-back", group: "own", own: true, frame: { ...CANVAS, background: { pictures: ["card"], intensity: 20 }, items: [{ layer: layer("card") }] } });

/**
 * The least PSNR in decibels a case may have, by its group: the drawer's picture against the worked-out answer,
 * and the picture drawn at half the size against the whole one made half as large.
 */
export const LIMITS = {
	place: [50, 45],
	blend: [55, 48],
	effect: [45, 34],
	adjust: [45, 42],
	mask: [45, 45],
	transition: [45, 34],
	own: [45, 38],
};

/** Cases with limits of their own, by the start of their name, and why. `null`: not compared. */
const OWN_LIMITS = [
	["grain", null, 25, "each pixel shows the mean of the grains under it, then is cut off at black and white: the mean of cut-off pixels is not the cut-off mean"],
	["old-film", null, null, "its dust and scratch are finer than a pixel of a small preview"],
	["zoom", 45, 30, "enlarges the layer as large as it is on the target: a preview at half the size has half the detail to enlarge"],
	["green-screen-mask-2", 45, 28, "a key this tight is all or nothing within a few steps of colour: a pixel of the half-size picture that mixes two colours falls on the other side"],
	["green-screen-chart", 45, 30, "the chart's patches end between two pixels of the half-size picture, and the key of a mixed colour is not the mix of two keys"],
	["green-screen-blue", 45, 30, "as green-screen-chart"],
	["own-cube-begins", 45, 34, "the limit of the other transitions: the edges of the box fall between two pixels of the half-size picture"],
	["own-steady-after-erase", 45, 35, "the picture is read once for the box and once more for its new place: at half the size both readings soften it"],
	["mix-pixelize", 45, 24, "reads one point for each block, as the editor before this one: on fine detail that point is another one at another size"],
	["mix-warp", 45, 30, "squeezes the picture many times over at its edge and reads one point of it"],
	["mix-cross-zoom-full", 35, 34, "the taps of the smear begin at another place in each pixel: fine noise in place of stripes"],
	["mix-burn", null, 30, "its patches come from noise"],
	["mix-film-burn", null, 34, "its light is a look, not a formula"],
];
for (const c of cases) {
	const own = OWN_LIMITS.find(([start]) => c.name.startsWith(start));
	c.least = own ? [own[1], own[2]] : LIMITS[c.group];
	if (own) c.why = own[3];
}

export const CASES = cases;

/** The pictures a case shows, by name. */
export function picturesOf(c) {
	const names = new Set();
	for (const item of c.frame.items) {
		for (const l of item.layer ? [item.layer] : item.transition ? [item.transition.from, item.transition.to] : []) if (typeof l.source === "string") names.add(l.source);
	}
	return [...names];
}
