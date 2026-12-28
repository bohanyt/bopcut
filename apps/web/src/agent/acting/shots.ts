// The camera of an animated scene by name: which shot of whom, and how it moves. Places, distances and angles come from
// where people stand and face; nobody else stands in the way, and the camera stays inside the walls. A shot can also be
// of a thing that stands there, of a part of it or of a spot of the place, or be taken from inside one.
import type { Setting } from "@/model3d/blocky-place";
import { NECK, type Vec3 } from "@/model3d/own-character";
import type { AgentElement } from "../elements";
import { thin } from "./body";
import type { Line } from "./said";
import { between, type Solid } from "./sight";

export const SHOTS = ["far", "wide", "two", "close", "face", "over-shoulder", "hand", "thing", "detail", "inside"] as const;
export type ShotName = (typeof SHOTS)[number];
export const MOVES = ["still", "in", "out", "orbit-left", "orbit-right", "handheld", "jolt"] as const;
export type MoveName = (typeof MOVES)[number];
/** How the camera comes to a shot from the one before: with a cut, or as one camera that turns there fast, goes there slowly, or goes straight on through what is between. */
export const VIAS = ["cut", "whip", "sweep", "through"] as const;
export type ViaName = Exclude<(typeof VIAS)[number], "cut">;
/** How a shot feels. wide: near and stretched, pushy. long: from afar and flat, calm. */
export const LENSES = { natural: 40, wide: 62, long: 24 } as const;
export type LensName = keyof typeof LENSES;
/** low looks up at somebody strong, high down on somebody small; in degrees added to the height of the shot. */
export const ANGLES = { level: 0, low: -10, high: 20 } as const;
export type AngleName = keyof typeof ANGLES;
/** Something a shot is of that is no person: a thing that stands there, a part of it, or a spot of the place. In units of the scene. */
export type Sight = { name: string; from: Vec3; to: Vec3; /** Which way its front looks, level and one unit long. */ front?: Vec3; /** The name of the solid of the thing it is, or is a part of. */ own?: string; /** Of a part: the space of all of the thing it is a part of. */ within?: { from: Vec3; to: Vec3 } };
/** All of a thing, whose own solid does not hide it; a part of it may well be hidden by the rest. */
const isWhole = (sight: Sight) => !!sight.own && !sight.within;
/** The shots that are of a thing or a place; `on` names the people who are in them too. */
export const isOfThing = (shot: ShotName): shot is "thing" | "detail" | "inside" => shot === "thing" || shot === "detail" || shot === "inside";
/** Times in seconds of the scene. */
export type Shot = { shot: ShotName; on: string[]; /** The camera of the shot before comes here without a cut, and is here when the shot begins. */ via?: ViaName; /** What a shot of a thing is of, as it was named, and where that is. */ things?: string[]; sights?: Sight[]; from: number; to: number; move: MoveName; lens?: LensName; angle?: AngleName; /** Its move was asked for: it stays as it is. */ sure?: true; /** What the one it is on uses meanwhile, such as a machine: seen from the side, with it. */ uses?: { x: number; y?: number; z: number; /** A finger taps it: that place itself has to be seen. */ taps?: boolean; /** Which way its front looks. */ front?: readonly number[]; /** From when to when their hand is at it. */ from?: number; to?: number }; /** Of a hand: whose hand it is of from then on, as what the one before held is in it. */ then?: { who: string; at: number }[]; /** Of a hand: they read what is in it, and so does the viewer. */ reads?: boolean };
/** Somebody in the scene: where they are at a time, where they look (degrees, 0: the camera's side), whether they sit, and, when it is no blocky character, how high the neck is (units) and how large the head (1: as a blocky one). */
export type Person = { name: string; at: (time: number) => { x: number; z: number }; facing: (time: number) => number; low: (time: number) => boolean; neck?: number; head?: number; /** The hand that does something then. */ hand?: (time: number) => { x: number; y: number; z: number }; /** The arm of that hand: its shoulder, its elbow and its wrist. */ arm?: (time: number) => readonly Vec3[]; /** When that hand does something or holds something, one after another. */ busy?: { from: number; to: number }[]; /** How long what it holds is, in units. */ holds?: (time: number) => number };

const FOV = 40;
const HALF = Math.tan((FOV * Math.PI) / 360);
/** For each shot: room beside the people (units), the nearest the camera comes on a tall and on a wide picture, how high it looks, how high it stands (degrees) and its blur. */
const FRAMES = {
	far: { pad: 1.9, near: [5.6, 5.4], y: 1.38, elevation: 2, blur: 0 },
	wide: { pad: 1.9, near: [5.6, 5.4], y: 1.38, elevation: 7, blur: 0 },
	two: { pad: 1.15, near: [4, 3.4], y: 1.33, elevation: 4, blur: 18 },
	close: { pad: 1, near: [3.3, 2.5], y: 1.33, elevation: 4, blur: 38 },
	face: { pad: 0.75, near: [2.1, 1.75], y: 1.56, elevation: 3, blur: 45 },
	"over-shoulder": { pad: 0, near: [0, 0], y: 1.43, elevation: 8, blur: 25 },
	hand: { pad: 0, near: [1.1, 0.85], y: 1, elevation: 16, blur: 45 },
	thing: { pad: 0, near: [0, 0], y: 1, elevation: 5, blur: 0 },
	detail: { pad: 0, near: [0, 0], y: 1, elevation: 5, blur: 24 },
	inside: { pad: 0, near: [0, 0], y: 1, elevation: 0, blur: 12 },
} as const satisfies Record<ShotName, object>;
const SITS = 0.3;
/** The shortest shot, in seconds. */
export const SHORTEST_SHOT = 0.4;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (value: number) => (value * 180) / Math.PI;
const upright = (value: number) => ((((value + 180) % 360) + 360) % 360) - 180;

export type View = { x: number; y: number; z: number; distance: number; orbit: number; elevation: number };

/** `blocked`: wherever it was tried, somebody else is in front, or what is named. */
type Stood = View & { blocked: boolean | string; /** Of a thing: the walls leave no room to see all of it. */ cramped?: true; /** Of a thing: who is not named and stands near the camera in the picture, from wherever it was tried. */ before?: string };
/** Where the camera stands, seen from what it looks at. */
type Stand = Pick<View, "distance" | "orbit" | "elevation">;
/** A place a camera looks at, and who stands around it then. */
type Look = Spot & { /** How far around it matters, when that is less than usual. */ size?: number; crowd?: readonly { name: string; x: number; z: number; high: number; /** A head that is wider than a body. */ head?: { y: number; radius: number } }[]; /** The arm of the hand it looks at. */ arm?: readonly Vec3[]; /** The middle of the hand, where that may not be in the way either. */ fist?: Vec3 };
/** How far from the middle of somebody their body goes. */
const THICK = 0.36;
/** Whether somebody stands in the way from one place to another. */
function hiddenBy({ x, z, high, head }: NonNullable<Look["crowd"]>[number], a: Vec3, b: Vec3): boolean {
	if (head && nearLine([x, head.y, z], a, b) < head.radius) return true;
	const [dx, dz] = [b[0] - a[0], b[2] - a[2]], part = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
	return part > 0 && Math.hypot(a[0] + dx * part - x, a[2] + dz * part - z) < THICK && a[1] + (b[1] - a[1]) * part < high;
}
/** How far a place is from the straight way between two others. */
function nearLine(place: Vec3, a: Vec3, b: Vec3): number {
	const way = b.map((value, i) => value - a[i]), off = place.map((value, i) => value - a[i]), share = Math.min(1, Math.max(0, off.reduce((sum, value, i) => sum + value * way[i], 0) / (way.reduce((sum, value) => sum + value * value, 0) || 1)));
	return Math.hypot(...off.map((value, i) => value - way[i] * share));
}
/** How far from its middle a hand goes that taps something, in units. */
const FIST = 0.1;
/** How thick an arm is, from its middle, and how much of the forearm may be before the hand. */
const ARM_THICK = 0.11, FOREARM = 0.55;
/** Whether an arm is between its own hand and the camera. */
function behindArm([shoulder, elbow, wrist]: readonly Vec3[], a: Vec3, b: Vec3): boolean {
	const mix = (from: Vec3, to: Vec3, share: number) => from.map((value, i) => value + (to[i] - value) * share) as Vec3, line = mix(a, b, 1).map((value, i) => value - a[i]) as Vec3, long = line.reduce((sum, value) => sum + value * value, 0) || 1;
	return [...[0.2, 0.4, 0.6, 0.8, 1].map((share) => mix(shoulder, elbow, share)), ...[0.2, 0.4, FOREARM].map((share) => mix(elbow, wrist, share))].some((point) => {
		const part = Math.min(1, Math.max(0, point.reduce((sum, value, i) => sum + (value - a[i]) * line[i], 0) / long));
		return part > 0 && Math.hypot(...point.map((value, i) => value - a[i] - line[i] * part)) < ARM_THICK;
	});
}
/** So much of what a shot is of may be hidden, of 1; and above this much nobody sees it. */
const HIDES = 0.12, GONE = 0.45;

/**
 * The first of these stands from which nothing hides what is looked at, or the one from which least is hidden. `looks`:
 * the places looked at, one for each moment; `size`: how far around each of them it matters.
 */
