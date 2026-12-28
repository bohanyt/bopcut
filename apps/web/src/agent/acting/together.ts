// What characters do with each other and with what they hold: offer, give, take, tap, look, lean in, check. Each winds up,
// goes past and settles, steps nearer when it has to, and whoever it is done to reacts by themselves a moment later.
import { type Closed, handleIn, heldInLine, type InLine } from "@/model3d/closing";
import { inHand, propBoxes, PROPS, propSpace, type PropName, type Space } from "@/model3d/blocky-props";
import type { OwnThing } from "@/model3d/own-thing";
import { pinchAround } from "@/model3d/pinch";
import { type Body, CARRY, type Pose, RATE, type Reach } from "./body";
import { acrossBy, add, after, armLength, back, between, minus, elbowOut, handTurn, shoulderAt, size, solveArm, swingCost, swung, type Placed, type Side, type Turn, turned, turnOf, unit, type Vec3, wristOf } from "./rig";

/** What each does, whether it takes the arms and how long it lasts; `stays`: until the arms do something else. */
export const TOGETHER = {
	offer: { what: "holds out what they hold to somebody (at), who looks at it, and stays", hands: true, length: 0.8, stays: true },
	give: { what: "hands over what they hold to somebody (at), who takes it", hands: true, length: 1 },
	take: { what: "takes what somebody (at) holds, or takes out again what was put into a thing that stands there (at)", hands: true, length: 0.9 },
	tap: { what: "taps a thing somebody holds or that stands there, or a person's shoulder (at)", hands: true, length: 0.9 },
	insert: { what: "puts what they hold into a thing that stands there, or its part (at), such as a slot, and lets go", hands: true, length: 0.95 },
	check: { what: "raises what they hold and reads it, and stays", hands: true, length: 0.8, stays: true },
	show: { what: "turns the front of what they hold to somebody (at), or to the viewer when at is left out, and stays; with back: true they turn it round to its back and to its front again", hands: true, length: 0.8, stays: true },
	look: { what: "looks at a person or a thing (at)", hands: false, length: 1.6 },
	"lean-in": { what: "leans over to look closely (at)", hands: false, length: 1.6 },
	hit: { what: "hits somebody (at) at when: both stand still for two frames as it lands, then whoever is hit is knocked back; text and sound come on that frame", hands: true, length: 0.9 },
} as const satisfies Record<string, { what: string; hands: boolean; length: number; stays?: boolean }>;
export type TogetherName = keyof typeof TOGETHER;
export const TOGETHER_NAMES = Object.keys(TOGETHER) as TogetherName[];
export const isTogether = (name: string): name is TogetherName => Object.hasOwn(TOGETHER, name);

/** Somebody, a thing in somebody's hand, or a place (units), such as a thing that stands there with its `front` to this side. */
export type Target = { who: string; what?: string } | { x: number; y: number; z: number; front?: Vec3; /** The thing that stands there, and which part of it. */ thing?: string; part?: string };
/** A thing on its way into something: on it from `from`, let go at `to`, and there until `ends`. `way`: where its file's zero is and how it is turned, upright as it is, on a frame. */
export type Put = { what: string; from: number; to: number; ends: number; way: (frame: number) => { place: Vec3; turn: Turn } };
export type Player = { body: Body; /** How large the head is; 1: as a blocky one. */ head: number; holds: string | undefined; sits: (time: number) => boolean; /** The room each thing takes in a hand. */ space: (what: string) => Space; /** What a thing made elsewhere is like. */ own: (what: string) => OwnThing; /** How far things made elsewhere are turned over in this hand, at the end of what is planned. */ over: Map<string, number>; /** What they put into something. */ puts: Put[]; /** What they take out of something: on its way until `to`. */ pulls: Put[]; /** How their right hand closes for a while instead of around what it holds. */ grips: { from: number; to: number; closed: Closed }[]; /** When something level goes on in line with their fingers; `far`: held at its other end; `up`: it stands on them, held at its lower edge, and is to be turned so. */ lines: { what: string; from: number; to: number; far: boolean; up?: (frame: number) => Turn }[] };
type Stage = {
	length: number;
	player: (name: string) => Player;
	players: () => Iterable<Player>;
	/** Turns somebody to a place, as far as the viewer still sees the face. */
	face: (name: string, time: number, place: { x: number; z: number }, most?: number, /** Turns smaller than this are left out. */ least?: number) => void;
	/** When their arms are needed for something else, at the latest when the scene ends; a moment later when somebody takes what they hold. */
	free: (name: string, after: number) => number;
	/** They hold this from now on, or nothing. */
	hold: (name: string, time: number, what: string | undefined) => void;
	/** A hand that has to get somewhere, to tell when it does not. */
	watch: (reach: Reach) => void;
	/** Which of the places to stand it is this time, the best one first; `strain`: how the arm did there, once all have settled. */
	stance: (strain: () => number) => number;
};
type Doing = { who: string; from: number; to: number; at?: Target; what?: string; /** How often it is pushed until it goes in. */ tries?: number; /** Its back is shown too. */ back?: boolean };

