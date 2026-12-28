// Looks over the characters of a 3D scene as an animator would, and says in plain words what is wrong and when: feet that
// slide or hang in the air, joints that bend the wrong way or jump, a thing that left its hand, somebody who stands like a
// statue, a face the camera or a caption hides. It reads the clips as they are on the timeline, so it does not matter
// whether make_animation, an agent or a person made them. Without three.js: the server does it.
import { getNormalizedScalarValueAtTime, normalizeScalarChannel } from "@/animation/interpolation";
import type { ScalarAnimationChannel } from "@/animation/types";
import { glbJsonRange, partName } from "@/model3d/bones";
import { type Gltf, readOwnCharacter, readStanding, spaceOf, worldsOf } from "@/model3d/own-character";
import { FINGERS, toLine } from "@/model3d/closing";
import type { Follows } from "@/model3d/eyes";
import { skinOf, Surface, trianglesOf } from "@/model3d/surface";
import { depthIn, grownTrunk, type Trunk } from "@/model3d/trunk";
import { CANVAS_UNITS } from "@/space3d/units";
import { TICKS_PER_SECOND } from "@/wasm";
import type { Clip } from "./kept";
import { add, after, back, LEVEL, minus, type Placed, size, turned, turnIn, turnOf, type Turn, type Vec3, WRIST_MOST } from "./rig";

/** How often fingers are looked at, in seconds; how near a hand is to what it may hold; how far off it a finger is beside it, or on it, and how deep in it; and what is as thin as a card, and as a book. In units. */
const LOOKS = 0.1, NEAR = 0.25, BESIDE = 0.02, TOUCH = 0.016, WITHIN = 0.02, THIN = 0.03, FLAT = 0.1;
/** How far the side of a thing that is touched looks down for the thing to lie on the hand. */
const DOWN = 0.5;
/** How far a pupil may be in the white of its eye, in units. */
const SUNK = 0.0015;
/** Pictures a second it looks at. */
const RATE = 30;
/** The longest scene it looks at, in seconds. */
const LONGEST = 300;
const SIDES = [["R", "right"], ["L", "left"]] as const;

/** What the file of a model has to be known for: its joints, and the space it takes. */
export type Model = {
	parts: { name: string; on: number; at: Placed; /** Its place in the file's list. */ node: number }[]; named: Map<string, number>; box: { from: Vec3; to: Vec3 } | null;
	/** It has a head and limbs. */ acts: boolean;
	/** The joints that stand as a blocky character's do, so that it is known which way they bend. */ upright: Set<string>;
	/** Where each joint is at rest. */ rest: Map<string, Vec3>;
	/** A blocky head is 0.5 high. */ head: number;
	/** Its one top node, about which the editor turns and grows it. */ top: Placed;
	/** The skin of its hands that have fingers, by the part that moves it; and the surface of a thing. */ hands?: Hand[]; surface?: Surface;
	/** How far each pupil has to come to the front to stay before the white of its eye, moved by x and y. */ pupils?: { side: "R" | "L"; joint: string; lies: Follows }[];
	/** Its body, as its chest has it. */ trunk?: Trunk;
};
type Hand = { side: "R" | "L"; pieces: { part: number; name: string; points: Vec3[]; /** How thick it is, in the space of its bone. */ thick: number }[] };

/** The joint that a bone hangs on, by the name keyframes give it. */
function jointOf({ parts }: Model, part: number): string { for (let at = part; at >= 0; at = parts[at].on) if (/^(Thumb|Index|Middle|Ring|Pinky|Fingers|Hand)[RL][23]?$/.test(parts[at].name)) return parts[at].name; return parts[part].name; }
function bodyOf(glb: Uint8Array): Pick<Model, "pupils" | "trunk"> {
	const { rig, pupils = {}, came: { turned, size, names } } = readOwnCharacter(glb, {});
	// One that looks to the side in its file moves its eyes along other axes.
	return turned ? {} : { ...(rig.trunk && { trunk: grownTrunk(rig.trunk, 1 / size) }), pupils: SIDES.flatMap(([side]) => { const lies = pupils[side], joint = [...names].find(([, name]) => name === `Pupil${side}`)?.[0]; return lies && joint ? [{ side, joint, lies: (x: number, y: number) => lies(x * size, y * size) / size }] : []; }) };
}
/** What the hands of somebody, or the surface of a thing, have to be known for: whether they touch. It takes longer than the joints. */
export function readSurface(glb: Uint8Array, model: Model): Model {
	if (!model.acts) { const triangles = trianglesOf(glb); return triangles ? { ...model, surface: new Surface(triangles) } : model; }
	const hands = SIDES.flatMap(([side]): Hand[] => {
		const root = model.named.get(`Hand${side}`), under = (part: number): boolean => part >= 0 && (part === root || under(model.parts[part].on));
		if (root === undefined) return [];
		const mine = new Map(model.parts.flatMap(({ node }, part) => (under(part) ? [[node, part] as const] : [])));
		if (mine.size < 3) return [];
		const pieces = skinOf(glb, new Set(mine.keys())).map(({ node, points }) => ({ part: mine.get(node)!, name: jointOf(model, mine.get(node)!), points: Array.from({ length: points.length / 3 }, (_, i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]] as Vec3) }));
		return pieces.some(({ part }) => part !== root) ? [{ side, pieces: pieces.map((piece) => ({ ...piece, thick: Math.min(...[0, 1, 2].map((axis) => Math.max(...piece.points.map((at) => at[axis])) - Math.min(...piece.points.map((at) => at[axis])))) })) }] : [];
	});
	return { ...model, ...(hands.length && { hands }), ...bodyOf(glb) };
}

