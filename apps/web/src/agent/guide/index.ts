// What the MCP tool `guide` answers: an index, one op, one job or one list, each short enough for a small model.
// The lists come from what the editor really has, so they cannot fall behind it; they load when asked for.
import type { ParamDefinition } from "@/params";
import { JOBS, type JobName } from "./jobs";
import { nearest, OP_CARDS, OP_NAMES, type OpName } from "./ops";

const ELEMENT = `An element, in add and replace:
- agent_id: a name you choose, to find it again with match. name: what the person sees.
- start, duration: seconds; or when: the words said as it starts, instead of start. trimStart: where it begins inside its file.
- What it shows, one of: asset {path, type: video|image|audio|model, name} (a path from find_media; look_at_media shows it), mediaId (already in the project), text, icon {name: a thing, such as cat or money: its colour emoji}, graphic {definitionId: rectangle|ellipse|…}, effect: zoom|… with effectParams (it changes all that is under it). A sound effect: asset {sfx: whoosh, type: audio, name}.
- sourceAudio: true plays a video's own sound. cut: "words" never cuts through a word.
- params: content, fontSize (5 a caption, 10 a title), color, opacity 0–1, volume (dB, 0 as it is), fadeIn, fadeOut (seconds), transform.positionX/Y (pixels from the centre, down is +), transform.scaleX/Y (1 as it is), transform.rotate (degrees).
- keyframes: [{path: a param, time: seconds from the clip's start, value, easing?: ease-in-out|out-back|…}]. Path scale is times the clip's own size: 1 as it is, 1.2 a fifth larger.
- speed: 1.5, animate {in, out}, effects [{type, params}], masks [{type, params}], captionOf or attachTo: the clip it goes with.
- place {on?, point {x, y}, its? {x, y}, width?}: its point its (the middle if left out) lands on point of the clip on, which it then follows, or of the frame; fractions of the whole picture from its top left. width: 0.25 of that picture, or pixels. Two points each, such as both eyes, give size and turn too: point [[x, y], [x, y]], its the same. place {fill: true, point?}: a photo or video covers the frame, no bars. Topic put-on.`;

const setting = (param: ParamDefinition): string => {
	if (param.type === "number") return `${param.key} ${param.min}${param.max === undefined ? " and up" : `–${param.max}`}`;
	if (param.type === "select") return `${param.key} ${param.options.map(({ value }) => value).join("|")}`;
	return param.key;
};