const frameOf = (time: number) => Math.round(time * RATE);
/** A hit lands this long after it starts, everybody stands still for so many frames, and whoever is hit ends up this far back. */
export const HIT_LANDS = 0.25, HIT_FROZEN = 2, KNOCKED_BACK = 0.55;
/** A hit lands no earlier than this into its scene: there is a step up to them before the fist goes back. */
export const HIT_ROOM = 0.5;
/** The frame on which a hit that starts at `from` lands, in seconds. */
export const hitLands = (from: number): number => frameOf(from + HIT_LANDS) / RATE;
/** Things with a side to read, which points away from whoever holds them up. */
const READ: ReadonlySet<string> = new Set<PropName>(["Phone", "Paper"]);
/** Whether one reads it or types on it: a phone, a paper, or something made elsewhere. */
export const hasScreen = (what: string | undefined): what is string => !!what && (READ.has(what) || !isProp(what));
const PIXEL = 1 / 16;
/** The middle of a thing and of the side that is read, in the space it is made in. */
function shapeOf({ from, to }: Space): { middle: Vec3; front: Vec3 } {
	const middle = [0, 1, 2].map((axis) => (from[axis] + to[axis]) / 2) as Vec3;
	return { middle, front: [middle[0], from[1], middle[2]] };
}
/** The middle of its front where no finger of the hand around it is, and how high that part is. */
export function bareOf(me: Pick<Player, "body" | "space" | "own">, what: string): { at: Vec3; high: number } {
	const space = me.space(what), { front } = shapeOf(space), { digits } = me.body.rig, top = space.to[2], whole = top - space.from[2], index = digits?.fingers.Index ?? digits?.fingers.Middle;
	if (!index || pinches(me, what) || (!isProp(what) && me.own(what).free)) return { at: front, high: whole };
	// The fingers close around it across its width, the index the highest.
	const { at, shift } = inHand(space, me.body.rig), covered = Math.max(...index.joints.map(([, , z]) => z)) + index.thick / 2 - at[2] - shift[2], high = top - covered;
	return high < 0.06 || covered < space.from[2] ? { at: front, high: whole } : { at: [front[0], front[1], covered + high / 2], high };
}
/** The same place in the space of the wrist that holds it, `turned` over by so many degrees. */
export const heldAt = ({ body: { rig }, space }: Pick<Player, "body" | "space">, what: string, place: Vec3, over = 0, tilt = 0): Vec3 => { const { at, shift } = inHand(space(what), rig); return add(at, turned(turnOf(tilt, 0, over), add(place, shift))); };
/** Whether it is one of the things made by code, which are parts of whoever holds them. */
export const isProp = (what: string): what is PropName => (PROPS as readonly string[]).includes(what);
/** Whether they hold it between thumb and fingers. */
export const pinches = ({ body, own }: Pick<Player, "body" | "own">, what: string | undefined): what is string => !!what && !isProp(what) && !!own(what).space.pinch && !!body.rig.pinch;
/** Turns the right hand of whoever holds something thin, seen from how they stand: x to their left, z ahead. */
export function showThin({ body }: Player, from: number, to: number, point: Vec3, palm: Vec3): void {
	body.wrist({ side: "R", from, to, way: (frame) => { const way = turnOf(0, body.headingOn(frame), 0); return { point: turned(way, point), palm: turned(way, palm) }; } });
}
/** The setting that tilts a thing in a hand, up to the eyes. */
export const tiltPath = (what: string) => `${isProp(what) ? "part" : "thing"}.${what}.rotationX`;
/** The setting that turns a thing over in a hand. */
export const overPath = (what: string) => `${isProp(what) ? "part" : "thing"}.${what}.rotationZ`;
/** Turns a thing made elsewhere over in the hand, or back: its front to whoever holds it (180), or to the others (0). */
export function turnOver({ body, over }: Player, what: string | undefined, time: number, to: 0 | 180): void {
	if (!what || isProp(what) || (over.get(what) ?? 0) === to) return;
	// What is turned over right away was so before anybody looked.
	if (time < 0.3 && !over.has(what)) body.begins(overPath(what), to); else body.ease(overPath(what), time, to);
	over.set(what, to);
}
/** The same while somebody looks at it: round in steps, as the hand goes, not in a flick of its own. */
function comesRound({ body }: Player, what: string, time: number, to: 0 | 180): void {
	for (const share of [0.25, 0.5, 0.75, 1]) body.ease(overPath(what), time + share * 0.32 - 0.08, 180 - to + (2 * to - 180) * share);
}
/** How thick a thing is between the fingers, in units. */
export const thickOf = (what: string, space: Space): number => { if (space.thick !== undefined) return space.thick; const [grip] = isProp(what) ? propBoxes(what) : [space]; return Math.min(...[0, 1].map((axis) => grip.to[axis] - grip.from[axis])) * (isProp(what) ? PIXEL : 1); };
/** The file stands upright; along an arm that hangs, its up is forward. */
export const LIES = turnOf(90, 0, 0);
/** Where the handle of what hangs from a hand with fingers lies in them, from the wrist. */
const hookOf = ({ digits }: Player["body"]["rig"]): Vec3 | undefined => { const bar = digits && handleIn(digits); return bar && [(bar.from[0] + bar.to[0]) / 2, (bar.from[1] + bar.to[1]) / 2, 0]; };
/** What stands on the palm or hangs from the hand is upright, whatever the hand does: which place of it (units, from the file's zero, turned) is where, and how it is turned. */
export function freely({ body, own }: Pick<Player, "body" | "own">, what: string, frame: number): { place: Vec3; turn: Turn; pivot: Vec3 } | null {
	const free = isProp(what) ? undefined : own(what).free;
	if (!free) return null;
	const { place, turn } = body.placed("HandR", frame), { hand, fingers } = body.rig, palm = free.grip === "palm";
	// A blocky fist is as thick as the arm.
	const at: Vec3 = (!palm && hookOf(body.rig)) || [0, -(palm ? 0.55 : 0.75) * hand, 0];
	return { place: add(add(place, turned(turn, at)), [0, palm ? (fingers ? body.rig.palm ?? 0.02 : 0.125) : 0, 0]), turn: turnOf(0, body.headingOn(frame) + body.easedAt(overPath(what), frame), 0), pivot: free.pivot };
}
/** How something flat that is held level is held in line with the fingers, as a key is, by a hand that can. */
const lineOf = (me: Player, what: string | undefined) => {
	const { digits } = me.body.rig;
	if (!pinches(me, what) || !digits) return undefined;
	const { from, to, level } = me.space(what);
	const line = level ? heldInLine(digits, { long: to[0] - from[0], high: to[2] - from[2], thick: to[1] - from[1] }) : undefined;
	// The end of the finger goes a little aside: seen from above, the thing goes on as the arm does, not as the finger, and its corner stays out of the knuckle.
	return line && { ...line, ahead: unit(add([0, -1, 0], line.over, line.over[1])), deep: 0.75 * line.deep };
};
/** Where it is held then, in the space it is made in, and how that space is turned in the hand: its length along the fingers, its front to the thumb. */
function lineUp(me: Player, what: string, line: InLine, far: boolean): { held: Vec3; turn: Turn } {
	const { from, to } = me.space(what), { middle } = shapeOf({ from, to }), [a, b, c] = [far ? minus([0, 0, 0], line.ahead) : line.ahead, minus([0, 0, 0], line.over), crossed(line.over, far ? minus([0, 0, 0], line.ahead) : line.ahead)];
	return { held: [far ? to[0] - line.deep : from[0] + line.deep, middle[1], middle[2]], turn: [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]] };
}
/** Where the face for the thumb looks then: as the palm does, so that a forearm gets it to both sides. */
const FACES: Vec3 = [1, 0, 0.15];
/** How far something turns between thumb and fingers where the forearm goes no further, in degrees. */
const ROLLS = 15;
/** So much less a hand is bent back than what stands on its fingers, in degrees. */
const LEANS_ON = 35;
/** How something flat is held up to be seen: at its lower edge, standing on in line with the fingers, by a hand that can. */
const uprightOf = (me: Player, what: string | undefined): InLine | undefined => {
	const { digits } = me.body.rig;
	if (!what || isProp(what) || !digits || me.own(what).free) return undefined;
	const { from, to } = me.space(what), [wide, thick, high] = minus(to, from);
	return pinches(me, what) || thick < Math.min(wide, high) / 3 ? heldInLine(digits, { long: high, high: wide, thick }, FACES, LEANS_ON) : undefined;
};
/** Where it is held then, and how its space is turned in the hand: its height along the fingers, its front to the thumb. */
function standUp(me: Player, what: string, line: InLine): { held: Vec3; turn: Turn } {
	const { from, to } = me.space(what), { middle } = shapeOf({ from, to }), b = minus([0, 0, 0], line.over), a = crossed(b, line.ahead), c = line.ahead;
	return { held: [middle[0], middle[1], from[2] + line.deep], turn: [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]] };
}
/** The same, turned in the fingers for what the hand is short of. */
function rolled({ held, turn }: { held: Vec3; turn: Turn }, { body }: Player, wanted: (frame: number) => Turn, frame: number): { held: Vec3; turn: Turn } {
	const all = after(back(body.placed("HandR", frame).turn), wanted(frame)), rest = after(back(turn), all), off = (Math.acos(limit((rest[0] + rest[4] + rest[8] - 1) / 2, 1)) * 180) / Math.PI;
	return { held, turn: between(turn, all, Math.min(1, ROLLS / Math.max(1e-3, off))) };
}
/** Seconds in which something goes over from the way it is held to the way in line with the fingers, or back. */
const LINES_UP = 0.3;
/** How the space a thing is made in lies in the hand that holds it, on a frame. */
export function liesIn(me: Player, what: string, frame: number): Placed {
	const over = me.body.easedAt(overPath(what), frame), tilt = me.body.aimedAt(tiltPath(what), frame), time = frame / RATE, { middle } = shapeOf(me.space(what)), smooth = (part: number) => { const share = Math.min(1, Math.max(0, part)); return share * share * (3 - 2 * share); };
	let now: Placed = { place: heldAt(me, what, [0, 0, 0], over, tilt), turn: turnOf(tilt, 0, over) };
	const mine = me.lines.filter((each) => each.what === what);
	// From one such way to the next it goes straight over, not back to how it is held otherwise.
	for (const [i, lined] of mine.entries()) {
		const goes = mine[i + 1] && mine[i + 1].from < lined.to + LINES_UP, share = smooth(1 - (lined.from - time) / LINES_UP) * (goes ? 1 : smooth(1 - (time - lined.to) / LINES_UP));
		const line = share > 0 && (!goes || time < mine[i + 1].from + 1 / RATE) ? (lined.up ? uprightOf : lineOf)(me, what) : undefined;
		if (!line) continue;
		const { held, turn: along } = lined.up ? rolled(standUp(me, what, line), me, lined.up, frame) : lineUp(me, what, line, lined.far);
		const turn = between(now.turn, along, share), one = add(now.place, turned(now.turn, middle)), other = add(line.at, turned(along, minus(middle, held)));
		now = { place: minus(add(one, minus(other, one), share), turned(turn, middle)), turn };
	}
	return now;
}
/** A place on a thing somebody holds, turned over or not. */
const onThing = (them: Player, what: string, at: Vec3, frame: number): Vec3 => {
	const free = freely(them, what, frame);
	if (free) return add(free.place, turned(free.turn, minus(turned(back(LIES), minus(at, them.own(what).offset)), free.pivot)));
	const { place, turn } = liesIn(them, what, frame);
	return them.body.from("HandR", add(place, turned(turn, at)), frame);
};