export function readModel(glb: Uint8Array): Model {
	const { from, to } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(from, to))) as Gltf, nodes = json.nodes ?? [], worlds = worldsOf(json);
	const parts: Model["parts"] = [], named = new Map<string, number>(), rest = new Map<string, Vec3>(), upright = new Set<string>();
	const walk = (index: number, on: number) => {
		const { name, matrix: m, translation = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [i, j, k] = [1, 1, 1], children = [] } = nodes[index];
		const at: Placed = m ? { place: [m[12], m[13], m[14]], turn: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]] } : { place: translation as Vec3, turn: [
			(1 - 2 * (y * y + z * z)) * i, 2 * (x * y - z * w) * j, 2 * (x * z + y * w) * k, 2 * (x * y + z * w) * i, (1 - 2 * (x * x + z * z)) * j, 2 * (y * z - x * w) * k, 2 * (x * z - y * w) * i, 2 * (y * z + x * w) * j, (1 - 2 * (x * x + y * y)) * k,
		] };
		const mine = parts.push({ name: partName(name ?? ""), on, at, node: index }) - 1, world = worlds.get(index)!, joint = parts[mine].name;
		if (joint && !named.has(joint)) {
			named.set(joint, mine);
			rest.set(joint, [world[12], world[13], world[14]]);
			const large = Math.hypot(world[0], world[1], world[2]) || 1;
			if (world[0] / large > 0.98 && world[5] / large > 0.98) upright.add(joint);
		}
		for (const child of children) walk(child, mine);
	};
	for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? []) if (nodes[root]) walk(root, -1);
	const box = spaceOf(glb, to, json, worlds), top = rest.get("Head")?.[1];
	const { top: { place, turned: own } } = readStanding(glb);
	return { parts, named, box, upright, rest, top: { place, turn: turnIn(own) }, acts: named.has("Head") && ["ArmR", "ArmL", "LegR", "LegL"].some((name) => named.has(name)), head: box && top !== undefined && box.to[1] > top ? Math.min(2, Math.max(1, (box.to[1] - top) / 0.5)) : 1 };
}

const angleBetween = (a: Turn, b: Turn) => { const c = after(back(a), b), large = Math.hypot(a[0], a[3], a[6]) * Math.hypot(b[0], b[3], b[6]) || 1; return (Math.acos(Math.max(-1, Math.min(1, ((c[0] + c[4] + c[8]) / large - 1) / 2))) * 180) / Math.PI; };
/** A wrist that is bent by more than this, in degrees, looks broken off from near. */
const KINKED = 52;
const upOf = (turn: Turn, way: Vec3): Vec3 => { const to = turned(turn, way), length = size(to) || 1; return [to[0] / length, to[1] / length, to[2] / length]; };

/** A clip's numbers at a time in seconds of the scene. */
export function numbers(clip: Clip): (path: string, rest?: number) => (time: number) => number {
	const read = new Map<string, (time: number) => number>(), start = clip.startTime / TICKS_PER_SECOND;
	return (path, rest = 0) => {
		let value = read.get(path);
		if (!value) {
			const own = clip.params[path], still = typeof own === "number" ? own : rest, keys = clip.animations[path]?.keys;
			if (!keys?.length || typeof keys[0].value !== "number") value = () => still;
			else {
				const channel = normalizeScalarChannel({ channel: { keys } as unknown as ScalarAnimationChannel });
				value = (time) => getNormalizedScalarValueAtTime({ channel, time: Math.round((time - start) * TICKS_PER_SECOND), fallbackValue: still });
			}
			read.set(path, value);
		}
		return value;
	};
}