const LISTS = {
	element: { what: "the fields of a clip in add and replace", text: async () => ELEMENT },
	effects: {
		what: "a clip's effects and their settings",
		text: async () => {
			const { effectsRegistry, registerDefaultEffects } = await import("@/effects");
			registerDefaultEffects();
			return `In effects of set or add: [{type, params}].\n${effectsRegistry.getAll().map(({ type, params }) => `- ${type}: ${params.map(setting).join(", ") || "no settings"}`).join("\n")}`;
		},
	},
	bundle: {
		what: "a whole project in one file, for import_bundle",
		text: async () => [
			"{name, width, height, fps, assets, main, audio, overlay}. For a project you fill bit by bit, create_project and submit_draft are easier.",
			"assets: [{key, path, type: video|image|audio|model, name}]: key is a short name of your own, path a file from find_media.",
			"main and audio: lists of elements. overlay: [{name, type: video|graphic|text|effect, elements}], the first one on top.",
			"An element as in the list element, but asset is an asset's key: {\"agent_id\": \"a1\", \"name\": \"Intro\", \"asset\": \"intro\", \"start\": 0, \"duration\": 3}.",
		].join("\n"),
	},
	transitions: { what: "the kinds of transition", text: async () => `type of the op transition: ${(await import("@/timeline/transition-types")).TRANSITION_TYPES.join(", ")}; none takes it off.` },
	animations: {
		what: "how a clip comes in and goes out",
		text: async () => {
			const { ANIMATION_IN_TYPES, ANIMATION_OUT_TYPES, TEXT_ONLY_PRESETS } = await import("@/animation/presets");
			return `For the op animate, or animate of an element.\nin: ${ANIMATION_IN_TYPES.join(", ")}\nout: ${ANIMATION_OUT_TYPES.join(", ")}\nOnly for text: ${[...TEXT_ONLY_PRESETS].join(", ")}.`;
		},
	},
	keyframes: {
		what: "smooth movement of your own: ease in, ease out",
		text: async () => [
			"In set or add: keyframes [{path, time, value, easing?}]. time: seconds from the clip's start. easing: the way from that key to the next.",
			"easing: ease-in-out (a smooth move), ease-out (comes in and settles), ease-in (leaves), out-back (a small overshoot), linear, bounce.",
			"path: scale (times the clip's own size: 1 leaves it as it was), transform.positionX/Y (pixels from the centre), transform.rotate, opacity, volume, or an effect's own setting.",
			"A picture that grows in, stays and shrinks away over 2 s: " + JSON.stringify({ op: "set", match: { agentId: "cat" }, keyframes: [
				{ path: "scale", time: 0, value: 0, easing: "ease-out" }, { path: "scale", time: 0.4, value: 1 }, { path: "scale", time: 1.6, value: 1, easing: "ease-in" }, { path: "scale", time: 2, value: 0 }] }),
			"Ready-made ones, simpler: topic animations.",
		].join("\n"),
	},
	shots: {
		what: "the camera of make_animation: shots of people and of things",
		text: async () => [
			"shots of a scene in make_animation: [{shot, on, when, move, lens, angle}]. when: the words said as it starts; the first one needs none.",
			"People: far, wide, two, close, face, over-shoulder, hand. on: who.",
			"A thing: thing (all of it), detail (near it), inside (from inside it, looking out). on: what, then who is seen with it. What: one of the scene's things, a part of its model (Tower.Door) or a spot of the place (back).",
			JSON.stringify([{ shot: "thing", on: "Tower", angle: "low", when: "the tower" }, { shot: "thing", on: ["Car", "Ann"], when: "my car" }, { shot: "inside", on: ["Car.Window", "Ann"], when: "get in" }]),
			"The last one: from in the car, Ann seen through its window.",
			"angle: low looks up from the floor, high looks down. lens: wide, long. move: in, out, orbit-left, orbit-right, handheld, jolt.",
			'No cut: a shot with via: whip (fast turn), sweep (slow) or through (straight on, as out of a window) is reached by the camera of the shot before, on the word: {"shot":"close","on":"Dad","when":"no","via":"whip"}.',
			"check in the answer names what hides a thing, and a thing that is said and not shown.",
		].join("\n"),
	},
	places: {
		what: "the place of a scene in make_animation: ours, a building, your own model",
		text: async () => [
			`place of a scene: ${(await import("@/model3d/blocky-place")).PLACE_NAMES.join(", ")}; a Minecraft building's file; or a model of your own: "place": "hall.glb".`,
			"Your own model: its origin is the middle, the floor there at 0, the viewer at +z, a person 1.9 tall.",
			"Each named part is a spot before it (on it when it is low and wide, as a stage). Each named empty is a spot. left, middle, right, back, front are there too. notes in the answer lists them.",
			'Use the names as any spot: cast at, to of a walk, at of look, point, tap, and on of a shot: {"shot":"thing","on":"Door"}.',
			'A thing or a named part looks different from a moment on: in the things of a scene, without at: {"what":"Car","state":"broken","from":"it melts","pop":true}. It stays so in the scenes after. pop: it pops in; left out, a cut.',
			'state: gone, there, or a look of yours, named in things at the top: {"name":"Car","model":"car.glb","states":{"broken":{"hide":["Roof"],"show":["Smoke"]}}}, or {"broken":{"model":"wreck.glb"}}. With at it is how the thing starts: {"what":"Sign","at":"left","state":"gone"} is not there yet.',
		].join("\n"),
	},
	"real-light": {
		what: "a 3D scene that looks real: light from a 360° photo, wet floors, soft shadows",
		text: async () => [
			"A 3D scene (a compound with space 3d) looks real with four things, each off until asked:",
			'1. Light from a 360° photo of a place (.hdr, or a .jpg or .png twice as wide as high), as the file of a light: {"agent_id":"place","name":"Place","asset":{"path":"street.hdr","type":"image","name":"street"},"graphic":{"definitionId":"light3d","params":{"lightKind":"surroundings","lightRoom":"photo","lightIntensity":1,"lightTurn":0,"lightShown":true}},"start":0,"duration":6,"track":{"name":"Place"}}. lightShown: seen behind the scene too. lightTurn: degrees, takes keyframes. An ordinary photo: lightIntensity 2 to 4.',
			'2. A wet floor, on the ground clip: "graphic":{"definitionId":"ground3d","params":{"groundShow":"color","groundColor":"#20242c","groundWet":0.7,"groundPuddles":0.5}}. groundWet 1 is a mirror, 0.5 a damp road. A part of a model: params {"part.Road.wet":0.7,"part.Road.puddles":0.5}.',
			"3. Soft shadows: a light with lightShadow true and shadowSoftness 20 to 40.",
			'4. On the camera clip: cameraCorners 70 (dark where things meet), cameraTone "natural", at night cameraGlow 60.',
		].join("\n"),
	},
	held: {
		what: "a camera held by hand: the movement of a real phone, from a video or by name",
		text: async () => [
			"held on a clip moves it as if a phone in somebody's hands filmed it. The camera clip of a 3D scene turns where it stands; any other clip moves in the picture.",
			'From a video: {"op":"set","match":{"agentId":"cam"},"held":{"video":"walk.mp4","strength":0.8}}. video: a file under the agent files folder, or media of the project. Only its camera movement is taken, once: start (which second of it), seconds (how much: 6, at most 20). It loops.',
			'By name: {"like":"walk"}: calm, walk, run, jolt (a bump; at: the second it comes).',
			"strength 0 to 2. smooth 0 to 1 takes the trembling out. held: false takes it off.",
			'In make_animation: held on a scene when all of it looks filmed by a person: {"place":"yard","held":{"like":"calm"}}; move "handheld" or "jolt" on a shot when only that shot sways or is hit. In a held scene the "handheld" of a shot is left out; a "jolt" stays.',
			"A read shows a kept movement by its name (walk.mp4 from 0 s #1f0k3ab): leave it as it is, or send the name for another clip. A clip that fills the frame needs a scale of about 1.1, or its edges show.",
			"It lies on top of the camera's own keyframes. Film the video with little moving in front: what fills the picture is taken for the camera.",
		].join("\n"),
	},
	masks: { what: "the shapes of a mask", text: async () => `In masks of set or add: [{type, params?, mode?: add|subtract|intersect}]: params over the shape's own (centerX, centerY, width, height, rotation, feather, inverted), as get_status shows them on a clip. type: ${(await import("../masks")).MASK_TYPES.join(", ")}.` },
};

