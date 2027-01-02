// The films of the check: projects as the editor keeps them, each about one thing, over media of make-media.sh.

export const T = 120000;
const STAMP = "2026-01-01T00:00:00.000Z";
const ticks = (seconds) => Math.round(seconds * T);

const SOUND = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false };
export const clip = (type, id, start, end, more = {}) => ({ type, id, name: id, startTime: ticks(start), duration: ticks(end) - ticks(start), trimStart: 0, trimEnd: 0, hidden: false, params: {}, ...more });
/** A video from second `from` of its file. */
export const video = (id, start, end, { media = "wide.mp4", from = 0, long = 5, params = {}, ...more } = {}) =>
	clip("video", id, start, end, { mediaId: media, trimStart: ticks(from), trimEnd: Math.max(0, ticks(long - from - (end - start))), sourceDuration: ticks(long), isSourceAudioEnabled: false, params: { ...SOUND, ...params }, ...more });
export const image = (id, start, end, { media = "photo.png", ...more } = {}) => clip("image", id, start, end, { mediaId: media, ...more });
export const text = (id, start, end, content, params = {}, more = {}) => clip("text", id, start, end, { params: { content, fontFamily: "Inter", fontSize: 12, color: "#ffffff", fontWeight: "bold", ...params }, ...more });
export const graphic = (id, start, end, kind, params = {}, more = {}) => clip("graphic", id, start, end, { definitionId: kind, params, ...more });
export const sticker = (id, start, end, stickerId, more = {}) => clip("sticker", id, start, end, { stickerId, intrinsicWidth: 200, intrinsicHeight: 200, ...more });
export const adjust = (id, start, end, kind, params = {}) => clip("effect", id, start, end, { effectType: kind, params });
export const audio = (id, start, end, { media = "sweep.wav", from = 0, long = 6, params = {}, ...more } = {}) => clip("audio", id, start, end, { sourceType: "upload", mediaId: media, trimStart: ticks(from), trimEnd: Math.max(0, ticks(long - from - (end - start))), sourceDuration: ticks(long), params: { ...SOUND, ...params }, ...more });
export const effect = (type, params = {}) => ({ id: `fx-${type}`, type, params, enabled: true });
export const mask = (type, params = {}) => ({ id: `mask-${type}`, type, params });
export const keys = (...list) => ({ keys: list.map(([time, value], i) => ({ id: `k${i}-${time}`, time: ticks(time), value, segmentToNext: "linear", tangentMode: "flat" })) });
const track = (id, type, elements) => ({ id, name: id, type, elements, hidden: false, muted: false });
const KIND = { text: "text", graphic: "graphic", sticker: "graphic", effect: "effect", video: "video", image: "video", compound: "video" };

const scene = (id, { main = [], over = [], sounds = [], ...more }) => ({
	id, name: id, isMain: id === "s", bookmarks: [], createdAt: STAMP, updatedAt: STAMP,
	// Each of `over` is a track of its own; the last one lies on top.
	tracks: { overlay: over.map((one, i) => track(`${id}-o${i}`, KIND[[one].flat()[0].type], [one].flat())).reverse(), main: track(`${id}-main`, "video", main), audio: sounds.map((one, i) => track(`${id}-a${i}`, "audio", [one].flat())) },
	...more,
});

/** The text of a project. `fps` as [pictures, seconds]. */
export function project({ width = 360, height = 640, fps = [30, 1], background = { type: "color", color: "#101418" }, scenes = {}, ...rest }) {
	const all = [scene("s", rest), ...Object.entries(scenes).map(([id, one]) => scene(id, { kind: "compound", ...one }))];
	const end = Math.max(...all[0].tracks.overlay.concat(all[0].tracks.main, all[0].tracks.audio).flatMap((t) => t.elements.map((e) => e.startTime + e.duration)));
	return JSON.stringify({
		version: all.some((one) => one.multicam) ? 32 : 31, currentSceneId: "s",
		metadata: { id: "p", name: "made up", duration: end, createdAt: STAMP, updatedAt: STAMP },
		settings: { fps: { numerator: fps[0], denominator: fps[1] }, canvasSize: { width, height }, background },
		scenes: all,
	});
}

const size = (id, width, height, more = {}) => ({ id, width, height, ...more });
export const FILES = [
	...["wide.mp4", "f24.mp4", "f2397.mp4", "f25.mp4", "f2997.mp4", "f50.mp4", "f60.mp4", "small-sd.mp4", "full.mp4", "uneven.mp4", "green.mp4", "hlg.webm", "pq.webm", "lying.mp4", "mask.mp4"].map((id) => size(id, 640, 360, { silent: true })),
	size("heard.mp4", 640, 360),
	size("tall.mp4", 360, 640, { silent: true }), size("turned.mp4", 360, 640, { silent: true }),
	size("clear.webm", 320, 320, { silent: true }),
	size("photo.png", 800, 600), size("photo.jpg", 800, 600), size("soft.png", 300, 300), size("moving.gif", 160, 160, { moves: true }),
	size("sweep.wav"), size("turn.cube"),
	size("plate.png", 640, 360), size("tiny.json", 200, 200, { moves: true }), size("crane.glb", undefined, undefined, { model: true, silent: true }), size("dice.glb", undefined, undefined, { model: true, silent: true }),
];