const HERE: Placed = { place: [0, 0, 0], turn: LEVEL };
/** A model of the scene, frame by frame. */
export class Actor {
	readonly from: number; readonly to: number;
	readonly value: ReturnType<typeof numbers>;
	private readonly placed = new Map<string, Placed>();
	constructor(readonly clip: Clip, readonly model: Model, private readonly pixels: number) {
		this.from = clip.startTime / TICKS_PER_SECOND;
		this.to = this.from + clip.duration / TICKS_PER_SECOND;
		this.value = numbers(clip);
	}
	get name() { return this.clip.name; }
	root(time: number): Placed {
		const [x, y, z, a, b, c, scale, grown] = ["transform.positionX", "transform.positionY", "transform.positionZ", "rotationX", "rotationY", "rotationZ", "modelScale", "transform.scaleX"].map((path, i) => this.value(path, i > 5 ? 1 : 0)(time));
		// Its file turns and grows about its one top node.
		const { place, turn: own } = this.clip.params.modelPlacement === "file" ? this.model.top : HERE, turn = after(own, after(turnOf(a, b, c), back(own))).map((each) => each * scale * grown);
		return { place: minus(add([x / this.pixels, -y / this.pixels, z / this.pixels], place, grown), turned(turn, place)), turn };
	}
	private own(part: Model["parts"][number], time: number): Placed {
		if (!part.name) return part.at;
		const [x, y, z] = ["X", "Y", "Z"].map((axis) => this.value(`part.${part.name}.rotation${axis}`)(time));
		return x || y || z ? { place: part.at.place, turn: after(part.at.turn, turnOf(x, y, z)) } : part.at;
	}
	part(index: number, time: number): Placed {
		const key = `${index} ${time}`, known = this.placed.get(key);
		if (known) return known;
		const part = this.model.parts[index], above = part.on < 0 ? this.root(time) : this.part(part.on, time), own = this.own(part, time), placed = { place: add(above.place, turned(above.turn, own.place)), turn: after(above.turn, own.turn) };
		this.placed.set(key, placed);
		return placed;
	}
	/** Where a joint is in the scene. */
	at(joint: string, time: number): Placed | null { const index = this.model.named.get(joint); return index === undefined ? null : this.part(index, time); }
	/** How a joint is turned on the one it hangs on. */
	bend(joint: string, time: number): Turn | null { const index = this.model.named.get(joint); return index === undefined ? null : this.own(this.model.parts[index], time).turn; }
	/** The sole under a knee, or under a leg without one. */
	sole(side: "R" | "L", time: number): Vec3 | null {
		const joint = this.model.named.has(`Shin${side}`) ? `Shin${side}` : `Leg${side}`, at = this.at(joint, time);
		return at && this.model.upright.has(joint) ? add(at.place, turned(at.turn, [0, -this.model.rest.get(joint)![1], 0])) : null;
	}
	hand(side: "R" | "L", time: number): Vec3 | null { return (this.at(`Hand${side}`, time) ?? this.at(`Forearm${side}`, time))?.place ?? null; }
	/** The middle of its face, and how large its head is. */
	face(time: number): { place: Vec3; radius: number } { const head = this.at("Head", time)!, large = Math.hypot(head.turn[0], head.turn[3], head.turn[6]) || 1, high = this.model.head * 0.5; return { place: add(head.place, upOf(head.turn, [0, high * 0.5, high * 0.45]), Math.hypot(high * 0.5, high * 0.45) * large), radius: high * 0.5 * large }; }
	/** The middle of its head. */
	skull(time: number): Vec3 { const head = this.at("Head", time)!; return add(head.place, upOf(head.turn, [0, 1, 0]), this.face(time).radius); }
	/** Everything that turns, for telling a statue from somebody alive. */
	pose(time: number): number[] { const { place, turn } = this.root(time); return [...place.map((each) => each * 60), ...turn.map((each) => each * 60), ...Object.keys(this.clip.animations).filter((path) => /^part\..+\.(rotation|position)[XYZ]$/.test(path)).map((path) => this.value(path)(time))]; }
	/** When its mouth opens and closes. */
	get talks(): number[] { return Object.entries(this.clip.animations).filter(([path]) => /^part\.Mouth.*\.(position|scale|rotation)/.test(path)).flatMap(([, { keys }]) => (keys.length > 2 ? keys.map(({ time }) => this.from + time / TICKS_PER_SECOND) : [])); }
}

export type Problem = { from: number; to: number; says: string; /** No camera sees it. */ unseen?: true; /** Where it is seen best: a time, and that part of the picture (see FrameArea). */ look?: Look };
export type Look = { at: number; area: [number, number, number, number] };
/** What stands over the picture: a caption or a title. Its middle and its size, where 0 is the middle of the picture and 1 its right or lower edge. */
export type Over = { name: string; from: number; to: number; x: number; y: number; wide: number; high: number };

/**
 * What is wrong in a scene, in seconds of the scene. `models`: by the media id of a clip; one that is not there is not
 * looked at. `over`: the texts above it, in the same seconds.
 */