/** What people call things that have another name here. */
const ALSO: Record<string, string> = Object.fromEntries(Object.entries({
	animation: "animate-3d animated cartoon character characters minecraft skin skins blocky litematic litematica schem schematic worldedit nbt building buildings 3d scene scenes light3d camera3d light lights lighting camera cameras gesture gestures pose poses walk roblox make_animation make_character",
	narrated: "make_story story storytelling narration narrator narrate recap explainer documentary script voiceover voice-over",
	act: "acting perform gesturing own-scene character-acting",
	shots: "shot thing-shot detail inside-shot camera-shots",
	places: "places own-place hall set room-model stage-model glb-place states thing-state broken appear disappear",
	"real-light": "realistic realism hdr hdri 360 photo-light environment wet puddle puddles reflection reflections mirror polished soft-shadow soft-shadows",
	"put-on": "place placing put paste face faces head heads hat sticker stickers cutout cut-out cutouts look_at_media look overlay fill fullscreen full-screen bars zoom-in",
	held: "handheld hand-held shaky phone-camera held-by-hand camera-movement",
	keyframes: "keyframe key keys ease easing easings ease-in ease-out ease-in-out smooth motion-path",
}).flatMap(([topic, words]) => words.split(" ").map((word) => [word, topic])));

const index = () => [
	"guide {topic} for more. A change is submit_draft with ops: [{op, …}], times in seconds.",
	`Jobs: ${Object.entries(JOBS).map(([name, { what }]) => `${name} (${what})`).join("; ")}.`,
	`Ops: ${OP_NAMES.join(", ")}.`,
	`Lists: ${Object.keys(LISTS).join(", ")}.`,
].join("\n");

const opText = (name: OpName) => {
	const { does, fields, example } = OP_CARDS[name];
	return `${name}: ${does}\nFields: ${fields}\nExample: ${JSON.stringify(example)}`;
};
const jobText = (name: JobName) => `${name}: ${JOBS[name].what}\n${JOBS[name].steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}`;

/** One topic's text. An unknown one throws, with the nearest name and the index. */
export async function guideText(topic?: string): Promise<string> {
	const asked = (topic ?? "").trim().toLowerCase().replace(/^topic[.:/ ]\s*/, "");
	if (!asked || asked === "index") return index();
	const [, kind, name] = /^(?:(op|job|list)[:/ ]\s*)?(.+)$/.exec(asked) ?? [];
	// "captions" is an op and a job: both, for whoever does not say which.
	const texts = [
		...(kind !== "op" && kind !== "list" && Object.hasOwn(JOBS, name) ? [jobText(name as JobName)] : []),
		...(kind !== "job" && kind !== "list" && Object.hasOwn(OP_CARDS, name) ? [opText(name as OpName)] : []),
		...(kind !== "job" && kind !== "op" && Object.hasOwn(LISTS, name) ? [await LISTS[name as keyof typeof LISTS].text()] : []),
	];
	if (texts.length) return texts.join("\n\n");
	if (!kind && Object.hasOwn(ALSO, name)) return guideText(ALSO[name]);
	const near = nearest(name, [...Object.keys(JOBS), ...OP_NAMES, ...Object.keys(LISTS)]);
	throw new Error(`No topic ${topic}.${near ? ` Did you mean ${near}?` : ""}\n${index()}`);
}