/** Where a target is seen: a face, the middle of a thing, a place. */
export function placeOfTarget(target: Target, player: Stage["player"]): (frame: number) => Vec3 {
	if (!("who" in target)) return () => [target.x, target.y, target.z];
	const them = player(target.who), { what } = target;
	return what ? (frame) => onThing(them, what, shapeOf(them.space(what)).middle, frame) : (frame) => add(them.body.placed("Head", frame).place, [0, 0.22, 0]);
}

const level = ([x, , z]: Vec3): Vec3 => [x, 0, z];
const standsAt = ({ body }: Player, frame: number): Vec3 => { const { place } = body.placed("Body", frame); return level(place); };
const LUNGE: Pose = { chest: [15, 9, 0], legL: [-16, 0, 0], shinL: [14, 0, 0], legR: [9, 0, 0] }, LEANS: Pose = { chest: [9, 6, 0], legL: [-9, 0, 0], shinL: [8, 0, 0], legR: [5, 0, 0] };
const DRAWN: Pose = { chest: [-7, -7, 0], armR: [0, 0, -4], foreR: [-26, 0, 0], shinR: [8, 0, 0], legR: [-4, 0, 0] };

/** How far from the middle of somebody a thing is held out to them: clear of their head. */
const clear = ({ head }: Player) => 0.5 + 0.26 * head;
/** How far apart two heads need their bodies to be, also when both bend over the same thing; less when an arm is too short for that. */
const headroom = (me: Player, them: Player) => Math.min((me.head + them.head) * 0.33 + 0.42, armLength(me.body.rig, "R") * 0.95 + clear(them));
/** How far apart two stand when one reaches for the other or for what they hold, so that neither heads meet nor an arm is quite straight. */
const reachable = (me: Player, them: Player) => Math.max(armLength(me.body.rig, "R") * 0.8 + clear(them), headroom(me, them));

/** How far apart they stand when one taps the other: an arm that is bent a little, between shoulders that are turned to each other. */
const beside = (me: Player, them: Player) => Math.max(armLength(me.body.rig, "R") * 0.8 + 0.13 + 0.8 * (wide(me) + wide(them)), (me.head + them.head) * 0.25 + 0.25);
const wide = ({ body: { rig } }: Player) => Math.abs(shoulderAt(rig, "R")[0]);

/** How near two may stand without their heads meeting as they turn to each other: their places, moved apart as far as that takes. */
export function roomFor<Place extends { x: number; z: number }>(people: readonly { place: Place; head: number; stays: boolean }[]): Place[] {
	const places = people.map(({ place }) => ({ ...place }));
	for (let round = 0; round < 6; round++) for (let a = 0; a < places.length; a++) for (let b = a + 1; b < places.length; b++) {
		const [one, other] = [people[a], people[b]], near = apartOf(one.head, other.head), way = { x: places[b].x - places[a].x, z: places[b].z - places[a].z }, apart = Math.hypot(way.x, way.z);
		if (apart >= near || apart < 1e-6 || (one.stays && other.stays)) continue;
		const by = (near - apart) / apart / (one.stays || other.stays ? 1 : 2);
		if (!one.stays) { places[a].x -= way.x * by; places[a].z -= way.z * by; }
		if (!other.stays) { places[b].x += way.x * by; places[b].z += way.z * by; }
	}
	return places;
}
export const apartOf = (one: number, other: number) => (one + other) * 0.3 + 0.18;
/** Steps up to somebody until they are `near` apart, or back when they are much nearer. Whoever sits stays. */
function stepUp(me: Player, them: { x: number; z: number }, near: number, from: number): void {
	const { body } = me, apart = Math.hypot(body.x - them.x, body.z - them.z), way = Math.max(-0.6, Math.min(1.8, apart - near));
	if ((way < 0.08 && way > -0.25) || apart < 1e-6 || me.sits(from)) return;
	const start = Math.max(0, from - 0.24);
	body.go(start, start + Math.max(0.36, Math.abs(way) / 2.6), body.x + ((them.x - body.x) * way) / apart, body.z + ((them.z - body.z) * way) / apart, way > 1);
}
/**
 * Steps to where one uses something that stands there: before its front, a little to the side they come from, so that the
 * viewer sees both, and turns to it. `kink`: how far their wrist would be bent when they stand there and look that way, in
 * degrees; their shoulder may then be nearer to it than their middle.
 */
function standBefore({ stage, me, who, from, to = from }: { stage: Stage; me: Player; who: string; from: number; to?: number }, at: { x: number; z: number }, front: Vec3, near: number, kink?: (place: { x: number; z: number }, heading: number) => number): void {
	const { body } = me, way = Math.atan2(front[0], front[2]), comes = Math.atan2(body.x - at.x, body.z - at.z), aside = Math.atan2(Math.sin(comes - way), Math.cos(comes - way)), stays = me.sits(from);
	const places = (kink ? [1, 1.2, 0.85].map((share) => share * near) : [near]).flatMap((away) => Array.from({ length: 11 }, (_, i) => { const by = ((i - 5) / 5) * ASIDE; return { by, x: at.x + Math.sin(way + by) * away, z: at.z + Math.cos(way + by) * away }; }));
	const stands = (stays ? [{ by: aside, x: body.x, z: body.z }] : places).flatMap(({ by, x, z }) => (kink ? SHOULDERS : [0]).map((aim) => {
		const heading = limit((Math.atan2(at.x - x, at.z - z) * 180) / Math.PI + aim, TURNS);
		// Against standing there: the way there, a grip from the edge, a back to the viewer, a look past it, and a wrist that breaks off.
		return { x, z, heading, against: Math.abs(by - aside) * 0.5 + Math.abs(by) * 0.3 + Math.max(0, 1.4 - Math.abs(Math.atan2(Math.sin(way + by), Math.cos(way + by)))) * 3 + Math.abs(aim) / 60 + (kink ? Math.max(0, kink({ x, z }, heading) - 15) / 20 : 0) };
	}));
	const others = stands.sort((a, b) => a.against - b.against).reduce<typeof stands>((all, each) => (all.some(({ x, z, heading }) => Math.hypot(x - each.x, z - each.z) < 0.12 && Math.abs(heading - each.heading) < 20) ? all : [...all, each]), []);
	const best = others[Math.min(others.length - 1, kink ? stage.stance(() => body.strainOf("R", from + 0.35, to)) : 0)], far = Math.hypot(best.x - body.x, best.z - body.z), moves = far >= 0.12 && !stays, { x, z } = moves ? best : body;
	if (moves) {
		const start = Math.max(0, from - 0.24 - Math.max(0, far - 0.6) / 2.6);
		body.go(start, start + Math.max(0.36, far / 2.6), x, z, far > 1.6);
	}
	const ahead = kink ? (best.heading * Math.PI) / 180 : Math.atan2(at.x - x, at.z - z);
	stage.face(who, from, { x: x + Math.sin(ahead), z: z + Math.cos(ahead) }, TURNS, kink ? 3 : undefined);
}
/** About how the chest is turned while a hand goes into something. */
const CHEST = turnOf(8, 6, 0);
/** How far past it one may look who brings a shoulder nearer, in degrees. */
const SHOULDERS = [0, -20, 20, -40, 40] as const;
/** As far from it as asked, or nearer when it is so low or so high that an arm of this length would not get there. */
function withinReach({ body: { rig, start } }: Player, near: number, high: number): number {
	const off = (start.y ?? 0) + shoulderAt(rig, "R")[1] - high, long = 0.88 * armLength(rig, "R");
	// The hand itself is held level.
	return Math.max(0.35, Math.min(near, Math.sqrt(Math.max(0, long * long - off * off)) + 0.9 * rig.hand));
}
/** How far from the viewer whoever uses something turns at most, in degrees. */
const TURNS = 112;
const limit = (value: number, most: number) => Math.max(-most, Math.min(most, value));
/** How far from straight before a thing one stands, in radians. */
const ASIDE = 1.2;
/** How far in front of them somebody's right hand gets to the middle, leaning a little. */
const ahead = ({ body: { rig } }: Player) => 0.95 * Math.sqrt(Math.max(0, armLength(rig, "R") ** 2 - shoulderAt(rig, "R")[0] ** 2)) + 0.1;
/** A lean whose chest also turns the rest of the way to somebody: the feet stay half to the viewer. A large head leans less, as it would meet the other one. */
function towards(pose: Pose, { body, head }: Player, them: { x: number; z: number }): Pose {
	const rest = (((((Math.atan2(them.x - body.x, them.z - body.z) * 180) / Math.PI - body.turned + 180) % 360) + 360) % 360) - 180, [x, y, z] = pose.chest ?? [0, 0, 0];
	return { ...pose, chest: [x / head ** 3, y + 0.75 * Math.max(-40, Math.min(40, rest)), z] };
}
/** Whoever something is done to: a start, then they look, and lean to it or away. */
function react(them: Player, at: (frame: number) => Vec3, from: number, to: number, lean: number): void {
	if (them.body.looksAt(from, to) || to - from < 0.2) return;
	// A large head that bends far would meet the other one.
	them.body.look(from, to, at, lean > 0 ? 1 / them.head : 1);
	const near = lean > 0 ? lean / them.head ** 1.5 : lean;
	them.body.lean([[from, { chest: [near * -0.45, 0, 0] }], [from + 0.13, { chest: [near, 0, 0] }], [to, {}]]);
}
/** In front of their own chest, by lengths of the arm from its shoulder. */
const inFront = ({ body }: Player, ahead: number, down: number, across = 0.35) => { const long = armLength(body.rig, "R"); return (frame: number, shoulder: Vec3): Vec3 => add(shoulder, turned(turnOf(0, body.headingOn(frame), 0), [across * long, -down * long, ahead * long])); };