/** Every film is `{ name, text, width, height, fps, from, to, … }`. */
const films = [];
export const add = (name, what, more = {}) => {
	const { width = 360, height = 640, fps = [30, 1] } = what;
	films.push({ name, text: project(what), width, height, fps: fps[0] / fps[1], ...more });
};
const base = (more = {}) => video("v", 0, 1, { media: "tall.mp4", ...more });

export const EFFECTS = {
	blur: [{ intensity: 15 }, { intensity: 70 }],
	"color-adjust": [{ brightness: 20, contrast: 30, saturation: 40, temperature: -30, tint: 25 }],
	curves: [{ master: "0/0 0.25/0.15 0.75/0.84 1/1", red: "0/0.2 0.5/0.7 1/0.9" }],
	lut: [{ mediaId: "turn.cube", strength: 60 }],
	sharpen: [{ intensity: 80, radius: 2 }],
	grain: [{ intensity: 60, size: 1.5, colored: true }, { intensity: 50, size: 6 }],
	glow: [{ intensity: 80, radius: 30, threshold: 40 }],
	zoom: [{ amount: 200, ease: 0.4, centerX: 30, centerY: 60 }],
	vignette: [{ intensity: 80, size: 40 }],
	"black-white": [{}],
	"old-film": [{ intensity: 80, wear: 100 }],
	"rgb-split": [{ distance: 30, angle: 30 }],
	pixelate: [{ size: 40 }],
	mirror: [{ side: "left", position: 40 }, { side: "quarter", position: 50 }],
	outline: [{ width: 20, color: "#ff2000", softness: 20 }],
	erase: [{ x: 0.5, y: 0.4, width: 0.4, height: 0.2 }],
};
export const BLENDS = ["multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity", "plus-lighter"];
export const MASKS = {
	split: { rotation: 30, feather: 20 }, "cinematic-bars": { height: 0.5, feather: 5 }, rectangle: { width: 0.7, height: 0.5, rotation: 15, strokeWidth: 8, strokeColor: "#ffcc00" }, ellipse: { width: 0.7, height: 0.5, feather: 40 },
	heart: { width: 0.7, height: 0.6 }, diamond: { width: 0.7, height: 0.6, inverted: true }, star: { width: 0.8, height: 0.6, feather: 4 }, text: { text: "MASK", content: "MASK", fontSize: 30 },
	freeform: { path: [{ x: -0.3, y: -0.3 }, { x: 0.3, y: -0.2 }, { x: 0.1, y: 0.3 }, { x: -0.2, y: 0.2 }], closed: true },
};
export const MIXED = ["wipe", "warp", "circle", "cross-zoom", "ripple", "pixelize", "burn", "glitch", "film-burn", "cube"];
const IN = ["fade", "pop", "impact", "push", "blur"];
const TEXT_IN = ["typewriter", "letters", "letters-pop", "letters-blur", "scramble", "words", "words-pop", "words-blur", "write-on"];
const MARKS = ["hit-burst", "speed-lines", "sparkles", "slash", "smoke-puff", "smoke-ring", "splash", "hand-circle", "hand-underline", "hand-box", "hand-arrow", "hand-brackets"];
const SMALL = { "transform.scaleX": 0.7, "transform.scaleY": 0.7, "transform.rotate": 12, "transform.positionX": 30, "transform.positionY": -60 };

/** The clip before the cut goes on over the one after it. */
const join = (kind, more = {}) => {
	const part = { id: `b~${kind}`, agentId: `b~${kind}`, transitionOf: "b", transitionFrom: "a", ...more };
	return { main: [video("a", 0, 0.5, { media: "tall.mp4" }), video("b", 0.5, 1.2, { media: "wide.mp4", from: 2 })], over: [video("part", 0.5, 1, { media: "tall.mp4", from: 0.5, ...part, id: "part" })] };
};

