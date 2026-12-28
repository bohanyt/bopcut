// An animation described in names (who, where, which light, which gesture, which shot, at which words), and the
// timeline made of it: one 3D scene per scene with characters, lights and cameras, plus captions. Everything wrong with
// a description is told at once, each with what to pick instead.
import { isBuildingPlace, placeTitle } from "@/media/media-utils";
import { PLACE_NAMES, type PlaceName, type Setting, type SkyName, placeOf } from "@/model3d/blocky-place";
import { handleIn } from "@/model3d/closing";
import { PROPS, type PropName, propSpace, solidsIn } from "@/model3d/blocky-props";
import { lookProblems } from "@/model3d/draw-skin";
import { JOINT_NAMES, NECK, type OwnCharacter } from "@/model3d/own-character";
import { FRONT_NAMES, type GripName, GRIPS, type HeldHow, type OwnThing } from "@/model3d/own-thing";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { nearest } from "../guide/ops";
import { outlineOf, spokenCaptions } from "../spoken-captions";
import { Body, CARRY, RATE, SIT } from "./body";
import { partName } from "@/model3d/bones";
import { partNamed } from "@/model3d/named-parts";
import { pinchAround } from "@/model3d/pinch";
import { asClip, carried, frontOf, partFront, standing } from "./carry";
import { BLOCKY_MOUTHS, changesOf, type EyesWorn, eyes, type Face, FEELING_NAMES, FELT, type Felt, readFace, type Wardrobe, wear } from "./faces";
import { around, grip, HAND_NAMES, type HandName, hasFingers, moveFingers, pinching, TRAY } from "./hands";
import { type Gesture, GESTURE_NAMES, type GestureName, gesture, mouth, speak } from "./gestures";
import { gestureOfMove, inManner, type Manner, type Move } from "./moves";
import { add, anglesOf, inThere, minus, type RigJoint, type Side, size, turned, turnOf, type Vec3, type Where } from "./rig";
import { legsOf } from "./feet";
import { LIGHTS, LIGHT_NAMES, type LightName, lightClips, moodOf, type OwnLight, readLight } from "./lights";
import { type Heard, type Line, type LineInput, momentOf, spreadWords, timeLines } from "./said";
import { type AngleName, ANGLES, type LensName, LENSES, MOVES, type MoveName, type Person, SHORTEST_SHOT, SHOTS, type Shot, type ShotName, type Sight, VIAS, type ViaName, cameraClips, eyeOf, inFrame, inPicture, isOfThing, nearerShots, planShots, viewOf } from "./shots";
import { between, meets, type Solid, solidOf } from "./sight";
import { type Part, timeAfter } from "./tighten";
import { actTogether, insertLength, SHOWS_BOTH, isProp, isTogether, placeOfTarget, type Player, pointAt, type Target, thickOf, roomFor, apartOf, turnOver, TOGETHER, TOGETHER_NAMES, hasScreen, typeOn, pinches, showThin, HIT_LANDS, HIT_ROOM, hitLands } from "./together";
import type { Reach } from "./body";
import { BLOCKY_RIG } from "./rig";
import { keepApart } from "./apart";
import { readHeld } from "@/rendering/held";
import { heldParams } from "../held-field";

export const ACTIONS = [...GESTURE_NAMES, ...TOGETHER_NAMES, "walk", "run", "turn", "take-out", "put-away", "feel"] as const;
export type ActionName = (typeof ACTIONS)[number];
export const FACES = ["camera", "left", "right", "half-left", "half-right", "back"] as const;
const HEADINGS: Record<(typeof FACES)[number], number> = { camera: 0, left: -75, right: 75, "half-left": -45, "half-right": 45, back: 180 };
const headingOf = ({ faces = "camera" }: { faces?: string }) => HEADINGS[faces as keyof typeof HEADINGS];
/** Whoever speaks without being seen. */
export const NARRATOR = "narrator";
export const NAME = /^[\p{L}\p{N}_-]{1,32}$/u;
const MAX_SCENES = 40, MAX_CAST = 6, MOST_HIT_TEXT = 24;
/** How long what a hit says is read. */
const HIT_READ = 0.6;
export const MAX_SECONDS = 600;

const FIELDS = {
	character: ["name", "skin", "parts", "look", "slim"], line: ["who", "says", "from", "to"], scene: ["from", "place", "area", "light", "held", "cast", "things", "actions", "shots"], thing: ["name", "model", "size", "grip", "at", "front", "states"], stands: ["what", "at", "faces", "state", "from", "pop"],
	cast: ["who", "at", "faces", "holds", "face"], action: ["who", "do", "at", "when", "until", "to", "faces", "what", "face", "hand", "side", "strength", "speed", "tries", "back", "text", "sound"], shot: ["shot", "on", "when", "via", "move", "lens", "angle"],
} as const;
export type AnimationInput = { characters?: unknown; things?: unknown; lines?: unknown; scenes?: unknown; captions?: unknown; alive?: unknown };
type Raw = Record<string, unknown>;
type Cast = { who: string; at: string; faces?: string; holds?: string; face?: Face };
type Action = { who: string; do: ActionName; from: number; to: number; spot?: string; faces?: string; what?: string; at?: Target; /** What the face says from then on. */ face?: Face; /** Its end was asked for. */ ends?: true; label: string; manner?: Manner; /** What its hand does, by name. */ hand?: HandName; /** How often something is pushed until it goes in. */ tries?: number; /** What is shown is turned round too. */ back?: true; /** Of a hit: what is read as it lands, and the sound file that is heard then. */ text?: string; sound?: string; /** The arms it needs. */ arms: readonly Side[]; /** A move of one's own, under the name in `do`. */ own?: Gesture };
/** A thing that stands in the scene. */
export type Stands = { what: string; at: string; faces?: string; /** How it looks as the scene begins, when not as its file is. */ state?: string };
/** Another look of a thing: another file, or parts of its own that go and come. A part some state shows is not seen until then. */
export type ThingState = { model?: string; hide?: string[]; show?: string[] };
/** From a moment of the scene on, a thing that stands there or a named part of the place looks different: `there` is as the file is, `gone` is not seen. */
export type Change = { what: string; state: string; at: number; pop?: true; part?: true };
type Point = { x: number; y: number; z: number; front: Vec3; /** How large the part is, when only a part is meant. */ size?: number };
/** Where everybody stands in a scene that is there already (scene.ts), as the stage has it: the camera in front, in units of a person's size. */
export type Ground = {
	/** Each character, and a place beside each thing. */ spots: Record<string, { x: number; z: number; y?: number; turned?: number; sit?: boolean; looks?: { x: number; y: number; z: number }; shows?: readonly [readonly [number, number, number], readonly [number, number, number], (readonly [number, number, number])?] }>;
	/** What stands there: where one looks at it and touches it. */ points: Record<string, Point & { /** The same of its named parts. */ parts?: Readonly<Record<string, Point>> }>;
	/** Where the camera is, by the seconds of the timeline. */ eye: (time: number) => { x: number; y: number; z: number }; where: Where;
	/** How large a unit of the stage is in the scene. */ scale: number;
};
type Scene = { /** A scene that was there; its place, light and camera stay. */ ground?: Ground; from: number; to: number; /** One of PLACE_NAMES, or a building's file and its area. */ place: string; set: Setting; light: LightName; /** Colors of one's own on the lamps of `light`. */ lit?: OwnLight; /** The camera is held by hand: its held.* settings (rendering/held.ts). */ held?: Record<string, string | number>; cast: Cast[]; things: Stands[]; /** In order of time. */ changes: Change[]; actions: Action[]; shots: Shot[] | null; label: string };
export type Animation = { names: string[]; lines: Line[]; scenes: Scene[]; captions: boolean; /** How much they move without being asked, 0 to 2 (alive.ts). */ alive: number; length: number };

const isRaw = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const frame = (time: number) => Math.round(time * RATE) / RATE;

/** How large what pops in is, and when after it comes. */
const POP: readonly (readonly [number, number])[] = [[0, 0.3], [0.08, 1.18], [0.18, 1]];
/**
 * Keyframes that hide and show named parts of a model: which are hidden from when on, in order of time. What comes back
 * with `pop` is small for a moment, a little too large, then as it is. `length`: of the clip.
 */
export function partKeys(steps: readonly { at: number; hidden: ReadonlySet<string>; /** All that comes back then, or only these parts. */ pop?: true | ReadonlySet<string> }[], length: number): NonNullable<AgentElement["keyframes"]> {
	const keys: NonNullable<AgentElement["keyframes"]> = [];
	for (const part of new Set(steps.flatMap(({ hidden }) => [...hidden]))) {
		let seen = true;
		for (const { at, hidden, pop } of steps) {
			if (hidden.has(part) !== seen) continue;
			seen = !seen;
			keys.push({ path: `part.${partName(part)}.visible`, time: at, value: seen as unknown as number, interpolation: "hold" });
			if (seen && (pop === true || pop?.has(part))) keys.push(...POP.map(([after, size]) => ({ path: `part.${partName(part)}.scale`, time: Math.round(Math.min(at + after, length) * 1e4) / 1e4, value: size, easing: "linear" as const })));
		}
	}
	return keys;
}

/** The characters as given, checked: they are needed before the voice is known. */
export function readCharacters(input: unknown): { characters: { name: string; skin?: string; parts?: Record<string, string>; look?: Raw; slim?: boolean }[]; problems: string[] } {
	if (!Array.isArray(input) || !input.length) return { characters: [], problems: ["characters: a list with at least one {name, skin: a skin PNG or a character's GLB} or {name, look: {…}}"] };
	const problems: string[] = [], seen = new Set<string>();
	const characters = input.flatMap((raw, i) => {
		const label = `characters[${i}]`;
		if (!isRaw(raw)) { problems.push(`${label}: an object {name, skin or look}`); return []; }
		problems.push(...unknownFields(raw, FIELDS.character, label));
		const { name, skin, parts, look, slim } = raw;
		if (typeof name !== "string" || !NAME.test(name)) { problems.push(`${label}: name is one word of letters, digits, - or _`); return []; }
		if (seen.has(name) || name === NARRATOR) problems.push(`${label}: another name than ${name}, ${name === NARRATOR ? "which is for a voice nobody is seen with" : "which is taken"}`);
		seen.add(name);
		if (skin !== undefined && (typeof skin !== "string" || !skin.trim())) problems.push(`${label}: skin is a file under the agent files folder, or the name of a media of the project`);
		if (skin !== undefined && look !== undefined) problems.push(`${label}: skin or look, not both`);
		const named = isRaw(parts) && Object.values(parts).every((part) => typeof part === "string" && part.trim());
		if (parts !== undefined && !named) problems.push(`${label}: parts says what the model of skin calls its joints, such as {"ArmR": "RightArm"}`);
		else if (named) problems.push(...unknownFields(parts, JOINT_NAMES, `${label}.parts`));
		if (parts !== undefined && skin === undefined) problems.push(`${label}: parts goes with skin, a character's GLB`);
		if (look !== undefined) problems.push(...lookProblems(look).map((problem) => `${label}: ${problem}`));
		if (slim !== undefined && typeof slim !== "boolean") problems.push(`${label}: slim is true or false`);
		return [{ name, ...(typeof skin === "string" && { skin }), ...(named && { parts: parts as Record<string, string> }), ...(isRaw(look) && { look }), ...(typeof slim === "boolean" && { slim }) }];
	});
	return { characters, problems };
}

/** The things made elsewhere, as given: they are read before the voice is known, too. `taken`: the names of the characters. */
export function readThings(input: unknown, taken: readonly string[]): { things: ({ name: string; model: string; size?: number; states?: Record<string, ThingState> } & HeldHow)[]; problems: string[] } {
	if (input === undefined) return { things: [], problems: [] };
	if (!Array.isArray(input)) return { things: [], problems: ["things: a list of {name, model: a GLB, size?}"] };
	const problems: string[] = [], seen = new Set([...taken, ...PROPS].map((name) => name.toLowerCase()));
	const things = input.flatMap((raw, i) => {
		const label = `things[${i}]`;
		if (!isRaw(raw)) { problems.push(`${label}: an object {name, model, size?}`); return []; }
		problems.push(...unknownFields(raw, FIELDS.thing, label));
		const { name, model, size, grip: held, at, front } = raw, states = readStates(raw.states, label, problems);
		if (typeof name !== "string" || !NAME.test(name)) { problems.push(`${label}: name is one word of letters, digits, - or _`); return []; }
		if (seen.has(name.toLowerCase())) problems.push(`${label}: another name than ${name}, which is ${PROPS.some((prop) => prop.toLowerCase() === name.toLowerCase()) ? "a thing that is there already" : "taken"}`);
		seen.add(name.toLowerCase());
		if (typeof model !== "string" || !model.trim()) { problems.push(`${label}: model is a GLB under the agent files folder, or the name of a media of the project`); return []; }
		if (size !== undefined && !(typeof size === "number" && size >= 0.02 && size <= 30)) problems.push(`${label}: size is how long its longest side is, 0.02 to 30; a person is 1.9 tall, a phone 0.38`);
		const grips = Object.keys(GRIPS) as GripName[], how: HeldHow = { ...(at !== undefined && { at: at as number }) };
		if (at !== undefined && !(typeof at === "number" && at >= 0 && at <= 1)) problems.push(`${label}.at: how far up from its foot it is held, 0 to 1`);
		if (held !== undefined && !(how.grip = grips.find((each) => each === held))) problems.push(`${label}.grip: ${grips.map((each) => `${each} (${GRIPS[each]})`).join(", ")}`);
		if (front !== undefined && !(how.front = FRONT_NAMES.find((each) => each === front))) problems.push(`${label}.front: which side of the file is its front, one of ${FRONT_NAMES.join(", ")}`);
		return [{ name, model, ...(typeof size === "number" && { size }), ...how, ...(states && { states }) }];
	});
	return { things, problems };
}