/** So long a hand keeps still after somebody took something level from it, in seconds: the other one closes on it as it was. */
const LETS_GO = 0.18;
/** From the right shoulder of one to that of another who looks at them: two right arms are in line on it. */
function acrossTo(me: Player, them: Player, frame: number): { from: Vec3; to: Vec3 } {
	const [mine, theirs] = [standsAt(me, frame), standsAt(them, frame)], way = unit(minus(theirs, mine)), aside = ({ body: { rig } }: Player) => Math.abs(shoulderAt(rig, "R")[0]);
	return { from: add(mine, [-way[2], 0, way[0]], aside(me)), to: add(theirs, [way[2], 0, -way[0]], aside(them)) };
}
/** The hand with the thing goes out to somebody. */
function holdOut(stage: Stage, who: string, other: string, from: number, to: number): void {
	const me = stage.player(who), them = stage.player(other);
	turnOver(me, me.holds, from - 0.1, 0);
	stepUp(me, them.body, reachable(me, them), from);
	stage.face(who, from - 0.12, them.body);
	const what = me.holds, line = lineOf(them, what) && lineOf(me, what), stays = line ? to + LETS_GO : to;
	if (line && what) {
		// Level and in line with the arm, its front up and a little to the viewer, its free end to the other one.
		const { turn } = lineUp(me, what, line, false);
		me.lines.push({ what, from: from + 0.1, to: stays, far: false });
		me.grips.push({ from: Math.max(0, from - 0.1), to, closed: line.closed });
		me.body.wrist({ side: "R", from, to: stays, way: (frame) => {
			const { from: mine, to: theirs } = acrossTo(me, them, frame), ahead = unit(minus(theirs, mine)), front = unit(add([0, 1, 0.4], ahead, -0.4 * ahead[2])), aside = crossed(front, ahead);
			const hand = after([ahead[0], -front[0], aside[0], ahead[1], -front[1], aside[1], ahead[2], -front[2], aside[2]], back(turn));
			return { point: turned(hand, [0, -1, 0]), palm: turned(hand, [1, 0, 0]) };
		} });
	} else if (pinches(me, me.holds) && me.space(me.holds).level) {
		// Level, the thumb on top, its free end to the other one.
		me.body.wrist({ side: "R", from, to, way: (frame) => ({ point: [0, -1, 0], palm: unit(level(minus(standsAt(them, frame), standsAt(me, frame)))) }) });
	} else if (pinches(me, me.holds)) {
		// Its front goes to the other one, a little up and to the side, where the viewer sees it too.
		me.body.wrist({ side: "R", from, to, way: (frame) => { const [a, b] = [standsAt(me, frame), standsAt(them, frame)], way = turnOf(0, (Math.atan2(b[0] - a[0], b[2] - a[2]) * 180) / Math.PI, 0); return { point: turned(way, [-0.4, -0.35, 0.85]), palm: turned(way, [0.9, 0, 0.4]) }; } });
	}
	me.body.lean([[from - 0.24, DRAWN], [from, towards(LUNGE, me, them.body)], [from + 0.42, towards(LEANS, me, them.body)], [to, {}]]);
	stage.watch(me.body.reach({
		side: "R", from, to: stays, ...(line && { grip: line.at }),
		goal: (frame, shoulder) => {
			// Between the two, where the other one's right hand gets to as well; it stays when they come nearer.
			const stood = Math.min(frame, frameOf(from + 0.5)), arms = line && acrossTo(me, them, stood), theirs = arms ? arms.to : standsAt(them, stood), way = unit(minus(arms ? arms.from : standsAt(me, frame), theirs)), neck = them.body.placed("Head", frame).place[1] - 0.12 * them.head ** 1.5;
			return add([theirs[0], Math.min(shoulder[1] - (line ? 0.25 * armLength(me.body.rig, "R") : 0.08), neck), theirs[2]], way, clear(them) - 0.04);
		},
	}));
}