// Nothing but a picture, and each kind of file.
add("plain", { main: [base()] });
add("plain-wide", { width: 640, height: 360, main: [video("v", 0, 1)] });
for (const media of ["small-sd.mp4", "full.mp4", "turned.mp4", "uneven.mp4", "hlg.webm", "pq.webm", "photo.png", "photo.jpg"]) {
	const isStill = media.startsWith("photo");
	add(`media-${media}`, { main: [isStill ? image("v", 0, 1, { media }) : video("v", 0, 1, { media, long: /hlg|pq/.test(media) ? 1 : 3, from: media === "uneven.mp4" ? 0.6 : 0 })] });
}
add("media-clear.webm", { main: [base()], over: [video("c", 0, 1, { media: "clear.webm", long: 2 })] });
add("media-soft.png", { main: [base()], over: [image("c", 0, 1, { media: "soft.png" })] });
add("media-moving.gif", { main: [base()], over: [image("c", 0, 1, { media: "moving.gif" })] });
// What a picture has, and nobody notices before it is gone: what is almost black and almost white, and even colours.
add("colours", { main: [], over: ["#000000", "#101010", "#808080", "#f0f0f0", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#c08060"].map((fill, i) => graphic(`c${i}`, 0, 0.5, "rectangle", { fill, "transform.scaleX": 0.35, "transform.scaleY": 0.2, "transform.positionX": ((i % 3) - 1) * 115, "transform.positionY": (Math.floor(i / 3) - 1) * 180 })) });
add("ground-gradient", { background: { type: "color", color: "linear-gradient(135deg, #ff5f6d 0%, #2b5876 100%)" }, main: [], over: [text("t", 0, 0.5, "Gradient")] });
add("ground-blur", { background: { type: "blur", blurIntensity: 40 }, main: [video("v", 0, 1)] });

for (const [kind, list] of Object.entries(EFFECTS)) list.forEach((params, i) => add(`effect-${kind}${i ? `-${i + 1}` : ""}`, kind === "outline" ? { main: [base()], over: [image("c", 0, 1, { media: "soft.png", effects: [effect(kind, params)] })] } : { main: [base({ effects: [effect(kind, params)] })] }));
add("effect-green-screen", { main: [base()], over: [video("g", 0, 1, { media: "green.mp4", long: 3, effects: [effect("green-screen")] })] });
add("effect-cutout", { main: [base()], over: [video("g", 0, 1, { params: { "cutout.media": "wide.mp4", "cutout.masks": "mask.mp4 0 5" } })] });
for (const kind of ["blur", "pixelate", "grain", "old-film", "glow", "vignette", "rgb-split", "zoom"]) add(`adjust-${kind}`, { main: [base()], over: [text("t", 0, 1, "Under"), adjust("x", 0.2, 0.8, kind, EFFECTS[kind][0])] });
// Dodge and burn divide by a colour: the mean of an edge divides into another one than the mean of both sides does.
for (const blendMode of BLENDS) add(`blend-${blendMode}`, { main: [base()], over: [image("c", 0, 0.5, { params: { blendMode, opacity: 0.8 } })] }, blendMode.startsWith("color-") ? { limits: { small: 40 } } : {});
for (const [kind, params] of Object.entries(MASKS)) add(`mask-${kind}`, { main: [base()], over: [image("c", 0, 0.5, { masks: [mask(kind, params)] })] });
/** The edges of a mosaic fall between the points of a small picture. */
const MOSAIC = { limits: { small: 45 } };
// It shows one point of each block, as the editor before this one: on fine detail that is another one at another size.
const ONE_POINT = { limits: { small: 100 } };
for (const kind of MIXED) add(`join-${kind}`, join(kind), kind === "pixelize" ? ONE_POINT : {});
add("join-crossfade", join("crossfade", { animations: { opacity: keys([0, 1], [0.5, 0]) } }));
add("join-slide", join("slide-left", { animations: { "transform.positionX": keys([0, 0], [0.5, -360]) } }));
for (const kind of IN) add(`in-${kind}`, { main: [base()], over: [image("c", 0.1, 0.9, { params: { ...SMALL, "animation.in": kind, "animation.out": "fade" } })] });
for (const kind of TEXT_IN) add(`text-${kind}`, { main: [base()], over: [text("t", 0, 1, "One two three", { "animation.in": kind, "animation.inDuration": 0.7 })] });

// How a text looks.
add("text-plain", { main: [base()], over: [text("t", 0, 0.5, "Plain white\nin two lines")] });
add("text-lines", { main: [base()], over: [text("t", 0, 0.5, "Outline", { "stroke.outer.width": 0.3, "stroke.inner.width": 0.05, "stroke.inner.color": "#ff0000", "shadow.opacity": 0.8, "shadow.blur": 12, "shadow.offsetY": 10 })] });
add("text-box", { main: [base()], over: [text("t", 0, 0.5, "In a box", { "background.enabled": true, "background.color": "#ffcc00cc", "background.cornerRadius": 40, color: "#101010", ...SMALL })] });
add("text-gradient", { main: [base()], over: [text("t", 0, 0.5, "Colours", { color: "linear-gradient(90deg, #ff0000 0%, #00ffff 100%)", fontSize: 18 })] });
add("text-small", { main: [base()], over: [text("t", 0, 0.5, "A small line of many words that is read from near by", { fontSize: 3, fontWeight: "normal", "fit.width": 300 })] });
add("text-signs", { main: [base()], over: [text("t", 0, 0.5, "😀 नमस्ते سلام", { fontSize: 9 })] });
/**
 * The browser sets a line of letters on whole points: in a small picture it stands up to half a point higher or lower, which it is depends on
 * the file of the font. In one that is 180 points wide, large letters with an outline are another colour by so much at their edges.
 */
const HALF_A_POINT = { limits: { small: 60 } };
const words = ["Wait", "what", "was", "that"].map((word, i) => ({ text: word, start: i * 0.2, end: i * 0.2 + 0.18, ...(i === 2 && { highlight: true }) }));
add("captions", { main: [base()], over: [text("t", 0.1, 0.9, "Wait what was that", { "caption.activeEnabled": true, "caption.activeScale": 1.2, "caption.maxWidth": 300, "stroke.outer.width": 0.2 }, { caption: { words } })] }, HALF_A_POINT);
add("captions-come", { main: [base()], over: [text("t", 0.1, 0.9, "Wait what was that", { "caption.reveal": true, "caption.revealPop": 1.6, "caption.maxWidth": 300 }, { caption: { words } })] });
add("text-3d", { main: [base()], over: [text("t", 0, 0.5, "SOLID", { "text3d.enabled": true, rotationY: 30, fontSize: 18 })] });

for (const kind of ["rectangle", "ellipse", "polygon", "star", "line", "arrow", "path"]) add(`shape-${kind}`, { main: [base()], over: [graphic("g", 0, 0.5, kind, { fill: "#ff5f6d", stroke: "#ffffff", strokeWidth: 6, ...SMALL, ...(kind === "path" && { d: "M 10 10 C 40 0 60 40 90 10 S 150 0 170 30" }) })] });
add("shape-draws", { main: [base()], over: [graphic("g", 0, 1, "arrow", { stroke: "#ffcc00", strokeWidth: 12 }, { animations: { "params.drawProgress": keys([0, 0], [0.8, 1]) } })] });
for (const kind of MARKS) add(`mark-${kind}`, { main: [base()], over: [graphic("g", 0, 1, kind, {})] });
add("mark-wave", { main: [video("v", 0, 1, { media: "heard.mp4", isSourceAudioEnabled: true })], over: [graphic("g", 0, 1, "wave", {}, { captionOf: "v" })] });
add("stickers", { main: [base()], over: [sticker("a", 0, 0.5, "emoji:🐱", { params: { "transform.positionY": -150 } }), sticker("b", 0, 0.5, "shapes:star", { params: SMALL }), sticker("c", 0, 0.5, "soft.png", { params: { "transform.positionY": 180 } })] });

// Time.
add("speed-fast", { main: [video("v", 0, 1, { media: "tall.mp4", retime: { rate: 2.5 } })] });
add("speed-slow", { main: [video("v", 0, 1, { media: "tall.mp4", retime: { rate: 0.3 } })] });
add("speed-ramp", { main: [video("v", 0, 1, { media: "tall.mp4", from: 1, retime: { rate: 1, points: [{ time: ticks(1), rate: 0.5, easing: "linear" }, { time: ticks(3), rate: 4 }] } })] });
add("speed-backwards", { main: [video("v", 0, 1, { media: "tall.mp4", from: 1, params: { "place.back": 5 * T } })] });
add("speed-freeze", { main: [video("v", 0, 1, { media: "tall.mp4", from: 1, retime: { rate: 1, points: [{ time: ticks(1), rate: 1, easing: "hold" }, { time: ticks(1.4), rate: 0.01 }] } })] });
add("moves", { main: [base()], over: [image("c", 0, 1, { params: { motionBlur: true }, animations: { "transform.positionX": keys([0, -150], [1, 200]), "transform.rotate": keys([0, 0], [1, 180]), "transform.scaleX": keys([0, 0.3], [1, 0.9]), "transform.scaleY": keys([0, 0.3], [1, 0.9]) } })] });
add("shakes", { main: [base({ params: { "shake.intensity": 40, "shake.rotation": 5, "transform.scaleX": 1.2, "transform.scaleY": 1.2 } })] });
add("held", { main: [base({ params: { "held.like": "walk", "held.strength": 1.5 } })] });
add("box", { main: [base()], over: [image("c", 0, 0.5, { params: { "box.shape": 1, "box.fit": "cover", "transform.scaleX": 0.6, "transform.scaleY": 0.6 } })] });

add("lottie", { main: [base()], over: [image("c", 0, 1, { media: "tiny.json", params: SMALL })] });
add("behind-a-box", { main: [video("v", 0, 1, { effects: [effect("erase", { x: 0.5, y: 0.5, width: 0.3, height: 0.5, fill: "behind", plate: "plate.png", plateOf: "wide.mp4", plateFrom: 0, plateTo: 5 })] })] });
add("masks-two", { main: [base()], over: [image("c", 0, 0.5, { masks: [mask("ellipse", MASKS.ellipse), { ...mask("rectangle", { width: 0.3, height: 0.3, mode: "subtract" }), id: "m2", mode: "subtract" }] })] });
add("ticker", { main: [base()], over: [text("t", 0, 1, "News that runs along", { "background.enabled": true, "ticker.at": 0 }, { animations: { "ticker.at": keys([0, 0], [1, 300]) } })] });
add("text-thin", { main: [base()], over: [text("t", 0, 0.5, "Thin lines", { fontSize: 6, fontWeight: "normal", "stroke.outer.widthPx": 2, "stroke.outer.color": "#ff0000", letterSpacing: 4 })] }, HALF_A_POINT);
add("text-blurs", { main: [base()], over: [text("t", 0, 1, "Quick", { motionBlur: true }, { animations: { "transform.positionX": keys([0, -200], [0.8, 200]) } })] });
add("join-texts", { main: [base()], over: [[text("a", 0, 0.5, "One"), text("b", 0.5, 1, "Two", { color: "#ffcc00" })], text("p", 0.5, 0.9, "One", {}, { agentId: "b~wipe", transitionOf: "b", transitionFrom: "a" })] });
add("join-inside", { main: [video("a", 0, 0.5), clip("compound", "b", 0.5, 1, { sceneId: "inner", sourceDuration: 2 * T, trimEnd: ticks(1.5) })], over: [video("p", 0.5, 1, { from: 0.5, agentId: "b~cube", transitionOf: "b", transitionFrom: "a" })], scenes: { inner: { main: [video("in", 0, 2, { media: "tall.mp4" })], over: [text("it", 0, 2, "Inside")] } } });
const model = (id, media, params, more = {}) => image(id, 0, 1, { media, params: { modelPlacement: "fit", ...params }, ...more });
add("model", { main: [base()], over: [model("c", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", rotationY: 30 })] });
add("model-turns", { main: [base()], over: [model("c", "dice.glb", { motionBlur: true, "transform.scaleX": 0.6, "transform.scaleY": 0.6, modelShadow: "ground" }, { animations: { rotationY: keys([0, 0], [1, 300]) } })] });
add("model-toon", { main: [base()], over: [model("c", "crane.glb", { modelShading: "toon", modelSoftEdge: 20, modelBackground: "sky", skyClouds: 0.6 }, { effects: [effect("glow", EFFECTS.glow[0])], masks: [mask("ellipse", MASKS.ellipse)] })] });

// Scenes in scenes.
const inner = { main: [video("in", 0, 2, { media: "wide.mp4" })], over: [text("it", 0, 2, "Inside"), adjust("ix", 0, 2, "color-adjust", { saturation: -60 })] };
add("compound", { main: [clip("compound", "k", 0, 1, { sceneId: "inner", sourceDuration: 2 * T, trimEnd: T, params: SMALL })], scenes: { inner } });
add("compound-half", { main: [base()], over: [clip("compound", "k", 0, 0.5, { sceneId: "inner", sourceDuration: 2 * T, trimEnd: ticks(1.5), params: { opacity: 0.5, ...SMALL }, effects: [effect("blur", { intensity: 8 })], masks: [mask("ellipse", { width: 0.8, height: 0.8 })] })], scenes: { inner } });
add("compound-backwards", { main: [clip("compound", "k", 0, 1, { sceneId: "inner", sourceDuration: 2 * T, trimStart: 0, trimEnd: T, params: { "place.back": 2 * T } })], scenes: { inner } });
add("cameras", { main: [clip("compound", "k", 0, 1, { sceneId: "cams", angle: "cams-main", sourceDuration: 2 * T, trimEnd: T })], scenes: { cams: { main: [video("c1", 0, 2)], over: [video("c2", 0, 2, { media: "tall.mp4" })], multicam: { angles: ["cams-main", "cams-o0"] } } } });
const room = { main: [image("near", 0, 1, { params: { "transform.rotateY": 40 } })], over: [text("word", 0, 1, "Space", { "transform.positionZ": 120, "transform.positionY": -120 }), image("dice", 0, 1, { media: "dice.glb", params: { "transform.positionX": -80, "transform.positionY": 120, "transform.scaleX": 0.4, "transform.scaleY": 0.4 } }), graphic("light", 0, 1, "light3d", { lightIntensity: 3, lightShadow: true }), graphic("ground", 0, 1, "ground3d", { groundShow: "ground" }), graphic("cam", 0, 1, "camera3d", { cameraOrbit: 20, cameraElevation: 10, cameraBlur: 30, cameraGlow: 40, cameraCorners: 50 }, { animations: { "params.cameraOrbit": keys([0, -20], [1, 30]) } })] };
add("space", { ...room, space: "3d" });
// What the camera and the light of a space do, each alone: in a small preview they look as in the file.
const seen = (name, camera = {}, { light = {}, ground = null, dice = {} } = {}) => add(`lens-${name}`, { width: 540, height: 960, space: "3d", main: [image("near", 0, 0.5, { params: { "transform.rotateY": 40, "transform.positionY": -250 } })], over: [text("word", 0, 0.5, "Space", { "transform.positionZ": 100, "transform.positionY": 50 }), image("dice", 0, 0.5, { media: "dice.glb", params: { "transform.positionX": -100, "transform.positionY": 200, "transform.scaleX": 0.4, "transform.scaleY": 0.4, ...dice } }), graphic("light", 0, 0.5, "light3d", { lightIntensity: 3, ...light }), ...(ground ? [graphic("ground", 0, 0.5, "ground3d", ground)] : []), graphic("cam", 0, 0.5, "camera3d", { cameraOrbit: 20, cameraElevation: 10, ...camera })] }, { group: "lens", pictures: [3], shares: [1, 0.4], asked: [] });
seen("none");
seen("blur", { cameraBlur: 40 });
seen("glow", { cameraGlow: 60 });
seen("corners", { cameraCorners: 60 });
seen("tone", { cameraTone: "film", cameraExposure: 1 });
seen("shadow", {}, { light: { lightShadow: true, shadowSoftness: 30 }, ground: { groundShow: "ground" } });
seen("wet", {}, { light: { lightShadow: true }, ground: { groundShow: "ground", groundWet: 0.8, groundPuddles: 0.5 } });
seen("toon", {}, { dice: { modelShading: "toon", toonOutline: 12 } });
seen("soft-edge", {}, { dice: { modelSoftEdge: 30 } });
add("space-inside", { main: [base()], over: [clip("compound", "k", 0, 0.5, { sceneId: "room", sourceDuration: T, trimEnd: ticks(0.5), params: SMALL })], scenes: { room: { ...room, space: "3d" } } });

// Rates of the film and of its files, sizes, and a part of it.
for (const [name, fps] of [["24", [24, 1]], ["23.98", [24000, 1001]], ["25", [25, 1]], ["29.97", [30000, 1001]], ["50", [50, 1]], ["60", [60, 1]]])
	for (const media of ["f24.mp4", "f2397.mp4", "f25.mp4", "wide.mp4", "f2997.mp4", "f50.mp4", "f60.mp4"]) add(`rate-${name}-${media}`, { width: 640, height: 360, fps, main: [video("v", 0, 1, { media, from: 1, long: 4 })] }, { group: "rates", shares: [1], pictures: Array.from({ length: 10 }, (_, i) => 7 + i) });
const LAID = [text("t", 0, 0.2, "Edge", { fontSize: 12, "background.enabled": true }), graphic("g", 0, 0.2, "ellipse", { fill: "#ff5f6d", "transform.scaleX": 0.3, "transform.scaleY": 0.3, "transform.positionY": -30 })];
for (const [width, height] of [[360, 640], [361, 641], [480, 480], [607, 1080], [1080, 1920], [1920, 1080], [1080, 1350], [1440, 1080], [2160, 3840], [3840, 2160]]) add(`size-${width}x${height}`, { width, height, main: [video("v", 0, 0.2, { media: width > height ? "wide.mp4" : "tall.mp4" })], over: LAID }, { group: "sizes", pictures: [3], limits: { small: 40, ...(width % 2 && { written: 24 }) } });
// Every kind of file, its sizes and rates, and a part of the film.
const busy = { main: [video("v", 0, 2, { media: "tall.mp4" })], over: [text("t", 0, 2, "Edge", { ...SMALL, "animation.in": "fade" }, { animations: { "transform.positionX": keys([0, -100], [2, 100]) } }), image("c", 0.5, 1.5, { params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.positionY": 180, "animation.in": "pop" } })] };
const look = [0, 1, 2, 3, 11, 12, 13];
for (const [name, asked] of Object.entries({
	webm: { as: "webm" }, ...Object.fromEntries([60, 24, 25, 50].map((fps) => [`fps-${fps}`, { fps }])), gif: { as: "gif", fps: 10, width: 180, height: 320, colors: "better", looks: look.slice(0, 6) }, "gif-smaller": { as: "gif", fps: 10, width: 180, height: 320, looks: look.slice(0, 6) },
	part: { from: 0.7, to: 1.6 }, "part-60": { from: 0.7, to: 1.6, fps: 60 }, small: { width: 180, height: 320 }, large: { width: 1080, height: 1920, looks: [0, 13] },
})) add(`file-${name}`, { ...busy }, { group: "files", pictures: [10], shares: [1], asked: [{ looks: look, ...asked }], ...(["small", "large"].includes(name) && { limits: { written: 20 } }) });
// Without a card, plain pictures are drawn on a 2D canvas and the others by the drawer, all in one file.
add("file-mixed", join("wipe"), { group: "files", isPlain: true, pictures: [2], shares: [1], asked: [{ looks: [0, 10, 14, 15, 18, 25, 29, 30, 34] }] });
// A small video whose colours are those of an old television: with an effect in its middle it must not change them.
add("file-no-card", { width: 640, height: 360, main: [video("v", 0, 1, { media: "small-sd.mp4", long: 3 })], over: [adjust("x", 0.5, 1, "vignette", { intensity: 1 })] }, { group: "files", isPlain: true, pictures: [5, 20], shares: [1], asked: [{ looks: [0, 13, 16, 29] }] });
// The edge of its photo stands on an odd point, and a video has one colour for two: which of both takes it is not one way.
add("file-part-29.97", { ...busy, fps: [30000, 1001] }, { group: "files", limits: { written: 20 }, pictures: [10], shares: [1], asked: [{ looks: look, from: 21 * 1001 / 30000, to: 50 * 1001 / 30000 }, { looks: look, from: 21 * 1001 / 30000, to: 50 * 1001 / 30000, fps: 25 }] });

// Sounds: each way a clip can sound, alone. A tone that moves says where one is.
const hear = (name, what, more = {}) => add(`sound-${name}`, { main: [], ...what }, { group: "sounds", isSound: true, ...more });
const one = (params = {}, more = {}) => ({ sounds: [audio("s", 0, 2, { params, ...more })] });
hear("plain", one());
hear("late", { sounds: [audio("s", 1 / 3, 2, { from: 1.1 })] });
hear("fades", one({ volume: -6, fadeIn: 0.5, fadeOut: 0.7 }));
// Between the points of a sound that changes its place may be a tick off (reel/README.md): of this tone, a hundredth.
const BENT = { limits: { played: -50, part: -50 } };
hear("keys", one({}, { animations: { volume: keys([0, -30], [0.5, 0], [1, -12], [2, -3]) } }), BENT);
hear("other-rate", { sounds: [audio("s", 0, 2, { media: "tone44.wav", long: 4 })] });
hear("one-side", { sounds: [audio("s", 0, 2, { media: "left.wav", long: 2 })] });
hear("film", { main: [video("v", 0, 2, { media: "heard.mp4", isSourceAudioEnabled: true, from: 1 })] });
hear("film-fast", { main: [video("v", 0, 2, { media: "heard.mp4", isSourceAudioEnabled: true, retime: { rate: 2, maintainPitch: true } })] });
hear("film-backwards", { main: [video("v", 0, 2, { media: "heard.mp4", isSourceAudioEnabled: true, from: 1, params: { "place.back": 5 * T } })] });
hear("fast", one({}, { retime: { rate: 1.5 } }));
hear("slow-kept", one({}, { retime: { rate: 0.6, maintainPitch: true } }));
hear("ramp", one({ volume: -6 }, { from: 1, retime: { rate: 1, points: [{ time: ticks(1), rate: 0.5, easing: "linear" }, { time: ticks(3), rate: 4 }] } }), BENT);
hear("pitch", one({ pitch: 5 }));
for (const [name, params] of Object.entries({
	gate: { gateOn: true, gateThreshold: -20 }, eq: { eqLowDb: 12, eqMid2Db: -18, eqHighCut: true, eqHighCutHz: 3000 }, comp: { compOn: true, compThreshold: -40, compRatio: 8 }, sat: { satOn: true, satDrive: 18, satOutput: -12 },
	deess: { deessOn: true }, muffled: { audioEffect: "muffled" }, echo: { audioEffect: "echo", audioEffectAmount: 80 }, radio: { audioEffect: "radio" }, robot: { audioEffect: "robot" }, reverb: { revOn: true, revMix: 60, revDecay: 2 }, limit: { limitOn: true, limitCeiling: -12 },
})) hear(name, { sounds: [audio("s", 0.25, 1.5, { params })] });
hear("loud", { sounds: [audio("s", 0, 2, { params: { volume: 12 } }), audio("s2", 0, 2, { from: 2, params: { volume: 6 } })] }, { isOver: true, limits: { part: -50 } });
hear("compound", { main: [clip("compound", "k", 0, 2, { sceneId: "inner", sourceDuration: 3 * T, trimStart: ticks(0.5), trimEnd: ticks(0.5), params: { volume: -6 } })], scenes: { inner: { main: [video("in", 0, 3, { media: "heard.mp4", isSourceAudioEnabled: true })], sounds: [audio("is", 1, 3, { params: { fadeIn: 1, pitch: -4 } })] } } });

// Letters lie on whole points of the picture they are drawn into: in a small one a line of them can be half a point of it off.
// As large as people make them, in a preview as small as it is in a window: letters, and what is as thin as they are.
const LARGE = { width: 1080, height: 1920 };
const tried = (name, ...over) => add(`small-${name}`, { ...LARGE, main: [image("v", 0, 0.5, { media: "photo.jpg", params: { "transform.scaleX": 2.4, "transform.scaleY": 2.4 } })], over }, { group: "small", pictures: [3, 7], shares: [1, 0.35], asked: [], limits: { small: 40 } });
tried("captions", text("t", 0, 0.5, "Wait what was that", { fontSize: 7, "caption.activeEnabled": true, "caption.activeScale": 1.2, "caption.maxWidth": 900, "stroke.outer.width": 0.2 }, { caption: { words } }));
tried("text", text("t", 0, 0.5, "A line of many words that is read from near by, and one more", { fontSize: 4, fontWeight: "normal", "fit.width": 900 }));
tried("spaced", text("t", 0, 0.5, "S P A C E D out", { fontSize: 5, letterSpacing: 12, "background.enabled": true, "background.cornerRadius": 30 }));
tried("signs", text("t", 0, 0.5, "😀 नमस्ते سلام", { fontSize: 9 }));
tried("stickers", sticker("a", 0, 0.5, "emoji:🐱", { params: { "transform.positionY": -450 } }), sticker("b", 0, 0.5, "shapes:star", { params: SMALL }));
tried("lines", graphic("g", 0, 0.5, "hand-circle", {}), graphic("h", 0, 0.5, "arrow", { stroke: "#ffcc00", strokeWidth: 6, "transform.positionY": 400 }), graphic("i", 0, 0.5, "speed-lines", {}));
tried("solid", text("t", 0, 0.5, "SOLID", { "text3d.enabled": true, rotationY: 30, fontSize: 18 }));
tried("outline", image("c", 0, 0.5, { media: "soft.png", effects: [effect("outline", { width: 6 })] }));

// Played by the clock: what was got ready beforehand is what an export draws. Pictures that stand lie under it, since a
// video may be a picture behind on a slow computer.
const still = [image("v", 0, 1, { media: "photo.jpg" })];
const play = (name, what) => add(`play-${name}`, { main: still, ...what }, { group: "plays", plays: true });
// Without a card what moves reaches the picture another way than what stands still: in the same colours.
for (const [name, media] of [["no-card", "tall.mp4"], ["no-card-sd", "small-sd.mp4"]]) add(`play-${name}`, { ...(media === "small-sd.mp4" && { width: 640, height: 360 }), main: [video("v", 0, 1, { media, long: 3 })] }, { group: "plays", plays: true, isPlain: true });
play("letters", { over: [text("t", 0.1, 1, "One two three", { "animation.in": "letters-blur", "animation.inDuration": 0.7 }), text("u", 0.3, 0.9, "Wait what was that", { "caption.reveal": true, "caption.revealPop": 1.6, "caption.maxWidth": 300, "transform.positionY": 150 }, { caption: { words } })] });
play("moves", { over: [image("c", 0.1, 1, { media: "soft.png", params: { motionBlur: true, blendMode: "screen" }, animations: { "transform.positionX": keys([0, -150], [0.9, 200]), "transform.rotate": keys([0, 0], [0.9, 180]) } }), graphic("g", 0.2, 0.9, "sparkles"), adjust("x", 0.4, 0.8, "grain", { intensity: 50 })] });
play("space", { main: room.main, over: room.over, space: "3d" });

// Two at a time on one clip, where they touch the same pixels. Each changes the clip, or what lies over it.
const wears = (kind, params) => (one) => one.clip.effects.push(effect(kind, params));
const TOUCH = {
	...Object.fromEntries(Object.entries(EFFECTS).filter(([kind]) => !["color-adjust", "curves", "lut", "black-white"].includes(kind)).map(([kind, [params]]) => [kind, wears(kind, params)])),
	"mask-soft": ({ clip }) => clip.masks.push(mask("ellipse", MASKS.ellipse)),
	"mask-line": ({ clip }) => clip.masks.push(mask("rectangle", MASKS.rectangle)),
	"mask-text": ({ clip }) => clip.masks.push(mask("text", MASKS.text)),
	multiply: ({ clip }) => (clip.params.blendMode = "multiply"),
	hue: ({ clip }) => (clip.params.blendMode = "hue"),
	pale: ({ clip }) => (clip.params.opacity = 0.5),
	moves: ({ clip }) => {
		clip.params.motionBlur = true;
		clip.animations = { "transform.positionX": keys([0, -150], [0.6, 200]), "transform.rotate": keys([0, 0], [0.6, 90]) };
	},
	pops: ({ clip }) => Object.assign(clip.params, { "animation.in": "pop", "animation.inDuration": 0.6 }),
	blurs: ({ clip }) => Object.assign(clip.params, { "animation.in": "blur", "animation.inDuration": 0.6 }),
	shakes: ({ clip }) => Object.assign(clip.params, { "shake.intensity": 40, "shake.rotation": 5 }),
	boxed: ({ clip }) => Object.assign(clip.params, { "box.shape": 0.5, "box.fit": "cover" }),
	"over-blur": ({ over }) => over.push(adjust("x", 0, 0.6, "blur", EFFECTS.blur[0])),
	"over-pixelate": ({ over }) => over.push(adjust("y", 0, 0.6, "pixelate", EFFECTS.pixelate[0])),
	"over-zoom": ({ over }) => over.push(adjust("z", 0, 0.6, "zoom", EFFECTS.zoom[0])),
	"over-text": ({ over }) => over.push(text("w", 0, 0.6, "Over it", { blendMode: "overlay" })),
};
const names = Object.keys(TOUCH);
names.forEach((a, i) =>
	names.slice(i + 1).forEach((b) => {
		const one = { clip: image("c", 0, 0.6, { params: { ...SMALL }, effects: [], masks: [] }), over: [] };
		TOUCH[a](one);
		TOUCH[b](one);
		add(`pair-${a}.${b}`, { main: [image("v", 0, 0.6, { media: "photo.jpg", params: { "transform.scaleX": 1.8, "transform.scaleY": 1.8 } })], over: [one.clip, ...one.over] }, { group: "pairs", pictures: [5], asked: [], ...(`${a}.${b}`.includes("pixelate") && MOSAIC) });
	}),
);
// A transition between two clips that wear something, which the part of the first one wears on.
for (const kind of MIXED)
	for (const worn of ["blur", "pixelate", "outline", "mask-soft", "mask-line", "multiply", "pale", "moves"]) {
		const [a, b] = [image("a", 0, 0.5, { media: "photo.jpg", effects: [], masks: [], params: {} }), image("b", 0.5, 1, { media: "photo.png", effects: [], masks: [], params: { ...SMALL } })];
		TOUCH[worn]({ clip: a });
		TOUCH[worn]({ clip: b });
		const part = { ...structuredClone(a), id: "part", startTime: ticks(0.5), duration: ticks(0.4), agentId: `b~${kind}`, transitionOf: "b", transitionFrom: "a" };
		add(`joined-${kind}.${worn}`, { main: [video("v", 0, 1, { media: "tall.mp4" })], over: [[a, b], part] }, { group: "joined", pictures: [18, 23], asked: [], ...(kind === "pixelize" && ONE_POINT) });
	}
export default films;