function clearest(stands: readonly Stand[], looks: readonly Look[], size: number, solids: readonly Solid[], most = HIDES): { stand: Stand; share: number; blocked: false | string } | undefined {
	let best: { stand: Stand; share: number; blocked: string } | undefined;
	for (const stand of stands) {
		const { distance, orbit, elevation } = stand, [sin, cos, up, flat] = [Math.sin(radians(orbit)), Math.cos(radians(orbit)), Math.sin(radians(elevation)), Math.cos(radians(elevation))], to: Vec3 = [sin * flat, up, cos * flat], by = new Map<string, number>();
		let hidden = 0;
		for (const look of looks) for (const [across, high] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
			// What it looks at stands on something, or is in it.
			const around = look.size ?? size, before = Math.min(0.08, around), at: Vec3 = [look.x + cos * across * around + to[0] * before, look.y + high * around + to[1] * before, look.z - sin * across * around + to[2] * before];
			const eye: Vec3 = [look.x + to[0] * distance, look.y + to[1] * distance, look.z + to[2] * distance], who = look.crowd?.find((body) => hiddenBy(body, at, eye))?.name ?? (look.arm && behindArm(look.arm, at, eye) ? "their own arm" : undefined) ?? (look.fist && nearLine(look.fist, at, eye) < FIST ? "their own hand" : undefined) ?? between(solids, at, eye);
			if (who) { const name = typeof who === "string" ? who : who.name ?? "the place"; hidden++; by.set(name, (by.get(name) ?? 0) + 1); }
		}
		const share = hidden / (looks.length * 5);
		if (share <= most) return { stand, share, blocked: false };
		if (!best || share < best.share) best = { stand, share, blocked: [...by].sort((a, b) => b[1] - a[1])[0][0] };
	}
	return best && { ...best, blocked: best.share > GONE && best.blocked };
}

type Walls = NonNullable<Setting["walls"]>;
/** Whether a camera can stand there. */
const withinWalls = (walls: Walls | undefined, x: number, z: number) => !walls || (z > walls.back && (Math.abs(x) < walls.side || (walls.open !== undefined && z > walls.open)));

/**
 * From where something `rises` high is seen whole behind the people, whose feet are at 0. Captions stay off them: on a wide picture
 * and before something low the people are above the words, on a tall one before something high below them.
 */
function wholeOf(rises: number, aspect: number): { y: number; distance: number } {
	const seen = (y: number, distance: number) => ({ y: Math.round(y * 100) / 100, distance: Math.round(distance * 100) / 100 });
	if (aspect >= 1) { const distance = Math.max(9, Math.min(24, rises / (HALF * 1.55))); return seen(distance * HALF * 0.55, distance); }
	const near = Math.max(9, rises / (HALF * 1.42));
	if (near < 17) return seen(near * HALF * 0.42, near);
	const distance = Math.max(17, Math.min(23, (rises - 2.1) / (HALF * 1.61)));
	return seen(2.1 + distance * HALF * 0.61, distance);
}

/** Where the camera of a shot looks and stands. `solids`: what stands there and may hide one person. */
export function viewOf({ shot, on, from, to, move, lens = "natural", angle = "level", uses, then, reads, sights = [] }: Shot, people: readonly Person[], canvas: { width: number; height: number }, walls?: Walls, solids: readonly Solid[] = [], rises?: number): Stood {
	const time = (from + to) / 2, aspect = canvas.width / canvas.height, { pad, near } = FRAMES[shot], elevation = FRAMES[shot].elevation + ANGLES[angle];
	// Another lens stands nearer or further, so the people stay as large.
	const lensed = HALF / Math.tan((LENSES[lens] * Math.PI) / 360);
	if (shot === "inside") return viewFromInside({ on, from, to, sights }, people, solids);
	if (shot === "thing" || shot === "detail") return viewOfSights({ shot, on, from, to, lens, angle, sights }, people, canvas, walls, solids);
	if (shot === "far") {
		if (rises !== undefined) { const { y, distance } = wholeOf(rises, aspect); return { x: 0, z: 0, y, distance: distance * lensed, orbit: 0, elevation, blocked: false }; }
		// Of a place that is no more than what is around them.
		return viewOf({ shot: "wide", on, from, to, move, lens, angle }, people, canvas, walls, solids);
	}
	const seen = on.map((name) => people.find((person) => person.name === name)!), places = seen.map((person) => person.at(time));
	// Somebody who walks during a shot of several is in the picture from its first moment to its last, unless they come from outside.
	const wholly = shot === "wide" || on.length > 1 ? seen.flatMap((person) => [from + 0.05, to - 0.05].map((at) => person.at(at))).filter(({ x }) => Math.abs(x) < 4) : [];
	const xs = [...places, ...wholly].map(({ x }) => x), zs = places.map(({ z }) => z), across = Math.max(...xs) - Math.min(...xs);
	// Nobody is there: the middle of the place.
	if (!seen.length) return { x: 0, z: 0, y: FRAMES[shot].y, distance: near[aspect > 1 ? 1 : 0] * lensed, orbit: 0, elevation, blocked: false };
	const x = (Math.max(...xs) + Math.min(...xs)) / 2, z = zs.reduce((sum, value) => sum + value, 0) / zs.length;
	const low = seen.filter((person) => person.low(time)).length / seen.length * SITS;
	// Seen from as far as their head is large, around the neck.
	const mine = shot === "hand" ? passedOn(seen[0], people, then) : seen[0], hand = shot === "hand" ? handOf(mine, { from, to }) : undefined;
	if (hand) {
		const crowd = (at: number) => people.map((person) => ({ name: person.name === on[0] ? "their own body" : person.name, ...person.at(at), high: (person.neck ?? NECK) + 0.5 * (person.head ?? 1) - (person.low(at) ? SITS : 0), ...((person.head ?? 1) > 1.2 && { head: { y: (person.neck ?? NECK) + 0.25 * person.head! - (person.low(at) ? SITS : 0), radius: 0.3 * person.head! } }) }));
		const looks = [...(reads ? [from + 0.05, from + 0.2] : []), ...momentsOf(Math.max(from, (uses?.from ?? from) - 0.2), Math.min(to, uses?.to ?? to))].map((at) => ({ ...followed(hand, at), holds: mine.holds?.(at) ?? 0, crowd: crowd(at), arm: mine.arm?.(at) }));
		// What is tapped counts as much as the finger that taps it.
		if (uses?.taps && uses.y !== undefined) looks.push(...looks.map(({ crowd, arm, ...spot }) => ({ x: uses.x, y: uses.y!, z: uses.z, holds: 0, size: 0.03, crowd, arm, ...(arm && { fist: [spot.x, spot.y, spot.z].map((value, i) => arm[2][i] + (value - arm[2][i]) * 0.6) as Vec3 }) })));
		return viewOfHand(followed(hand, time), mine, { time, distance: near[aspect > 1 ? 1 : 0] * lensed * Math.min(1.36, Math.max(then ? 1.2 : 1, 2.4 * Math.max(...looks.map(({ holds }) => holds)))), elevation, uses, reads, walls, solids, looks });
	}
	const large = shot === "face" || shot === "close" ? Math.max(1, ...seen.map(({ head = 1 }) => (shot === "face" ? head : (1 + head) / 2))) : 1;
	const y = (seen.length ? seen.reduce((sum, { neck = NECK }) => sum + neck, 0) / seen.length : NECK) + (FRAMES[shot].y - NECK) * large;
	const inside = (orbit: number, distance: number) => withinWalls(walls, x + Math.sin(radians(orbit)) * distance, z + Math.cos(radians(orbit)) * distance);
	if (shot === "over-shoulder") {
		const [behind] = places, faced = seen[1] ?? people.find(({ name }) => name !== on[0]), other = faced?.at(time) ?? { x: behind.x, z: behind.z + 1.5 };
		// Past a large head one sees nobody from as near as past a small one.
		const room = (1 + Math.max(1, seen[0].head ?? 1, faced?.head ?? 1)) / 2;
		// The nearer they stand, the further to the side, or one hides the other.
		const apart = Math.hypot(behind.x - other.x, behind.z - other.z), aside = Math.max(16, degrees(Math.asin(Math.min(0.88, (0.8 * room) / Math.max(0.1, apart)))));
		const straight = degrees(Math.atan2(behind.x - other.x, behind.z - other.z)), orbit = upright(straight + (straight > 0 ? -aside : aside)), whole = apart / 2 + 2.4 * room * lensed;
		// On a narrow picture it looks nearer to the one who is seen, so that their whole head is in it; of the other one the shoulder is enough.
		const [right, ahead] = [{ x: Math.cos(radians(orbit)), z: -Math.sin(radians(orbit)) }, { x: Math.sin(radians(orbit)), z: Math.cos(radians(orbit)) }], half = { x: (other.x - behind.x) / 2, z: (other.z - behind.z) / 2 };
		const off = half.x * right.x + half.z * right.z, wide = ((whole * (move === "in" ? 0.88 : 1) - half.x * ahead.x - half.z * ahead.z) * HALF * aspect) / lensed;
		const nearer = Math.sign(off) * Math.min(Math.abs(off), Math.max(0, Math.abs(off) + 0.34 * (faced?.head ?? 1) - wide * 0.94)), from = { x: behind.x + half.x + right.x * nearer, z: behind.z + half.z + right.z * nearer };
		// Between walls it comes nearer rather than go through one.
		const stands = (away: number) => withinWalls(walls, from.x + Math.sin(radians(orbit)) * away, from.z + Math.cos(radians(orbit)) * away);
		const distance = [1, 0.92, 0.84, 0.76, 0.68].map((share) => whole * share).find(stands) ?? whole * 0.6;
		return { ...from, y: y - low, distance, orbit, elevation, blocked: false };
	}
	const distance = Math.max((across + pad) / (2 * HALF * aspect) + Math.max(0, Math.max(...zs) - z), near[aspect > 1 ? 1 : 0] * large) * lensed;
	const plain = { x, z, y: y - low, distance, orbit: shot === "two" ? -6 : 0, elevation, blocked: false };
	if (on.length > 1 || shot === "wide" || shot === "two") return plain;
	// One person: from where they look, less a little, and past everybody else.
	const others = people.filter(({ name }) => !on.includes(name)).map((person) => person.at(time));
	const clear = (orbit: number, away: number) => inside(orbit, away) && !others.some((other) => {
		const dx = Math.sin(radians(orbit)), dz = Math.cos(radians(orbit)), ahead = (other.x - x) * dx + (other.z - z) * dz;
		return ahead > 0.1 && ahead < away + 0.5 && Math.abs((other.x - x) * dz - (other.z - z) * dx) < 0.62;
	});
	if (uses) {
		const way = degrees(Math.atan2(uses.x - x, uses.z - z)), side = [way + 90, way - 90].map(upright).sort((a, b) => Math.abs(a) - Math.abs(b))[0], mine = { x: x + (uses.x - x) * 0.4, z: z + (uses.z - z) * 0.4 };
		const found = clearest([0, 12, -12, 24, -24, 36, -36].filter((turn) => clear(side + turn, distance)).map((turn) => ({ distance, orbit: side + turn, elevation })), [{ ...mine, y: plain.y }], 0.3, solids);
		if (found) return { ...plain, ...mine, ...found.stand, blocked: found.blocked };
	}
	const start = Math.max(-95, Math.min(95, upright(seen[0].facing(time)) * 0.72));
	const stands = [1, 0.8, 0.65].flatMap((share) => [0, 18, -18, 32, -32, 46, -46, 60, -60].filter((turn) => Math.abs(start + turn) <= 100 && clear(start + turn, distance * share)).map((turn) => ({ distance: distance * share, orbit: start + turn, elevation })));
	const found = clearest(stands, momentsOf(from, to).map((at) => ({ ...seen[0].at(at), y: plain.y })).filter((at) => Math.hypot(at.x - x, at.z - z) < 0.8), 0.3 * large, solids);
	return found ? { ...plain, ...found.stand, blocked: found.blocked } : { ...plain, orbit: start, blocked: true };
}