/** What is held goes from one hand to the other. `out`: it is held out already. */
function handOver(stage: Stage, giver: string, taker: string, what: string, from: number, out: boolean): void {
	const [gives, takes] = [stage.player(giver), stage.player(taker)], starts = out ? from : from + 0.24, meet = Math.min(starts + 0.42, stage.length - 0.12), met = frameOf(meet), { middle } = shapeOf(gives.space(what));
	// An arm that is held out has the thing upright beyond its fist: a hand on the other side holds it in the very same place.
	const [mine, theirs] = [heldAt(gives, what, middle), heldAt(takes, what, middle)], free = !isProp(what) && !!gives.own(what).free, thin = pinches(gives, what) && pinches(takes, what), flat = thin && !!gives.space(what).level;
	// What is upright anyway gets a hand from the other side, in the same place.
	const other: Vec3 = free ? [0, 0, 0] : [mine[0] + theirs[0], mine[1] + theirs[1], mine[2] - theirs[2]];
	if (!out) holdOut(stage, giver, taker, from, meet + 0.12);
	const apart = Math.min(reachable(gives, takes), Math.hypot(gives.body.x - takes.body.x, gives.body.z - takes.body.z));
	stepUp(takes, gives.body, apart - Math.max(0, clear(takes) - 0.04 + other[1] - ahead(takes)), starts);
	stage.face(taker, starts - 0.1, gives.body);
	const thing = (frame: number) => (frame <= met ? onThing(gives, what, middle, frame) : onThing(takes, what, middle, frame));
	for (const { body, head } of [gives, takes]) if (!body.looksAt(starts, meet)) body.look(starts - 0.12, meet + 0.45, thing, 1 / head);
	takes.body.lean([[starts - 0.12, { chest: [-4, -5, 0], armR: [12, 0, 0] }], [starts, towards(LUNGE, takes, gives.body)], [meet, { chest: [-5, 0, 0] }], [meet + 0.24, {}]]);
	// Something level goes on in line with this hand too, from its other end.
	const line = flat && lineOf(gives, what) ? lineOf(takes, what) : undefined, far = line && lineUp(takes, what, line, true);
	if (line) {
		takes.lines.push({ what, from: starts, to: meet + 0.4, far: true });
		takes.grips.push({ from: meet - 0.12, to: meet + 0.4, closed: line.closed });
	}
	// Once it is theirs, the hand no longer goes where the other one does.
	// Its other end comes between thumb and fingers, however far a wrist lets them turn to it.
	if (thin) stage.watch(takes.body.reach({ side: "R", from: starts, to: meet + (flat ? 0.4 : 0.1), calm: true, grip: line?.at ?? theirs, goal: (frame) => onThing(gives, what, far?.held ?? middle, Math.min(frame, met)) }));
	// It stops just before the thing and closes on it only then, so it does not go through it on its way.
	else stage.watch(takes.body.reach({ side: "R", from: starts, to: meet + 0.1, calm: true, goal: (frame) => { const at = gives.body.from("HandR", other, Math.min(frame, met)); return add(at, unit(level(minus(standsAt(takes, Math.min(frame, met)), at))), free ? 0.4 * takes.body.rig.hand : BEFORE * Math.min(1, Math.max(0, (met - frame) / RATE / 0.2))); } }));
	// Thumb and fingers go to the end that is free, from the other side.
	if (far) takes.body.wrist({ side: "R", from: starts, to: meet + 0.5, way: (frame) => {
		const at = Math.min(frame, met), hand = after(after(gives.body.placed("HandR", at).turn, liesIn(gives, what, at).turn), back(far.turn));
		return { point: turned(hand, [0, -1, 0]), palm: turned(hand, [1, 0, 0]) };
	} });
	else if (thin) takes.body.wrist({ side: "R", from: starts, to: meet + (flat ? 0.5 : 0.12), way: (frame) => { const { turn } = gives.body.placed("HandR", Math.min(frame, met)); return { point: turned(turn, [0, 1, 0]), palm: turned(turn, [-1, 0, 0]) }; } });
	// It stays as it is, so who takes it sees the side that was held out to them.
	turnOver(takes, what, Math.max(0, meet - 0.7), gives.over.get(what) ? 0 : 180);
	// A bag or a plate goes round in the hand again, its front to where they look.
	if (free) turnOver(takes, what, meet + 0.4, 0);
	takes.body.settle(meet, { armR: CARRY.armR, foreR: CARRY.foreR });
	gives.body.settle(meet, { armR: [3, 0, -5], foreR: [-14, 0, 0] });
	stage.hold(giver, meet, undefined);
	stage.hold(taker, meet, what);
}

/** How far before what somebody holds out a hand stops until it takes it, in units. */
const BEFORE = 0.08;
/** How far a tapping finger is from what it taps: on it at every tap, for long enough to be seen there. */
const hover = (from: number, to: number) => (frame: number) => {
	const time = frame / RATE, taps = Math.max(1, Math.floor((to - from - 0.2) / 0.34) + 1), next = Math.max(0, Math.min(taps - 1, Math.round((time - from) / 0.34))), apart = Math.min(1, Math.max(0, Math.abs(time - from - next * 0.34) - 0.04) / 0.12);
	return 0.15 * apart * apart * (3 - 2 * apart);
};

/** So long the front is seen before it is turned round, and so long a turn takes. */
const SEEN = 0.75, ROUND = 0.5;
/** Seconds it takes to show both sides. */
export const SHOWS_BOTH = 0.42 + 3 * SEEN + 2 * ROUND;
/**
 * The front of what they hold goes to somebody, or to the viewer, and stays there. Something flat stands on their fingers for
 * that beside their face, held at its lower edge: its back is then seen by a turn of the forearm, and the hand never lets go.
 * Anything else, and in a hand without fingers, stands in a fist that is held out.
 */
function show(stage: Stage, { who, from, what, at, back: round }: Doing & { what: string; at: Target }): void {
	const me = stage.player(who), { body } = me, ends = stage.free(who, from), person = "who" in at ? stage.player(at.who) : undefined, seen = placeOfTarget(at, stage.player), thing = placeOfTarget({ who, what }, stage.player);
	const line = uprightOf(me, what), there = from + 0.42, away = there + SEEN, comes = Math.max(away + ROUND + SEEN, Math.min(ends - ROUND - SEEN, away + ROUND + 2 * SEEN));
	/** Half turns so far, a little past and back at each. */
	const turns = (time: number) => { const part = (start: number) => { const share = Math.min(1, Math.max(0, (time - start) / ROUND)); return share * share * (3 - 2 * share) + 0.05 * Math.sin(Math.PI * share) * share; }; return round ? part(away) - part(comes) : 0; };
	if (person) stage.face(who, from - 0.1, person.body);
	else if (!me.sits(from) && Math.abs(body.turned) > 35) body.turn(Math.max(0, from - 0.15), Math.sign(body.turned) * 20);
	// Read until now, it comes round along with the hand, not in a flick of its own.
	if (me.over.get(what)) comesRound(me, what, from - 0.1, 0);
	me.over.set(what, 0);
	/** Which way its front looks before it is turned: to who sees it, and never quite away from the viewer; hardly up or down. */
	const front = (frame: number): Vec3 => { const way = minus(seen(frame), standsAt(me, frame)), flat = unit(level(way)), to = unit(add(flat, [0, 0, 1], person ? 0.6 : 0)); return unit(add(to, [0, 0.06, 0])); };
	const stands = (frame: number): Turn => {
		const y = minus([0, 0, 0], front(frame)), z = unit(add([0, 1, 0], y, -y[1])), x = crossed(y, z);
		return after([x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], turnOf(0, 0, line ? 180 * turns(frame / RATE) : 0));
	};
	const placed = line && standUp(me, what, line), held = line ? inFront(me, 0.45, -0.4, -0.12) : inFront(me, 0.8, 0.45, -0.08);
	/** Before their shoulder as it hangs: one that goes up with the elbow does not take the thing past their face. */
	const goal = (frame: number): Vec3 => { const { place, turn } = body.placed("Body", frame); return held(frame, add(place, turned(turn, minus(shoulderAt(body.rig, "R"), body.rig.joints.Body?.at ?? [0, 0, 0])))); };
	if (line) {
		me.lines.push({ what, from: from + 0.05, to: ends, far: false, up: stands });
		me.grips.push({ from: Math.max(0, from - 0.1), to: ends, closed: line.closed });
	} else if (round) for (const [time, over] of [[away, 180], [comes, 0]] as const) comesRound(me, what, time, over);
	body.wrist({ side: "R", from, to: ends, slow: true, way: (frame) => {
		const hand = placed ? after(stands(frame), back(placed.turn)) : stands(frame);
		return { point: turned(hand, [0, -1, 0]), palm: turned(hand, [1, 0, 0]) };
	} });
	stage.watch(body.reach({ side: "R", from, to: ends, calm: true, slow: true, ...(line && { grip: line.at }), goal }));
	body.lean([[from - 0.14, { chest: [-4, 6, 0] }], [from + 0.1, { chest: [6, -4, 0] }], [from + 0.5, { chest: [3, 0, 0] }], [ends, {}]]);
	if (!body.looksAt(from, ends)) { body.look(Math.max(0, from - 0.05), from + 0.55, thing); body.look(from + 0.55, ends, seen); }
	if (person) react(person, thing, from + 0.25, ends, 7);
}

