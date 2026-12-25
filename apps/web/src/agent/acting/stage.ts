// A 3D scene that is on the timeline already, seen as a stage: who and what stands where, how large, and from where the
// camera looks. Its characters then act there by the same names and numbers as in a scene made from names (script.ts),
// and what they do comes back as the numbers of their own clips. Without three.js: the server does it.
import { glbJsonRange } from "@/model3d/bones";
import { PROPS } from "@/model3d/blocky-props";
import type { Digit } from "@/model3d/closing";
import { JOINT_NAMES, type OwnCharacter, readStanding } from "@/model3d/own-character";
import { grownTrunk } from "@/model3d/trunk";
import { CANVAS_UNITS, fittedModelScale, START_DISTANCE } from "@/space3d/units";
import { letGo } from "@/attach/links";
import type { TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { Box } from "@/model3d/named-parts";
import type { AgentElement, AgentKeyframe } from "../elements";
import { frontOfBox } from "./carry";
import { Actor, numbers, readModel } from "./check";
import { agentKeys, byType, type Clip, contentOf } from "./kept";
import { add, after, back, size, turned, turnIn, turnOf, type Turn, unit, type Vec3 } from "./rig";
import type { Ground } from "./script";

type Canvas = { width: number; height: number };
type Standing = ReturnType<typeof readStanding>;
/** A 3D scene and when it plays: `zero` is where its own second 0 is on the timeline, `from` to `to` what is seen of it. */
export type Stage3d = { /** None: the timeline itself is the 3D scene. */ clip?: Clip; name: string; clips: Clip[]; zero: number; from: number; to: number; length: number };

const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
const startOf = ({ startTime }: Clip) => seconds(startTime), endOf = ({ startTime, duration }: Clip) => seconds(startTime + duration);
const level = ([x, , z]: Vec3): Vec3 => [x, 0, z];
const headingOf = ([x, , z]: Vec3) => (Math.atan2(x, z) * 180) / Math.PI;

const POSE = ["transform.positionX", "transform.positionY", "transform.positionZ", "transform.rotate", "transform.rotateX", "transform.rotateY", "transform.scaleX", "transform.scaleY"];
/**
 * The clips of a 3D scene where they are seen: one that is attached to another is where that carried it
 * (`carried`, when that is not where its own numbers say).
 */
function seenClips(scene: TScene): Clip[] {
	const { clips } = contentOf(scene.tracks);
	if (!clips.some(({ goes }) => goes)) return clips;
	const free = new Map(contentOf(letGo({ tracks: scene.tracks, space: true })).clips.map((clip) => [clip.id, clip]));
	return clips.map((clip) => {
		const seen = clip.goes ? free.get(clip.id) : undefined;
		if (!seen) return clip;
		const [own, there] = [clip, seen].map(numbers), rest = (path: string) => (path.includes("scale") ? 1 : 0);
		const times = Array.from({ length: Math.ceil((endOf(clip) - startOf(clip)) * 10) + 1 }, (_, i) => Math.min(endOf(clip), startOf(clip) + i / 10));
		const moved = POSE.some((path) => times.some((time) => Math.abs(own(path, rest(path))(time) - there(path, rest(path))(time)) > (path.includes("scale") ? 0.005 : 0.5)));
		return moved ? { ...seen, carried: true as const } : clip;
	});
}

/** The 3D scenes of a timeline; `fast`: those that play at another speed, in which nobody can act on a word. */
export function stagesOf(root: TScene, scenes: readonly TScene[]): { stages: Stage3d[]; fast: string[] } {
	const { clips } = contentOf(root.tracks), fast: string[] = [];
	const stages = clips.flatMap((clip): Stage3d[] => {
		const inside = clip.sceneId ? scenes.find(({ id }) => id === clip.sceneId) : undefined;
		if (inside?.space !== "3d") return [];
		if (clip.retime) { fast.push(clip.name); return []; }
		const own = seenClips(inside);
		return [{ clip, name: clip.name, clips: own, zero: startOf(clip) - seconds(clip.trimStart), from: startOf(clip), to: endOf(clip), length: Math.max(0, ...own.map(endOf)) }];
	});
	if (root.space === "3d") { const length = Math.max(0, ...clips.map(endOf)); stages.unshift({ name: root.name, clips: seenClips(root), zero: 0, from: 0, to: length, length }); }
	return { stages: stages.sort((a, b) => a.from - b.from), fast };
}

/** One word for a clip, as names are written here: "Pak Kos.glb" is Pak-Kos. */
export const wordOf = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, "").trim().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "clip";