type Box = { from: Vec3; to: Vec3 };
const middleOf = ({ from, to }: Box): Vec3 => [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
const cornersOf = ({ from, to }: Box): Vec3[] => Array.from({ length: 8 }, (_, corner) => [0, 1, 2].map((i) => (corner >> i & 1 ? to : from)[i]) as Vec3);
/** From a place to the camera that looks at it, one unit long; and what is to the right and up in its picture. */
const sidesOf = (orbit: number, elevation: number): { to: Vec3; right: Vec3; up: Vec3 } => {
	const [so, co, se, ce] = [Math.sin(radians(orbit)), Math.cos(radians(orbit)), Math.sin(radians(elevation)), Math.cos(radians(elevation))];
	return { to: [so * ce, se, co * ce], right: [co, 0, -so], up: [-so * se, ce, -co * se] };
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Vec3, way: Vec3, by: number): Vec3 => [a[0] + way[0] * by, a[1] + way[1] * by, a[2] + way[2] * by];
/** How far from a place inside a box its side is, going one way. */
const outOf = ({ from, to }: Box, at: Vec3, way: Vec3): number => Math.max(0, Math.min(...[0, 1, 2].map((i) => (Math.abs(way[i]) < 1e-9 ? Infinity : ((way[i] > 0 ? to[i] : from[i]) - at[i]) / way[i]))));
/** The space somebody takes then, or only their head and chest. */
const bodyOf = (person: Person, time: number, chest = false): Box => {
	const { x, z } = person.at(time), top = (person.neck ?? NECK) + 0.5 * (person.head ?? 1) - (person.low(time) ? SITS : 0);
	return { from: [x - THICK, chest ? top - 0.95 : 0, z - THICK], to: [x + THICK, top, z + THICK] };
};
/** Everybody as something that can stand in the way. */
const crowdOf = (people: readonly Person[], time: number) => people.map((person) => ({ name: person.name, ...person.at(time), high: (person.neck ?? NECK) + 0.5 * (person.head ?? 1) - (person.low(time) ? SITS : 0), ...((person.head ?? 1) > 1.2 && { head: { y: (person.neck ?? NECK) + 0.25 * person.head! - (person.low(time) ? SITS : 0), radius: 0.3 * person.head! } }) }));

/** So much of the picture a thing fills that is seen whole, across and upward: the rest is room around it, and for the words under it. */
const FILLS = { whole: [0.88, 0.72], near: [0.98, 0.94] } as const;
/** How high over the floor a camera stands that looks up at something, and the lowest it ever stands. */
const LOW_EYE = 0.22, FLOOR = 0.1;
/** The nearest a camera comes to what it is of, from its middle and from its side. */
const NEAREST = 0.7, CLEAR = 0.35;
/** The sides a thing is looked at from, in degrees from its front, and how much further away each may be than the best one and still be taken: a little from the side shows its shape, its back says least. */
/** What a side costs from which the thing looks narrow; how near the camera somebody not named spoils the picture, as a share of the way to the thing, and how much. */
const NARROW = 2, NEAR_CAMERA = 0.6, SPOILS = 0.15;
/** What a side costs from which somebody named is before or behind the thing: more than any other. */
const BESIDE = 3;
const AROUND: readonly (readonly [number, number])[] = [[28, 0], [0, 0.5], [52, 0.1], [78, 0.3], [108, 0.6], [142, 0.8], [180, 0.9]];

/** The part of a thing that a near shot is of: its upper middle, or all of a part or a spot. */
const nearOf = (sight: Sight): Box => {
	if (!isWhole(sight)) return sight;
	const [wide, high, deep] = [0, 1, 2].map((i) => sight.to[i] - sight.from[i]), [x, , z] = middleOf(sight), y = sight.from[1] + 0.62 * high;
	return { from: [x - 0.28 * wide, y - 0.28 * high, z - 0.28 * deep], to: [x + 0.28 * wide, y + 0.28 * high, z + 0.28 * deep] };
};

/**
 * Where the camera of a shot of a thing stands: far enough to see all of it (or, near, its upper middle) with whoever is
 * named beside it, from a side from which nobody and nothing hides it, inside the walls and over the floor.
 */
function viewOfSights({ shot, on, from, to, lens, angle, sights }: Pick<Shot, "shot" | "on" | "from" | "to"> & { lens: LensName; angle: AngleName; sights: readonly Sight[] }, people: readonly Person[], canvas: { width: number; height: number }, walls: Walls | undefined, solids: readonly Solid[]): Stood {
	const time = (from + to) / 2, aspect = canvas.width / canvas.height, near = shot === "detail", [first] = sights;
	if (!first) return { x: 0, y: 1, z: 0, distance: 6, orbit: 0, elevation: 5, blocked: false };
	const beside = on.flatMap((name) => people.find((person) => person.name === name) ?? []), others = people.filter((person) => !beside.includes(person));
	const seen = sights.map((sight) => (near ? nearOf(sight) : sight)), boxes = [...seen, ...beside.flatMap((person) => [from + 0.05, to - 0.05].map((at) => bodyOf(person, at, near)))];
	const all: Box = { from: [0, 1, 2].map((i) => Math.min(...boxes.map((box) => box.from[i]))) as Vec3, to: [0, 1, 2].map((i) => Math.max(...boxes.map((box) => box.to[i]))) as Vec3 };
	const at = middleOf(all), corners = cornersOf(all), [across, upward] = FILLS[near && !isWhole(first) ? "near" : "whole"], high = Math.tan((LENSES[lens] * Math.PI) / 360);
	const front = first.front ?? [0, 0, 1], ahead = degrees(Math.atan2(front[0], front[2]));
	const far = (orbit: number, elevation: number) => { const { to: way, right, up } = sidesOf(orbit, elevation); return Math.max(NEAREST, ...sights.map((sight) => outOf(sight.within ?? sight, at, way) + CLEAR), ...corners.map((corner) => { const off: Vec3 = [corner[0] - at[0], corner[1] - at[1], corner[2] - at[2]]; return dot(off, way) + Math.max(Math.abs(dot(off, right)) / (high * aspect * across), Math.abs(dot(off, up)) / (high * upward)); })); };
	/** From below, the camera is near the floor, however high the thing is. */
	const heights = (orbit: number): number[] => {
		if (angle === "high") return [32, 22];
		if (angle === "level") return [5, 14];
		let elevation = -8;
		for (let turn = 0; turn < 3; turn++) elevation = Math.max(-38, Math.min(0, degrees(Math.asin(Math.max(-1, Math.min(1, (LOW_EYE - at[1]) / far(orbit, elevation)))))));
		// Less from below when something of its own, such as a roof under a flag, is in the way from there.
		return [...new Set([elevation, Math.round(elevation / 2), -4])];
	};
	const moments = [from + 0.05, time, to - 0.05], crowds = moments.map((moment) => ({ others: crowdOf(others, moment), beside: crowdOf(beside, moment) }));
	let best: (Stand & { share: number; by: string; cramped: boolean; spoilt: number; before?: string }) | undefined;
	/** How wide the thing looks from a side: a flag is not looked at along its edge. */
	const looksWide = (orbit: number) => { const { right } = sidesOf(orbit, 0); return Math.abs(right[0]) * (seen[0].to[0] - seen[0].from[0]) + Math.abs(right[2]) * (seen[0].to[2] - seen[0].from[2]); };
	const widest = Math.max(1e-6, ...AROUND.flatMap(([turn]) => [turn, -turn]).map((turn) => looksWide(ahead + turn)));
	/** Who is named stands beside the thing in the picture, not before or behind it: how many of them do not, seen from a side. */
	const inFront = (orbit: number): number => {
		const { right } = sidesOf(orbit, 0), across = cornersOf(seen[0]).map((corner) => dot(corner, right)), [low, most] = [Math.min(...across), Math.max(...across)];
		return beside.filter((person) => { const { x, z } = person.at(time); return Math.abs(dot([x, 0, z], right) - (low + most) / 2) < 0.8 * ((most - low) / 2) + THICK; }).length;
	};
	// From where it is largest in the picture: a long thing on a tall picture is seen along its length. Of two sides alike, the viewer's.
	const tried = AROUND.flatMap(([turn, cost]) => (turn % 180 ? [turn, -turn] : [turn]).flatMap((turn) => { const orbit = upright(ahead + turn); return heights(orbit).map((elevation, nth) => { const distance = far(orbit, elevation); return { orbit, elevation, distance, cost: distance * (1 + cost + (nth ? 0.2 : 0) + BESIDE * inFront(orbit) + NARROW * (1 - looksWide(orbit) / widest) + Math.abs(orbit) / 1e5) }; }); })).sort((a, b) => a.cost - b.cost);
	// Nearer, with less of it in the picture, only when no side shows most of it from far enough.
	search: for (const nearer of [1, 0.82, 0.68]) {
		if (best && best.spoilt <= 0.3) break;
		for (const { orbit, elevation, distance: whole } of tried) {
		const distance = whole * nearer, { to: way, right, up } = sidesOf(orbit, elevation), eye = along(at, way, distance);
		if (eye[1] < FLOOR || !withinWalls(walls, eye[0], eye[2])) continue;
		const by = new Map<string, number>();
		let hidden = 0, looked = 0;
		for (const [nth, sight] of sights.entries()) {
			const box = seen[nth], middle = middleOf(box), wide = Math.max(...[0, 2].map((i) => box.to[i] - box.from[i])) / 2, tall = (box.to[1] - box.from[1]) / 2, blocks = solids.filter(({ name }) => !isWhole(sight) || name !== sight.own);
			for (const [aside, above] of [[0, 0], [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]]) {
				const inside = along(along(middle, right, aside * wide), up, above * tall), ray: Vec3 = [eye[0] - inside[0], eye[1] - inside[1], eye[2] - inside[2]], long = Math.hypot(...ray) || 1, toEye: Vec3 = [ray[0] / long, ray[1] / long, ray[2] / long];
				// A part is looked at from just outside of it: the rest of its thing may well be in the way.
				const start = isWhole(sight) ? inside : along(inside, toEye, Math.min(long * 0.5, outOf(box, inside, toEye) + 0.03));
				for (const crowd of crowds) {
					looked++;
					const who = crowd.others.find((body) => hiddenBy(body, start, eye))?.name ?? (!aside && !above ? crowd.beside.find((body) => hiddenBy(body, start, eye))?.name : undefined) ?? between(blocks, start, eye);
					if (who) { const name = typeof who === "string" ? who : who.name ?? "the place"; hidden++; by.set(name, (by.get(name) ?? 0) + 1); }
				}
			}
		}
		// Who is named with the thing is seen too: a head or a chest behind it counts as much as two places of the thing.
		for (const crowd of crowds) for (const body of crowd.beside) for (const y of [body.high - 0.15, body.high - 0.6]) {
			looked += 2;
			const behind = between(solids, [body.x, y, body.z], eye);
			if (behind) { hidden += 2; by.set(behind.name ?? "the place", (by.get(behind.name ?? "the place") ?? 0) + 2); }
		}
		// Somebody who is not named, near the camera and in the picture, spoils it as if a part of the thing were hidden.
		const inWay = [...new Set(crowds.flatMap((crowd) => crowd.others.filter((body) => [[0, body.high], [0, body.high - 0.6], [-0.3, body.high - 0.3], [0.3, body.high - 0.3], [-0.55, body.high - 0.5], [0.55, body.high - 0.5]].some(([aside, y]) => {
			const off: Vec3 = [body.x + right[0] * aside - at[0], y - at[1], body.z + right[2] * aside - at[2]], away = distance - dot(off, way);
			return away > 0.05 && away < NEAR_CAMERA * distance && Math.abs(dot(off, right)) < away * high * aspect * 1.05 && Math.abs(dot(off, up)) < away * high * 1.05;
		})).map(({ name }) => name)))];
		const share = hidden / (looked || 1), spoilt = share + SPOILS * inWay.length, found = { distance, orbit, elevation, share, spoilt, by: [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "", cramped: nearer < 1, ...(inWay.length && { before: inWay[0] }) };
		if (spoilt <= HIDES) { best = found; break search; }
		if (!best || spoilt < best.spoilt - 1e-9) best = found;
		}
	}
	const stand = best ?? { distance: far(ahead, 5) * 0.68, orbit: upright(ahead), elevation: 5, share: 0, by: "", cramped: true };
	return { x: at[0], y: at[1], z: at[2], distance: stand.distance, orbit: stand.orbit, elevation: Math.round(stand.elevation * 10) / 10, blocked: stand.share > GONE && stand.by ? stand.by : false, ...(stand.cramped && { cramped: true as const }), ...(best?.before && { before: best.before }) };
}

/** How high inside something a camera stands at most, in units over its floor: about the eyes of a person. */
const EYES = 1.5;
/**
 * From inside a thing or at a spot of the place, looking out: at whoever is named (who looks in), or else out of its
 * front. Named by a part, such as a window, it looks through the middle of that part.
 */
function viewFromInside({ on, from, to, sights = [] }: Pick<Shot, "on" | "from" | "to" | "sights">, people: readonly Person[], solids: readonly Solid[]): Stood {
	const time = (from + to) / 2, [first] = sights;
	if (!first) return { x: 0, y: 1.2, z: 0, distance: 3, orbit: 180, elevation: 0, blocked: false };
	const whole: Box = first.within ?? first, part = first.within ? middleOf(first) : undefined, middle = middleOf(whole), front = first.front ?? [0, 0, 1];
	const heads = on.flatMap((name) => people.find((person) => person.name === name) ?? []).map((person): Vec3 => { const { x, z } = person.at(time); return [x, (person.neck ?? NECK) + 0.25 * (person.head ?? 1) - (person.low(time) ? SITS : 0), z]; });
	const flat = ([x, , z]: Vec3, rest: Vec3): Vec3 => { const long = Math.hypot(x, z); return long > 1e-6 ? [x / long, 0, z / long] : rest; };
	const seen = heads.length ? heads.reduce<Vec3>((sum, head) => [sum[0] + head[0] / heads.length, sum[1] + head[1] / heads.length, sum[2] + head[2] / heads.length], [0, 0, 0]) : undefined;
	const level = whole.from[1] + Math.min(EYES, 0.6 * (whole.to[1] - whole.from[1]));
	// Through a part: on the line from what is seen through its middle, a little behind it.
	const out = part ? flat([part[0] - middle[0], 0, part[2] - middle[2]], front) : seen ? flat([seen[0] - middle[0], 0, seen[2] - middle[2]], front) : front;
	const at: Vec3 = seen ?? (part ? along(part, out, 3) : [middle[0] + out[0] * (outOf(whole, middle, out) + 3), level, middle[2] + out[2] * (outOf(whole, middle, out) + 3)]);
	const back = (start: Vec3): Vec3 => { const way: Vec3 = [start[0] - at[0], start[1] - at[1], start[2] - at[2]], long = Math.hypot(...way) || 1, unit: Vec3 = [way[0] / long, way[1] / long, way[2] / long]; return along(start, unit, Math.min(0.6, 0.45 * outOf(whole, start, unit))); };
	const stands = part ? back(part) : along([middle[0], level, middle[2]], out, -0.25 * outOf(whole, middle, [-out[0], 0, -out[2]]));
	const eye = stands.map((value, i) => Math.min(whole.to[i] - Math.min(0.05, (whole.to[i] - whole.from[i]) / 4), Math.max(whole.from[i] + Math.min(0.05, (whole.to[i] - whole.from[i]) / 4), value))) as Vec3;
	const way: Vec3 = [eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]], distance = Math.max(0.3, Math.hypot(...way));
	// Its own walls count, unless it looks through a part of them.
	const blocks = solids.filter(({ name }) => !part || !first.own || name !== first.own), hides = (heads.length ? heads : [at]).map((head) => between(blocks, along(eye, way, -0.05 / distance), along(head, way, 0.3 / distance)));
	const blocked = hides.every(Boolean) && hides[0] ? hides[0].name ?? "the place" : false;
	return { x: at[0], y: at[1], z: at[2], distance, orbit: degrees(Math.atan2(way[0], way[2])), elevation: Math.round(degrees(Math.asin(Math.max(-1, Math.min(1, way[1] / distance)))) * 10) / 10, blocked };
}

/** Whether a place is in the picture of a camera that stands so, with a little room to its edges. */
export function inFrame({ x, y, z, distance, orbit, elevation }: View, lens: LensName | undefined, canvas: { width: number; height: number }, place: Vec3, most = 0.96): boolean {
	const { to, right, up } = sidesOf(orbit, elevation), off: Vec3 = [place[0] - x, place[1] - y, place[2] - z], away = distance - dot(off, to), high = Math.tan((LENSES[lens ?? "natural"] * Math.PI) / 360);
	return away > 0.2 && Math.abs(dot(off, right)) < most * away * high * (canvas.width / canvas.height) && Math.abs(dot(off, up)) < most * away * high;
}
/** Where the camera of a view stands. */
export const eyeOf = ({ x, y, z, distance, orbit, elevation }: View): Vec3 => along([x, y, z], sidesOf(orbit, elevation).to, distance);

/** So long before and after a handover the camera looks between both hands, in seconds. */
const MEETS = 0.7;
/** Somebody whose hand is, from a handover on, the one of whoever took the thing. */
function passedOn(first: Person, people: readonly Person[], then: Shot["then"] = []): Person {
	if (!then.length) return first;
	const turns = [{ who: first, at: Number.NEGATIVE_INFINITY }, ...then.flatMap(({ who, at }) => { const next = people.find(({ name }) => name === who); return next ? [{ who: next, at }] : []; })], whose = (time: number) => turns.findLast(({ at }) => at <= time)!.who;
	const busy = turns.flatMap(({ who, at }, i) => (who.busy ?? []).map((span) => ({ from: Math.max(span.from, at), to: Math.min(span.to, turns[i + 1]?.at ?? span.to) })).filter(({ from, to }) => to > from));
	return { ...first, busy, ...(turns.every(({ who }) => who.hand) && { hand: (time: number) => {
		// Between both hands while one goes to the other.
		const spot = whose(time).hand!(time), next = turns.find(({ at }) => at > time), last = turns.findLast(({ at }) => at <= time), near = [...(next ? [{ other: next.who, away: next.at - time }] : []), ...(last && turns[0] !== last ? [{ other: turns[turns.indexOf(last) - 1].who, away: time - last.at }] : [])].sort((a, b) => a.away - b.away)[0];
		if (!near || near.away > MEETS) return spot;
		const part = 1 - near.away / MEETS, share = 0.5 * part * part * (3 - 2 * part), other = near.other.hand!(time);
		return { x: spot.x + (other.x - spot.x) * share, y: spot.y + (other.y - spot.y) * share, z: spot.z + (other.z - spot.z) * share };
	} }), ...(first.arm && { arm: (time: number) => (whose(time).arm ?? first.arm!)(time) }) };
}

/** Seconds over which a camera that goes along with a hand evens out where it was, so that it does not shake with it. */
const EVENS = 0.35;
type Spot = { x: number; y: number; z: number };
function followed(hand: (time: number) => Spot, time: number): Spot {
	const all = Array.from({ length: 9 }, (_, i) => hand(Math.max(0, time + ((i - 4) / 4) * EVENS))), mean = (axis: keyof Spot) => all.reduce((sum, each) => sum + each[axis], 0) / all.length;
	return { x: mean("x"), y: mean("y"), z: mean("z") };
}
/** A hand that is somewhere else for less than this, in seconds, such as at a pocket, is waited for. */
const AWAY = 1.2;
/** Where a hand is for a while, on each axis the middle one of the places around then: a camera that goes there does not hunt after a hand that comes right back. */
function steady(hand: (time: number) => Spot, from: number, to: number): (time: number) => Spot {
	const known = new Map<number, Spot>(), step = 0.1, many = Math.round(AWAY / step / 2) * 2 + 1;
	const at = (nth: number): Spot => {
		const had = known.get(nth);
		if (had) return had;
		const near = Array.from({ length: many }, (_, i) => hand(Math.max(from, Math.min(to, (nth + i - (many - 1) / 2) * step)))), middle = (axis: keyof Spot) => near.map((each) => each[axis]).sort((a, b) => a - b)[(many - 1) / 2], spot = { x: middle("x"), y: middle("y"), z: middle("z") };
		known.set(nth, spot);
		return spot;
	};
	return (time) => { const nth = Math.floor(time / step), share = time / step - nth, [a, b] = [at(nth), at(nth + 1)]; return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, z: a.z + (b.z - a.z) * share }; };
}
/** So long before the next thing a hand does the camera goes there, and so long it waits there for the first one, in seconds. */
const GOES = 0.7, AWAITS = 1.5;
/**
 * Where the camera of a hand looks. It goes along with a hand that does something or holds something. An empty hand that
 * goes down is not followed: the camera stays where it was last of use, until it does the next thing.
 */