export function actTogether(stage: Stage, name: TogetherName, { who, from, to, at, what, tries, back: round }: Doing): void {
	const me = stage.player(who), { body } = me;
	// Out of a pose that stays, such as crossed arms.
	if (TOGETHER[name].hands && !me.sits(from)) body.settle(Math.max(0, from - 0.2), { armR: [3, 0, -5], armL: [3, 0, 5], foreR: [-14, 0, 0], foreL: [-14, 0, 0], ...(me.holds && CARRY) });
	const person = at && "who" in at ? at.who : undefined;
	/** Where the target stands. */
	const stands = person ? stage.player(person).body : at && !("who" in at) ? at : body;
	switch (name) {
		case "offer": {
			const them = stage.player(person!), ends = stage.free(who, from);
			holdOut(stage, who, person!, from, ends);
			if (!body.looksAt(from, ends)) body.look(from - 0.1, ends, placeOfTarget({ who: person! }, stage.player));
			react(them, placeOfTarget({ who, what }, stage.player), from + 0.2, ends, 7);
			return;
		}
		case "give": return handOver(stage, who, person!, what!, from, body.reachesOut(from));
		case "take": if (what && at && !("who" in at)) return throughSlot(stage, me, { who, from, to, what }, at, true); return handOver(stage, person!, who, what!, from, stage.player(person!).body.reachesOut(from));
		case "check": {
			const ends = stage.free(who, from);
			// Opened to the viewer, who would see the back of a head that looks down at the far hand.
			if (!me.sits(from) && Math.abs(body.turned) > 40 && Math.abs(body.turned) < 125) body.turn(Math.max(0, from - 0.05), Math.sign(body.turned) * 40);
			body.lean([[from - 0.1, { chest: [-3, 0, 0] }], [from + 0.05, { chest: [5, 0, 0] }], [ends, {}]]);
			reads(me, what!, from, ends);
			body.look(from + 0.06, ends, placeOfTarget({ who, what }, stage.player));
			return;
		}
		case "show": return show(stage, { who, from, to, what: what!, at: at!, back: round });
		case "insert": if (what && at && !("who" in at)) throughSlot(stage, me, { who, from, to, what, tries }, at); return;
		case "look":
		case "lean-in": {
			if (!at) return;
			if (person !== who) {
				if (name === "lean-in" && person) stepUp(me, stands, 0.8 + 0.5 * stage.player(person).head, from);
				stage.face(who, from + 0.05, stands);
			}
			body.look(from, to, placeOfTarget(at, stage.player));
			if (name === "lean-in") body.lean([[from - 0.16, { chest: [-6, 0, 0] }], [from + 0.02, { chest: [21, 0, 0], legR: [-12, 0, 0], legL: [-12, 0, 0], shinR: [20, 0, 0], shinL: [20, 0, 0] }], [from + 0.4, { chest: [16, 0, 0], legR: [-8, 0, 0], legL: [-8, 0, 0], shinR: [14, 0, 0], shinL: [14, 0, 0] }], [to, {}]]);
			return;
		}
		case "hit": {
			if (!person || person === who) return;
			const them = stage.player(person), lands = hitLands(from), goes = lands + HIT_FROZEN / RATE, ends = Math.max(to, goes + 0.3);
			// Within an arm's length, turned to them, and there before the fist goes back: an arm that swings with a step winds up for nothing.
			stepUp(me, stands, 0.95, Math.max(0, from - 0.3));
			stage.face(who, Math.max(0, from - 0.1), stands);
			// The fist goes back, out, and home; the chest turns into it. An arm takes four frames from back to out, and starts
			// three before the time of its pose: so it is out on the frame it lands on.
			// Back twice: the end of what they say would let the arm sink in between.
			for (const time of [Math.max(0, from - 0.02), lands - 0.22]) body.pose(time, { armR: [36, 0, -12], foreR: [-118, 0, 0] });
			body.pose(lands - 1 / RATE, { armR: [-86, 0, 10], foreR: [-4, 0, 0] });
			body.back(goes + 0.22, "armR", "foreR");
			body.lean([[from, { chest: [-7, 16, 0] }], [lands - 1 / RATE, { chest: [13, -22, 0] }], [goes + 0.25, { chest: [4, -6, 0] }], [ends, {}]]);
			if (!body.looksAt(from, ends)) body.look(Math.max(0, from - 0.05), ends, placeOfTarget({ who: person }, stage.player));
			// Whoever is hit has not moved until it lands: the head and the chest are back on the first frame after the still ones, and they are pushed away from the fist.
			them.body.lean([[goes, {}], [goes + 1 / RATE, { chest: [-20, 0, 0], head: [-16, 0, 0] }], [goes + 0.35, { chest: [-7, 0, 0], head: [-4, 0, 0] }], [goes + 0.8, {}]]);
			const apart = Math.hypot(them.body.x - body.x, them.body.z - body.z);
			if (!them.sits(lands) && apart > 1e-6) them.body.go(goes, goes + 0.3, them.body.x + ((them.body.x - body.x) / apart) * KNOCKED_BACK, them.body.z + ((them.body.z - body.z) / apart) * KNOCKED_BACK, false);
			body.freeze(lands, HIT_FROZEN);
			them.body.freeze(lands, HIT_FROZEN);
			return;
		}
		case "tap": {
			const away = hover(from, to), starts = from - 0.26;
			if (at && !("who" in at)) {
				// Something that stands there: its front, a little above the elbow.
				const front = at.front ?? [0, 0, 1], spot: Vec3 = [at.x, at.y, at.z], side = me.holds ? "L" : "R";
				standBefore({ stage, me, who, from: starts }, at, front, withinReach(me, armLength(body.rig, "R") * 0.8 + 0.2, at.y));
				body.wrist({ side, from: starts, to, way: (frame) => ({ point: add([0, -0.2, 0], front, -1), palm: add([0, -0.7, 0], turned(turnOf(0, body.headingOn(frame), 0), [side === "R" ? 1 : -1, 0, 0])) }) });
				stage.watch(body.reach({ side, from: starts, to, tip: true, calm: true, goal: (frame) => add(spot, front, away(frame)) }));
				body.lean([[starts - 0.1, { chest: [-3, 0, 0] }], [starts + 0.05, { chest: [6, me.holds ? -10 : 10, 0] }], [to, {}]]);
				if (!body.looksAt(starts, to)) body.look(starts, to, placeOfTarget(at, stage.player));
				return;
			}
			const { what: thing } = at as { who: string; what?: string }, them = stage.player(person!), own = person === who;
			if (!own) { stepUp(me, them.body, thing && them.body.reachesOut(from) ? reachable(them, me) : beside(me, them), starts); stage.face(who, starts, them.body); }
			// A thing in the own hand comes near enough for the other one.
			else body.reach({ side: "R", from: starts - 0.12, to: to + 0.1, calm: true, goal: inFront(me, 0.66, 0.55) });
			// The hand that is free, and nearer.
			const heading = (body.headingAt(from) * Math.PI) / 180, aside = (them.body.x - body.x) * Math.cos(heading) - (them.body.z - body.z) * Math.sin(heading), side = own || me.holds || aside > 0.35 ? "L" : "R";
			const spot = thing ? bareOf(them, thing).at : undefined;
			const goal = (frame: number, mine: Vec3): Vec3 => {
				if (spot) return onThing(them, thing!, add(spot, [0, -away(frame), 0]), frame);
				const shoulder = (["ArmR", "ArmL"] as const).map((joint) => them.body.placed(joint, frame).place).sort((a, b) => size(minus(a, mine)) - size(minus(b, mine)))[0];
				return add(shoulder, unit(add(level(minus(mine, shoulder)), [0, 0.1, 0])), 0.13 + away(frame));
			};
			// Straight to a screen, so that only that finger gets to it and the others stay clear of the hand that holds it.
			if (spot && !own) body.wrist({ side, from: starts, to, way: (frame) => {
				const into = unit(minus(onThing(them, thing!, spot, frame), onThing(them, thing!, add(spot, [0, -1, 0]), frame)));
				// Half from where they stand, as far as a wrist goes.
				return { point: add(into, unit(level(minus(onThing(them, thing!, spot, frame), standsAt(me, frame)))), 0.8), palm: add([0, -0.7, 0], turned(turnOf(0, body.headingOn(frame), 0), [side === "R" ? 1 : -1, 0, 0])) };
			} });
			stage.watch(body.reach({ side, from: starts, to, tip: true, calm: true, goal }));
			body.lean([[starts - 0.1, { chest: [-3, 0, 0] }], [starts + 0.05, { chest: [thing && !own ? 8 : 3, side === "R" ? 10 : -10, 0] }], [to, {}]]);
			if (!body.looksAt(starts, to)) body.look(starts, to, placeOfTarget(at!, stage.player));
			if (!own) react(them, thing ? placeOfTarget(at!, stage.player) : placeOfTarget({ who }, stage.player), from + 0.08, Math.min(stage.length, to + 0.4), thing ? 7 : -6);
		}
	}
}