/** Each clip that shows something, by one word of its own; `find` knows it however it is written. */
export function namesOf(clips: readonly Clip[]): { named: Map<string, Clip>; find: (name: unknown) => string | undefined } {
	const named = new Map<string, Clip>(), known = new Map<string, string>();
	for (const clip of clips) {
		if (clip.hidden || clip.type === "audio" || clip.type === "effect" || /3d$/.test(clip.definitionId ?? "")) continue;
		const word = wordOf(clip.name);
		let name = word;
		for (let nth = 2; [...named.keys()].some((each) => each.toLowerCase() === name.toLowerCase()); nth++) name = `${word.slice(0, 28)}-${nth}`;
		named.set(name, clip);
		for (const way of [name, clip.name, word, clip.agentId, clip.id]) if (way && !known.has(way.toLowerCase())) known.set(way.toLowerCase(), name);
	}
	return { named, find: (name) => (typeof name === "string" ? known.get(name.toLowerCase()) ?? known.get(wordOf(name).toLowerCase()) : undefined) };
}

/** Where a clip puts what is in its file: how it is turned, how much larger it is made, and where a place of the file is in the scene (units, y up). */
export type Placing = { turn: Turn; scale: number; at: (place: Vec3) => Vec3 };
export function placingOf(clip: Clip, file: Standing, canvas: Canvas): Placing {
	const value = numbers(clip), start = startOf(clip), pixels = canvas.height / CANVAS_UNITS;
	const read = (path: string, rest = 0) => {
		const first = value(path, rest)(start), own = clip.params[path];
		// Whoever acts already sways a little from the first moment on; where they stand is in the settings.
		return file.top.name === "Character" && typeof own === "number" && Math.abs(own - first) < (path.startsWith("transform.") ? 0.6 * pixels : 15) ? own : first;
	};
	const [x, y, z] = ["X", "Y", "Z"].map((axis) => read(`transform.position${axis}`)), [a, b, c] = ["X", "Y", "Z"].map((axis) => read(`rotation${axis}`)), wide = read("transform.scaleX", 1), high = read("transform.scaleY", 1);
	const holder = after(turnOf(0, read("transform.rotateY"), 0), after(turnOf(-read("transform.rotateX"), 0, 0), turnOf(0, 0, -read("transform.rotate")))), turn = turnOf(a, b, c), middle: Vec3 = [x / pixels, -y / pixels, z / pixels];
	const sizes: Vec3 = [wide, high, Math.sqrt(Math.abs(wide * high))], put = (place: Vec3): Vec3 => add(middle, turned(holder, place.map((each, i) => each * sizes[i]) as Vec3));
	const box = file.box ?? { from: [0, 0, 0], to: [1, 1, 1] };
	if (clip.params.modelPlacement !== "file") {
		const large = Math.max(...box.to.map((each, i) => each - box.from[i])), scale = (read("modelScale", 1) * 2 * fittedModelScale(canvas)) / (large || 1), centre = box.from.map((each, i) => (each + box.to[i]) / 2) as Vec3;
		return { turn: after(holder, turn), scale: scale * sizes[1], at: (place) => put(turned(turn, add(place, centre, -1)).map((each) => each * scale) as Vec3) };
	}
	// Placed as in the file, it turns and grows about its one top node.
	const own = turnIn(file.top.turned), way = after(own, after(turn, back(own))), scale = read("modelScale", 1);
	return { turn: after(holder, way), scale: scale * sizes[1], at: (place) => put(add(file.top.place, turned(way, add(place, file.top.place, -1)), scale)) };
}