/** The other looks of a thing, as given: each another file, or parts that go and parts that come. */
function readStates(input: unknown, label: string, problems: string[]): Record<string, ThingState> | undefined {
	if (input === undefined) return undefined;
	const form = `${label}.states: other looks by a name, each {"model": another GLB} or {"hide": [parts], "show": [parts]}, as {"broken": {"hide": ["Roof"], "show": ["Smoke"]}}`;
	if (!isRaw(input)) { problems.push(form); return undefined; }
	const states: Record<string, ThingState> = {};
	for (const [state, raw] of Object.entries(input)) {
		const names = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string" && !!each);
		if (state === "there" || state === "gone") { problems.push(`${label}.states: ${state} is there already (there: as its file is, gone: not seen). Give yours another name`); continue; }
		if (!NAME.test(state) || !isRaw(raw) || Object.keys(raw).some((key) => !["model", "hide", "show"].includes(key)) || (raw.model !== undefined && (typeof raw.model !== "string" || !raw.model.trim())) || (raw.hide !== undefined && !names(raw.hide)) || (raw.show !== undefined && !names(raw.show)) || (raw.model === undefined && !names(raw.hide) && !names(raw.show))) { problems.push(form); continue; }
		if (raw.model !== undefined && (raw.hide !== undefined || raw.show !== undefined)) { problems.push(`${label}.states.${state}: either model, or hide and show of the parts of its own file`); continue; }
		states[state] = { ...(typeof raw.model === "string" && { model: raw.model }), ...(names(raw.hide) && { hide: raw.hide }), ...(names(raw.show) && { show: raw.show }) };
	}
	return states;
}

function unknownFields(raw: Raw, fields: readonly string[], label: string): string[] {
	return Object.keys(raw).filter((key) => !fields.includes(key)).map((key) => { const near = nearest(key, fields); return `${label} has no ${key}${near ? ` (did you mean ${near}?)` : ""}: it takes ${fields.join(", ")}`; });
}