function handOf(who: Person | undefined, { from, to }: { from: number; to: number }): ((time: number) => Spot) | undefined {
	const hand = who?.hand, busy = who?.busy?.filter((span) => span.to > from - 0.1 && span.from < to) ?? [];
	if (!hand || !busy.length) return hand && steady(hand, from, to);
	return steady((time) => {
		const next = busy.find((span) => span.to > time), last = busy.findLast((span) => span.to <= time);
		if (next && next.from <= time) return hand(time);
		if (!last) return next!.from - from > AWAITS ? hand(time) : hand(next!.from);
		if (!next) return hand(last.to);
		const share = Math.min(1, Math.max(0, 1 - (next.from - time) / Math.min(GOES, next.from - last.to))), way = share * share * (3 - 2 * share), [a, b] = [hand(last.to), hand(next.from)];
		return { x: a.x + (b.x - a.x) * way, y: a.y + (b.y - a.y) * way, z: a.z + (b.z - a.z) * way };
	}, from, to);
}
/** Moments of a shot in which nothing may hide what it is of. */
const momentsOf = (from: number, to: number): number[] => { const many = Math.min(7, Math.max(2, Math.ceil((to - from) / 0.5))); return Array.from({ length: many }, (_, i) => from + ((i + 0.5) / many) * (to - from)); };
/** How far from straight before a machine the camera of a hand stands, in degrees. */
const ALONG = 76;
/** Near a hand and what it holds: from the side when it is at something that stands there, or else from the viewer's side, past everybody. */
function viewOfHand(at: Spot, who: Person, { time, distance, elevation, uses, reads, walls, solids, looks }: { reads?: boolean; solids: readonly Solid[]; /** Where the hand is during the shot. */ looks: readonly Look[]; time: number; distance: number; elevation: number; uses?: Shot["uses"]; walls?: Walls }): Stood {
	const body = who.at(time), way = uses ? degrees(Math.atan2(uses.x - body.x, uses.z - body.z)) : upright(who.facing(time));
	// Along the front of a machine, which is not where they stand from it: from behind them, the hand would hide what it holds.
	const front = uses?.front ? degrees(Math.atan2(uses.front[0], uses.front[2])) : way + 180;
	const [start, other] = uses || Math.abs(way) > 100 ? [front + ALONG, front - ALONG].map(upright).sort((a, b) => Math.abs(a) - Math.abs(b)) : [way * 0.4];
	const clear = (orbit: number, away: number) => {
		return withinWalls(walls, at.x + Math.sin(radians(orbit)) * away, at.z + Math.cos(radians(orbit)) * away);
	};
	// Over a shoulder of whoever reads, where that is free: the front of what they hold looks there.
	const behind = reads ? clearest([35, 50].flatMap((up) => [150, -150, 135, -135, 120, -120, 105, -105].map((off) => ({ distance, orbit: upright(who.facing(time) + off), elevation: up })).filter(({ orbit }) => clear(orbit, distance))), looks, 0.1, solids, 0.02) : undefined;
	if (behind && behind.share <= HIDES / 2) return { ...at, ...behind.stand, blocked: false };
	// From above when it is hidden from all around, and last from the other side.
	const stands = [[start, 0], [start, 20], ...(other === undefined ? [] : [[other, 0]]), ...(uses?.taps ? [[start, 35], ...(other === undefined ? [] : [[other, 20], [other, 35]])] : [])].flatMap(([from, up]) => [1, 0.8].flatMap((share) => [0, 15, -15, 30, -30, 45, -45, 60, -60].filter((turn) => clear(from + turn, distance * share)).map((turn) => ({ distance: distance * share, orbit: from + turn, elevation: elevation + up }))));
	const found = clearest(stands, looks, 0.14, solids);
	return found ? { ...at, ...found.stand, blocked: found.blocked } : { ...at, distance, orbit: start, elevation, blocked: true };
}