/** Somebody of the scene who is to act. */
export type Actor3d = { name: string; clip: Clip; own: OwnCharacter; file: Standing; glb: Uint8Array; /** They sit; found out when it is left out. */ sits?: boolean };
/** Where somebody stands: the place between their feet, which way they look and how large they are made, all in the scene. */
type Stands = { ground: Vec3; heading: number; scale: number; sits: boolean; leans: boolean };
/** Degrees somebody may lean and still act. */
const LEANS = 12;

function standsOf({ clip, own: { came }, file, glb, sits }: Actor3d, canvas: Canvas): Stands {
	const { turn, scale, at } = placingOf(clip, file, canvas), up = turned(turn, [0, 1, 0]), model = readModel(glb), actor = new Actor(clip, model, canvas.height / CANVAS_UNITS);
	const legs = (["LegR", "LegL"] as const).flatMap((leg) => { const at = model.upright.has(leg) && actor.at(leg, startOf(clip)); return at ? [turned(at.turn, [0, -1, 0])] : []; });
	return {
		ground: at(came.ground), heading: headingOf(turned(turn, turned(turnOf(0, -came.turned, 0), [0, 0, 1]))), scale: scale / came.size, leans: up[1] / (size(up) || 1) < Math.cos((LEANS * Math.PI) / 180),
		sits: sits ?? legs.some((leg) => leg[1] / (size(leg) || 1) > -0.5),
	};
}

/** Where the camera of the scene is at a second of the scene (units). */
function cameraAt(clips: readonly Clip[], time: number, canvas: Canvas): Vec3 {
	const camera = clips.find((clip) => clip.definitionId === "camera3d" && !clip.hidden && time >= startOf(clip) - 1e-6 && time < endOf(clip) - 1e-6), pixels = canvas.height / CANVAS_UNITS;
	if (!camera) return [0, 0, START_DISTANCE];
	const value = numbers(camera), [x, y, z, orbit, elevation] = ["transform.positionX", "transform.positionY", "transform.positionZ", "cameraOrbit", "cameraElevation"].map((path) => value(path)(time));
	return add([x / pixels, -y / pixels, z / pixels], turned(after(turnOf(0, orbit, 0), turnOf(-elevation, 0, 0)), [0, 0, value("cameraDistance", START_DISTANCE)(time)]));
}

/** What of the scene cannot be told apart from the room it is in, in a person's units. */
const LARGEST = 7;
/** Things that are told about, the nearest ones. */
const MOST_THINGS = 30;
/** How far from a thing one stops in front of it. */
const BESIDE = 0.5;
/** Places to go to, seen from the camera: from the middle of the people, in units. */
const WAYS = { left: [-1.3, 0], right: [1.3, 0], front: [0, 1.3], back: [0, -1.3], "far-left": [-4, 0], "far-right": [4, 0] } as const;