/** The whole description with its times known. `length`: of the voice, null without one. */
export function readAnimation(input: AnimationInput, names: string[], { heard, length, wardrobe = () => wardrobeOf(), things = [], partsOf, moves = {}, lights = {}, within, buildings, places, statesOf }: { /** Lights of one's own by their names (lights.ts). */ lights?: Readonly<Record<string, OwnLight>>; /** The names of the other looks one of the things has. */ statesOf?: (thing: string) => readonly string[]; /** The models of one's own that are a place, by their files (own-place.ts); null for one that could not be read, which is told elsewhere. */ places?: ReadonlyMap<string, Setting | null>; /** The areas of the buildings that are a place, by their files; null for one that could not be read, which is told elsewhere. */ buildings?: ReadonlyMap<string, readonly (Setting & { name: string })[] | null>; /** The named parts of one of the things made elsewhere. */ partsOf?: (thing: string) => readonly string[]; /** Acting in a scene that is there, from its start to its end on the timeline. */ within?: { from: number; to: number; ground: Ground }; /** Moves of one's own by their names (moves.ts). */ moves?: Readonly<Record<string, Move>>; /** The names of the things made elsewhere. */ things?: readonly string[]; heard: readonly Heard[] | null; length: number | null; /** The mouths each character has for feelings. */ wardrobe?: (who: string) => Wardrobe }): { animation: Animation; problems: string[] } {
	const problems: string[] = [], holdable = [...PROPS, ...things];
	const pick = <T extends string>(value: unknown, list: readonly T[], label: string): T | undefined => {
		if (list.includes(value as T)) return value as T;
		const near = value === undefined ? undefined : nearest(String(value), list);
		problems.push(`${label}: ${value === undefined ? "missing" : `no ${JSON.stringify(value)}${near ? ` (did you mean ${near}?)` : ""}`}. Pick one of ${list.join(", ")}`);
		return undefined;
	};
	const objects = (value: unknown, fields: readonly string[], label: string, needed = false): Raw[] => {
		if (value === undefined && !needed) return [];
		if (!Array.isArray(value) || (needed && !value.length)) { problems.push(`${label}: a list of {${fields.join(", ")}}`); return []; }
		return value.flatMap((raw, i) => {
			if (!isRaw(raw)) { problems.push(`${label}[${i}]: an object {${fields.join(", ")}}`); return []; }
			problems.push(...unknownFields(raw, fields, `${label}[${i}]`));
			return [raw];
		});
	};

	const faceOf = (value: unknown, who: string, label: string): Face | undefined => {
		if (value === undefined) return undefined;
		const read = readFace(value, wardrobe(who), label);
		if ("face" in read) return read.face;
		problems.push(read.problem);
		return undefined;
	};
	/** How a gesture is asked for: with which arm, how strongly and how fast. */
	const mannerOf = (raw: Raw, where: string, what: string, acted: boolean): Manner | undefined => {
		const { side, strength, speed } = raw;
		if (side === undefined && strength === undefined && speed === undefined) return undefined;
		// They do it with the right hand anyway.
		if (!acted && side === "right" && strength === undefined && speed === undefined) return undefined;
		if (!acted) { problems.push(`${where}: side, strength and speed are for gestures; ${what} ${what === "walk" || what === "run" ? "takes until: the sooner, the faster" : "does not take them"}`); return undefined; }
		const arm = side === undefined ? undefined : pick(side, ["left", "right"] as const, `${where}.side`);
		if (strength !== undefined && !(typeof strength === "number" && strength >= 0.2 && strength <= 2)) problems.push(`${where}.strength: 0.2 (hardly seen) to 2 (overdone), 1 when left out`);
		if (speed !== undefined && !(typeof speed === "number" && speed >= 0.25 && speed <= 3)) problems.push(`${where}.speed: 0.25 (slow) to 3 (quick), 1 when left out`);
		return { ...(arm && { side: arm }), ...(typeof strength === "number" && { strength }), ...(typeof speed === "number" && speed > 0 && { speed }) };
	};
	const given = objects(input.lines, FIELDS.line, "lines").flatMap((raw, i): LineInput[] => {
		const who = pick(raw.who, [...names, NARRATOR], `lines[${i}].who`);
		for (const key of ["from", "to"] as const) if (raw[key] !== undefined && typeof raw[key] !== "number") problems.push(`lines[${i}].${key}: seconds, as a number`);
		if (raw.says !== undefined && typeof raw.says !== "string") problems.push(`lines[${i}].says: the words, as text`);
		return who ? [{ who, ...(typeof raw.says === "string" && { says: raw.says }), ...(typeof raw.from === "number" && { from: raw.from }), ...(typeof raw.to === "number" && { to: raw.to }) }] : [];
	});
	/** How long something takes that is done, unless it is said. */
	const lengthOf = (what: string, tries?: number, speed = 1): number => (what === "walk" ? 1.2 : what === "run" ? 0.8 : what === "turn" || what === "take-out" || what === "put-away" || what === "feel" ? 0.3 : what === "insert" ? insertLength(tries) : what === "show" && tries ? SHOWS_BOTH : isTogether(what) ? TOGETHER[what].length : (Object.hasOwn(moves, what) ? gestureOfMove(moves[what]) : gesture(what as GestureName)).length / speed);
	// Without a voice, the animation ends where its last line or moment does, and what is done last is done by then.
	const numbers: number[] = [], done: number[] = [];
	const collect = (value: unknown, key = ""): void => {
		if (typeof value === "number" && ["from", "to", "when", "until"].includes(key)) numbers.push(value);
		else if (Array.isArray(value)) for (const each of value) collect(each);
		else if (isRaw(value)) {
			const { do: what, when, tries, speed } = value;
			if (typeof when === "number" && typeof what === "string" && value.until === undefined && ((ACTIONS as readonly string[]).includes(what) || Object.hasOwn(moves, what))) done.push(when + Math.min(4, lengthOf(what, value.back === true ? 1 : typeof tries === "number" ? Math.min(4, tries) : undefined, typeof speed === "number" ? Math.max(0.25, speed) : 1)) + 0.2);
			for (const [name, each] of Object.entries(value)) collect(each, name);
		}
	};
	collect(input.lines);
	collect(input.scenes);
	const end = within?.to ?? frame(length ?? Math.min(MAX_SECONDS, Math.max(2, Math.max(2, ...numbers) + 0.6, ...done)));
	if (!within && end > MAX_SECONDS) problems.push(`the voice is ${Math.round(end)} s long; an animation is at most ${MAX_SECONDS} s: pass voice with from and to`);
	const spoken = within && !given.length ? { lines: [], problems: [] as string[] } : timeLines(given, heard, end, names);
	if (!given.length && Array.isArray(input.lines) && input.lines.length) spoken.problems.length = 0;
	problems.push(...spoken.problems);
	const said = heard?.length ? heard : spoken.lines.flatMap(({ words }) => words);
	const moment = (value: unknown, label: string, after: number): number | undefined => {
		const found = momentOf(value, label, said, { after, end, ...(within && { start: within.from }) });
		if ("time" in found) return found.time;
		problems.push(found.problem);
		return undefined;
	};

	const raws = objects(input.scenes, FIELDS.scene, "scenes", true);
	if (raws.length > MAX_SCENES) problems.push(`scenes: at most ${MAX_SCENES}`);
	let last = 0;
	const starts = raws.slice(0, MAX_SCENES).map((raw, i) => {
		if (i === 0) {
			if (raw.from !== undefined && raw.from !== 0) problems.push("scenes[0].from: the first scene starts at 0; leave it out");
			return within?.from ?? 0;
		}
		if (raw.from === undefined) { problems.push(`scenes[${i}].from: when it starts, in seconds or as the words said there`); return last; }
		const from = moment(raw.from, `scenes[${i}].from`, last);
		// Named by a word, it starts just before it.
		const start = frame(from === undefined ? last : typeof raw.from === "string" ? Math.max(0, from - 0.08) : from);
		if (from !== undefined && start < last + 0.5) problems.push(`scenes[${i}].from: ${start} s is not at least half a second after the scene before it (${last} s). Scenes go in order`);
		last = start;
		return start;
	});
	const scenes = starts.flatMap((from, i): Scene[] => {
		const raw = raws[i], label = `scenes[${i}]`, next = starts[i + 1] ?? end;
		if (i === starts.length - 1 && end - from < 0.5) problems.push(`${label}.from: ${from} s leaves it less than half a second; the animation ends at ${end} s`);
		// A scene whose time is wrong is told already; the rest of it is checked all the same.
		const to = next > from ? next : Math.max(end, from + 1);
		const areas = typeof raw.place === "string" ? buildings?.get(raw.place) : undefined, mine = typeof raw.place === "string" ? places?.get(raw.place) : undefined, given = areas === undefined && mine === undefined ? pick(raw.place, PLACE_NAMES, `${label}.place`) : raw.place as string;
		if (areas === undefined && raw.area !== undefined) problems.push(`${label}.area: only for a building from Minecraft (place: its .litematic, .schem or .nbt); leave it out`);
		const area = areas && (raw.area === undefined ? areas[0].name : pick(raw.area, areas.map(({ name }) => name), `${label}.area`)), place = areas === null || mine === null || (areas && !area) ? undefined : area ? `${given} ${area}` : given;
		const set: Setting | undefined = place === undefined ? undefined : mine ? mine : areas ? areas.find(({ name }) => name === area) : placeOf(place as PlaceName), spots: Ground["spots"] = within?.ground.spots ?? set?.spots ?? {};
		// A camera held by hand: a movement by name, or the curve make_animation measured from a video.
		let byHand: Record<string, string | number> | undefined;
		if (raw.held !== undefined) try { byHand = heldParams(raw.held, label) as Record<string, string | number>; } catch (error) { problems.push((error as Error).message); }
		// A light of one's own: by its name, or written out here.
		const written = raw.light !== null && typeof raw.light === "object" ? readLight(raw.light, `${label}.light`) : undefined, lit = written ? written.light : typeof raw.light === "string" && Object.hasOwn(lights, raw.light) ? lights[raw.light] : undefined;
		if (written) problems.push(...written.problems);
		const light = raw.light === undefined ? set?.light as LightName | undefined : written ? lit?.like : lit ? lit.like : pick(raw.light, [...LIGHT_NAMES, ...Object.keys(lights) as LightName[]], `${label}.light`);
		// The spots of a place that is not there cannot be checked; everything else can.
		const spotNamed = (value: unknown, where: string) => (within ? pick(value, Object.keys(within.ground.spots), where) : set ? pick(value, Object.keys(set.spots), `${where} (in ${place})`) : "");
		const cast = objects(raw.cast, FIELDS.cast, `${label}.cast`).flatMap((each, at): Cast[] => {
			const here = `${label}.cast[${at}]`, who = pick(each.who, names, `${here}.who`), spot = spotNamed(each.at, `${here}.at`);
			const holds = each.holds === undefined || each.holds === null ? undefined : pick(named(each.holds, holdable), holdable, `${here}.holds`);
			const faces = each.faces === undefined ? undefined : pick(each.faces, [...FACES, ...names.filter((name) => name !== who)], `${here}.faces`);
			// Somewhere that is not there: they are in the scene all the same, so nothing else is wrong because of it.
			const face = who && faceOf(each.face, who, `${here}.face`);
			return who ? [{ who, at: spot ?? "", ...(faces && { faces }), ...(holds && { holds }), ...(face && { face }) }] : [];
		});
		if (cast.length > MAX_CAST) problems.push(`${label}.cast: at most ${MAX_CAST} people`);
		const listed = within ? [] : objects(raw.things, FIELDS.stands, `${label}.things`);
		const stands = within ? Object.keys(within.ground.points).map((what): Stands => ({ what, at: what })) : listed.flatMap((each, at): Stands[] => {
			const where = `${label}.things[${at}]`;
			// Without a spot it says how something looks from a moment on: read below, when the times of the scene are known.
			if (each.at === undefined && each.state !== undefined) return [];
			if (!things.length) { problems.push(`${where}: first name it in things at the top, with its model`); return []; }
			const what = pick(named(each.what, things), things, `${where}.what`), spot = spotNamed(each.at, `${where}.at`), faces = each.faces === undefined ? undefined : pick(each.faces, FACES, `${where}.faces`);
			const other = spot && cast.find((person) => person.at === spot);
			if (other) problems.push(`${where}.at: ${other.who} stands at ${spot} already`);
			const state = each.state === undefined || !what ? undefined : pick(each.state, ["there", "gone", ...(statesOf?.(what) ?? [])], `${where}.state`);
			for (const key of ["from", "pop"]) if (each[key] !== undefined) problems.push(`${where}.${key}: only for a change later in the scene, which has no at: {"what": ${JSON.stringify(what || "Car")}, "state": "gone", "from": "the words said then"}`);
			return what && spot !== undefined ? [{ what, at: spot, ...(faces && { faces }), ...(state && { state }) }] : [];
		});
		stands.forEach(({ what }, at) => { if (cast.some(({ holds }) => holds === what) || stands.findIndex((each) => each.what === what) < at) problems.push(`${label}.things[${at}]: there is one ${what}. Give another one its own name in things`); });
		cast.forEach(({ who, holds }, at) => { const other = holds && things.includes(holds) && cast.slice(0, at).find((each) => each.holds === holds); if (other) problems.push(`${label}.cast: there is one ${holds}, and ${other.who} holds it already`); });
		const here = [...new Set(cast.map(({ who }) => who))];
		if (here.length < cast.length) problems.push(`${label}.cast: somebody is in it twice`);
		cast.forEach(({ at, who }, index) => { const other = at ? cast.slice(0, index).find((each) => each.at === at) : undefined; if (other) problems.push(`${label}.cast: ${who} and ${other.who} both stand at ${at}`); });
		const inScene = (value: unknown, where: string): number | undefined => {
			const time = moment(value, where, from);
			if (time === undefined) return undefined;
			if (time < from - 0.1 || time > to + 0.05) { problems.push(`${where}: ${time.toFixed(2)} s is outside this scene, which goes from ${from} to ${to} s (${within ? "all times are those of the timeline" : "all times count from the start of the animation"})`); return undefined; }
			return Math.max(0, time - from);
		};
		const changes = listed.flatMap((each, at): Change[] => {
			if (each.at !== undefined || each.state === undefined) return [];
			const where = `${label}.things[${at}]`, parts = set?.parts ?? [], names = [...stands.map(({ what }) => what), ...parts];
			if (!names.length) { problems.push(`${where}: nothing stands in this scene whose look could change. Give the thing a spot first: {"what": ${JSON.stringify(typeof each.what === "string" ? each.what : "Car")}, "at": "middle"}`); return []; }
			const what = pick(named(each.what, names), names, `${where}.what`), part = !!what && !stands.some((stand) => stand.what === what);
			const state = what ? pick(each.state, ["there", "gone", ...(part ? [] : statesOf?.(what) ?? [])], `${where}.state`) : undefined, time = each.from === undefined ? 0 : inScene(each.from, `${where}.from`);
			if (each.pop !== undefined && typeof each.pop !== "boolean") problems.push(`${where}.pop: true for a short pop as it changes, or leave it out for a cut`);
			if (each.faces !== undefined) problems.push(`${where}.faces: only where it stands, with at`);
			return what && state && time !== undefined ? [{ what, state, at: frame(time), ...(each.pop === true && { pop: true as const }), ...(part && { part: true as const }) }] : [];
		}).sort((a, b) => a.at - b.at);
		const asked = objects(raw.actions, FIELDS.action, `${label}.actions`).flatMap((each, at): Action[] => {
			const where = `${label}.actions[${at}]`, who = pick(each.who, here, `${where}.who (in this scene)`), what = pick(each.do, [...ACTIONS, ...Object.keys(moves) as ActionName[]], `${where}.do`);
			const when = each.when === undefined ? 0 : inScene(each.when, `${where}.when`), until = each.until === undefined ? undefined : inScene(each.until, `${where}.until`);
			if (!who || !what || when === undefined) return [];
			const goes = what === "walk" || what === "run", spot = goes ? spotNamed(each.to, `${where}.to`) : undefined;
			if (goes && spot === undefined) return [];
			// Whom or what it is done to: at, or to as one says of an offer.
			const aimed = isTogether(what) || what === "point", aim = each.at ?? (aimed ? each.to : undefined);
			if (!goes && !aimed && each.to !== undefined) problems.push(`${where}.to: only for walk and run; use until for an end`);
			if (!aimed && each.at !== undefined && what !== "take-out") problems.push(`${where}.at: only for ${[...TOGETHER_NAMES, "point"].join(", ")}`);
			const faces = each.faces === undefined ? undefined : pick(each.faces, [...FACES, ...here.filter((name) => name !== who)], `${where}.faces`);
			if (what === "turn" && !faces) { if (each.faces === undefined) problems.push(`${where}.faces: whom or where they turn to`); return []; }
			const prop = what === "take-out" ? pick(named(each.what, holdable), holdable, `${where}.what`) : undefined;
			if (what === "take-out" && !prop) return [];
			const face = faceOf(each.face, who, `${where}.face`);
			if (what === "feel" && !face) { if (each.face === undefined) problems.push(`${where}.face: what the face says. Pick one of ${FEELING_NAMES.join(", ")}`); return []; }
			const own = Object.hasOwn(moves, what) ? gestureOfMove(moves[what]) : undefined, acted = !!own || (GESTURE_NAMES as readonly string[]).includes(what), manner = mannerOf(each, where, what, acted);
			const hand = each.hand === undefined ? undefined : pick(each.hand, HAND_NAMES, `${where}.hand`);
			if (each.tries !== undefined && what !== "insert") problems.push(`${where}.tries: only for insert`);
			const tries = what !== "insert" || each.tries === undefined ? undefined : [1, 2, 3, 4].find((many) => many === each.tries);
			if (what === "insert" && each.tries !== undefined && !tries) problems.push(`${where}.tries: how often it is pushed until it goes in, 1 to 4`);
			if (each.back !== undefined && (what !== "show" || typeof each.back !== "boolean")) problems.push(`${where}.back: only for show, true to turn its back to them too`);
			const round = what === "show" && each.back === true, length = lengthOf(what, round ? 1 : tries, manner?.speed);
			for (const field of ["text", "sound"] as const) if (each[field] !== undefined && what !== "hit") problems.push(`${where}.${field}: only for hit`);
			const text = what === "hit" && typeof each.text === "string" ? each.text.trim() : undefined, sound = what === "hit" && typeof each.sound === "string" ? each.sound.trim() : undefined;
			if (what === "hit" && each.text !== undefined && (!text || text.length > MOST_HIT_TEXT)) problems.push(`${where}.text: a word or two that is read as it lands, such as "BAM", at most ${MOST_HIT_TEXT} letters`);
			if (what === "hit" && each.sound !== undefined && !sound) problems.push(`${where}.sound: the path of a sound file under the agent files folder (find_media type audio)`);
			// A gesture is seen a little before its word is heard; a hit lands on it.
			const starts = what === "hit" ? Math.max(HIT_ROOM, when) - HIT_LANDS : Math.max(0, when - (typeof each.when === "string" ? 0.1 : 0)), ends = Math.min(to - from, until ?? starts + length);
			if (what === "hit" && each.when !== undefined && when < HIT_ROOM) { problems.push(`${where}: a hit needs ${HIT_ROOM} s before it lands (a step up to them, the fist back), and the scene starts at ${from} s. Give it a when of ${Math.round((from + HIT_ROOM) * 100) / 100} s or later`); return []; }
			if (what === "hit" && ends - starts < HIT_LANDS + 0.25) { problems.push(`${where}: a hit takes 0.5 s, half of it before it lands at when, and the scene ends at ${to} s. Give it an earlier when`); return []; }
			if (until !== undefined && until <= when) { problems.push(`${where}.until: after when`); return []; }
			if (ends - starts < 0.15) { problems.push(`${where}: no time left in the scene, which ends at ${to} s`); return []; }
			if ((what === "give" || what === "take" || what === "insert") && ends - starts < 0.75) { problems.push(`${where}: ${what} needs 0.8 s, and the scene ends at ${to} s. Start earlier`); return []; }
			return [{ who, do: what, from: starts, to: ends, ...(spot && { spot }), ...(faces && { faces }), ...(prop && { what: prop }), ...(face && { face }), ...(until !== undefined && { ends: true as const }), ...(aimed && { aim }), ...(manner && { manner }), ...(own && { own }), ...(hand && { hand }), ...(tries && { tries }), ...(round && { back: true as const }), ...(text && { text }), ...(sound && { sound }), arms: armsOf(what, own, manner?.side), label: where }];
		}).sort((a, b) => a.from - b.from).map(({ aim, ...action }: Action & { aim?: unknown }) => ({ action, aim }));
		// Who holds what changes along the way, so what each is done to is found in the order they happen.
		const held = new Map(cast.map(({ who, holds }) => [who, holds])), passed = new Map<string, string>(), inside = new Map<string, { name: string; at: string }>(), busy = new Map<string, Action>();
		const actions = asked.flatMap(({ action, aim }): Action[] => {
			const done = aimAction(action, aim, { here, held, passed, inside, partsOf: (thing) => within ? Object.keys(within.ground.points[thing]?.parts ?? {}) : partsOf?.(thing) ?? [], spots, last: to - from, eye: within?.ground.eye(from + action.from), stands, holdable, time: from + action.from });
			if ("done" in done) return action.face ? [{ ...action, do: "feel", arms: [] }] : [];
			if ("problem" in done) { problems.push(`${action.label}${done.problem}`); return []; }
			// Whose right hand is full waves and points with the left one.
			if ((action.do === "wave" || action.do === "point") && !action.manner?.side && held.get(action.who)) Object.assign(done.action, { manner: { ...action.manner, side: "left" }, arms: ["L"] });
			for (const who of done.hands) {
				const mine = who === action.who ? done.action.arms : BOTH, before = mine.map((arm) => busy.get(`${who} ${arm}`)).find((each) => each && action.from < each.to - 0.05);
				// How long that one takes was not asked for: it makes room, as an offer does when it is taken.
				if (before && !before.ends && before.do !== "give" && before.do !== "take" && action.from - before.from >= 0.6) before.to = action.from;
				// What changes hands is there first; the next thing done with it waits that moment.
				else if (before && !before.ends && action.from - before.from >= 0.5 && done.action.to - before.to >= 0.5) done.action.from = before.to;
				else if (before) problems.push(`${action.label}: ${who} still does ${before.do} until ${(from + before.to).toFixed(1)} s${before.arms.length + mine.length < 4 ? " with that arm. Give one of them the other side, start" : ". Start"} later, or give that an until`);
				for (const arm of mine) busy.set(`${who} ${arm}`, done.action);
			}
			return [done.action];
		});
		const there = stands.map(({ what }) => what), spotNames = Object.keys(spots).filter((name) => !name.startsWith("off-"));
		const shots = objects(raw.shots, FIELDS.shot, `${label}.shots`).flatMap((each, at): Shot[] => {
			const where = `${label}.shots[${at}]`, kind = pick(each.shot, SHOTS, `${where}.shot`), move = each.move === undefined ? "still" as MoveName : pick(each.move, MOVES, `${where}.move`);
			const angle = each.angle === undefined ? undefined : pick(each.angle, Object.keys(ANGLES) as AngleName[], `${where}.angle`);
			const comes = each.via === undefined ? undefined : pick(each.via, VIAS, `${where}.via`), via: ViaName | undefined = comes === "cut" ? undefined : comes;
			const asked: unknown[] = each.on === undefined ? (kind && isOfThing(kind) ? [] : here) : Array.isArray(each.on) ? each.on : [each.on];
			// Who is in it, and which things, parts of them and spots of the place.
			const things: string[] = [], given = asked.flatMap((name) => {
				if (here.includes(name as string)) return [name as string];
				const text = String(name), [, base, part] = /^([^.]+)\.(.+)$/.exec(text) ?? [], thing = there.find((each) => each.toLowerCase() === (base ?? text).toLowerCase());
				if (thing && part === undefined) things.push(thing);
				else if (thing) {
					const names = partsOf?.(thing) ?? [], found = partNamed(names, part);
					if (found) things.push(`${thing}.${found}`);
					else problems.push(`${where}.on: ${names.length ? `${thing} has no part ${JSON.stringify(part)}, or several. Pick one of ${names.slice(0, MOST_PARTS).map((each) => `${thing}.${each}`).join(", ")}${names.length > MOST_PARTS ? " …" : ""}` : `the file of ${thing} names no parts; use ${thing} alone`}`);
				} else if (spotNames.includes(text)) things.push(text);
				else if (holdable.some((each) => each.toLowerCase() === text.toLowerCase()) && kind && isOfThing(kind)) problems.push(`${where}.on: ${text} does not stand in this scene. A thing somebody holds is seen with {"shot": "hand", "on": who holds it}; one that stands is in the scene's things`);
				else return pick(name, there.length || (kind && isOfThing(kind)) ? [...here, ...there, ...spotNames] : here, `${where}.on (in this scene)`) ?? [];
				return [];
			});
			let shot = kind;
			if (shot && things.length && !isOfThing(shot)) {
				if (shot === "hand" || shot === "over-shoulder") { problems.push(`${where}: ${shot} is of people. Of ${things[0]}: "shot": "thing" (all of it), "detail" (near) or "inside" (from inside it)`); return []; }
				shot = shot === "close" || shot === "face" ? "detail" : "thing";
			}
			if (shot && isOfThing(shot) && !things.length) {
				// The only thing that stands there is meant.
				if (each.on === undefined && there.length === 1) things.push(there[0]);
				else if (!problems.some((problem) => problem.startsWith(`${where}.on`))) problems.push(`${where}.on: what the ${shot} shot is of. ${there.length ? `A thing that stands in this scene (${there.join(", ")}), a part of one (${there[0]}.Name), or a` : `Nothing stands in ${label}: give things at the top {name, model} and this scene things [{what, at}]. Or name a`} spot of the place (${spotNames.join(", ")})`);
			}
			if (shot === "inside" && things.length > 1) problems.push(`${where}.on: inside is from one thing or spot; the others are who is seen from it: ${JSON.stringify([things[0], ...here.slice(0, 1)])}`);
			const lens = each.lens === undefined ? (shot === "inside" ? "wide" as const : undefined) : pick(each.lens, Object.keys(LENSES) as LensName[], `${where}.lens`);
			// Over a shoulder, one name is the one who is seen.
			const on = shot === "over-shoulder" && given.length === 1 && here.length > 1 ? [here.find((name) => name !== given[0])!, given[0]] : given;
			const when = at === 0 && each.when === undefined ? 0 : each.when === undefined ? undefined : inScene(each.when, `${where}.when`);
			if (each.when === undefined && at > 0) problems.push(`${where}.when: when this shot starts, in seconds or as the words said there`);
			if (!shot || !move || when === undefined || (isOfThing(shot) && !things.length)) return [];
			if (!here.length && !isOfThing(shot) && shot !== "wide" && shot !== "far") problems.push(`${where}: nobody is in this scene, so only wide${there.length ? `, or thing, detail and inside of ${there.join(", ")}` : ""}`);
			// A camera that comes without a cut is there on the word itself, on a picture of the film.
			return [{ shot, on, ...(things.length && { things }), ...(via && { via }), move, ...(each.move !== undefined && { sure: true as const }), ...(lens && { lens }), ...(angle && { angle }), from: via ? Math.max(0, frame(from + when) - from) : Math.max(0, when - (typeof each.when === "string" ? 0.05 : 0)), to: to - from }];
		}).sort((a, b) => a.from - b.from);
		if (shots.length) shots[0].from = 0;
		if (shots[0]?.via) { problems.push(`${label}.shots: the first shot of a scene has no shot before it to come from with via: ${JSON.stringify(shots[0].via)}. Leave its via out`); delete shots[0].via; }
		// One camera through several shots is not cut into by itself.
		shots.forEach((shot, at) => { if (shot.via || shots[at + 1]?.via) shot.sure = true; });
		shots.forEach((shot, at) => {
			const next = shots[at + 1];
			if (next) shot.to = next.from;
			if (shot.to - shot.from < SHORTEST_SHOT) problems.push(`${label}.shots: a shot of ${(shot.to - shot.from).toFixed(2)} s at ${(from + shot.from).toFixed(2)} s is too short; give each at least ${SHORTEST_SHOT} s`);
		});
		return place && set && light ? [{ ...(within && { ground: within.ground }), from, to, place, set, light, ...(lit && { lit }), ...(byHand && { held: byHand }), cast, things: stands, changes, actions, shots: shots.length ? shots : null, label }] : [];
	});
	// How a thing looks goes on into the next scenes it stands in, and a part of a place into the next scenes there.
	const looks = new Map<string, string>();
	for (const scene of scenes) {
		for (const stand of scene.things) { if (stand.state) looks.set(stand.what, stand.state); else if ((looks.get(stand.what) ?? "there") !== "there") stand.state = looks.get(stand.what); }
		const atOnce = new Set(scene.changes.filter(({ at }) => at === 0).map(({ what }) => what));
		for (const part of scene.set.parts ?? []) if (looks.get(`${scene.place} ${part}`) === "gone" && !atOnce.has(part)) scene.changes.unshift({ what: part, state: "gone", at: 0, part: true });
		for (const { what, state, part } of scene.changes) looks.set(part ? `${scene.place} ${what}` : what, state);
	}
	if (input.captions !== undefined && typeof input.captions !== "boolean") problems.push("captions: true or false");
	const { alive = 1 } = input, lively = typeof alive === "number" && alive >= 0 && alive <= 2;
	if (!lively) problems.push("alive: 0 (still between actions) to 2 (restless), 1 when left out");
	return { animation: { names, lines: spoken.lines, scenes, captions: input.captions !== false, alive: lively ? alive : 1, length: end }, problems };
}