/** Whether the head of somebody at this place is in the picture, across. */
export function inPicture(shot: Shot, { x, z, distance, orbit }: View, canvas: { width: number; height: number }, at: { x: number; z: number }): boolean {
	const [sin, cos] = [Math.sin(radians(orbit)), Math.cos(radians(orbit))], away = distance * (shot.move === "in" ? 0.92 : 1) - (at.x - x) * sin - (at.z - z) * cos;
	return away > 0.3 && Math.abs((at.x - x) * cos - (at.z - z) * sin) < 0.95 * away * Math.tan((LENSES[shot.lens ?? "natural"] * Math.PI) / 360) * (canvas.width / canvas.height);
}

/** The camera clips of a scene, one after another. `pixels`: canvas pixels in one unit. */
export function cameraClips(shots: readonly Shot[], people: readonly Person[], { canvas, pixels, id, seed, walls, solids, rises, told }: { solids?: readonly Solid[]; rises?: number; canvas: { width: number; height: number }; pixels: number; id: string; seed: number; walls?: Walls; /** What a camera goes through on its way to a shot. */ told?: (shot: Shot, through: string) => void }): AgentElement[] {
	// Shots that one camera goes through without a cut are one clip.
	const runs = shots.reduce<Shot[][]>((all, shot) => { if (shot.via && all.length) all.at(-1)!.push(shot); else all.push([shot]); return all; }, []);
	return runs.map((run, i) => {
		const [shot] = run;
		if (run.length > 1) return cameraRun(run, people, { canvas, pixels, id: `${id}-camera-${i + 1}`, number: i + 1, seed, walls, solids: solids ?? [], rises, told });
		const view = viewOf(shot, people, canvas, walls, solids, rises), length = shot.to - shot.from, last = Math.round((length - 1 / 30) * 1e4) / 1e4;
		const place = { "transform.positionX": Math.round(view.x * pixels), "transform.positionY": Math.round(-view.y * pixels), "transform.positionZ": Math.round(view.z * pixels) };
		const keyframes: NonNullable<AgentElement["keyframes"]> = [];
		const glide = (path: string, from: number, to: number) => keyframes.push({ path, time: 0, value: Math.round(from * 1000) / 1000, easing: "linear" }, { path, time: last, value: Math.round(to * 1000) / 1000 });
		const hand = shot.shot === "hand" ? handOf(passedOn(people.find(({ name }) => name === shot.on[0])!, people, shot.then), shot) : undefined;
		// It goes along with the hand.
		if (hand) {
			const times = Array.from({ length: Math.max(2, Math.ceil(last * 10) + 1) }, (_, at) => Math.min(last, at / 10)), spots = times.map((time) => followed(hand, shot.from + time));
			for (const [path, axis, way] of [["transform.positionX", "x", 1], ["transform.positionY", "y", -1], ["transform.positionZ", "z", 1]] as const) {
				const values = spots.map((spot) => way * spot[axis] * pixels);
				place[path] = Math.round(values[0]);
				for (const at of thin(values, 1.5)) keyframes.push({ path, time: Math.round(times[at] * 1e4) / 1e4, value: Math.round(values[at]), easing: "linear" });
			}
		}
		if (shot.move === "in") glide("cameraDistance", view.distance, view.distance * 0.88);
		if (shot.move === "out") glide("cameraDistance", view.distance, view.distance * 1.12);
		const turns = shot.move === "orbit-left" ? -14 : 14;
		// From inside, the camera stays where it is and looks round.
		if ((shot.move === "orbit-left" || shot.move === "orbit-right") && shot.shot === "inside") {
			const eye = eyeOf(view), { to: way } = sidesOf(view.orbit + turns, view.elevation);
			glide("transform.positionX", place["transform.positionX"], (eye[0] - way[0] * view.distance) * pixels);
			glide("transform.positionZ", place["transform.positionZ"], (eye[2] - way[2] * view.distance) * pixels);
			glide("cameraOrbit", view.orbit, view.orbit + turns);
		} else if (shot.move === "orbit-left" || shot.move === "orbit-right") glide("cameraOrbit", view.orbit, view.orbit + turns);
		if (shot.move === "jolt") [0, 1.6, -1.3, 0.9, -0.5, 0].forEach((value, at) => { if (0.02 + at * 0.05 < last) keyframes.push({ path: "cameraRoll", time: Math.round((0.02 + at * 0.05) * 1000) / 1000, value, easing: "ease-in-out" }); });
		if (shot.move === "handheld") {
			const wave = (time: number, speed: number, off: number) => Math.sin(time * speed) + 0.6 * Math.sin(time * speed * 2.3 + off) + 0.35 * Math.sin(time * speed * 4.1 + off * 2);
			for (let time = 0; time < last; time += 1 / 10) {
				const at = Math.round(time * 1000) / 1000, moment = time + seed + shot.from;
				keyframes.push({ path: "cameraRoll", time: at, value: Math.round(80 * wave(moment, 3.1, 1)) / 100, easing: "linear" });
				if (!hand) for (const [path, speed, off, size] of [["transform.positionX", 3.7, 2, 0.02], ["transform.positionY", 4.3, 4, 0.016]] as const) keyframes.push({ path, time: at, value: Math.round(place[path] + size * pixels * wave(moment, speed, off)), easing: "linear" });
			}
		}
		return {
			agent_id: `${id}-camera-${i + 1}`, name: `Camera ${i + 1}: ${shot.shot}`, start: shot.from, duration: length,
			graphic: { definitionId: "camera3d", params: { cameraDistance: Math.round(view.distance * 100) / 100, cameraOrbit: Math.round(view.orbit), cameraElevation: view.elevation, cameraFov: LENSES[shot.lens ?? "natural"], cameraBlur: FRAMES[shot.shot].blur, cameraGlow: 22, cameraCorners: 70 } },
			params: place, ...(keyframes.length && { keyframes }),
		};
	});
}