/** The stage for these people, with what stands around them, and each of them made as large as they are on it. */
export function groundOf({ clips, zero, from, to }: Stage3d, people: readonly Actor3d[], around: readonly { name: string; clip: Clip; file?: Standing; /** Its named parts, when somebody does something to one. */ parts?: ReadonlyMap<string, Box> }[], canvas: Canvas): { ground: Ground; people: (Actor3d & { stands: Stands; /** A unit of the file it becomes, beside one of the stage. */ share: number })[] } {
	const there = people.map((each) => ({ ...each, stands: standsOf(each, canvas) })), scale = there.reduce((sum, { stands }) => sum + stands.scale, 0) / there.length;
	const middle = level(there.reduce((sum, { stands }) => add(sum, stands.ground, 1 / there.length), [0, 0, 0] as Vec3));
	// The camera that is seen the longest says where the front is.
	const seen = (clip: Clip) => Math.min(to - zero, endOf(clip)) - Math.max(from - zero, startOf(clip)), longest = clips.filter(({ definitionId, hidden }) => definitionId === "camera3d" && !hidden).sort((a, b) => seen(b) - seen(a))[0];
	const looks = add(cameraAt(clips, longest ? (Math.max(from - zero, startOf(longest)) + Math.min(to - zero, endOf(longest))) / 2 : 0, canvas), middle, -1), turnedBy = Math.hypot(looks[0], looks[2]) > 0.3 * scale ? headingOf(looks) : 0;
	const where = { turned: turnedBy, x: middle[0] / scale, z: middle[2] / scale }, onStage = (place: Vec3): Vec3 => turned(turnOf(0, -turnedBy, 0), add(place, middle, -1)).map((each) => each / scale) as Vec3;
	const spots: Ground["spots"] = {}, points: Ground["points"] = {}, feet = there.map(({ stands }) => onStage(stands.ground)), floor = Math.min(...feet.map(([, y]) => y));
	there.forEach(({ name, stands }, i) => { const [x, y, z] = feet[i]; spots[name] = { x, y, z, turned: ((((stands.heading - turnedBy) % 360) + 540) % 360) - 180, ...(stands.sits && { sit: true }) }; });
	const things = around.flatMap(({ name, clip, file, parts }) => {
		const box = file?.box, put = file && placingOf(clip, file, canvas), pixels = canvas.height / CANVAS_UNITS, place = ["X", "Y", "Z"].map((axis) => numbers(clip)(`transform.position${axis}`)(startOf(clip)) / pixels);
		const cornersOf = ({ from: a, to: b }: Box) => Array.from({ length: 8 }, (_, corner) => onStage(put!.at([0, 1, 2].map((i) => (corner >> i & 1 ? b : a)[i]) as Vec3)));
		const corners = box && put ? cornersOf(box) : [onStage([place[0], -place[1], place[2]])];
		const least = [0, 1, 2].map((i) => Math.min(...corners.map((corner) => corner[i]))), most = [0, 1, 2].map((i) => Math.max(...corners.map((corner) => corner[i])));
		const holds = ([x, , z]: Vec3) => x > least[0] && x < most[0] && z > least[2] && z < most[2];
		// What all of them stand on or in is the place itself.
		if (Math.max(...most.map((each, i) => each - least[i])) > LARGEST || feet.every(holds)) return [];
		const x = (least[0] + most[0]) / 2, z = (least[2] + most[2]) / 2, near = feet.filter((foot) => !holds(foot)).sort((a, b) => Math.hypot(a[0] - x, a[2] - z) - Math.hypot(b[0] - x, b[2] - z))[0], away = Math.hypot(near[0] - x, near[2] - z) || 1;
		const front: Vec3 = [(near[0] - x) / away, 0, (near[2] - z) / away], half = [(most[0] - least[0]) / 2, (most[2] - least[2]) / 2];
		// To where the way to whoever is nearest leaves its box.
		const out = Math.min(...[0, 1].map((i) => (Math.abs(front[i * 2]) > 1e-6 ? half[i] / Math.abs(front[i * 2]) : Number.POSITIVE_INFINITY)));
		// A part is on the side it is nearest to, of those that look to somebody.
		const sides = put ? [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map((side) => unit(level(turned(turnOf(0, -turnedBy, 0), turned(put.turn, side as Vec3))))).filter((side) => size(side) > 0.5) : [];
		const partOf = (part: Box) => {
			const own = cornersOf(part), reach = (all: readonly Vec3[], side: Vec3) => Math.max(...all.map((corner) => corner[0] * side[0] + corner[2] * side[2])), wide = (side: Vec3) => reach(corners, side) + reach(corners, side.map((each) => -each) as Vec3) || 1;
			const good = (side: Vec3) => side[0] * front[0] + side[2] * front[2] - (2 * (reach(corners, side) - reach(own, side))) / wide(side);
			return frontOfBox(own, [...sides].sort((a, b) => good(b) - good(a))[0] ?? front);
		};
		return [{ name, away, point: { ...(parts && put && { parts: Object.fromEntries([...parts].map(([part, each]) => [part, partOf(each)])) }), x: x + front[0] * out, y: Math.max(least[1], Math.min(most[1], Math.min(floor + 1.15, least[1] + (most[1] - least[1]) * 0.7))), z: z + front[2] * out, front } }];
	}).sort((a, b) => a.away - b.away).slice(0, MOST_THINGS);
	for (const { name, point } of things) { points[name] = point; spots[name] = { x: point.x + point.front[0] * BESIDE, z: point.z + point.front[2] * BESIDE }; }
	const centre = feet.reduce((sum, foot) => add(sum, foot, 1 / feet.length), [0, 0, 0] as Vec3);
	for (const [name, [x, z]] of Object.entries(WAYS)) if (!(name in spots)) spots[name] = { x: centre[0] + x, z: centre[2] + z };
	return { ground: { spots, points, where, scale, eye: (time) => { const [x, y, z] = onStage(cameraAt(clips, time - zero, canvas)); return { x, y, z }; } }, people: there.map((each) => ({ ...each, share: each.stands.scale / scale })) };
}

/** A character as large as it is beside the others of the scene. */
export function sized(own: OwnCharacter, share: number): OwnCharacter {
	const grown = (place: Vec3) => place.map((each) => each * share) as Vec3, digit = ({ joints, thick }: Digit): Digit => ({ joints: joints.map(grown), thick: thick * share }), { rig, legs, skull } = own;
	return {
		...own, neck: own.neck * share, hips: own.hips * share, head: Math.max(0.6, own.head * share),
		rig: { ...rig, hand: rig.hand * share, ...(rig.pinch && { pinch: { ...rig.pinch, at: grown(rig.pinch.at), ...(rig.pinch.of && { of: { finger: rig.pinch.of.finger.map(grown), thumb: rig.pinch.of.thumb.map(grown), thick: rig.pinch.of.thick * share, ...(rig.pinch.of.skin && { skin: rig.pinch.of.skin.map(grown) }), ...(rig.pinch.of.palm !== undefined && { palm: rig.pinch.of.palm * share }) } }) } }), ...(rig.palm !== undefined && { palm: rig.palm * share }), ...(rig.trunk && { trunk: grownTrunk(rig.trunk, share) }), ...(rig.digits && share !== 1 && { digits: { palm: rig.digits.palm.map(grown), ...(rig.digits.thumb && { thumb: digit(rig.digits.thumb) }), fingers: Object.fromEntries(Object.entries(rig.digits.fingers).map(([name, each]) => [name, digit(each)])) } }), ...(rig.finger && { finger: grown(rig.finger) }), joints: Object.fromEntries(Object.entries(rig.joints).map(([name, joint]) => [name, { ...joint, at: grown(joint.at) }])) },
		...(legs && { legs: { ...legs, ...Object.fromEntries((["R", "L"] as const).map((side) => [side, { hip: grown(legs[side].hip), upper: legs[side].upper * share, lower: legs[side].lower * share }])) } }),
		...(skull && { skull: { from: grown(skull.from), to: grown(skull.to) } }),
	};
}

/** The keys as a clip has them that starts `from` seconds into the scene and lasts `length`: every path from its first moment to its last. `still`: what a setting that jumps is before its first key. */
export function keysOfClip(keys: readonly AgentKeyframe[], from: number, length: number, still: Readonly<Record<string, unknown>> = {}): AgentKeyframe[] {
	const paths = new Map<string, AgentKeyframe[]>();
	for (const key of keys) paths.set(key.path, [...(paths.get(key.path) ?? []), key]);
	return [...paths].flatMap(([path, list]) => {
		const sorted = [...list].sort((a, b) => a.time - b.time), inside = sorted.filter(({ time }) => time > from + 1e-4 && time < from + length - 1e-4);
		const at = (time: number): AgentKeyframe | undefined => {
			const last = sorted.findLast((each) => each.time <= time + 1e-4), next = sorted.find((each) => each.time > time + 1e-4);
			if (!last && next?.interpolation === "hold" && still[path] !== undefined) return { ...next, value: still[path] as AgentKeyframe["value"] };
			if (!last || !next || last.interpolation === "hold" || typeof last.value !== "number" || typeof next.value !== "number") return last ?? next;
			return { ...last, value: Math.round((last.value + ((next.value - last.value) * (time - last.time)) / (next.time - last.time)) * 1000) / 1000 };
		};
		const first = at(from)!, last = at(from + length)!;
		return [{ ...first, path, time: 0 }, ...inside.map((key) => ({ ...key, time: Math.round((key.time - from) * 1e4) / 1e4 })), ...(last.interpolation === "hold" ? [] : [{ ...last, path, time: length }])];
	});
}

const ALL_JOINTS: ReadonlySet<string> = new Set<string>([...JOINT_NAMES, ...PROPS]);
/** What a clip needs to act as `acting` does: its settings, and its keys and rules that have nothing to do with it. */
export function actingClip({ clip, own, stands }: Pick<Actor3d, "clip" | "own"> & { stands: Pick<Stands, "scale"> }, acting: AgentElement): { params: Record<string, number | string | boolean>; keyframes: AgentKeyframe[]; rules?: Record<string, unknown> } {
	const joint = (key: string) => { const [, name, what] = /^part\.(.+)\.([^.]+)$/.exec(key) ?? []; return name && (own.came.names.has(name) || ALL_JOINTS.has(name) || own.joints.has(name)) ? { name, what } : undefined; };
	const ours = (key: string) => /^(hold\.|transform\.(position|rotate|scale)|rotation[XYZ]$|modelScale$)/.test(key) || !!joint(key);
	const params: Record<string, number | string | boolean> = {}, { modelScale: _, ...placed } = (acting.model3d?.params ?? {}) as Record<string, number | string>;
	for (const key of Object.keys(clip.params)) {
		const part = joint(key);
		if (/^hold\..*\.object$/.test(key)) params[key] = "";
		else if (part) {
			const { name, what } = part, value = clip.params[key], now = own.came.names.get(name) ?? name;
			// A head somebody made larger stays so.
			if (what === "scale" && value !== 1 && now !== name) params[`part.${now}.scale`] = value as number;
			if (what !== "scale" || now !== name) params[key] = what === "scale" ? 1 : what === "visible" ? true : 0;
		}
	}
	const scale = Math.min(10, stands.scale), rest = stands.scale / scale;
	Object.assign(params, { rotationX: 0, rotationY: 0, rotationZ: 0, "transform.rotate": 0, "transform.rotateX": 0, "transform.rotateY": 0, "transform.scaleX": rest, "transform.scaleY": rest }, placed, { modelScale: Math.round(scale * 1e5) / 1e5 }, Object.fromEntries(Object.entries(acting.params ?? {}).filter(([key]) => key !== "transform.castShadow")));
	const others = Object.entries(clip.animations).filter(([key, { follow }]) => !ours(key) && !follow), rules = others.flatMap(([key, { rule }]) => (rule ? [[byType(clip, key), rule]] : []));
	return {
		params, ...(rules.length && { rules: Object.fromEntries(rules) }),
		keyframes: [...others.flatMap(([key, channel]) => agentKeys(byType(clip, key), channel)), ...keysOfClip(acting.keyframes ?? [], startOf(clip), seconds(clip.duration), { ...acting.params, ...acting.model3d?.params })],
	};
}

/** Whether a file is a character somebody could mean: it has a head and limbs, or bones. */
export function isFigure(glb: Uint8Array, file: Standing): boolean {
	try { glbJsonRange(glb); return file.bones || readModel(glb).acts; } catch { return false; }
}