/** So many parts are listed when one is not found. */
const MOST_PARTS = 40;

/** Nobody bends down for a thing: it comes into their hand. */
const picksUp = (what: string) => `: ${what} stands in the scene, and nobody can pick it up there. Take it out of the scene's things, and it is in their hand from {"do": "take-out", "what": ${JSON.stringify(what)}} on`;

/** What an action is done to, and with: `held` follows who holds what. Left out, it is the only other person there. */
function aimAction(action: Action, aim: unknown, known: Known): ReturnType<typeof aimed> {
	// Taken out of the machine it was put into, as anybody would say it.
	const { inside, stands } = known, put = action.do === "take-out" ? inside.get(action.what!) : undefined;
	return put && stands.some((each) => each.what === put.name) ? aimed({ ...action, do: "take", arms: armsOf("take", undefined, undefined) }, put.at, known) : aimed(action, aim, known);
}
type Known = Parameters<typeof aimed>[2];
function aimed(action: Action, aim: unknown, { here, held, passed, inside, partsOf, spots, eye = { x: 0, y: 1.6, z: 6 }, stands, holdable, time, last }: { eye?: { x: number; y: number; z: number }; /** Who got what they hold from whom. */ passed: Map<string, string>; /** What was put into what stands there, and into which part of it. */ inside: Map<string, { name: string; at: string }>; /** When the scene ends, from its start. */ last: number; /** The named parts of a thing that stands there. */ partsOf: (thing: string) => readonly string[]; stands: readonly Stands[]; holdable: readonly string[]; here: readonly string[]; held: Map<string, string | undefined>; spots: Record<string, { x: number; z: number; looks?: { x: number; y: number; z: number } }>; time: number }): { action: Action; hands: string[] } | { problem: string } | { /** It happened already. */ done: true } {
	const { who, do: what } = action, mine = held.get(who), others = here.filter((name) => name !== who), at = time.toFixed(1);
	if (what === "take-out") {
		const other = !(PROPS as readonly string[]).includes(action.what!) && ([...held].find(([name, thing]) => name !== who && thing === action.what)?.[0] ?? (stands.some((each) => each.what === action.what) ? "the scene" : undefined));
		if (other) return { problem: other === "the scene" ? picksUp(action.what!) : `: there is one ${action.what}, and ${other} has it at ${time.toFixed(1)} s` };
		held.set(who, action.what);
	}
	if (what === "take-out" || what === "put-away") passed.delete(who);
	if (what === "put-away") held.set(who, undefined);
	if (what === "type" && hasScreen(mine)) return { action: { ...action, what: mine }, hands: [who] };
	if (!isTogether(what) && what !== "point") return { action, hands: [who] };
	const lacks = `: ${who} holds nothing at ${at} s. Give them holds in cast, or take-out before`;
	if (what === "show") {
		const to = aim === undefined ? "camera" : [...others, "camera"].find((each) => each.toLowerCase() === String(aim).toLowerCase());
		if (!mine) return { problem: lacks };
		if (!to) return { problem: `.at: nobody called ${JSON.stringify(aim)} is there to show it to. Pick one of ${[...others, "camera"].join(", ")}` };
		return { action: { ...action, what: mine, at: to === "camera" ? eye : { who: to } }, hands: [who] };
	}
	if (what === "check") return mine ? { action: { ...action, what: mine }, hands: [who] } : { problem: lacks };
	const things = [...held].flatMap(([, thing]) => thing ?? []), exchange = what === "offer" || what === "give" || what === "take";
	const there = stands.map((each) => each.what);
	if (what === "insert" && !mine) return { problem: lacks };
	if (what === "insert" && !there.length) return { problem: ": nothing stands in this scene to put it into. Name it in things, and put it in things of the scene" };
	const thing3 = what === "take" ? [...inside].find(([, put]) => aim === undefined ? !others.length : [put.name, put.at].some((each) => each.toLowerCase() === String(aim).toLowerCase()) || (String(aim).includes(".") && String(aim).split(".")[0].toLowerCase() === put.name.toLowerCase())) : undefined;
	if (thing3) {
		if (mine) return { problem: `: ${who} already holds the ${mine}. They put-away first` };
		// It takes longer than what somebody takes out of a pocket.
		const ends = Math.max(action.to, action.from + 0.9);
		if (ends > last + 0.05) return { problem: `: take needs 0.9 s, and the scene ends at ${(time - action.from + last).toFixed(1)} s. Start earlier` };
		inside.delete(thing3[0]);
		held.set(who, thing3[0]);
		passed.delete(who);
		const [name, part] = [thing3[1].name, thing3[1].at.slice(thing3[1].name.length + 1)], spot = spots[stands.find((each) => each.what === name)!.at];
		return { action: { ...action, to: Math.min(last, ends), what: thing3[0], at: { x: spot?.x ?? 0, y: 1, z: spot?.z ?? 0, thing: name, ...(part && { part }) } }, hands: [who] };
	}
	const list = exchange || what === "hit" ? others : what === "insert" ? there : what === "tap" ? [...others, ...things, ...there] : [...others, ...things, ...there, ...Object.keys(spots), "camera"];
	if (aim === undefined) {
		if (what === "point") return { action, hands: [who] };
		aim = what === "insert" ? (there.length === 1 ? there[0] : undefined) : what === "tap" ? things[0] ?? there[0] ?? (others.length === 1 ? others[0] : undefined) : others.length === 1 ? others[0] : undefined;
	}
	const among = (wanted: unknown) => list.find((each) => each === wanted) ?? list.find((each) => each.toLowerCase() === String(wanted).toLowerCase());
	// Machine.Slot: a part of what stands there.
	const [, whole, asked] = /^([^.]+)\.(.+)$/.exec(among(aim) ? "" : String(aim)) ?? [], base = whole === undefined ? undefined : there.find((each) => each === among(whole)), name = base ?? among(aim);
	const names = base ? partsOf(base) : [], part = base ? partNamed(names, asked) : undefined;
	if (base && !part) return { problem: `.at: ${names.length ? `${base} has no part ${JSON.stringify(asked)}, or several. Pick one of ${names.slice(0, MOST_PARTS).map((each) => `${base}.${each}`).join(", ")}${names.length > MOST_PARTS ? " …" : ""}` : `the file of ${base} names no parts; use ${base} alone`}` };
	if (!name) {
		const prop = holdable.find((each) => each === named(aim, holdable)), empty = what === "take" ? there.find((each) => String(aim).split(".")[0].toLowerCase() === each.toLowerCase()) : undefined;
		if (empty) return { problem: String(aim).includes(".") ? `: nothing was put into ${empty} before ${at} s. insert puts what they hold into it` : `${picksUp(empty)}. And nothing was put into it before ${at} s` };
		return { problem: `.at: ${aim === undefined ? "missing" : prop && !exchange ? `nobody holds a ${prop} at ${at} s` : `no ${JSON.stringify(aim)}`}. ${list.length ? `Pick one of ${[...new Set(list)].join(", ")}` : "Nobody else is in this scene"}` };
	}
	if (exchange) {
		const [giver, taker] = what === "take" ? [name, who] : [who, name], thing = held.get(giver);
		// Taken by the one who was just given it, or the other way round: the same thing told from both sides.
		if (!thing && what !== "offer" && held.get(taker) && passed.get(taker) === giver) return { done: true };
		if (!thing) return { problem: what === "take" ? `: ${name} holds nothing at ${at} s to take. Give them holds in cast, or take-out before` : lacks };
		if (what !== "offer") {
			if (held.get(taker)) return { problem: `: ${taker} already holds the ${held.get(taker)}. They put-away first` };
			held.set(giver, undefined);
			held.set(taker, thing);
			passed.set(taker, giver);
			passed.delete(giver);
		}
		return { action: { ...action, at: { who: name }, what: thing }, hands: what === "offer" ? [who] : [who, name] };
	}
	const at3 = stands.find((each) => each.what === name);
	if (what === "insert") { held.set(who, undefined); passed.delete(who); inside.set(mine!, { name, at: part ? `${name}.${part}` : name }); }
	if (at3) return { action: { ...action, ...(what === "insert" && { what: mine }), at: { x: spots[at3.at]?.x ?? 0, y: 1, z: spots[at3.at]?.z ?? 0, thing: name, ...(part && { part }) } }, hands: [who] };
	const spot = spots[name], thing = things.find((each) => each === name), holder = [...held].filter(([, each]) => each === thing).map(([each]) => each);
	// Of several, somebody else's: that is what one looks at.
	const target: Target = here.includes(name) ? { who: name, ...(what === "lean-in" && hasScreen(held.get(name)) && { what: held.get(name) }) } : thing ? { who: holder.find((each) => each !== who) ?? who, what: thing } : name === "camera" ? eye : spot.looks ?? { x: spot.x, y: 1, z: spot.z };
	return { action: { ...action, at: target }, hands: [who] };
}

/** The scenes in which nothing is said: whoever asked for them wants to see them, so their silence stays. */
export const silentScenes = ({ scenes, lines }: Animation): Part[] => scenes.filter(({ from, to }) => !lines.some(({ words }) => words.some(({ start }) => start >= from - 0.05 && start < to))).map(({ from, to }) => ({ from, to }));

/** The animation once only `parts` of the recording are left. `spread`: the times of its words are a guess from the lines. */
export function squeezeAnimation(animation: Animation, parts: readonly Part[], spread = false): Animation {
	const at = (time: number) => timeAfter(parts, time), length = frame(at(animation.length));
	const lines = animation.lines.map((line): Line => {
		const from = at(line.from), to = Math.max(from + 0.04, at(line.to));
		return { ...line, from, to, words: spread ? spreadWords(line.words.map(({ text }) => text).join(" "), from, to) : line.words.map(({ text, start, end }) => ({ text, start: at(start), end: Math.max(at(start) + 0.04, at(end)) })) };
	});
	const scenes = animation.scenes.map((scene, i): Scene => {
		const from = i ? frame(at(scene.from)) : 0, to = i === animation.scenes.length - 1 ? length : frame(at(scene.to)), here = (time: number) => Math.min(to - from, Math.max(0, at(scene.from + time) - from));
		// A gesture keeps its length over a cut, up to the next one of the same hands.
		const actions = scene.actions.map((action, order): Action => {
			// A hit lands where its word is now: with the pause before it gone, it starts in what is left, not at the cut.
			// (With less than a hit needs before its word in what is left of the scene, it lands that much after it.)
			if (action.do === "hit") {
				const lands = Math.max(HIT_ROOM, here(action.from + HIT_LANDS));
				return { ...action, from: lands - HIT_LANDS, to: Math.max(here(action.to), Math.min(to - from, lands + 0.25)) };
			}
			const starts = Math.max(0, Math.min(here(action.from), to - from - 0.15)), next = scene.actions.slice(order + 1).find((each) => each.who === action.who && each.arms.some((arm) => action.arms.includes(arm)));
			return { ...action, from: starts, to: Math.max(here(action.to), starts + 0.15, Math.min(to - from, starts + action.to - action.from, next ? here(next.from) : Infinity)) };
		});
		const shots = scene.shots?.reduce<Shot[]>((kept, shot) => {
			const starts = kept.length ? here(shot.from) : 0, last = kept.at(-1);
			if (last && to - from - starts < SHORTEST_SHOT) return kept;
			// What was seen only while nobody spoke is gone with the pause.
			if (last && starts - last.from < SHORTEST_SHOT) kept.pop();
			return [...kept, { ...shot, from: kept.length ? starts : 0 }];
		}, []) ?? null;
		shots?.forEach((shot, order) => { shot.to = shots[order + 1]?.from ?? to - from; });
		return { ...scene, from, to, actions, shots };
	});
	return { ...animation, lines, scenes, length };
}