/** Where a camera is and how it looks at a moment: what a camera clip has numbers for. In units and degrees. */
type Pose = { x: number; y: number; z: number; distance: number; orbit: number; elevation: number; fov: number; roll: number; blur: number };
const eyeAt = ({ x, y, z, distance, orbit, elevation }: Pose): Vec3 => along([x, y, z], sidesOf(orbit, elevation).to, distance);
/** No speed at either end, so that there is no jump where the camera sets off and where it is there; the curve that one eased keyframe is. */
const evenly = (share: number) => { const u = Math.min(1, Math.max(0, share)); return u * u * (3 - 2 * u); };
const tanOf = (fov: number) => Math.tan((fov * Math.PI) / 360);

/** The camera of a shot at any time of the scene, with its own move; before it begins, as that move comes from. */
function poseOf(shot: Shot, view: View, people: readonly Person[], seed: number): (time: number) => Pose {
	const still: Pose = { x: view.x, y: view.y, z: view.z, distance: view.distance, orbit: view.orbit, elevation: view.elevation, fov: LENSES[shot.lens ?? "natural"], roll: 0, blur: FRAMES[shot.shot].blur };
	const hand = shot.shot === "hand" ? handOf(passedOn(people.find(({ name }) => name === shot.on[0])!, people, shot.then), shot) : undefined, last = Math.max(0.1, shot.to - shot.from - 1 / 30);
	const wave = (time: number, speed: number, off: number) => Math.sin(time * speed) + 0.6 * Math.sin(time * speed * 2.3 + off) + 0.35 * Math.sin(time * speed * 4.1 + off * 2), JOLT = [0, 1.6, -1.3, 0.9, -0.5, 0];
	return (time) => {
		const done = Math.min(1, Math.max(-0.3, (time - shot.from) / last)), pose = { ...still, ...(hand && followed(hand, Math.max(0, time))) };
		if (shot.move === "in") pose.distance *= 1 - 0.12 * done;
		if (shot.move === "out") pose.distance *= 1 + 0.12 * done;
		if (shot.move === "orbit-left" || shot.move === "orbit-right") {
			const turns = (shot.move === "orbit-left" ? -14 : 14) * done;
			// From inside, the camera stays where it is and looks round.
			if (shot.shot === "inside") { const eye = eyeAt(still), { to: way } = sidesOf(still.orbit + turns, still.elevation); pose.x = eye[0] - way[0] * still.distance; pose.z = eye[2] - way[2] * still.distance; }
			pose.orbit += turns;
		}
		if (shot.move === "jolt") { const at = (time - shot.from - 0.02) / 0.05, nth = Math.floor(at); if (at > 0 && nth < JOLT.length - 1) { const part = at - nth, share = part * part * (3 - 2 * part); pose.roll = JOLT[nth] + (JOLT[nth + 1] - JOLT[nth]) * share; } }
		if (shot.move === "handheld") { pose.roll = 0.8 * wave(time + seed, 3.1, 1); if (!hand) { pose.x += 0.02 * wave(time + seed, 3.7, 2); pose.y -= 0.016 * wave(time + seed, 4.3, 4); } }
		return pose;
	};
}

/** How long the camera takes to come to a shot, in seconds: a whip by how far it turns, a sweep and a way through also by how far it goes. */
const LASTS = { whip: [0.1, 0.17], sweep: [0.35, 0.6], through: [0.35, 0.6] } as const;
/** Ways round what is between two shots, tried in this order: higher, wider, nearer, the long way round. */
const WAYS: readonly { lift?: number; wider?: number; long?: true }[] = [{}, { lift: 16 }, { lift: 32 }, { wider: 0.4 }, { wider: -0.3 }, { long: true }, { long: true, lift: 20 }];
/** How near the middle of somebody a camera on its way may come. */
const PASSES_BY = 0.42;
/** One picture of a film at 60 a second: how finely the way between two shots is looked at. */
const FINE = 1 / 60;
/** How far a line between two keyframes may be from the way itself: pixels, units, degrees. */
const KEEPS = { place: 1, distance: 0.004, angle: 0.05, fov: 0.03, roll: 0.03, blur: 0.5 } as const;