const crossed = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** How long the hand takes to a slot, and how long after it let go the thing is gone. */
const GETS_THERE = 0.42, SLIDES = 0.24;
/** The longest a thing is pushed without a pause. */
const PUSH = 0.7;
/** So long before it is taken a thing begins to come out of a slot. */
const COMES_OUT = 0.5;
/** So long somebody waits with the hand before a slot for what comes out of it again, in seconds. */
const WAITS = 1.6;
/** The seconds it takes to put something in, pushed so often. */
export const insertLength = (tries = 1): number => TOGETHER.insert.length + 0.55 * (tries - 1);

/**
 * What is held goes into something that stands there: a card or a letter wholly, level and front up; a key or a stick until
 * the fingers are there; what stands on the palm with the hand. It goes straight in, and the hand goes with it as far as a wrist does.
 */
function throughSlot(stage: Stage, me: Player, { who, from, to, what, tries = 1 }: Doing & { what: string }, at: { x: number; y: number; z: number; front?: Vec3 }, out = false): void {
	const { body } = me, { rig } = body, front = at.front ?? [0, 0, 1], ahead = minus([0, 0, 0], front), slot: Vec3 = [at.x, at.y, at.z], up: Vec3 = [0, 1, 0], right: Vec3 = [ahead[1] * up[2] - ahead[2] * up[1], ahead[2] * up[0] - ahead[0] * up[2], ahead[0] * up[1] - ahead[1] * up[0]];
	const own = isProp(what) ? undefined : me.own(what), space = me.space(what), thin = pinches(me, what), free = own?.free, starts = Math.max(0, from - GETS_THERE), lets = out ? Math.max(from + 0.5, to - 0.18) : Math.max(from + 0.3, to - SLIDES);
	// A card goes in as a key does: in line with the fingers, so that the arm runs on into it.
	const line = thin && rig.digits ? heldInLine(rig.digits, { long: space.to[0] - space.from[0], high: space.to[2] - space.from[2], thick: space.to[1] - space.from[1] }) : undefined;
	const pinched = thin ? pinchAround(rig.pinch!, space.to[1] - space.from[1]) : undefined;
	/** The end that goes in first, in the space it is held in. */
	const { middle } = shapeOf(space), tip: Vec3 = thin ? [space.to[0], middle[1], middle[2]] : [middle[0], middle[1], space.to[2]];
	turnOver(me, what, starts - 0.1, thin ? 0 : 180);
	if (out) turnOver(me, what, lets + 0.1, 0);
	const inHere = heldAt(me, what, tip, thin ? 0 : 180), long = free ? own!.size[2] : thin ? space.to[0] - space.from[0] : space.to[2] - space.from[2];
	/** How far it goes in until the fingers are at the slot. */
	const beyond = free ? long : Math.max(0.02, line ? long - line.deep - 1.4 * rig.digits!.thumb!.thick : thin ? inHere[0] - pinched!.at[0] - 0.02 : rig.fingers ? inHere[2] - 0.35 * rig.hand : space.to[2]);
	/** How far the end of it is from the slot, on a frame; below 0: inside. */
	const gap = (frame: number): number => {
		const time = frame / RATE, smooth = (part: number) => { const share = Math.min(1, Math.max(0, part)); return share * share * (3 - 2 * share); };
		if (out) {
			// It comes out until the fingers can take it, waits for them, and goes with them.
			if (time < from) return Math.min(-beyond, -(long + 0.02) + (long + 0.02 - beyond) * smooth((time - from + COMES_OUT) / SLIDES));
			return -beyond + (beyond + 0.1) * smooth((time - from - 0.1) / (lets - from - 0.12));
		}
		if (time < from) return 0.07 * smooth((from - time) / 0.22);
		const push = Math.min((lets - from) / tries, PUSH), last = lets - push;
		if (time >= last) { const been = tries > 1 ? 0.1 : 0; return -beyond * (been + (1 - been) * smooth((time - last) / (push * 0.75))) - (time > lets ? (long - beyond + 0.02) * smooth((time - lets) / SLIDES) : 0); }
		if (tries < 2) return 0;
		// It sticks a little way in, and comes back for another push.
		const each = (last - from) / (tries - 1), part = ((time - from) % each) / each, before = time - from >= each ? 0.1 : 0;
		return -beyond * (part < 0.3 ? before + (0.34 - before) * smooth(part / 0.3) : part < 0.6 ? 0.34 + 0.03 * Math.sin((part - 0.3) * 60) : 0.34 - 0.24 * smooth((part - 0.6) / 0.4));
	};
	const end = (frame: number) => add(slot, front, gap(frame)), columns = (x: Vec3, y: Vec3, z: Vec3): Turn => [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
	if (own) {
		const { foot, scale, size: [width, height, depth] } = own, low = foot.map((each) => each * scale) as Vec3;
		// Its side goes first, its top, or, of what stands upright, its back.
		const [turn, first] = thin ? [columns(ahead, minus([0, 0, 0], right), up), add(low, [width / 2, height / 2, 0])] : free ? [columns(right, up, front), add(low, [0, 0, -depth / 2])] : [columns(right, ahead, up), add(low, [0, height, 0])];
		// A card and a letter are gone; a key stays in the lock.
		const gone = !free && (thin || !!space.edge);
		if (out) {
			// What stayed in the lock is not there twice.
			for (const each of stage.players()) for (const put of each.puts) if (put.what === what && put.to < from) put.ends = Math.min(put.ends, Math.max(put.to, from - COMES_OUT));
			me.pulls.push({ what, from: Math.max(0, from - COMES_OUT), to: lets, ends: lets, way: (frame) => ({ place: minus(end(frame), turned(turn, first)), turn }) });
		} else me.puts.push({ what, from: starts + 0.08, to: lets, ends: gone ? Math.min(stage.length, lets + SLIDES) : stage.length, way: (frame) => { const still = gone ? frame : Math.min(frame, frameOf(lets)); return { place: minus(end(still), turned(turn, first)), turn }; } });
	}
	const inLine = line && after(columns(ahead, minus([0, 0, 0], right), up), back(columns(line.ahead, crossed(line.over, line.ahead), line.over)));
	const way = inLine ? { point: turned(inLine, [0, -1, 0]), palm: turned(inLine, [1, 0, 0]) } : thin ? { point: add(up, ahead, 0.25), palm: ahead } : free ? { point: ahead, palm: free.grip === "palm" ? up : minus([0, 0, 0], right) } : { point: add(minus([0, 0, 0], up), ahead, 0.5), palm: minus([0, 0, 0], right) };
	/** The place of the hand that goes along with the thing, and how far behind the end of it that is. */
	const grip: Vec3 = line ? line.at : thin ? [pinched!.at[0], inHere[1], inHere[2]] : [inHere[0], inHere[1], 0], behind = line ? long - line.deep : thin ? inHere[0] - grip[0] : rig.fingers ? inHere[2] : beyond;
	const last = frameOf(lets), hook = free?.grip === "hang" ? hookOf(rig) : undefined, goal = (frame: number): Vec3 => {
		// An empty hand comes from before it, and is there when it takes it.
		const now = out ? add(end(Math.min(last, Math.max(frame, frameOf(from)))), front, 0.12 * Math.min(1, Math.max(0, (from - frame / RATE) / 0.2))) : end(Math.min(frame, last));
		if (free) return add(add(now, front, long / 2 + (hook ? -hook[1] : 0.55 * rig.hand)), [0, (free.pivot[1] - own!.foot[1] * own!.scale) + (free.grip === "palm" ? -0.05 : hook ? hook[0] : 0), 0]);
		return add(now, front, behind);
	};
	/** How far the wrist is bent at most on the way in, when they stand there and look that way, leaning a little; more where the arm is too short. */
	const kink = (place: { x: number; z: number }, heading: number) => {
		const shoulder = shoulderAt(rig, "R", "Chest"), chest = minus(shoulderAt(rig, "R"), shoulder), faces = back(turnOf(0, heading, 0));
		const inChest = (way: Vec3) => turned(back(CHEST), turned(faces, way)), point = inChest(unit(way.point));
		return Math.max(...[0.03, -beyond].map((gap) => {
			const wrist = minus(add(slot, front, behind + gap), turned(inLine!, grip)), goal = minus(turned(back(CHEST), minus(turned(faces, minus(wrist, [place.x, body.start.y ?? 0, place.z])), chest)), shoulder);
			const { arm, bend } = solveArm(rig, "R", goal, point, 0.95), lower = turnOf(-bend, 0, 0), [one, other] = elbowOut(rig, "R", shoulder, arm, lower), upper = swung(rig, "R", arm, lower, (swingCost(one) < swingCost(other) ? one : other).angle), fore = after(upper, lower);
			// What the wrist cannot turn is as bad as a bend: the hand is then not as the thing in it.
			const asked = after(back(fore), handTurn("R", { point, palm: inChest(way.palm) })), between = (a: Turn, b: Turn) => (Math.acos(limit((a.reduce((sum, value, i) => sum + value * b[i], 0) - 1) / 2, 1)) * 180) / Math.PI;
			return (Math.acos(limit(asked[4], 1)) * 180) / Math.PI + between(asked, wristOf(asked)) + 400 * (Math.max(0, size(goal) - 0.97 * armLength(rig, "R")) + acrossBy("R", turned(upper, rig.joints.ForearmR?.at ?? [0, 0, 0])));
		}));
	};
	// They stand there before the arm comes up.
	const comes = Math.max(0, starts - 0.3);
	standBefore({ stage, me, who, from: comes, to: lets }, at, front, withinReach(me, armLength(rig, "R") * (line ? 0.95 : rig.fingers ? 0.66 : 0.78) + 0.16 + beyond * 0.5, at.y), line && kink);
	if (line) me.grips.push({ from: out ? Math.max(0, from - 0.1) : Math.max(0, starts - 0.05), to: lets, closed: line.closed });
	if (!free || free.grip === "palm") body.wrist({ side: "R", from: starts, to: lets + 0.05, way: () => way, ...(line && { straight: true }) });
	stage.watch(body.reach({ side: "R", from: starts, to: lets + 0.04, calm: true, ...(!free && (rig.fingers ? { grip } : { tip: true })), goal }));
	body.lean([[starts - 0.1, { chest: [-3, 0, 0] }], [from, { chest: [7, 8, 0] }], [lets, { chest: [9, 10, 0] }], [lets + 0.3, {}]]);
	if (!body.looksAt(starts, to)) body.look(starts, Math.min(stage.length, to + 0.25), () => slot);
	// Whoever has just put something in there waits for it with the hand before the slot.
	const put = out ? me.puts.findLast((each) => each.to <= starts && starts - each.to < WAITS && size(minus(each.way(frameOf(each.to)).place, slot)) < 0.5) : undefined;
	if (put) {
		if (!free) body.wrist({ side: "R", from: put.to, to: starts + 0.1, way: () => way, ...(line && { straight: true }) });
		body.reach({ side: "R", from: put.to, to: starts + 0.1, calm: true, ...(!free && (rig.fingers ? { grip } : { tip: true })), goal: () => add(add(slot, front, behind + 0.09), [0, -0.03, 0]) });
		body.lean([[put.to + 0.1, { chest: [7, 8, 0] }], [starts, {}]]);
	}
	if (out) { body.settle(lets, CARRY); stage.hold(who, from, what); return; }
	body.settle(lets + 0.05, { armR: [3, 0, -5], foreR: [-14, 0, 0] });
	stage.hold(who, lets, undefined);
}

/** Where a finger goes that types: from key to key, up between two of them. In parts of the thing's width and height, and units off it. */
const keys = (from: number) => (frame: number): Vec3 => {
	const step = 0.19, count = Math.max(0, (frame / RATE - from) / step), key = Math.floor(count), part = count - key, spot = (at: number) => [((at * 5) % 3) - 1, ((at * 7) % 4) / 1.5 - 1], [a, b] = [spot(key), spot(key + 1)], way = Math.min(1, Math.max(0, part - 0.35) / 0.65), smooth = way * way * (3 - 2 * way);
	return [(a[0] + (b[0] - a[0]) * smooth) * 0.22, Math.sin(Math.PI * smooth) * 0.07, (a[1] + (b[1] - a[1]) * smooth) * 0.2];
};
/** Raises what is held to read it: under the chest, where the face stays free, with its front turned up to the eyes. */
function reads(me: Player, what: string, from: number, to: number): void {
	const { body, head } = me, large = head - 1;
	body.reach({ side: "R", from, to: to, calm: true, goal: inFront(me, 0.6 - 0.04 * large, 0.58 + 0.01 * large, 0.5 - 0.12 * large) });
	turnOver(me, what, from, 180);
	if (READ.has(what)) { body.ease(overPath(what), Math.max(0, from), 180); body.ease(overPath(what), to, 0); }
	if (!isProp(what) && me.own(what).free) return;
	if (pinches(me, what)) { showThin(me, from, to, [0, -0.6, 0.8], [1, 0, 0]); return; }
	body.aim(tiltPath(what), from, to, (frame) => {
		const { place, turn } = body.placed("HandR", frame), { place: neck, turn: way } = body.placed("Head", frame), { from: low, to: high } = body.skull, eyes = add(neck, turned(way, [0, (low[1] + high[1]) * 0.45, high[2] * 0.8]));
		const [, y, z] = turned(back(turn), minus(eyes, add(place, turned(turn, heldAt(me, what, shapeOf(me.space(what)).middle, 180)))));
		// Nobody holds it quite flat: the viewer still sees what it is.
		return Math.max(-50, Math.min(50, (Math.atan2(z, y) * 180 * 0.75) / Math.PI));
	});
}

/** Types on what is held: it comes up in front of the chest, a finger of the other hand goes over it, and the eyes stay on it. */
export function typeOn(stage: Stage, { who, from, to, what }: Doing & { what: string }): void {
	const me = stage.player(who), { body } = me, space = me.space(what), { at: front, high } = bareOf(me, what), pressed = keys(from);
	if (!me.sits(from) && Math.abs(body.turned) > 40 && Math.abs(body.turned) < 125) body.turn(Math.max(0, from - 0.05), Math.sign(body.turned) * 40);
	body.lean([[from - 0.1, { chest: [-3, 0, 0] }], [from + 0.1, { chest: [6, -5, 0] }], [to, {}]]);
	reads(me, what, from - 0.1, to + 0.1);
	stage.watch(body.reach({ side: "L", from, to, tip: true, calm: true, goal: (frame) => {
		const [x, off, z] = pressed(frame), wide = space.to[0] - space.from[0];
		return onThing(me, what, add(front, [x * wide, -off, z * high]), frame);
	} }));
	body.look(from, to, placeOfTarget({ who, what }, stage.player));
}

/** An arm that points goes to what it points at, wherever that moves, and a person who is pointed at notices. */
export function pointAt(stage: Stage, { who, from, to, at }: Doing, side: Side = "R"): void {
	if (!at) return;
	const { body } = stage.player(who), seen = placeOfTarget(at, stage.player), long = armLength(body.rig, side) * 0.985;
	stage.face(who, from - 0.1, "who" in at ? stage.player(at.who).body : at);
	body.reach({ side, from, to, goal: (frame, shoulder) => add(shoulder, unit(minus(seen(frame), shoulder)), long) });
	body.look(from - 0.08, to, seen);
	if ("who" in at && at.who !== who && !at.what) react(stage.player(at.who), placeOfTarget({ who }, stage.player), from + 0.16, Math.min(stage.length, to + 0.4), -8);
}