/** A name as the list has it, however it is written. */
const named = (value: unknown, list: readonly string[]) => (typeof value === "string" ? list.find((each) => each.toLowerCase() === value.toLowerCase()) ?? value.charAt(0).toUpperCase() + value.slice(1) : value);
const BOTH: readonly Side[] = ["R", "L"];
/** What need not be seen: how one stands and where one looks. */
const UNSEEN: ReadonlySet<ActionName> = new Set(["relax", "sit", "stand", "turn", "look", "feel", "walk", "run", "take-out", "put-away"]);
/** The arms an action needs, so that two things at once can be done with one each. */
function armsOf(name: ActionName, own: ReturnType<typeof gestureOfMove> | undefined, side: Manner["side"]): readonly Side[] {
	const flip = (arms: readonly Side[]) => (side === "left" ? arms.map((arm): Side => (arm === "R" ? "L" : "R")) : arms);
	if (own) return flip(own.arms);
	if (name === "take-out" || name === "put-away" || (isTogether(name) && TOGETHER[name].hands)) return BOTH;
	const known: Gesture | undefined = (GESTURE_NAMES as readonly string[]).includes(name) ? gesture(name as GestureName) : undefined;
	return !known?.hands ? [] : known.arm ? flip(["R"]) : BOTH;
}
/** A pose it leaves behind, until its arms do something else. */
const staysPut = ({ do: what, own, ends }: Action) => what !== "relax" && !(ends && !isTogether(what)) && (own ? own.stays === true : isTogether(what) ? "stays" in TOGETHER[what] : (GESTURE_NAMES as readonly string[]).includes(what) && gesture(what as GestureName).stays === true);
/** As on a stage: whoever looks to the side is turned a little to the viewer, so the face is seen. */
const cheat = (heading: number, most: number) => (Math.abs(heading) > most && Math.abs(heading) < 125 ? Math.sign(heading) * most : heading);

/** How the ids of the things start that somebody takes up first in a scene that was there. */
export const heldBy = (id: string, who: string) => `${id}-${who.toLowerCase()}-thing-`;

/** What each character ever holds: the parts its model needs. */
export function propsUsed({ scenes }: Animation): Map<string, PropName[]> {
	const used = new Map<string, Set<string>>();
	const add = (who: string, prop: string | undefined) => { if (prop) used.set(who, (used.get(who) ?? new Set()).add(prop)); };
	for (const { cast, actions } of scenes) {
		for (const { who, holds } of cast) add(who, holds);
		for (const { who, do: does, what, at } of actions) { add(who, what); if ((does === "give" || does === "take") && at && "who" in at) add(at.who, what); }
	}
	return new Map([...used].map(([who, props]) => [who, PROPS.filter((prop) => props.has(prop))]));
}

/** The things made elsewhere that somebody holds at some time; the others only stand there. */
export const thingsHeld = ({ scenes }: Animation): Set<string> => new Set(scenes.flatMap(({ cast, actions }) => [...cast.map(({ holds }) => holds), ...actions.map(({ what }) => what)]).filter((what): what is string => !!what && !(PROPS as readonly string[]).includes(what)));

/** A part a face of stickers has beside its joints (face-mask.ts): an eye, one of its looks, the pupil of that look, something extra. */
const STICKER_PART = /^(Eye[RL](_\w+)?|Pupil[RL]_\w+|Extra_\w+)$/;

/** The mouths a character has for feelings, and the rest it can put on its face. */
export const wardrobeOf = (own?: Pick<OwnCharacter, "joints"> & Partial<Pick<OwnCharacter, "rest" | "stickers">>): Wardrobe => ({ mouths: own ? [...own.joints].flatMap((name) => (name.startsWith("Mouth_") && name !== own.rest ? [name.slice(6)] : [])) : BLOCKY_MOUTHS, ...(own?.rest && { rest: own.rest }), ...(own?.stickers && { stickers: own.stickers }) });

/** A model as a new file or as media of the project. */
type Source = Pick<AgentElement, "asset" | "mediaId">;
type Assets = { character: (name: string) => Source & { /** Somebody else's model (own-character.ts). */ own?: Pick<OwnCharacter, "joints" | "neck" | "hips" | "head"> & Partial<Pick<OwnCharacter, "pupils" | "stickers" | "rig" | "rest" | "legs" | "skull">> }; place: (name: string, light: LightName) => Source & { /** Its triangles, all of them or in parts, for the camera to see past them. */ shape?: Float32Array | readonly Float32Array[] | null }; thing?: (name: string) => Source & { own: OwnThing; shape?: Float32Array | null; /** Its other looks: another model that stands as it does, or parts of its own that go and come. */ states?: Readonly<Record<string, { model?: Source & { own: OwnThing }; hide?: readonly string[]; show?: readonly string[] }>> }; sky: (name: SkyName) => Source; /** How long a sound file is that is heard as a hit lands, in seconds; left out, no hit has a sound. */ sound?: (path: string) => number };
/** So long before its end a hand shot may give way to the next one, in seconds. */
const TURNS_AWAY = 0.6;
type Built = { scenes: AgentElement[]; captions: AgentElement[]; shots: { at: number; shot: ShotName; on: string[] }[]; notes: string[]; /** What somebody does and no shot shows, each with its second. */ unseen: string[] };