/** Between two cameras: around what is looked at, the short way, and nearer or further by even steps to the eye; or straight on. */
function between2(a: Pose, b: Pose, share: number, via: ViaName, { lift = 0, wider = 0, long }: (typeof WAYS)[number]): Pose {
	const mix = (from: number, to: number) => from + (to - from) * share, evens = (from: number, to: number) => Math.exp(mix(Math.log(from), Math.log(to))), bell = Math.sin(Math.PI * share);
	const rest = { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), fov: (Math.atan(evens(tanOf(a.fov), tanOf(b.fov))) * 360) / Math.PI, roll: mix(a.roll, b.roll), blur: mix(a.blur, b.blur) };
	if (via === "through") {
		const [from, to] = [eyeAt(a), eyeAt(b)], eye = from.map((value, i) => mix(value, to[i])) as Vec3, off: Vec3 = [eye[0] - rest.x, eye[1] - rest.y, eye[2] - rest.z], distance = Math.max(0.1, Math.hypot(...off));
		return { ...rest, distance, orbit: degrees(Math.atan2(off[0], off[2])), elevation: degrees(Math.asin(Math.max(-1, Math.min(1, off[1] / distance)))) };
	}
	const short = upright(b.orbit - a.orbit), turn = long ? short - 360 * (Math.sign(short) || 1) : short;
	return { ...rest, distance: evens(a.distance, b.distance) * (1 + wider * bell), orbit: a.orbit + turn * share, elevation: Math.max(-80, Math.min(80, mix(a.elevation, b.elevation) + lift * bell)) };
}
/** A camera that would be under the floor looks from just over it. */
const overFloor = (pose: Pose): Pose => (pose.y + Math.sin(radians(pose.elevation)) * pose.distance >= FLOOR ? pose : { ...pose, elevation: degrees(Math.asin(Math.max(-1, Math.min(1, (FLOOR - pose.y) / pose.distance)))) });

/**
 * A way as keyframes: between two of them the curve that a keyframe's easing is, which fits the place and the speed
 * at both. `values` at `times`, `slope` at one of them towards the next (1) or from the one before (-1); a keyframe
 * at each of `joins`, and as few more as keep every value within `off`.
 */
function curveOf(times: readonly number[], values: readonly number[], slope: (at: number, side: 1 | -1) => number, joins: readonly number[], off: number): { at: number; easing: "linear" | [number, number, number, number] }[] {
	const eased = new Map<number, "linear" | [number, number, number, number]>(), open: [number, number][] = joins.slice(1).map((to, i) => [joins[i], to]);
	for (let span = open.pop(); span; span = open.pop()) {
		const [from, to] = span, lasts = times[to] - times[from], rise = values[to] - values[from];
		// Where nothing rises there is no curve to shape; a curve that would be wild is left straight and cut smaller.
		const [y1, y2] = Math.abs(rise) > off ? [(slope(from, 1) * lasts) / (3 * rise), 1 - (slope(to, -1) * lasts) / (3 * rise)].map((y) => Math.round(y * 1000) / 1000) : [1 / 3, 2 / 3];
		const straight = Math.abs(y1) > 20 || Math.abs(y2) > 20 || (Math.abs(y1 - 1 / 3) < 0.004 && Math.abs(y2 - 2 / 3) < 0.004);
		let worst = off, at = -1;
		for (let i = from + 1; i < to; i++) {
			const w = (times[i] - times[from]) / lasts, share = straight ? w : 3 * (1 - w) * (1 - w) * w * y1 + 3 * (1 - w) * w * w * y2 + w * w * w, apart = Math.abs(values[i] - values[from] - rise * share);
			if (apart > worst) { worst = apart; at = i; }
		}
		if (at >= 0) open.push([from, at], [at, to]);
		else eased.set(from, straight ? "linear" : [1 / 3, y1, 2 / 3, y2].map((n) => Math.round(n * 1000) / 1000) as [number, number, number, number]);
	}
	return [...eased, [joins.at(-1)!, "linear"] as const].map(([at, easing]) => ({ at, easing })).sort((a, b) => a.at - b.at);
}

/**
 * One camera clip for shots that follow each other without a cut. The camera is at each shot exactly when it begins: it
 * sets off before, turns the short way round what it looks at, goes round people and things, and stays over the floor
 * and inside the walls. Its way is ordinary keyframes with their easing, as few as keep it.
 */
function cameraRun(run: readonly Shot[], people: readonly Person[], { canvas, pixels, id, number, seed, walls, solids, rises, told }: { canvas: { width: number; height: number }; pixels: number; id: string; number: number; seed: number; walls?: Walls; solids: readonly Solid[]; rises?: number; told?: (shot: Shot, through: string) => void }): AgentElement {
	const start = run[0].from, length = run.at(-1)!.to - start, poses = run.map((shot) => poseOf(shot, viewOf(shot, people, canvas, walls, solids, rises), people, seed));
	const crowd = (time: number) => people.filter(({ name }) => name).map((person) => ({ name: person.name, ...person.at(time), high: (person.neck ?? NECK) + 0.5 * (person.head ?? 1) + 0.1 }));
	// How the camera comes to each shot after the first: from when, and which way round.
	const comes = run.slice(1).map((shot, i) => {
		const via = shot.via!, [a, b] = [poses[i](shot.from), poses[i + 1](shot.from)], [from, to] = [eyeAt(a), eyeAt(b)], looks = (pose: Pose, eye: Vec3): Vec3 => { const way: Vec3 = [pose.x - eye[0], pose.y - eye[1], pose.z - eye[2]], long = Math.hypot(...way) || 1; return [way[0] / long, way[1] / long, way[2] / long]; };
		const turns = degrees(Math.acos(Math.max(-1, Math.min(1, dot(looks(a, from), looks(b, to)))))), goes = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]), [least, most] = LASTS[via];
		// It is still for a moment at the shot before, however short that is.
		const lasts = Math.min(least + (most - least) * Math.min(1, via === "whip" ? turns / 90 : Math.max(turns / 120, goes / 8)), Math.max(0.08, (shot.from - run[i].from) * 0.6)), sets = shot.from - lasts;
		const at = (time: number, way: (typeof WAYS)[number]) => overFloor(between2(poses[i](time), poses[i + 1](time), evenly((time - sets) / lasts), via, way)), moments = Array.from({ length: Math.max(2, Math.ceil(lasts / FINE) + 1) }, (_, nth) => Math.min(shot.from, sets + nth * FINE));
		/** What is in the way of one way round, and how often. */
		const inWay = (way: (typeof WAYS)[number]): { many: number; what: string } => {
			const hit = new Map<string, number>(), eyes = moments.map((time) => eyeAt(at(time, way))), add = (name: string) => hit.set(name, (hit.get(name) ?? 0) + 1);
			for (const [nth, eye] of eyes.entries()) {
				if (!withinWalls(walls, eye[0], eye[2])) add("a wall");
				const body = crowd(moments[nth]).find(({ x, z, high }) => eye[1] < high && Math.hypot(eye[0] - x, eye[2] - z) < PASSES_BY);
				if (body) add(body.name);
				const solid = nth ? between(solids, eyes[nth - 1], eye) : undefined;
				if (solid) add(solid.name ?? "the place");
			}
			return { many: [...hit.values()].reduce((sum, each) => sum + each, 0), what: [...hit].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "" };
		};
		let way = WAYS[0], least2 = via === "through" ? { many: 0, what: "" } : inWay(way);
		for (const other of via === "through" ? [] : WAYS.slice(1)) { if (!least2.many) break; const found = inWay(other); if (found.many < least2.many) { least2 = found; way = other; } }
		if (least2.many) told?.(shot, least2.what);
		return { sets, at: shot.from, pose: (time: number) => at(time, way) };
	});
	const poseAt = (time: number): Pose => {
		const next = comes.findIndex(({ at }) => time < at), nth = next < 0 ? run.length - 1 : next;
		return next >= 0 && time > comes[next].sets ? comes[next].pose(time) : overFloor(poses[nth](time));
	};
	// Every picture of 30 a second, finer on the way between two shots, and the moments it sets off and is there.
	const last = Math.round((length - 1 / 30) * 1e4) / 1e4, times = [...new Set([...Array.from({ length: Math.floor(last * 30) + 1 }, (_, nth) => nth / 30), last, ...comes.flatMap(({ sets, at }) => [...Array.from({ length: Math.ceil((at - sets) / FINE) }, (_, nth) => sets + nth * FINE - start), at - start])].filter((time) => time >= 0 && time <= last).map((time) => Math.round(time * 1e4) / 1e4))].sort((a, b) => a - b);
	let turned = 0;
	const all = times.map((time, nth) => { const pose = poseAt(start + time); if (nth) pose.orbit += 360 * Math.round((turned - pose.orbit) / 360); turned = pose.orbit; return pose; });
	// A keyframe where the camera sets off and where it is there, whatever is between.
	const joins = [...new Set([0, ...comes.flatMap(({ sets, at }) => [sets - start, at - start]), last].map((time) => Math.round(time * 1e4) / 1e4).filter((time) => time >= 0 && time <= last).map((time) => times.indexOf(time)))].filter((at) => at >= 0).sort((a, b) => a - b);
	const channels: [string, (pose: Pose) => number, number, number][] = [
		["transform.positionX", ({ x }) => x * pixels, KEEPS.place, 1], ["transform.positionY", ({ y }) => -y * pixels, KEEPS.place, 1], ["transform.positionZ", ({ z }) => z * pixels, KEEPS.place, 1],
		["cameraDistance", ({ distance }) => distance, KEEPS.distance, 1000], ["cameraOrbit", ({ orbit }) => orbit, KEEPS.angle, 100], ["cameraElevation", ({ elevation }) => elevation, KEEPS.angle, 100],
		["cameraFov", ({ fov }) => fov, KEEPS.fov, 100], ["cameraRoll", ({ roll }) => roll, KEEPS.roll, 100], ["cameraBlur", ({ blur }) => blur, KEEPS.blur, 10],
	];
	const keyframes: NonNullable<AgentElement["keyframes"]> = [], first: Record<string, number> = {}, STEP = 1e-3;
	for (const [path, read, off, round] of channels) {
		const values = all.map(read), turn = path === "cameraOrbit";
		first[path] = Math.round(values[0] * round) / round;
		// What never changes is a setting, not keyframes.
		if (values.every((value) => Math.abs(value - values[0]) <= off)) continue;
		/** The value a little before or after one of the moments, on the same turn as there. */
		const near = (at: number, by: number) => { const value = read(poseAt(start + times[at] + by)); return turn ? value + 360 * Math.round((values[at] - value) / 360) : value; };
		const slope = (at: number, side: 1 | -1) => (side * (-3 * values[at] + 4 * near(at, side * STEP) - near(at, side * 2 * STEP))) / (2 * STEP);
		const kept = curveOf(times, values, slope, joins, off), flat = (a: number, b: number) => Math.abs(values[kept[a].at] - values[kept[b].at]) <= off && kept[a].easing === "linear";
		// Still at its beginning or its end: the keyframe next to it says so alone.
		while (kept.length > 2 && flat(0, 1)) kept.shift();
		while (kept.length > 2 && flat(kept.length - 2, kept.length - 1)) kept.pop();
		for (const { at, easing } of kept) keyframes.push({ path, time: times[at], value: Math.round(values[at] * round) / round, easing });
	}
	return {
		agent_id: id, name: `Camera ${number}: ${run.map(({ shot }) => shot).join(" > ")}`, start, duration: length,
		graphic: { definitionId: "camera3d", params: { cameraDistance: first.cameraDistance, cameraOrbit: first.cameraOrbit, cameraElevation: first.cameraElevation, cameraFov: first.cameraFov, cameraBlur: first.cameraBlur, cameraGlow: 22, cameraCorners: 70 } },
		// A fast turn is blurred, as a real camera's is.
		params: { "transform.positionX": first["transform.positionX"], "transform.positionY": first["transform.positionY"], "transform.positionZ": first["transform.positionZ"], ...(run.some(({ via }) => via === "whip") && { motionBlur: true }) }, ...(keyframes.length && { keyframes }),
	};
}