export function checkScene({ clips, models, canvas, length, over = [] }: { clips: readonly Clip[]; models: ReadonlyMap<string, Model>; canvas: { width: number; height: number }; length: number; over?: readonly Over[] }): Problem[] {
	const pixels = canvas.height / CANVAS_UNITS, problems: Problem[] = [];
	const actors = clips.flatMap((clip) => { const model = clip.mediaId && !clip.hidden ? models.get(clip.mediaId) : undefined; return model ? [new Actor(clip, model, pixels)] : []; });
	const people = actors.filter(({ model }) => model.acts), things = actors.filter(({ model, clip }) => !model.acts && model.box && Object.keys(clip.animations).some((path) => /^transform\.position/.test(path)));
	const cameras = clips.filter(({ definitionId }) => definitionId === "camera3d").map((clip) => ({ clip, value: numbers(clip), from: clip.startTime / TICKS_PER_SECOND, to: (clip.startTime + clip.duration) / TICKS_PER_SECOND }));
	const cuts = cameras.map(({ from }) => from), last = Math.min(length, LONGEST);
	/** Each run of frames for which `wrong` says something, if it is at least `least` seconds long. */
	const watch = (from: number, to: number, least: number, wrong: (time: number) => number | false, says: (most: number, from: number, to: number) => string, spot?: (time: number) => Vec3 | null | undefined) => {
		let start = -1, most = 0;
		const first = Math.max(0, Math.ceil(from * RATE - 1e-6)), end = Math.floor(Math.min(to, last) * RATE + 1e-6) - 1;
		for (let frame = first; frame <= end + 1; frame++) {
			const off = frame <= end && wrong(frame / RATE);
			if (off !== false) { if (start < 0) { start = frame; most = 0; } most = Math.max(most, off); continue; }
			if (start >= 0 && (frame - start) / RATE >= least - 1e-6) problems.push({ from: start / RATE, to: (frame - 1) / RATE, says: says(most, start / RATE, (frame - 1) / RATE), ...(spot && lookAt((start + ((frame - 1 - start) >> 1)) / RATE, spot((start + ((frame - 1 - start) >> 1)) / RATE))) });
			start = -1;
		}
	};
	const cut = (time: number) => cuts.some((at) => Math.abs(at - time) < 1.5 / RATE);
	const units = (value: number) => Math.round(value * 100) / 100;

	/** Where a place is in the picture: 1 is its edge; null behind the camera. */
	const seen = (at: Vec3, time: number): { x: number; y: number; scale: number } | null => {
		const camera = cameras.find(({ from, to }) => time >= from - 1e-6 && time < to - 1e-6);
		if (!camera) return null;
		const [x, y, z, orbit, elevation, roll, distance, fov, turn] = ([["transform.positionX", 0], ["transform.positionY", 0], ["transform.positionZ", 0], ["cameraOrbit", 0], ["cameraElevation", 0], ["cameraRoll", 0], ["cameraDistance", 3.5], ["cameraFov", 45], ["transform.rotate", 0]] as const).map(([path, rest]) => camera.value(path, rest)(time));
		const inside = turned(back(after(turnOf(0, orbit, 0), turnOf(-elevation, 0, 0))), minus(at, [x / pixels, -y / pixels, z / pixels])), away = distance - inside[2];
		if (away < 0.05) return null;
		const high = away * Math.tan((fov * Math.PI) / 360), angle = ((roll + turn) * Math.PI) / 180, [a, b] = [inside[0] * Math.cos(angle) - inside[1] * Math.sin(angle), inside[0] * Math.sin(angle) + inside[1] * Math.cos(angle)];
		return { x: (a / high) * (canvas.height / canvas.width), y: -b / high, scale: 1 / high };
	};
	/** Where the camera stands. */
	const eyeOf = (time: number): Vec3 | null => {
		const camera = cameras.find(({ from, to }) => time >= from - 1e-6 && time < to - 1e-6);
		if (!camera) return null;
		const [x, y, z, orbit, elevation, distance] = ([["transform.positionX", 0], ["transform.positionY", 0], ["transform.positionZ", 0], ["cameraOrbit", 0], ["cameraElevation", 0], ["cameraDistance", 3.5]] as const).map(([path, rest]) => camera.value(path, rest)(time));
		return add([x / pixels, -y / pixels, z / pixels], turned(after(turnOf(0, orbit, 0), turnOf(-elevation, 0, 0)), [0, 0, distance]));
	};
	/** The part of the picture around this place, a square so many units long; nothing where it is out of the picture. */
	const lookAt = (at: number, place: Vec3 | null | undefined, long = 1): { look?: Look } => {
		const spot = place && seen(place, at);
		if (!spot || Math.abs(spot.x) > 0.98 || Math.abs(spot.y) > 0.98) return {};
		const wide = canvas.width / canvas.height, high = Math.min(1, Math.max(0.08, (long * spot.scale) / 2)), side = Math.min(1, high / wide);
		const from = (middle: number, long: number) => Math.min(1 - long, Math.max(0, (middle + 1) / 2 - long / 2));
		return { look: { at: Math.round(at * 100) / 100, area: [from(spot.x, side), from(spot.y, high), side, high].map((value) => Math.floor(value * 100) / 100) as Look["area"] } };
	};
	const faceSeen = (actor: Actor, time: number) => { const { place } = actor.face(time), at = seen(place, time); return !!at && Math.abs(at.x) < 0.97 && Math.abs(at.y) < 0.97; };

	const nearHand = (actor: Actor, side: "R" | "L", time: number) => { const hand = actor.hand(side, time), at = hand && seen(hand, time); return !!at && Math.abs(at.x) < 0.7 && Math.abs(at.y) < 0.5 && at.scale > 1.4; };

	// The floor is where the scene has it: its ground, else 0 as in a place made here, else where the lowest of them stands most of the time.
	const ground = clips.find(({ definitionId, hidden }) => definitionId === "ground3d" && !hidden);
	const heights = people.flatMap((actor) => {
		const end = Math.min(actor.to, last), low = Array.from({ length: 9 }, (_, i) => SIDES.flatMap(([side]) => actor.sole(side, actor.from + ((end - actor.from) * i) / 9)?.[1] ?? [])).filter((soles) => soles.length > 1).map((soles) => Math.min(...soles)).sort((a, b) => a - b);
		return low.length ? [low[low.length >> 1]] : [];
	});
	const floor = ground ? -numbers(ground)("transform.positionY")(0) / pixels : !heights.length || heights.some((each) => Math.abs(each) < 0.1) ? 0 : Math.min(...heights);

	// What else a foot stands on: a stage, a step or a crate of the place, or a thing.
	const solid = actors.filter(({ model }) => !model.acts && model.surface);
	const stoodOn = (foot: Vec3, time: number) => solid.some((other) => {
		if (time < other.from || time >= other.to) return false;
		const { place, turn } = other.root(time), large = size(turned(turn, [1, 0, 0])) || 1, reach = 0.1 / large;
		return other.model.surface!.distance(turned(back(turn), minus(foot, place)).map((value) => value / large / large) as Vec3, reach) < reach;
	});

	for (const actor of people) {
		const { name, model, from, to } = actor, sits = (time: number) => SIDES.some(([side]) => { const leg = actor.at(`Leg${side}`, time); return !!leg && upOf(leg.turn, [0, -1, 0])[1] > -0.5; });
		for (const [side, word] of SIDES) {
			// A foot on the floor stays where it is.
			let slid = 0, start = 0;
			const step = 1 / RATE;
			for (let time = Math.ceil(from * RATE) / RATE + step; time < Math.min(to, last); time += step) {
				const [was, is] = [actor.sole(side, time - step), actor.sole(side, time)];
				if (!was || !is) break;
				const moved = Math.hypot(is[0] - was[0], is[2] - was[2]), stands = is[1] - floor < 0.045 && was[1] - floor < 0.045 && !sits(time) && moved > 0.35 * step && !cut(time);
				if (stands) { if (!slid) start = time - step; slid += moved; }
				if ((!stands || time + step >= Math.min(to, last)) && slid) { if (slid > 0.3) problems.push({ from: start, to: time, says: `${name}'s ${word} foot slides ${units(slid)} over the floor while it stands on it. More or fewer steps for that way: give the walk another end, or a nearer spot` }); slid = 0; }
			}
			const bends = (joint: string, least: number, wrong: (turn: Turn) => number | false, says: string | ((most: number) => string), when?: (time: number) => boolean) => { if (model.upright.has(joint)) watch(from, to, least, (time) => { const turn = (!when || when(time)) && actor.bend(joint, time); return turn ? wrong(turn) : false; }, (most) => `${name}'s ${word} ${typeof says === "string" ? says : says(most)}`, (time) => actor.at(joint, time)?.place); };
			bends(`Forearm${side}`, 0.1, (turn) => upOf(turn, [0, -1, 0])[2] < -0.3 && 1, `elbow bends backwards. part.Forearm${side}.rotationX bends it forwards below 0`);
			const { trunk } = model, elbowIn = (time: number) => {
				const [chest, elbow] = [actor.at("Chest", time) ?? actor.at("Body", time), actor.at(`Forearm${side}`, time)], large = chest && Math.hypot(chest.turn[0], chest.turn[3], chest.turn[6]);
				return trunk && chest && elbow && large ? depthIn(trunk, turned(back(chest.turn), minus(elbow.place, chest.place)).map((value) => value / large ** 2) as Vec3) * large : 0;
			};
			if (trunk) watch(from, to, 0.3, (time) => elbowIn(time) > 0.04 && elbowIn(time), (most) => `${name}'s ${word} elbow is ${units(most)} inside their body. Swing it out: part.Arm${side}.rotationZ ${side === "R" ? "below" : "above"} 0, or the hand further from the body`, (time) => actor.at(`Forearm${side}`, time)?.place);
			bends(`Shin${side}`, 0.1, (turn) => upOf(turn, [0, -1, 0])[2] > 0.3 && 1, `knee bends forwards. part.Shin${side}.rotationX bends it backwards above 0`);
			// Seen from near, an arm that breaks off at the wrist looks like the neck of a swan.
			if (cameras.length) bends(`Hand${side}`, 0.5, (turn) => { const by = (Math.acos(Math.max(-1, Math.min(1, -upOf(turn, [0, -1, 0])[1]))) * 180) / Math.PI; return by > KINKED && by; }, (most) => `wrist is bent by ${Math.round(most)} degrees, and it is seen from near. Bring the elbow to where the forearm runs straight on into the hand`, (time) => nearHand(actor, side, time));
			bends(`Hand${side}`, 0.1, (turn) => angleBetween([1, 0, 0, 0, 1, 0, 0, 0, 1], turn) > WRIST_MOST + 2 && 1, `wrist is turned further than a wrist goes. Turn the forearm instead: part.Forearm${side}.rotationY`);
		}
		for (const { side, joint, lies } of actor.model.pupils ?? []) {
			const [x, y, z, ...turns] = ["positionX", "positionY", "positionZ", "rotationX", "rotationY"].map((what) => actor.value(`part.${joint}.${what}`)), lacks = (time: number) => lies(x(time), y(time)) - z(time);
			watch(from, to, 0.2, (time) => !turns.some((turn) => turn(time)) && lacks(time) > SUNK && lacks(time), (most) => `the ${side === "R" ? "right" : "left"} pupil of ${name} goes behind the white of the eye, which is round. Bring it ${Math.ceil(most * 1000) / 1000} further to the front there: part.${joint}.positionZ`, (time) => actor.face(time).place);
		}
		if (SIDES.every(([side]) => actor.sole(side, from))) {
			const lowest = (time: number) => Math.min(...SIDES.map(([side]) => actor.sole(side, time)![1])) - floor;
			watch(from, to, 0.8, (time) => !sits(time) && lowest(time) > 0.08 && !SIDES.some(([side]) => stoodOn(actor.sole(side, time)!, time)) && lowest(time), (most) => `${name} hangs ${units(most)} above the floor. transform.positionY goes down as it grows, ${Math.round(pixels)} for 1`);
			watch(from, to, 0.3, (time) => !sits(time) && lowest(time) < -0.1 && -lowest(time), (most) => `${name}'s feet are ${units(most)} under the floor`);
		}
		if (model.upright.has("Head")) watch(from, to, 0.2, (time) => {
			const ahead = upOf(actor.root(time).turn, [0, 0, 1]), looks = upOf(actor.at("Head", time)!.turn, [0, 0, 1]);
			return (Math.acos(Math.max(-1, Math.min(1, (ahead[0] * looks[0] + ahead[2] * looks[2]) / (Math.hypot(ahead[0], ahead[2]) * Math.hypot(looks[0], looks[2]) || 1)))) * 180) / Math.PI > 115 && 1;
		}, () => `${name}'s head is turned further than a neck goes. Turn the whole body: rotationY of the clip`);
		// A joint or a body that is somewhere else at once.
		for (const joint of ["Body", "Chest", "Head", "ArmR", "ArmL", "ForearmR", "ForearmL"]) if (model.named.has(joint)) {
			const jumps: number[] = [];
			watch(from + 1.5 / RATE, to, 0, (time) => { const [was, is] = [actor.bend(joint, time - 1 / RATE)!, actor.bend(joint, time)!], by = angleBetween(was, is); if (by > 60 && !cut(time)) jumps.push(time); return false; }, () => "");
			for (const time of jumps.filter((at, i) => !i || at - jumps[i - 1] > 0.3)) problems.push({ from: time, to: time, says: `${name}'s ${joint} jumps to another pose from one picture to the next. Give it keyframes 0.2 s apart or more` });
		}
		watch(from + 1.5 / RATE, to, 0, (time) => { const by = size(minus(actor.root(time).place, actor.root(time - 1 / RATE).place)); return by > 0.4 && !cut(time) && by; }, (most) => `${name} is ${units(most)} further from one picture to the next. Let them walk, or cut the camera there`);
		let before = actor.pose(from);
		watch(from, to, 2.5, (time) => { const now = actor.pose(time), still = now.every((each, i) => Math.abs(each - before[i]) < 0.02); before = now; return still && 1; }, (_, start, end) => `${name} does not move at all for ${units(end - start)} s, as a statue does. Something small is enough: a breath, a look, a nod`);
		if (cameras.length) {
			const { talks } = actor, speaks = (time: number) => talks.some((at) => Math.abs(at - time) < 0.35);
			watch(from, to, 2.5, (time) => speaks(time) && !faceSeen(actor, time) && 1, () => `${name} talks, and their face is not in the picture. A shot on them, or two`);
			for (const text of over) watch(Math.max(from, text.from), Math.min(to, text.to), 0.5, (time) => {
				const { place, radius } = actor.face(time), at = seen(place, time);
				return !!at && Math.abs(at.y) < 0.97 && Math.abs(at.y - text.y) < text.high / 2 + radius * at.scale * 0.55 && Math.abs(at.x - text.x) < text.wide / 2 + radius * at.scale * 0.55 * (canvas.height / canvas.width) && 1;
			}, () => `the text "${text.name}" lies over ${name}'s face. Move it with transform.positionY, or take another shot`);
		}
	}
	for (const [i, one] of people.entries()) for (const other of people.slice(i + 1)) {
		watch(Math.max(one.from, other.from), Math.min(one.to, other.to), 0.2, (time) => { return size(minus(one.skull(time), other.skull(time))) < (one.face(time).radius + other.face(time).radius) * 0.75 && 1; }, () => `the heads of ${one.name} and ${other.name} go into each other. Put them further apart`);
	}
	/** Whether the picture is of a hand, from near: then nobody looks for a face. */
	const ofHand = (time: number) => people.some((actor) => time >= actor.from && time < actor.to && SIDES.some(([side]) => nearHand(actor, side, time)));
	/** Whether the picture is of a thing or a place, as its camera is named, and looks at nobody's head: then nobody looks for a face either. */
	const ofThing = (time: number) => {
		const camera = cameras.find(({ from, to }) => time >= from - 1e-6 && time < to - 1e-6), shots = /^Camera \d+: (.+)$/.exec(camera?.clip.name ?? "")?.[1].split(" > ") ?? [], things = shots.filter((shot) => shot === "thing" || shot === "detail" || shot === "inside");
		if (!camera || !things.length) return false;
		const [x, y, z] = (["transform.positionX", "transform.positionY", "transform.positionZ"] as const).map((path) => camera.value(path, 0)(time)), looks: Vec3 = [x / pixels, -y / pixels, z / pixels];
		return !people.some((actor) => time >= actor.from && time < actor.to && size(minus(actor.skull(time), looks)) < 0.6);
	};
	if (cameras.length && people.length) watch(0, last, 1.2, (time) => !ofHand(time) && !ofThing(time) && !people.some((actor) => time >= actor.from && time < actor.to && faceSeen(actor, time)) && 1, () => "nobody's face is in the picture");
	/** Whether something is in or at something else that stands there, such as a key in its lock. */
	const isIn = (thing: Actor, time: number) => {
		const { place, turn } = thing.root(time), box = thing.model.box!, middle = add(place, turned(turn, box.from.map((each, i) => (each + box.to[i]) / 2) as Vec3));
		return actors.some((other) => {
			if (other === thing || other.model.acts || !other.model.box || time < other.from || time >= other.to) return false;
			const { from: least, to: most } = other.model.box, root = other.root(time), large = Math.hypot(root.turn[0], root.turn[3], root.turn[6]) || 1, at = turned(back(root.turn), minus(middle, root.place)).map((value) => value / large / large);
			// A room is no thing something is put into.
			return Math.max(...most.map((each, i) => each - least[i])) * large < 5 && at.every((value, i) => value > least[i] - 0.15 / large && value < most[i] + 0.15 / large);
		});
	};
	for (const thing of things) {
		const box = thing.model.box!, holders = people.flatMap((actor) => SIDES.map(([side]) => ({ actor, side })));
		if (!holders.length || Math.max(...box.to.map((value, i) => value - box.from[i])) * size(turned(thing.root(thing.from).turn, [1, 0, 0])) > 2.5) continue;
		/** How far the nearest hand is from it. */
		const off = (time: number) => {
			const { place, turn } = thing.root(time), large = Math.hypot(turn[0], turn[3], turn[6]) || 1;
			return Math.min(...holders.map(({ actor, side }) => {
				const hand = time >= actor.from && time < actor.to ? actor.hand(side, time) : null;
				if (!hand) return Number.POSITIVE_INFINITY;
				const inside = turned(back(turn), minus(hand, place)).map((value) => value / large / large);
				return Math.hypot(...inside.map((value, i) => Math.max(box.from[i] - value, 0, value - box.to[i]))) * large;
			}));
		};
		const lowest = (time: number) => { const { place, turn } = thing.root(time); return Math.min(...Array.from({ length: 8 }, (_, corner) => add(place, turned(turn, [0, 1, 2].map((i) => (corner >> i & 1 ? box.to : box.from)[i]) as Vec3))[1])) - floor; };
		for (const actor of people) if (cameras.length && actor.model.upright.has("Head")) watch(Math.max(thing.from, actor.from), Math.min(thing.to, actor.to), 0.6, (time) => {
			const eye = eyeOf(time);
			if (!eye || !faceSeen(actor, time)) return false;
			// The line from the camera to the mouth, in the space of the thing.
			const head = actor.at("Head", time)!, { radius } = actor.face(time), mouth = add(head.place, upOf(head.turn, [0, 0.55, 0.84]), radius), { place, turn } = thing.root(time), large = Math.hypot(turn[0], turn[3], turn[6]) || 1;
			const [a, b] = [eye, mouth].map((at) => turned(back(turn), minus(at, place)).map((value) => value / large / large));
			let [near, far] = [0, 0.98];
			for (const i of [0, 1, 2]) {
				const way = b[i] - a[i], ends = [(box.from[i] - a[i]) / way, (box.to[i] - a[i]) / way];
				if (Math.abs(way) < 1e-9) { if (a[i] < box.from[i] || a[i] > box.to[i]) return false; continue; }
				near = Math.max(near, Math.min(...ends));
				far = Math.min(far, Math.max(...ends));
			}
			return near < far && 1;
		}, () => `${thing.name} hides the mouth of ${actor.name}. Hold it lower or to the side, or let the camera look from the other side`);
		watch(thing.from, thing.to, 0.2, (time) => { const away = off(time); return away > 0.2 && lowest(time) > 0.12 && !isIn(thing, time) && away; }, (most) => `${thing.name} hangs in the air${Number.isFinite(most) ? `, ${units(most)} from the nearest hand` : ""}. Move it to the hand, or change the arm back`);
	}
	// A thumb lies on the fingers of a fist, not in them.
	for (const actor of people) for (const { side, pieces } of actor.model.hands ?? []) {
		const thumb = pieces.filter(({ name }) => name === `Thumb${side}2` || name === `Thumb${side}3`), rows = FINGERS.map((finger) => pieces.filter(({ name }) => name.startsWith(`${finger}${side}`)).sort((a, b) => a.name.localeCompare(b.name))).filter(({ length }) => length > 1);
		if (!thumb.length || !rows.length) continue;
		const large = (part: number) => size(turned(actor.part(part, actor.from).turn, [1, 0, 0])), least = 0.7 * Math.min(...rows.flat().map(({ part, thick }) => (thick / 2) * large(part)));
		const deepest = (time: number) => {
			const lines = rows.flatMap((row) => { const at = row.map(({ name }) => actor.at(name, time)!.place); return row.map(({ part, thick }, i) => ({ a: at[i], b: at[i + 1] ?? add(at[i], minus(at[i], at[i - 1]), 0.5), thick: (thick / 2) * large(part) })); });
			return Math.max(...thumb.flatMap(({ part, points }) => { const { place, turn } = actor.part(part, time); return points.filter((_, i) => i % 3 === 0).map((point) => { const at = add(place, turned(turn, point)); return Math.max(...lines.map(({ a, b, thick }) => thick - toLine(at, a, b))); }); }));
		};
		let known = -1, deep = 0;
		watch(actor.from, actor.to, 0.3, (time) => { const step = Math.floor(time / LOOKS); if (step !== known) { known = step; deep = deepest(time); } return deep > least && deep; }, () => `the thumb of ${actor.name}'s ${side === "R" ? "right" : "left"} hand goes into its own fingers. Turn it off with part.Thumb${side}, or let "hand" of an action close the hand: fist, point, peace, ok`, (time) => actor.at(`Hand${side}`, time)?.place);
	}
	// Whether the fingers are on what a hand holds: neither beside it nor in it.
	for (const thing of things) if (thing.model.surface) for (const actor of people) for (const hand of actor.model.hands ?? []) {
		const { surface, box } = thing.model as Model & { surface: Surface; box: { from: Vec3; to: Vec3 } }, joint = `Hand${hand.side}`, word = hand.side === "R" ? "right" : "left", start = Math.max(thing.from, actor.from), end = Math.min(thing.to, actor.to, last);
		const middle = box.from.map((each, i) => (each + box.to[i]) / 2) as Vec3, sides = box.to.map((each, i) => each - box.from[i]), thin = sides.indexOf(Math.min(...sides)), large = size(turned(thing.root(start).turn, [1, 0, 0])) || 1;
		if (Math.max(...sides) * large > 2.5) continue;
		// A mitten gives way more than a finger does.
		const thick = Math.min(...hand.pieces.filter(({ name }) => !name.startsWith("Hand")).map(({ part, thick }) => thick * size(turned(actor.part(part, start).turn, [1, 0, 0])))), beside = Math.max(BESIDE, 0.2 * thick), within = Math.max(WITHIN, 0.35 * thick);
		const thumbs = hand.pieces.some(({ name }) => name.startsWith("Thumb"));
		/** How long a centimetre is, on somebody of this size. */
		const cm = (value: number) => Math.round((value / (Math.max(0.1, (actor.model.rest.get("Head")?.[1] ?? 1.5) - (actor.model.rest.get("Head") ? floorOf(actor.model) : 0)) * (size(turned(actor.root(start).turn, [1, 0, 0])) || 1))) * 1350) / 10;
		const inHand = (time: number): Vec3 => { const { place, turn } = actor.at(joint, time)!, at = thing.root(time), by = Math.hypot(turn[0], turn[3], turn[6]) || 1; return turned(back(turn), minus(add(at.place, turned(at.turn, middle)), place)).map((value) => value / by) as Vec3; };
		const into = (time: number) => { const { place, turn } = thing.root(time); return (at: Vec3) => turned(back(turn), minus(at, place)).map((value) => value / large / large) as Vec3; };
		const near = (time: number) => { const at = into(time)(actor.at(joint, time)!.place); return Math.hypot(...at.map((value, i) => Math.max(box.from[i] - value, 0, value - box.to[i]))) * large < NEAR + thick; };
		const times = Array.from({ length: Math.max(0, Math.floor((end - start) / LOOKS)) }, (_, i) => start + (i + 0.5) * LOOKS), close = times.map(near);
		// It is held while it goes along with the hand, and somewhere.
		const goes = times.map((time, i) => close[i] && size(minus(inHand(Math.min(end, time + LOOKS / 2)), inHand(Math.max(start, time - LOOKS / 2)))) < 0.012), held = times.map(() => false);
		for (let i = 0; i < times.length; i++) {
			let to = i;
			while (to < times.length && goes[to]) to++;
			const run = times.slice(i, to).map((time) => { const at = thing.root(time); return add(at.place, turned(at.turn, middle)); });
			if (run.length > 2 && [0, 1, 2].some((axis) => Math.max(...run.map((at) => at[axis])) - Math.min(...run.map((at) => at[axis])) > 0.05)) held.fill(true, i, to);
			i = Math.max(i, to - 1);
		}
		// A quick turn of the hand is no letting go.
		for (let i = 1; i < times.length; i++) if (!held[i] && held[i - 1]) { const next = held.indexOf(true, i); if (next > 0 && (next - i) * LOOKS < 0.55 && close.slice(i, next).every(Boolean)) held.fill(true, i, next); }
		const looked = times.map((time, i) => {
			if (!close[i]) return undefined;
			const here = into(time);
			const flat = held[i] && thumbs && sides[thin] * large < FLAT && sides[thin] < 0.5 * [...sides].sort((a, b) => a - b)[1], touches = [false, false];
			let gap = held[i] ? 0.3 / large : 0, deep = 0, who = "";
			for (const { part, name, points } of hand.pieces) {
				const { place, turn } = actor.part(part, time), [low, high] = [[0], [0]];
				for (const point of points) {
					const at = here(add(place, turned(turn, point)));
					if (gap > 0) gap = Math.min(gap, surface.distance(at, gap));
					if (flat && !name.startsWith("Hand") && !touches[Number(at[thin] > middle[thin])] && surface.distance(at, TOUCH / large) < TOUCH / large) touches[Number(at[thin] > middle[thin])] = true;
					if (sides[thin] * large < THIN) { if (at.every((value, axis) => axis === thin || (value > box.from[axis] && value < box.to[axis]))) (at[thin] > middle[thin] ? high : low).push(Math.abs(at[thin] - middle[thin]) - sides[thin] / 2); }
					else if (surface.inside(at)) { const by = surface.distance(at, 0.3 / large); if (by > deep) { deep = by; who = name; } }
				}
				const through = Math.min(Math.max(...low), Math.max(...high));
				if (through > deep) { deep = through; who = name; }
			}
			// What lies on a hand is held by that; anything else flat needs a finger on both sides.
			const other = touches[0] !== touches[1] && turned(thing.root(time).turn, [0, 1, 2].map((axis) => (axis === thin ? (touches[1] ? 1 : -1) : 0)) as Vec3)[1] / large;
			return { gap: gap * large, deep: deep * large, who, loose: other !== false && other > -DOWN };
		});
		const tell = (wrong: (at: { gap: number; deep: number; who: string; loose: boolean }, i: number) => number, least: number, says: (most: number, who: string) => string) => {
			for (let i = 0; i < times.length; i++) {
				let to = i, most = 0, who = "";
				for (; to < times.length; to++) { const each = looked[to], by = each ? wrong(each, to) : 0; if (by <= 0) break; if (by > most) { most = by; who = each!.who; } }
				if ((to - i) * LOOKS >= least) problems.push({ from: times[i], to: times[to - 1], says: says(most, who), ...lookAt(times[i + ((to - i) >> 1)], actor.at(joint, times[i + ((to - i) >> 1)])?.place), ...(!times.slice(i, to).some((time) => { const at = seen(actor.at(joint, time)!.place, time); return !!at && Math.abs(at.x) < 1 && Math.abs(at.y) < 1; }) && cameras.length > 0 && { unseen: true as const }) });
				i = Math.max(i, to);
			}
		};
		tell(({ gap }, i) => (held[i] && gap > beside && !isIn(thing, times[i]) ? gap : 0), 0.3, (most) => `no finger of ${actor.name}'s ${word} hand touches ${thing.name}, which goes along ${cm(most)} cm beside it. Move it between the fingers`);
		tell(({ loose }, i) => (loose && held[i] && !isIn(thing, times[i]) ? 1 : 0), 0.4, () => `${actor.name}'s ${word} hand is on one side of ${thing.name} only, so nothing holds it. Bring the thumb to the other side with part.Thumb${hand.side}, or move ${thing.name} between them`);
		tell(({ deep }) => (deep > within ? deep : 0), 0.3, (most, who) => `the ${fingerOf(who)} of ${actor.name}'s ${word} hand ${fingerOf(who) === "fingers" ? "go" : "goes"} ${cm(most)} cm into ${thing.name}. ${who.startsWith("Hand") ? "Move" : `Turn it off with part.${who}, or move`} ${thing.name} out of it`);
	}
	return problems.sort((a, b) => a.from - b.from);
}

/** How high the lowest joint of its legs is at rest. */
const floorOf = ({ box }: Model) => box?.from[1] ?? 0;
/** A name of a finger, as people say it. */
const fingerOf = (name: string): string => { const known = /(thumb|index|middle|ring|pinky|little)/i.exec(name)?.[1].toLowerCase(); return known ? (known === "thumb" ? "thumb" : `${known === "pinky" ? "little" : known} finger`) : /finger/i.test(name) ? "fingers" : "palm"; };