/** How bent a wrist may be, in degrees, before another place to stand is tried, and how many are. */
const EASY = 22, STANCES = 8;
/** The timeline of an animation without problems. `id` starts every agent_id, so making it again replaces it; `start`: where it goes. */
export function buildAnimation(animation: Animation, { canvas, assets, id, start = 0 }: { canvas: { width: number; height: number }; assets: Assets; id: string; start?: number }): Built {
	const pixels = canvas.height / CANVAS_UNITS, notes: string[] = [], unseen: string[] = [], shown: Built["shots"] = [];
	const props = propsUsed(animation);
	/** The triangles of something that stands in a scene, worked out once. */
	const solidsAt = new Map<string, Solid>(), solidAt = (scene: Scene, { what, at, faces }: Scene["things"][number]): Solid | undefined => {
		const key = `${scene.label} ${what}`, { own, shape } = assets.thing!(what);
		if (shape && !solidsAt.has(key)) solidsAt.set(key, solidOf(shape, what, standing(own, scene.set.spots[at], headingOf({ faces })), own.scale));
		return solidsAt.get(key);
	};
	/** Where a finger that goes straight to this place gets to what is there: something may lean back behind its front edge. */
	const onSurface = (point: Point, solid: Solid | undefined): Point => {
		const { x, y, z, front } = point, off = (by: number): Vec3 => [x + front[0] * by, y, z + front[2] * by], met = solid && meets([solid], off(0.01), off(-0.2));
		return met ? { ...point, x: met[0], z: met[2] } : point;
	};
	const make = (described: Scene, index: number, stances: { picks: ReadonlyMap<string, number>; strains: Map<string, () => number>; /** Only how the arms do, without fingers, faces and a camera. */ trial?: boolean }): AgentElement | null => {
		// What stands there is touched and looked at where its front is.
		const scene = { ...described, actions: described.actions.map((action) => { const at = action.at, whole = at && "thing" in at ? described.ground?.points[at.thing!] : undefined, point = whole && at && "part" in at ? whole.parts?.[at.part!] ?? whole : whole, stands = !point && at && "thing" in at ? described.things.find(({ what }) => what === at.thing) : undefined; if (point) { const { x, y, z, front } = point; return { ...action, at: { x, y, z, front } }; } if (!stands) return action; const { own } = assets.thing!(stands.what), box = at && "part" in at ? own.parts?.get(at.part!) : undefined, spot = described.set.spots[stands.at]; const before: Point = box ? { ...partFront(own, box, spot, headingOf(stands)), size: Math.min(...[0, 1, 2].map((i) => box.to[i] - box.from[i]).sort((a, b) => b - a).slice(0, 2)) * own.scale } : frontOf(own, spot, headingOf(stands)); return { ...action, at: action.do === "tap" ? onSurface(before, solidAt(described, stands)) : before }; }) };
		const length = frame(scene.to - scene.from), { ground } = scene, place = scene.set, spots: Ground["spots"] = ground?.spots ?? place.spots, key = `${id}-scene-${index + 1}`;
		const lines = animation.lines.filter(({ from, to }) => to > scene.from + 0.05 && from < scene.to - 0.05).map((line): Line => ({
			...line, from: Math.max(0, line.from - scene.from), to: Math.min(length, line.to - scene.from),
			words: line.words.filter((word) => word.start >= scene.from - 0.05 && word.start < scene.to - 0.05).map((word) => ({ ...word, start: Math.max(0, word.start - scene.from), end: Math.min(length, word.end - scene.from) })),
		}));
		const space = (what: string) => (isProp(what) ? propSpace(what) : assets.thing!(what).own.space);
		const ownOf = (what: string) => assets.thing!(what).own;
		const stage = new Map<string, Player & { low: { from: number; low: boolean }[]; held: { from: number; what?: string }[] }>(), reaches: { reach: Reach; action: Action }[] = [];
		const spotOf = (name: string) => spots[name], headOf = (who: string) => assets.character(who).own?.head ?? 1;
		// Large heads need more room than the spots have between them.
		const stands = ground ? scene.cast.map(({ at }) => spotOf(at)) : roomFor(scene.cast.map(({ who, at }) => ({ place: spotOf(at), head: headOf(who), stays: spotOf(at).sit === true || Math.abs(spotOf(at).x) > 4 })));
		const heading = (who: string, faces: string, at: (name: string) => { x: number; z: number }): number => {
			if (Object.hasOwn(HEADINGS, faces)) return HEADINGS[faces as keyof typeof HEADINGS];
			const from = at(who), to = at(faces);
			return cheat(Math.round((Math.atan2(to.x - from.x, to.z - from.z) * 180) / Math.PI), 72);
		};
		for (const [order, { who, at, faces, holds }] of scene.cast.entries()) {
			const spot = stands[order], others = scene.cast.filter((each) => each.who !== who).map((each) => spotOf(each.at)).filter(({ x }) => Math.abs(x) < 4);
			// Nobody said: half to the others, and half to the viewer, who wants to see the face.
			const middle = others.length ? { x: others.reduce((sum, { x }) => sum + x, 0) / others.length, z: others.reduce((sum, { z }) => sum + z, 0) / others.length } : null;
			const towards = middle ? Math.max(-48, Math.min(48, (Math.atan2(middle.x - spot.x, Math.abs(middle.z - spot.z) + 0.6) * 180) / Math.PI)) : 0;
			const turned = faces ? heading(who, faces, (name) => spotOf(scene.cast.find((each) => each.who === name)?.at ?? at)) : (ground || !middle ? spotOf(at).turned : undefined) ?? Math.round(towards);
			const { own } = assets.character(who), low = [{ from: 0, low: spot.sit === true }];
			const body = new Body(length, { x: spot.x, z: spot.z, y: spotOf(at).y, turned }, { ...(spotOf(at).sit && SIT), ...(holds && CARRY) }, index * 1.7 + order * 2.3, { rig: own?.rig ?? BLOCKY_RIG, legs: own?.legs ?? legsOf(own?.hips), skull: own?.skull, alive: animation.alive });
			stage.set(who, { body, head: own?.head ?? 1, holds, low, space, own: ownOf, over: new Map(), held: [{ from: 0, what: holds }], puts: [], pulls: [], grips: [], lines: [], sits: (time) => low.reduce((sits, step) => (step.from <= time ? step.low : sits), false) });
		}

		const here = (name: string) => stage.get(name)!.body;
		const speaks = lines.filter(({ who }) => stage.has(who));
		const doing = (who: string, from: number, to: number) => scene.actions.filter((action) => action.who === who && action.from < to - 0.05 && action.to > from + 0.05);
		// Everything in the order it happens, as a gesture ends in the pose the ones before it left.
		const events: { at: number; run: () => void }[] = [];
		for (const { who, from, to, words } of speaks) events.push({ at: from, run: () => {
			const { body, holds, low } = stage.get(who)!, loud = doing(who, from, to).some((action) => action.do === "shout");
			const acts = doing(who, from, to).some((action) => action.arms.length > 0), head = doing(who, from, to).some((action) => action.own || ["nod", "shake-head", "laugh", "shout", "angry"].includes(action.do));
			if (!head) speak(body, words.map(({ start }) => start), Math.min(length, to + 0.15), { hands: !acts && !holds && !low.at(-1)?.low && !stays(who, from) });
			mouth(body, words, loud);
			for (const [name, { body: other }] of stage) {
				if (name === who || other.looksAt(from, to) || doing(name, from, to).some((action) => action.do !== "sit")) continue;
				// Whoever listens looks at who speaks, but not so far that the viewer sees only an ear.
				const me = other.placeAt(from), them = body.placeAt(from), away = (Math.atan2(them.x - me.x, them.z - me.z) * 180) / Math.PI - other.headingAt(from);
				other.pose(from + 0.12, { head: [2, Math.max(-14, Math.min(14, ((((away + 180) % 360) + 360) % 360) - 180)), 2] });
				other.back(Math.min(length, to + 0.1), "head");
			}
		} });
		const stays = (who: string, from: number) => BOTH.some((arm) => { const last = scene.actions.filter((action) => action.who === who && action.from <= from && action.arms.includes(arm)).at(-1); return !!last && staysPut(last); });
		const involves = (action: Action, who: string) => action.who === who || ((action.do === "give" || action.do === "take") && !!action.at && "who" in action.at && action.at.who === who);
		const hold = (who: string, time: number, what: string | undefined) => { const mine = stage.get(who)!; mine.holds = what; mine.held.push({ from: time, what }); for (const prop of props.get(who) ?? []) mine.body.set(`part.${prop}.visible`, time, prop === what); };
		const directed = (action: Action) => ({
			length, hold, player: (name: string) => stage.get(name)!, players: () => stage.values(), watch: (reach: Reach) => { reaches.push({ reach, action }); },
			stance: (strain: () => number) => { stances.strains.set(action.label, strain); return stances.picks.get(action.label) ?? 0; },
			face: (who: string, time: number, { x, z }: { x: number; z: number }, most = 60, least = 14) => {
				const { body, sits } = stage.get(who)!, wanted = cheat(Math.round((Math.atan2(x - body.x, z - body.z) * 180) / Math.PI), most);
				const by = Math.abs(((((wanted - body.turned) % 360) + 540) % 360) - 180);
				// Half a turn takes a while: they set off sooner.
				if (!sits(time) && by > least) body.turn(Math.max(0, time - Math.max(0, by - 70) / 420), wanted);
			},
			free: (who: string, after: number) => {
				if (action.ends) return action.to;
				const next = scene.actions.find((each) => each !== action && each.from > after && involves(each, who) && (each.arms.length > 0 || each.do === "walk" || each.do === "run"));
				return next ? Math.min(length, next.from + (next.do === "give" || next.do === "take" ? 0.54 : next.arms.length ? 0.12 : 0)) : length;
			},
		});
		// A pose that would stay ends where it was asked to, before anything that begins then.
		const ending = new Map<Action, (time: number) => void>();
		for (const action of scene.actions) if (action.ends && !["sit", "stand", "relax"].includes(action.do) && staysPut({ ...action, ends: undefined })) events.push({ at: action.to - 1e-3, run: () => ending.get(action)?.(action.to) });
		for (const action of scene.actions) events.push({ at: action.from, run: () => {
			const mine = stage.get(action.who)!, { body } = mine, { from, to } = action;
			const facing = (faces: string) => heading(action.who, faces, (name) => ({ x: here(name).x, z: here(name).z }));
			if (action.do === "walk" || action.do === "run") {
				// To somebody: up to them, not into them.
				const them = ground && [...stage].find(([name]) => name === action.spot && name !== action.who)?.[1], from2 = Math.hypot(body.x - (them?.body.x ?? 0), body.z - (them?.body.z ?? 0)) || 1, near = them ? apartOf(headOf(action.who), headOf(action.spot!)) : 0;
				const asked = them ? { x: them.body.x + ((body.x - them.body.x) * near) / from2, z: them.body.z + ((body.z - them.body.z) * near) / from2 } : ground && action.spot === action.who ? { x: body.start.x, z: body.start.z } : spotOf(action.spot!), others = [...stage].filter(([name]) => name !== action.who), target = { ...asked, ...others.reduce((spot, [name, { body: other }]) => {
					const near = apartOf(headOf(action.who), headOf(name)), apart = Math.hypot(spot.x - other.x, spot.z - other.z);
					return apart < near && apart >= 0.55 && !asked.sit ? { x: other.x + ((spot.x - other.x) * near) / apart, z: other.z + ((spot.z - other.z) * near) / apart } : spot;
				}, { x: asked.x, z: asked.z }) }, taken = [...stage].find(([name, { body: other }]) => name !== action.who && Math.hypot(other.x - target.x, other.z - target.z) < 0.55);
				if (taken) notes.push(`${action.label}: ${taken[0]} is already at ${action.spot}`);
				if (mine.low.at(-1)?.low) { gesture("stand").act(body, from, from + 0.3, [], !!mine.holds); mine.low.push({ from, low: false }); }
				body.turn(from, cheat((Math.atan2(target.x - body.x, target.z - body.z) * 180) / Math.PI, 80));
				body.go(from, to, target.x, target.z, action.do === "run");
				if (action.faces) body.turn(to, facing(action.faces));
				// To a thing of the place: they look at it.
				else if (!ground && spotOf(action.spot!).turned !== undefined) body.turn(to, spotOf(action.spot!).turned!);
				else if (Math.abs(target.x) < 4) body.turn(to, Math.max(-48, Math.min(48, -target.x * 40)));
				if (target.sit) { body.settle(to, SIT); mine.low.push({ from: to, low: true }); }
				return;
			}
			if (action.do === "feel") return;
			if (action.do === "turn") { body.turn(from, facing(action.faces!)); return; }
			if (action.do === "take-out" || action.do === "put-away") {
				if (action.do === "put-away" && !mine.holds) notes.push(`${action.label}: ${action.who} holds nothing`);
				if (action.do === "take-out" && mine.holds && mine.holds !== action.what && mine.holds === mine.held[0].what && !scene.actions.some((each) => each.who === action.who && each.from > from && each.what === mine.holds)) unseen.push(`${Math.round((start + scene.from + from) * 100) / 100} s: ${action.who} takes out the ${action.what}, so the ${mine.holds} is gone from their hand. To have it again later: {"who": ${JSON.stringify(action.who)}, "do": "take-out", "what": ${JSON.stringify(mine.holds)}, "when": …}.`);
				hold(action.who, from + 0.06, action.what);
				turnOver(mine, action.what, Math.max(0, from - 0.5), 0);
				if (action.what) gesture("hold-up").act(body, from, to, [], true); else gesture("relax").act(body, from, to, [], false);
				return;
			}
			if (action.do === "type" && action.what) { typeOn(directed(action), { ...action, what: action.what }); return; }
			if (isTogether(action.do)) { actTogether(directed(action), action.do, action); return; }
			if ((action.do === "hold-out" || action.do === "hold-up") && !mine.holds && !action.hand) notes.push(`${action.label}: ${action.who} holds nothing; give cast holds, or take-out first`);
			// Shown to the viewer, when nobody else is there to see it.
			if (action.do === "hold-up" && mine.holds && !action.faces && stage.size === 1 && !mine.sits(from) && Math.abs(body.turned) > 35) body.turn(Math.max(0, from - 0.15), Math.sign(body.turned) * 20);
			if (action.do === "hold-out" || action.do === "hold-up") turnOver(mine, mine.holds, from - 0.1, 0);
			// Up there its front looks to the viewer, not to the sky.
			if (action.do === "hold-up" && pinches(mine, mine.holds)) showThin(mine, from, directed(action).free(action.who, from), [0, 0.2, 1], [1, 0, 0]);
			const words = speaks.filter(({ who }) => who === action.who).flatMap((line) => line.words).filter(({ start }) => start >= from - 0.1 && start < to).map(({ start }) => start);
			if (action.faces) body.turn(from, facing(action.faces));
			const { speed = 1 } = action.manner ?? {}, mover = inManner(body, from, action.manner ?? {}), of = (time: number) => from + (time - from) * speed;
			if (action.ends) ending.set(action, mover.undo);
			(action.own ?? gesture(action.do)).act(mover, from, of(to), words.map(of), !!mine.holds);
			if (action.do === "point") pointAt(directed(action), action, action.arms[0]);
			if (action.do === "sit" || action.do === "stand") mine.low.push({ from, low: action.do === "sit" });
		} });
		events.sort((a, b) => a.at - b.at).forEach(({ run }) => run());
		for (const [order, [name, { body, held }]] of [...stage].entries()) {
			const { own } = assets.character(name);
			const asked = scene.actions.find((action) => action.who === name && action.hand);
			if (asked && !(own && hasFingers(own.joints))) notes.push(`${asked.label}: the model of ${name} has no fingers, so nobody sees hand: ${asked.hand}`);
			// What stands on a palm needs it level, whatever the arm does, and a handle lies in fingers that look down.
			for (const [i, { from, what }] of held.entries()) { const freely = what && !isProp(what) ? assets.thing!(what).own.free?.grip : undefined; if (freely === "palm" || (freely && body.rig.digits)) body.carries({ side: "R", from: from - 0.2, to: held[i + 1]?.from ?? length, way: (frame) => ({ point: turned(turnOf(0, body.headingOn(frame), 0), [0, 0, 1]), palm: [0, freely === "palm" ? 1 : -1, 0] }) }); }
			if (own && !stances.trial) moveFingers(body, own.joints, {
				seed: index * 1.9 + order * 0.7, talks: speaks.filter(({ who }) => who === name),
				doing: scene.actions.filter((action) => action.who === name && (action.arms.length > 0 || action.do === "run" || action.hand)).map((action) => ({ do: action.do, from: action.from, to: action.to, ...(action.hand && { hand: action.hand }), arms: action.do === "run" ? BOTH : action.arms.length ? action.arms : ["R"], flips: action.manner?.side === "left", stays: staysPut(action) })),
				grips: stage.get(name)!.grips,
				held: held.flatMap(({ from, what }, i) => (what ? [{ from, to: held[i + 1]?.from ?? length, ...(pinches(stage.get(name)!, what) ? { shape: pinching(pinchAround(body.rig.pinch!, thickOf(what, space(what)))), opens: pinching(pinchAround(body.rig.pinch!, thickOf(what, space(what))), 1) } : { shape: !isProp(what) && assets.thing!(what).own.free?.grip === "palm" ? TRAY : body.rig.digits ? around(body.rig.digits, !isProp(what) && assets.thing!(what).own.free ? [handleIn(body.rig.digits)] : solidsIn(space(what), body.rig)) : grip(thickOf(what, space(what)), body.rig.hand) }) }] : [])),
			});
		}
		const worn = new Map<string, EyesWorn[]>();
		if (!stances.trial) for (const [name, { body, head }] of stage) {
			const mine = scene.actions.filter(({ who }) => who === name), first = scene.cast.find(({ who }) => who === name)?.face;
			// What a gesture shows passes, and a pose that stays shows it for a while; what was asked for stays until the next.
			const passing = mine.flatMap(({ do: does, from, to, face }): Felt[] => (FELT[does] && !face ? [{ from, to: does === "shocked" || does === "head-down" ? Math.min(length, from + 2.2) : to, face: FELT[does] }] : []));
			const felt = changesOf([...(first ? [{ from: 0, face: first }] : []), ...mine.flatMap(({ from, face }) => (face ? [{ from, face }] : []))], passing, length);
			worn.set(name, wear(body, felt, { ...wardrobeOf(assets.character(name).own), talks: body.shows("part.Mouth.positionZ"), head }));
		}
		keepApart([...stage.values()].map(({ body, sits }) => ({ body, stays: sits })));
		if (stances.trial) return null;
		// Large heads keep further apart than short arms go, and make what is missing look small.
		// A finger is on what it taps or it is not, and on that key and not the next one; a whole hand is as good as there a little before.
		for (const { reach: { off = 0, tip }, action } of reaches) if (off > Math.min((tip ? 0.05 : 0.16) * Math.max(1, stage.get(action.who)!.head), tip && action.at && "size" in action.at ? Math.max(0.015, Number(action.at.size) / 2) : 1)) notes.push(`${action.label}: the ${tip ? "finger" : "hand"} stays ${off.toFixed(tip ? 2 : 1)} short of it${action.at && "who" in action.at && stage.get(action.who)!.sits(action.from) ? ", as they sit" : ""}; let them stand nearer`);

		const track = (element: AgentElement, name: string) => ({ ...element, track: { name } });
		const model = (part: string, name: string, source: Source, more: Partial<AgentElement> = {}, turned = 0) => track({
			agent_id: `${key}-${part}`, name, ...source, start: 0, duration: length, model3d: { params: { modelPlacement: "file", modelTexture: "pixel", rotationY: turned } }, ...more,
		} as AgentElement, name);
		const px = pixels * (ground?.scale ?? 1), acting = [
			...[...stage].map(([name, { body }], order) => {
				eyes(body, index + order * 1.3, assets.character(name).own, worn.get(name));
				const at: Vec3 = [body.start.x, body.start.y ?? 0, body.start.z], [x, y, z] = ground ? inThere(ground.where, at) : at, turned = body.start.turned + (ground?.where.turned ?? 0);
				const own = props.get(name) ?? [], held = scene.cast.find(({ who }) => who === name)?.holds;
				const { own: joints, ...source } = assets.character(name), has = (path: string) => { if (path.startsWith("thing.")) return false; const part = /^part\.([^.]+)/.exec(path)?.[1]; return !part || (joints ? joints.joints.has(part) || !!joints.stickers && STICKER_PART.test(part) : !/^(Lid|Pupil|Eyebrow)[RL]$/.test(part)) || (!!joints?.joints.has("HandR") && (own as string[]).includes(part)); };
				return model(`${order + 1}-${name.toLowerCase()}`, name, source, {
					// Its pictures are no skin of large pixels.
					...(joints && { model3d: { params: { modelPlacement: "file", rotationY: turned } } }),
					params: { "transform.positionX": Math.round(x * px), "transform.positionY": Math.round(-y * px), "transform.positionZ": Math.round(z * px), "transform.castShadow": true, ...Object.fromEntries(own.map((prop) => [`part.${prop}.visible`, prop === held])) },
					keyframes: body.keyframes(px, ground?.where).filter(({ path }) => has(path)),
				}, turned);
			}),
			...carried([...stage.values()], length, px, (what) => assets.thing!(what).own, ground && { ...ground.where, scale: ground.scale }).map(({ what, holder, scale, turned: [x, y, z], ...clip }, i) => { const { own: _, shape: __, ...source } = assets.thing!(what); return track({ agent_id: `${ground ? heldBy(id, [...stage].find(([, each]) => each === holder)![0]) : `${key}-thing-`}${what.toLowerCase()}-${i + 1}`, name: what, ...source, model3d: { params: { modelPlacement: "file", modelScale: scale * (ground?.scale ?? 1), rotationX: x, rotationY: y, rotationZ: z } }, ...clip } as AgentElement, what); }),
		];
		// A hit: what is read and what is heard start on the frame it lands on, the first of the frames that stand still.
		const hits: ReturnType<typeof track>[] = [];
		scene.actions.forEach((action, n) => {
			if (action.do !== "hit" || !action.at || !("who" in action.at) || !(action.text || action.sound)) return;
			const lands = hitLands(action.from), left = length - lands, them = stage.get(action.at.who);
			if (!them || left < 2 / RATE) return;
			// Just over their head, small enough to be in the picture of a shot of the two.
			const stands = them.body.placeAt(lands), over: Vec3 = [stands.x, (them.body.start.y ?? 0) + (assets.character(action.at.who).own?.neck ?? NECK) + 0.5 * them.head + 0.2, stands.z + 0.35], [x, y, z] = ground ? inThere(ground.where, over) : over;
			const hit = `${ground ? heldBy(id, action.who) : `${key}-`}hit-${n + 1}`, seconds = action.sound ? assets.sound?.(action.sound) : undefined;
			if (action.text) hits.push(track({
				agent_id: hit, name: action.text, text: action.text, start: lands, duration: Math.min(HIT_READ, left),
				params: { fontFamily: "Montserrat", fontWeight: "bold", fontSize: Math.round(((0.3 * px * 90) / canvas.height) * 100) / 100, color: "#ffffff", "stroke.inner.color": "#000000", "stroke.inner.width": 0.09, "stroke.outer.color": "#c8281e", "stroke.outer.width": 0.22, "transform.positionX": Math.round(x * px), "transform.positionY": Math.round(-y * px), "transform.positionZ": Math.round(z * px), "transform.faceCamera": true, "transform.castShadow": false },
				// Large as it lands, and its own size when everybody moves again.
				keyframes: (["transform.scaleX", "transform.scaleY"] as const).flatMap((path) => [{ path, time: 0, value: 1.5, easing: "linear" as const }, { path, time: 2 / RATE, value: 1 }]),
			}, `Hit ${n + 1}`));
			if (action.sound && seconds) hits.push(track({ agent_id: `${hit}-sound`, name: `Hit ${n + 1}`, asset: { path: action.sound, type: "audio", name: action.sound.split("/").pop()! }, start: lands, duration: Math.min(seconds, left) }, `Hit sound ${n + 1}`));
		});
		// The scene that is there keeps its camera, its lights and its place.
		if (ground) return { agent_id: key, name: key, start: start + scene.from, duration: length, compound: { space: "3d", elements: [...acting, ...hits] } };
		const holderAt = (name: string, time: number) => [...stage.get(name)!.held].sort((a, b) => a.from - b.from).findLast(({ from }) => from <= time)?.what;
		/** The middle of the hand that does something, or else of the right one. */
		const sideAt = (name: string, time: number): Side => {
			const { body } = stage.get(name)!, busy = scene.actions.findLast((action) => action.who === name && action.from < time + 0.4 && action.to > time - 0.2 && action.arms.length === 1);
			return body.points.find(({ from, to }) => time > from - 0.4 && time < to + 0.2)?.side ?? busy?.arms[0] ?? "R";
		};
		const onFrame = ({ frames }: Body, time: number) => Math.max(0, Math.min(frames - 1, Math.round(time * RATE)));
		const handAt = (name: string, time: number) => {
			const { body } = stage.get(name)!, hand = body.from(`Hand${sideAt(name, time)}`, [0, (body.points.some(({ from, to }) => time > from && time < to) ? -0.85 : -0.5) * body.rig.hand, 0], onFrame(body, time));
			// Between the hand and what it holds, or what it puts something into or takes it out of.
			const what = sideAt(name, time) === "R" ? holderAt(name, time) : undefined, used = scene.actions.find(({ who, do: does, at, from, to }) => who === name && (does === "insert" || does === "take") && at && "front" in at && time >= from - 0.3 && time <= to)?.at as Point | undefined;
			const other: Vec3 | undefined = used ? [used.x, used.y, used.z] : !what ? undefined : placeOfTarget({ who: name, what }, (who) => stage.get(who)!)(onFrame(body, time));
			// A finger that taps goes to and fro; the camera stays before what it taps.
			const taps = scene.actions.find(({ who, do: does, at, from, to }) => who === name && does === "tap" && at && "front" in at && time >= from - 0.5 && time <= to + 0.45)?.at as Point | undefined;
			if (taps) return { x: taps.x + taps.front[0] * 0.1, y: taps.y, z: taps.z + taps.front[2] * 0.1 };
			const off = other ? minus(other, hand) : [0, 0, 0] as Vec3, [x, y, z] = add(hand, off, Math.min(0.6, 0.2 / (size(off) || 1)));
			return { x, y, z };
		};
		const armAt = (name: string, time: number) => { const { body } = stage.get(name)!, side = sideAt(name, time); const joints: RigJoint[] = [`Arm${side}`, body.rig.joints[`Forearm${side}`] ? `Forearm${side}` : `Hand${side}`, `Hand${side}`]; return joints.map((joint) => body.from(joint, [0, 0, 0], onFrame(body, time))); };
		/** When a hand of theirs does something, until it lets go of what it gives away or puts in, or holds something. */
		const busyOf = (name: string): { from: number; to: number }[] => {
			const held = [...stage.get(name)!.held].sort((a, b) => a.from - b.from), spans = [
				...held.flatMap(({ from, what }, i) => (what ? [{ from, to: held[i + 1]?.from ?? length }] : [])),
				...scene.actions.filter(({ who, arms }) => who === name && arms.length).map(({ from, to }) => ({ from, to: held.find((each) => !each.what && each.from > from && each.from <= to)?.from ?? to })),
			].sort((a, b) => a.from - b.from);
			return spans.reduce<{ from: number; to: number }[]>((all, span) => { const last = all.at(-1); if (last && span.from <= last.to + 0.05) last.to = Math.max(last.to, span.to); else all.push({ ...span }); return all; }, []);
		};
		const people: Person[] = [...stage].map(([name, { body, sits }]) => ({ busy: busyOf(name), name, neck: assets.character(name).own?.neck, head: assets.character(name).own?.head, at: (time) => body.placeAt(time), facing: (time) => body.headingAt(time), low: sits, hand: (time) => handAt(name, time), holds: (time) => { const what = holderAt(name, time); if (!what) return 0; const { from, to } = space(what); return Math.max(...to.map((value, i) => value - from[i])); }, arm: (time) => armAt(name, time) }));
		const loud = scene.actions.filter((action) => action.do === "shout" || action.do === "shocked").map(({ who, from }) => ({ who, at: from }));
		const solids: Solid[] = ground ? [] : [
			// What is gone all through the scene hides nothing.
			...scene.things.filter(({ what, state }) => state !== "gone" || scene.changes.some((change) => !change.part && change.what === what)).flatMap((thing) => solidAt(scene, thing) ?? []),
			...[assets.place(scene.place, scene.light).shape ?? []].flat().map((shape) => solidOf(shape)),
		];
		/** Where a thing that stands there is, a part of it, or a spot of the place: what a shot can be of. */
		const sightOf = (name: string): Sight | undefined => {
			const around = (corners: readonly Vec3[]) => ({ from: [0, 1, 2].map((i) => Math.min(...corners.map((corner) => corner[i]))) as Vec3, to: [0, 1, 2].map((i) => Math.max(...corners.map((corner) => corner[i]))) as Vec3 });
			const [, base = name, part] = /^([^.]+)\.(.+)$/.exec(name) ?? [], thing = scene.things.find(({ what }) => what === base), spot = spots[name];
			if (thing) {
				const { own } = assets.thing!(base), at = spotOf(thing.at), level = turnOf(0, headingOf(thing), 0), front = turned(level, [0, 0, 1]), [wide, high, deep] = own.size, box = part === undefined ? undefined : own.parts?.get(part);
				const whole = around([-1, 1].flatMap((x) => [0, 1].flatMap((y) => [-1, 1].map((z) => add([at.x, at.y ?? 0, at.z], turned(level, [(x * wide) / 2, y * high, (z * deep) / 2]))))));
				if (!box) return { name, ...whole, front, own: base };
				const { place: zero, turn } = standing(own, at, headingOf(thing));
				return { name, ...around(Array.from({ length: 8 }, (_, corner) => add(zero, turned(turn, [0, 1, 2].map((i) => (corner >> i & 1 ? box.to : box.from)[i]) as Vec3), own.scale))), front, own: base, within: whole };
			}
			if (!spot) return undefined;
			// What a spot is beside, or else where somebody would stand on it.
			if (spot.shows) return { name, from: [...spot.shows[0]], to: [...spot.shows[1]], front: spot.shows[2] ? [...spot.shows[2]] : [0, 0, 1] };
			return spot.looks ? { name, from: [spot.looks.x - 0.45, Math.max(0, spot.looks.y - 0.45), spot.looks.z - 0.45], to: [spot.looks.x + 0.45, spot.looks.y + 0.45, spot.looks.z + 0.45] } : { name, from: [spot.x - 0.55, spot.y ?? 0, spot.z - 0.55], to: [spot.x + 0.55, (spot.y ?? 0) + 1.8, spot.z + 0.55] };
		};
		/** How a thing looks through the scene: from when, which look. */
		const lookOf = (what: string, first: string) => { const steps: { at: number; state: string; pop?: true }[] = [{ at: 0, state: first }]; for (const change of scene.changes) if (!change.part && change.what === what) { if (change.at <= 0) steps[0] = { at: 0, state: change.state }; else if (change.state !== steps[steps.length - 1].state) steps.push(change); } return steps; };
		// The parts of the place that go and come.
		const partly = scene.changes.filter(({ part }) => part), placeKeys = partly.length ? partKeys([...new Set([0, ...partly.map(({ at }) => at)])].map((at) => ({ at, hidden: new Set(partly.filter((change) => change.at <= at).reduce((gone, { what, state }) => { if (state === "gone") gone.add(what); else gone.delete(what); return gone; }, new Set<string>())), ...(partly.some((change) => change.at === at && change.pop) && { pop: new Set(partly.filter((change) => change.at === at && change.pop).map(({ what }) => what)) }) })), length) : [];
		const given = scene.shots && nearerShots(scene.shots, speaks);
		if (given?.cuts.length) notes.push(`${scene.label}: at ${given.cuts.map((at) => (scene.from + at).toFixed(1)).join(" and ")} s the camera goes nearer, as one shot would stand still for several lines. To hold it, give that shot move: "still"`);
		// The whole scene is held by hand: a shot that sways as well would sway twice.
		const sways = scene.held && readHeld(scene.held) ? given?.shots.filter(({ move }) => move === "handheld") ?? [] : [];
		if (sways.length) notes.push(`${scene.label}: held already moves its cameras as a hand does, so move: "handheld" of the shot${sways.length > 1 ? "s" : ""} at ${sways.map((shot) => (scene.from + shot.from).toFixed(1)).join(", ")} s is left out. Use one of the two`);
		const tall = canvas.height > canvas.width, stood = scene.things.map(({ what }) => what);
		// A thing the words name, the first time they do.
		const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""), heard = lines.flatMap(({ words }) => words).sort((a, b) => a.start - b.start);
		const mentions = stood.flatMap((what) => { const want = plain(what), word = want.length > 2 ? heard.findIndex(({ text }) => plain(text) === want || plain(text) === `${want}s`) : -1; return word < 0 ? [] : [{ what, at: heard[word].start, words: heard.slice(word, word + 3).map(({ text }) => text).join(" ") }]; });
		// With nobody there, the scene is of what stands in it.
		const empty = (): Shot[] => [{ shot: stood.length ? "thing" : "wide", on: [], ...(stood.length && { things: stood }), from: 0, to: length, move: "still" }];
		const shots = (given?.shots ?? (people.length ? planShots({ length, people: people.map(({ name }) => name), lines: speaks, loud, first: index === 0, tall, named: mentions, opens: place.rises !== undefined && animation.scenes.findIndex((each) => each.place === scene.place) === index }) : empty())).map((shot): Shot => ({ ...shot, ...(sways.includes(shot) && { move: "still" }) }));
		for (const shot of shots) if (shot.things) shot.sights = shot.things.flatMap((name) => sightOf(name) ?? []);
		// Over the shoulder of a large head there is little left to see, and two of them fill a tall picture side by side.
		const large = tall && people.some(({ head = 1 }) => head > 1.5), beside = (on: readonly string[]): ShotName => (tall && on.length === 2 && !large ? "over-shoulder" : "two");
		if (!given && large) for (const shot of shots) if (shot.shot === "over-shoulder") shot.shot = "two";
		// Of several, the hand that has what goes from one to the other, or the one that does something.
		for (const shot of shots) if (shot.shot === "hand" && shot.on.length > 1) {
			const then = shot.on.flatMap((who) => stage.get(who)!.held.flatMap(({ from: at, what }) => { const giver = what && at > shot.from + 0.1 && at < shot.to - 0.1 ? shot.on.find((name) => name !== who && holderAt(name, at - 0.02) === what) : undefined; return giver ? [{ who, at, giver }] : []; })).sort((a, b) => a.at - b.at);
			if (then.length) { shot.on = [then[0].giver]; shot.then = then.map(({ who, at }) => ({ who, at })); continue; }
			shot.on = [scene.actions.find(({ who, from, to, arms }) => arms.length && shot.on.includes(who) && from < shot.to - 0.2 && to > shot.from + 0.2)?.who ?? shot.on[0]];
		}
		// What nobody sees was asked for in vain: a planned shot shows them after all, and of a given one it is told.
		for (const { who, do: does, at, from, to } of scene.actions) if (!UNSEEN.has(does)) {
			const me = people.find(({ name }) => name === who)!, times = Array.from({ length: Math.max(1, Math.round((Math.min(to, from + 1.5, length) - from) * 10)) }, (_, i) => from + i / 10);
			const missing = new Set<Shot>(), hidden = times.filter((time) => { const shot = shots.findLast((each) => each.from <= time + 1e-6), sees = !shot || (shot.shot === "hand" && (shot.on[0] === who || shot.then?.some((each) => each.who === who) || ((does === "give" || does === "take") && !!at && "who" in at && at.who === shot.on[0]))) || (shot.shot === "over-shoulder" && shot.on.includes(who)) || inPicture(shot, viewOf(shot, people, canvas, place.walls, solids, place.rises), canvas, me.at(time)); if (!sees) missing.add(shot); return !sees; });
			if (hidden.length < times.length * 0.65) continue;
			for (const shot of missing) {
				const on = [...shot.on.filter((name) => name !== who), who];
				if (!given) { if (shot.move !== "jolt") Object.assign(shot, { on, shot: beside(on) }); continue; }
				// One shot of two who stand far apart shows both small, or one of them not at all: then they get their own.
				const mine = me.at(from), both = shot.shot !== "hand" && !shot.on.includes(who) && shot.on.every((name) => { const { x, z } = people.find((each) => each.name === name)!.at(from); return Math.hypot(x - mine.x, z - mine.z) < 3; });
				unseen.push(`${Math.round((start + scene.from + from) * 100) / 100} s: nobody sees ${who} ${does}, as ${shot.on.includes(who) ? `they are out of the picture of the ${shot.shot} shot` : `the ${shot.shot} shot`} from ${Math.round((start + scene.from + shot.from) * 100) / 100} s${shot.on.includes(who) ? "" : ` shows only ${shot.on.join(" and ")}`}. In ${scene.label}.shots ${both ? `give that shot "on": ${JSON.stringify(on)}` : `add {"shot":"close","on":${JSON.stringify(who)}} with the "when" of that ${does}`}.`);
				break;
			}
		}
		// A building is seen whole for a moment, not for as long as people talk before it.
		for (const { shot, from, to } of given ? shots : []) if (shot === "far" && to - from > 3.5) {
			// Best where somebody begins to speak.
			const fits = ({ start }: { start: number }) => start >= from + 1.5 && start < to - 0.8, line = speaks.find(({ words }) => words[0] && fits(words[0])) ?? speaks.find(({ words }) => words.some(fits)), next = line?.words.findIndex(fits) ?? 0;
			if (line) unseen.push(`${Math.round((start + scene.from + from) * 100) / 100}–${Math.round((start + scene.from + to) * 100) / 100} s: the far shot stays for ${(to - from).toFixed(1)} s, too far away to see who speaks. In ${scene.label}.shots add {"shot":"close","on":${JSON.stringify(line.who)},"when":${JSON.stringify(line.words.slice(next, next + 3).map(({ text }) => text).join(" "))}}.`);
		}
		// The room of a building ends behind the camera: from too far away its cut side and the ground outside are seen.
		for (const shot of given && place.walls?.open !== undefined ? shots : []) if (shot.on.length > 1 && (shot.shot === "two" || shot.shot === "wide" || shot.shot === "close") && viewOf(shot, people, canvas, place.walls, solids, place.rises).distance > 10) {
			unseen.push(`${Math.round((start + scene.from + shot.from) * 100) / 100} s: ${shot.on.join(" and ")} stand far apart, so the ${shot.shot} shot is taken from outside the room. In ${scene.label}.shots give that shot "on": ${JSON.stringify(shot.on[0])}, or let them stand side by side, as at left and right.`);
		}
		// Whoever uses a machine is seen from the side, with the machine.
		for (const [order, shot] of shots.entries()) {
			const used = shot.on.length === 1 && (shot.shot === "close" || shot.shot === "hand") ? scene.actions.filter(({ who, do: does, at, from, to }) => who === shot.on[0] && (does === "tap" || does === "insert" || does === "take") && at && "front" in at && Math.min(to, shot.to) - Math.max(from, shot.from) > Math.min(0.5, (shot.to - shot.from) / 2)) : [];
			if (used.length) shot.uses = { ...used[0].at as NonNullable<Shot["uses"]>, taps: used.some(({ do: does }) => does === "tap"), from: used[0].from, to: Math.max(...used.map(({ to }) => to)) };
			// What somebody looks at stays up until the hand does something else.
			if (shot.shot === "hand" && scene.actions.some(({ who, do: does, from }) => who === shot.on[0] && (does === "check" || does === "type") && holderAt(who, from) && Math.min(shot.to, ...scene.actions.filter((next) => next.who === who && next.arms.length && next.from > from).map((next) => next.from)) - Math.max(from, shot.from) > (shot.to - shot.from) / 2)) shot.reads = true;
			// The camera of a hand would go through the body that turns away at the end of it: the next shot begins there.
			const next = shots[order + 1], me = people.find(({ name }) => name === shot.on[0]);
			if (next && me && shot.shot === "hand" && shot.uses) {
				const first = Math.ceil(Math.max(shot.to - TURNS_AWAY, shot.from + SHORTEST_SHOT) * RATE), last = Math.floor(shot.to * RATE), off = (frame: number) => Math.abs(((((me.facing(frame / RATE) - me.facing(first / RATE)) % 360) + 540) % 360) - 180);
				if (first < last && off(last) > 35) for (let frame = first; frame < last; frame++) if (off(frame) > 12) { shot.to = next.from = frame / RATE; break; }
			}
			shown.push({ at: Math.round((scene.from + shot.from) * 100) / 100, shot: shot.shot, on: [...new Set([...(shot.things ?? []), ...shot.on, ...(shot.then ?? []).map(({ who }) => who)])] });
			const idle = given && shot.shot === "hand" && shot.to - shot.from > 0.5 && !people.find(({ name }) => name === shot.on[0])?.busy?.some(({ from, to }) => from < shot.to && to > shot.from - 0.1);
			if (idle) notes.push(`${scene.label}: at ${(scene.from + shot.from).toFixed(1)} s the hand shot shows a hand of ${shot.on[0]} that does nothing and holds nothing until ${(scene.from + shot.to).toFixed(1)} s. Give it something to do then, or another shot`);
			const { blocked, cramped, before } = shot.on.length || shot.things ? viewOf(shot, people, canvas, place.walls, solids, place.rises) : { blocked: false, cramped: undefined, before: undefined };
			const secs = Math.round((start + scene.from + shot.from) * 100) / 100;
			for (const name of new Set((shot.things ?? []).map((thing) => thing.split(".")[0]))) { const stand = scene.things.find(({ what }) => what === name); if (stand && lookOf(name, stand.state ?? "there").findLast(({ at }) => at <= shot.from + 0.02)?.state === "gone") unseen.push(`${secs} s: ${name} is gone then, so the ${shot.shot} shot shows where it stood. Give the shot or the change another time.`); }
			if (shot.things && shot.shot === "inside") { if (typeof blocked === "string") unseen.push(`${secs} s: from inside ${shot.things[0]}, ${blocked === shot.things[0].split(".")[0] ? "its own walls are" : `${blocked} is`} between the camera and ${shot.on.length ? shot.on.join(" and ") : "what is outside"}. ${blocked === shot.things[0].split(".")[0] && (assets.thing?.(blocked).own.parts?.size ?? 0) > 1 ? `Name the part it looks out through, one of ${[...assets.thing!(blocked).own.parts!.keys()].slice(0, 8).map((part) => `${blocked}.${part}`).join(", ")}: "on": ${JSON.stringify(["that part", ...shot.on])}` : "Give one of them another place"}.`); }
			else if (shot.things) {
				if (typeof blocked === "string") unseen.push(`${secs} s: ${blocked} hides ${shot.on.length && shot.things.some((thing) => thing.split(".")[0] === blocked) ? shot.on.join(" and ") : shot.things.join(", ")} in the ${shot.shot} shot, from every side it was tried. Give ${blocked === "the place" ? "it" : `it or ${blocked}`} another spot${shot.things[0].includes(".") ? `, turn ${shot.things[0].split(".")[0]} with faces` : ""}.`);
				else if (cramped) notes.push(`${scene.label}: at ${(scene.from + shot.from).toFixed(1)} s the walls leave no room to see ${[...shot.things, ...shot.on].join(", ")} whole. Give that shot "lens": "wide", or "shot": "detail"`);
				if (before && typeof blocked !== "string") unseen.push(`${secs} s: ${before} stands near the camera in the ${shot.shot} shot of ${shot.things.join(", ")}, from every side it was tried. Give ${before} another spot, or name them in it: "on": ${JSON.stringify([...shot.things, ...shot.on, before])}.`);
			}
			else if (typeof blocked === "string") unseen.push(`${Math.round((start + scene.from + shot.from) * 100) / 100} s: ${blocked} hides ${shot.uses?.taps && shot.shot === "hand" ? `what ${shot.on[0]} taps` : shot.on.join(", ")} in the ${shot.shot} shot, from every side it was tried. ${blocked.startsWith("their own") ? `Turn them with "faces", or give that shot "shot": "close"` : `Give them or ${blocked} another place, or that shot "shot": "wide"`}.`);
			else if (blocked) notes.push(`${scene.label}: at ${(scene.from + shot.from).toFixed(1)} s somebody stands in front of ${shot.on.join(", ")}; move one of them, or use two or wide`);
		}
		// A thing the words name is looked for in the picture at that word.
		for (const { what, at, words } of given ? mentions : []) {
			const shot = shots.findLast((each) => each.from <= at + 1e-6), sight = sightOf(what);
			if (!shot || !sight || shot.things?.some((name) => name === what || name.startsWith(`${what}.`))) continue;
			const view = viewOf(shot, people, canvas, place.walls, solids, place.rises), eye = eyeOf(view), middle: Vec3 = [(sight.from[0] + sight.to[0]) / 2, (sight.from[1] + sight.to[1]) / 2, (sight.from[2] + sight.to[2]) / 2];
			if (inFrame(view, shot.lens, canvas, middle) && !between(solids.filter(({ name }) => name !== what), middle, eye)) continue;
			unseen.push(`${Math.round((start + scene.from + at) * 100) / 100} s: ${JSON.stringify(words.split(" ")[0])} is said, and ${what} is not in the picture of the ${shot.shot} shot from ${Math.round((start + scene.from + shot.from) * 100) / 100} s. In ${scene.label}.shots add {"shot":"thing","on":${JSON.stringify(what)},"when":${JSON.stringify(words)}}.`);
		}
		for (const { shot, from, to } of scene.shots ?? []) {
			if (shot === "two" && tall && !large && to - from > 1.5) notes.push(`${scene.label}: two from ${(scene.from + from).toFixed(1)} to ${(scene.from + to).toFixed(1)} s makes them small on a tall picture; over-shoulder or close shows the faces`);
		}
		const sky = scene.lit ? moodOf(scene.lit).sky : LIGHTS[scene.light].sky;
		return {
			agent_id: key, name: `${index + 1} ${placeTitle(scene.place)}`, start: start + scene.from, duration: length,
			compound: { space: "3d", elements: [
				...cameraClips(shots.length ? shots : [{ shot: "wide", on: [], from: 0, to: length, move: "still" }], people.length ? people : [{ name: "", at: () => ({ x: 0, z: 0 }), facing: () => 0, low: () => false }], { canvas, pixels, id: key, seed: index * 3.1, walls: place.walls, solids, rises: place.rises, told: (shot, through) => { unseen.push(`${Math.round((start + scene.from + shot.from) * 100) / 100} s: on its way to the ${shot.shot} shot the camera goes through ${through}, whichever way round it was tried. Give that shot "via": "through" if it is meant to, or leave via out for a cut.`); } }).map((clip) => track(scene.held ? { ...clip, params: { ...clip.params, ...scene.held } } : clip, "Camera")),
				...lightClips(scene.light, { id: key, length, pixels, full: isBuildingPlace(scene.place), ...(scene.lit && { own: scene.lit }) }).map((clip) => track(clip, `Light ${clip.name}`)),
				...acting,
				...hits,
				...scene.things.flatMap(({ what, at, faces, state = "there" }) => {
					const { own, shape: _, states = {}, ...source } = assets.thing!(what), steps = lookOf(what, state), appears = [...new Set(Object.values(states).flatMap(({ show = [] }) => show))];
					/** The parts that are not seen in one of its looks: those another look shows, and those this one hides. Another file is as it is. */
					const hiddenIn = (look: string) => new Set(states[look]?.model ? [] : [...appears.filter((part) => !states[look]?.show?.includes(part)), ...(states[look]?.hide ?? [])]);
					const clips: ReturnType<typeof model>[] = [];
					// One clip for as long as it is the same file; none while it is gone.
					for (let i = 0; i < steps.length; ) {
						const first = steps[i], file = states[first.state]?.model;
						let next = i + 1;
						while (first.state !== "gone" && next < steps.length && steps[next].state !== "gone" && states[steps[next].state]?.model === file) next++;
						const until = steps[next]?.at ?? length;
						if (first.state !== "gone" && until - first.at > 1e-6) {
							const stood = file?.own ?? own, { place: [x, y, z], turn } = asClip(stood, standing(stood, spotOf(at), headingOf({ faces }))), turned = anglesOf(turn);
							const keyframes = [...partKeys(steps.slice(i, next).map((step) => ({ at: step.at - first.at, hidden: hiddenIn(step.state), pop: step.pop })), until - first.at), ...(first.pop ? POP.map(([after, size]) => ({ path: "modelScale", time: Math.min(after, until - first.at), value: Math.round(stood.scale * size * 1e4) / 1e4, easing: "linear" as const })) : [])];
							clips.push(model(`thing-${what.toLowerCase()}${clips.length ? `-${clips.length + 1}` : ""}`, what, file ? (({ own: _own, ...other }) => other)(file) : source, { start: first.at, duration: until - first.at, model3d: { params: { modelPlacement: "file", modelScale: stood.scale, rotationX: turned[0], rotationY: turned[1], rotationZ: turned[2] } }, params: { "transform.positionX": Math.round(x * pixels), "transform.positionY": Math.round(-y * pixels), "transform.positionZ": Math.round(z * pixels), "transform.castShadow": true }, ...(keyframes.length && { keyframes }) }));
						}
						i = next;
					}
					return clips;
				}),
				model("place", "Place", (({ shape: _, ...source }) => source)(assets.place(scene.place, scene.light)), { params: { "transform.castShadow": true }, ...(placeKeys.length && { keyframes: placeKeys }) }),
				model("sky", "Sky", assets.sky(sky), { params: { "transform.castShadow": false } }),
			] },
		};
	};
	const scenes = animation.scenes.map((described, index): AgentElement => {
		// How an arm does where one stands is only known when all have moved: where it is strained they stand somewhere else.
		const many = notes.length, missed = unseen.length, picks = new Map<string, number>();
		const strainsOf = () => { const strains = new Map<string, () => number>(); make(described, index, { picks, strains, trial: true }); notes.length = many; unseen.length = missed; return new Map([...strains].map(([label, strain]) => [label, strain()])); };
		const uses = described.actions.some(({ do: does }) => does === "insert" || does === "take");
		for (const [label, first] of uses ? strainsOf() : []) {
			let least = first, best = 0;
			for (let pick = 1; pick <= STANCES && least > EASY; pick++) { picks.set(label, pick); const now = strainsOf().get(label) ?? first; if (now < least - 4) { least = now; best = pick; } }
			picks.set(label, best);
		}
		return make(described, index, { picks, strains: new Map() })!;
	});
	return { scenes, captions: animation.captions ? spokenCaptions(animation.lines.map(({ who, words }) => ({ words, outline: outlineOf(animation.names, who) })), { canvas, id, start, length: animation.length, fps: RATE }) : [], shots: shown, notes, unseen };
}