/**
 * A shot that would stand still for long while several lines are said goes nearer at each of them: to whoever speaks,
 * then to their face, then from below. `cuts`: when.
 */
export function nearerShots(shots: readonly Shot[], lines: readonly Line[]): { shots: Shot[]; cuts: number[] } {
	const cuts: number[] = [], out = shots.flatMap((shot): Shot[] => {
		if (shot.sure || shot.to - shot.from <= 3.5) return [shot];
		const pieces: Shot[] = [{ ...shot }];
		for (const { who, from } of lines) {
			const last = pieces[pieces.length - 1], at = from - 0.06;
			if (pieces.length > 2 || at - last.from < 1 || shot.to - at < 0.8) continue;
			const alone = last.on.length === 1 && last.on[0] === who, near = alone && last.shot === "face";
			last.to = at;
			pieces.push({ shot: alone ? "face" : "close", on: [who], move: "still", from: at, to: shot.to, ...(near && { lens: "wide", angle: "low" }) });
			cuts.push(at);
		}
		return pieces;
	});
	return { shots: out, cuts };
}

/** How long a building is seen whole before anything else, and a thing that the words name, in seconds. */
const OPENING = 1.5, SHOWN = 1.4;
/**
 * Shots for a scene nobody planned. Each has a reason: where we are, who speaks, a shout (near, wide and from below), and
 * slowly nearer on the last line. The camera stands still otherwise. On a tall picture two people side by side are too
 * small, so they are seen over a shoulder. `opens`: a building nobody has seen yet, which is shown whole first.
 */
export function planShots({ length, people, lines, loud, first, tall, opens, named = [] }: { /** When the words name a thing that stands there. */ named?: readonly { what: string; at: number }[]; opens?: boolean; length: number; people: readonly string[]; lines: readonly Line[]; loud: readonly { who: string; at: number }[]; first: boolean; tall: boolean }): Shot[] {
	type Cut = Omit<Shot, "from" | "to"> & { at: number };
	type Event = { at: number; who: string; loud: boolean; near: boolean; line?: Line; /** A thing the words name then. */ thing?: string };
	const cuts: Cut[] = [], SHOUT = { shot: "face", move: "jolt", lens: "wide", angle: "low" } as const;
	const speaking = lines.filter(({ who }) => people.includes(who)), opening = speaking[0], closing = speaking[speaking.length - 1];
	const both = (who: string): Pick<Cut, "shot" | "on"> => (tall ? { shot: "over-shoulder", on: [people.find((name) => name !== who)!, who] } : { shot: "two", on: [...people] });
	// The voice starts at once: open on the speaker, and show everybody later.
	if (opening && opening.from < 0.5) cuts.push({ at: 0, shot: "close", on: [opening.who], move: "still" });
	else if (people.length > 1 && !first && opening) cuts.push({ at: 0, ...both(opening.who), move: "still" });
	else if (tall && people.length === 2) cuts.push({ at: 0, ...both(opening?.who ?? people[0]), move: "still" });
	else cuts.push({ at: 0, shot: people.length > 1 ? "wide" : "close", on: [...people], move: "still" });
	let shownBoth = cuts[0].shot !== "close" || people.length !== 2;
	const events: Event[] = [
		...speaking.flatMap((line) => {
			const { who, from, to, words } = line, kept: number[] = [];
			// A long line is cut nearer once at a phrase.
			for (const [i, { start }] of words.entries()) if (!kept.length && i > 0 && start - from > 2.2 && to - start > 0.8 && start - words[i - 1].end > 0.05) kept.push(start);
			return [{ at: from - 0.06, who, loud: false, near: false, line }, ...kept.map((at) => ({ at: at - 0.04, who, loud: false, near: true, line }))];
		}),
		...loud.map(({ who, at }) => ({ at: at - 0.04, who, loud: true, near: true, line: undefined })),
		...named.map(({ what, at }) => ({ at: at - 0.05, who: "", loud: false, near: false, line: undefined, thing: what })),
	].sort((a, b) => a.at - b.at);
	let loudAt = -9, back: Cut | undefined, shown = 0;
	for (const event of events) {
		// After a thing was shown, the camera is back on the people, unless something else was cut to meanwhile.
		if (back && cuts.length > shown) back = undefined;
		else if (back && event.at - back.at >= 0.7) { cuts.push(back); back = undefined; }
		// A shout keeps its picture for a moment, whoever is shocked by it.
		if (event.at - loudAt < 0.9) continue;
		if (event.loud) loudAt = event.at;
		const last = cuts[cuts.length - 1];
		if (typeof event.thing === "string") {
			// Named just after a cut, it is shown a little later.
			const at = Math.max(event.at, last.at + 0.7);
			if (at - event.at > 0.8 || at >= length - 0.9) continue;
			const before = back ?? last;
			cuts.push({ at, shot: "thing", on: [], things: [event.thing], move: "still" });
			back = { ...before, at: at + SHOWN, move: before.move === "jolt" ? "still" : before.move };
			shown = cuts.length;
			continue;
		}
		if (event.at < 0.3 || event.at >= length - 0.7 || event.at - last.at < 0.7) {
			// A loud moment just after a cut takes that cut over.
			if (event.loud && event.at - last.at < 0.7) Object.assign(last, SHOUT, { on: [event.who] });
			continue;
		}
		if (event.loud) { cuts.push({ at: event.at, on: [event.who], ...SHOUT }); continue; }
		if (event.line === closing && speaking.length > 1) { if (!event.near) cuts.push({ at: event.at, shot: "close", on: [event.who], move: "in", lens: "long" }); continue; }
		if (event.near) { cuts.push({ at: event.at, shot: "face", on: [event.who], move: "still" }); continue; }
		if (!shownBoth && speaking.length > 2) { shownBoth = true; cuts.push({ at: event.at, ...both(event.who), move: "still" }); continue; }
		// The same person again, still in the picture: nothing new to show.
		if (last.on.length === 1 && last.on[0] === event.who && last.shot !== "face") {
			// Unless they go on for long: then what they say next is seen nearer.
			if (event.at - last.at > 2.2) cuts.push({ at: event.at, shot: "face", on: [event.who], move: "still" });
			continue;
		}
		cuts.push({ at: event.at, shot: "close", on: [event.who], move: "still" });
	}
	if (back && cuts.length === shown && back.at < length - 0.7) cuts.push(back);
	const shots = cuts.map(({ at, ...cut }, i): Shot => ({ ...cut, from: at, to: cuts[i + 1]?.at ?? length }));
	if (!opens || shots[0].to < OPENING) return shots;
	const until = shots[0].to < OPENING + 1 ? shots[0].to : OPENING;
	return [{ shot: "far", on: [...people], move: "still", from: 0, to: until }, ...(until < shots[0].to ? [{ ...shots[0], from: until }] : []), ...shots.slice(1)];
}
