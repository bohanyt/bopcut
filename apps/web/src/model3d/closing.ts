// How a hand with fingers closes: each finger bends piece by piece until it is on what the hand holds, and the thumb lies
// over it or over the fingers, neither in them nor beside them. Every piece of a finger is a line with a thickness. Seen
// from the wrist of a right hand that hangs: fingers down, palm to +x, thumb to +z. Units and degrees.
import { add, after, anglesOf, LEVEL, minus, size, turned, turnOf, turnTo, type Turn, unit, type Vec3 } from "@/agent/acting/rig";

export type FingerName = "Index" | "Middle" | "Ring" | "Pinky";
export const FINGERS: readonly FingerName[] = ["Index", "Middle", "Ring", "Pinky"];
/** The joints of a finger, and at last the middle of its round end; `thick`: how far its skin is from that line. */
export type Digit = { joints: readonly Vec3[]; thick: number };
/** `palm`: points of its skin. */
export type Digits = { fingers: Partial<Record<FingerName, Digit>>; thumb?: Digit; palm: readonly Vec3[] };
/** What a hand closes around, from the wrist; `round`: not square, seen along z. */
export type Solid = { from: Vec3; to: Vec3; round?: boolean };
/** How each joint of the fingers bends to the palm, and how those of the thumb turn. `turns`: how the joints of a finger turn where a bend alone does not do. */
export type Closed = { fingers: Partial<Record<FingerName, readonly number[]>>; turns?: Partial<Record<FingerName, readonly Vec3[]>>; thumb?: readonly Vec3[] };

type Piece = { a: Vec3; b: Vec3; thick: number };
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const about = (axis: Vec3, angle: number): Turn => {
	const [x, y, z] = axis, sin = Math.sin((angle * Math.PI) / 180), cos = Math.cos((angle * Math.PI) / 180), rest = 1 - cos;
	return [cos + x * x * rest, x * y * rest - z * sin, x * z * rest + y * sin, y * x * rest + z * sin, cos + y * y * rest, y * z * rest - x * sin, z * x * rest - y * sin, z * y * rest + x * sin, cos + z * z * rest];
};

/** A finger as its skin shows it: `skin`: the points of each of its joints. */
export function digitOf(joints: readonly Vec3[], skin: readonly (readonly Vec3[])[]): Digit | undefined {
	const last = skin[joints.length - 1];
	if (joints.length < 2 || !last?.length) return undefined;
	// The middle of its shape and not of its points: a nail has many of them, all on one side.
	const base = joints[joints.length - 1], way = unit(minus([0, 1, 2].map((axis) => { const each = last.map((point) => point[axis]); return (Math.min(...each) + Math.max(...each)) / 2; }) as Vec3, base)), far = Math.max(...last.map((point) => dot(minus(point, base), way)));
	const line = [...joints, add(base, way, far)], off = skin.flat().map((point) => Math.min(...line.slice(1).map((end, i) => toLine(point, line[i], end)))).sort((a, b) => a - b), thick = off[Math.floor(off.length * 0.6)];
	return { joints: [...joints, add(base, way, Math.max(0.2 * far, far - thick))], thick };
}
/** How far a point is from a line that ends. */
export const toLine = (point: Vec3, a: Vec3, b: Vec3): number => { const way = minus(b, a), share = Math.min(1, Math.max(0, dot(minus(point, a), way) / (dot(way, way) || 1))); return size(minus(point, add(a, way, share))); };
/** How near two lines come to each other. */
function apart(p: Piece, q: Piece): number {
	const u = minus(p.b, p.a), v = minus(q.b, q.a), w = minus(p.a, q.a), [a, b, c, d, e] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)], whole = a * c - b * b;
	const s = whole > 1e-12 ? (b * e - c * d) / whole : 0, t = whole > 1e-12 ? (a * e - b * d) / whole : 0;
	if (whole > 1e-12 && s >= 0 && s <= 1 && t >= 0 && t <= 1) return size(minus(add(p.a, u, s), add(q.a, v, t)));
	return Math.min(toLine(p.a, q.a, q.b), toLine(p.b, q.a, q.b), toLine(q.a, p.a, p.b), toLine(q.b, p.a, p.b));
}
/** How far a point is from a thing; below 0 in it. */
function toSolid([x, y, z]: Vec3, { from, to, round }: Solid): number {
	const [i, j, k] = [x, y, z].map((value, axis) => Math.abs(value - (from[axis] + to[axis]) / 2) - (to[axis] - from[axis]) / 2);
	if (!round) return Math.hypot(Math.max(0, i), Math.max(0, j), Math.max(0, k)) + Math.min(0, Math.max(i, j, k));
	const [p, q] = [(to[0] - from[0]) / 2, (to[1] - from[1]) / 2], side = (Math.hypot((x - (from[0] + to[0]) / 2) / p, (y - (from[1] + to[1]) / 2) / q) - 1) * Math.min(p, q);
	return Math.hypot(Math.max(0, side), Math.max(0, k)) + Math.min(0, Math.max(side, k));
}
const LOOKS = [0, 0.25, 0.5, 0.75, 1];
const pieceTo = ({ a, b }: Piece, solids: readonly Solid[]): number => Math.min(...solids.flatMap((solid) => LOOKS.map((share) => toSolid(add(a, minus(b, a), share), solid))));

/** The pieces of a finger when its joints turn so. */
function piecesOf({ joints, thick }: Digit, turns: readonly Turn[]): Piece[] {
	let turn: Turn = LEVEL, at = joints[0];
	return joints.slice(1).map((joint, i) => { turn = after(turn, turns[i] ?? LEVEL); const a = at; at = add(at, turned(turn, minus(joint, joints[i]))); return { a, b: at, thick }; });
}
export const bent = (digit: Digit, bends: readonly number[]): Piece[] => piecesOf(digit, bends.map((bend) => turnOf(0, 0, bend)));
/** The pieces of a finger of a closed hand. */
export const piecesIn = (digits: Digits, { fingers, turns }: Closed, name: FingerName): Piece[] => (turns?.[name] ? piecesOf(digits.fingers[name]!, turns[name]!.map((angles) => turnOf(...angles))) : bent(digits.fingers[name]!, fingers[name]!));

/** The furthest each joint of a finger bends; how much flesh gives way; and how many steps a finger closes in. */
const MOST = [86, 100, 62], GIVES = 0.93, STEPS = 44;
/** How near the fingers of a fist come to each other, and its thumb to them, as a share of how thick both are. */
const SOFT = 0.8, PRESSED = 0.89;
/** A finger bends until it is on something: `touches`: how many of its pieces are; `into`: how deep it is in it before it bends at all. */
function close(digit: Digit, solids: readonly Solid[], palm: readonly Vec3[]): { bends: number[]; touches: number; into: number } {
	const many = digit.joints.length - 1, bends = Array.from({ length: many }, () => 0), stands = bends.map(() => false), on = bends.map(() => false);
	const hits = (at: readonly number[]) => bent(digit, at).map((piece, i) => pieceTo(piece, solids) < digit.thick * GIVES || (i > 0 && palm.some((point) => toLine(point, piece.a, piece.b) < digit.thick * 0.8)));
	const into = Math.max(0, ...bent(digit, bends).map((piece) => digit.thick * GIVES - pieceTo(piece, solids)));
	for (let step = 1; step <= STEPS && stands.includes(false); step++) {
		// A piece that is on it already holds the joints up to it; the ones behind go on.
		for (let round = 0; round < many; round++) {
			const next = bends.map((bend, i) => (stands[i] ? bend : Math.min(MOST[i], bend + MOST[i] / STEPS))), first = hits(next).findIndex((hit, i) => hit && stands.slice(0, i + 1).includes(false));
			if (first < 0) { next.forEach((bend, i) => { bends[i] = bend; }); break; }
			on[first] = true;
			stands.fill(true, 0, first + 1);
		}
	}
	return { bends, touches: bent(digit, bends).filter((piece) => pieceTo(piece, solids) < digit.thick * 1.15).length, into };
}

const rounded = (turn: Turn): Vec3 => anglesOf(turn).map((value) => Math.round(value * 10) / 10) as Vec3;
/** Where the thumb goes: its end on one of `on`, best the first, or on the first of `solids`, on the side away from the palm. `over`: it has to lie out over them, this near (see PRESSED). */
type Goal = { on: readonly Piece[]; solids: readonly Solid[]; over?: number; /** Its end goes here instead, on a face that looks this way. */ press?: { place: Vec3; side: Vec3 } };
/** How far the last joints of a thumb bend. */
const THUMB = [48, 62];
/** How the thumb turns so that it lies there, neither in the fingers nor in what is held. */
function thumbTo(digit: Digit, fingers: readonly Piece[], palm: readonly Vec3[], { on, solids, over, press }: Goal): { turns: Vec3[]; off: number } {
	const { joints, thick } = digit, many = joints.length - 1, way = unit(minus(joints[many], joints[0])), pad0: Vec3 = [0.62, 0, -0.78], pad = unit(add(pad0, way, -dot(pad0, way))), hinge = cross(way, pad), long = size(minus(joints[many], joints[0]));
	const turnsOf = (p: readonly number[]): Turn[] => { const angle = Math.hypot(p[0], p[1], p[2]); return [angle < 1e-6 ? LEVEL : about([p[0] / angle, p[1] / angle, p[2] / angle], angle), ...p.slice(3, many + 2).map((bend) => about(hinge, bend))]; };
	const cost = (p: readonly number[]): number => {
		const turns = turnsOf(p), pieces = piecesOf(digit, turns), end = pieces[many - 1], tip: Piece = { a: end.b, b: end.b, thick };
		let sum = 0;
		pieces.forEach((piece, i) => {
			// Its first piece begins in the palm.
			const free = i ? piece : { ...piece, a: add(piece.a, minus(piece.b, piece.a), 0.6) };
			for (const finger of fingers) sum += 5 * Math.max(0, ((thick + finger.thick) * (over ?? GIVES) - apart(free, finger)) / thick) ** 2;
			if (solids.length) sum += 5 * Math.max(0, (thick * GIVES - pieceTo(free, solids)) / thick) ** 2;
			if (i) for (const point of palm) sum += 0.6 * Math.max(0, (thick * 0.8 - toLine(point, piece.a, piece.b)) / thick) ** 2;
		});
		if (press) for (const point of [end.a, end.b]) sum += 5 * Math.max(0, -dot(minus(point, press.place), press.side) / thick) ** 2;
		const gaps = [...(press ? [size(minus(end.b, press.place))] : []), ...on.map((piece, i) => apart(tip, piece) - (thick + piece.thick) * (over ?? 1) + (over ? 0.6 * i * thick : 0)), ...solids.slice(0, 1).map((solid) => toSolid(end.b, solid) - thick)], gap = Math.min(...gaps);
		sum += (Math.max(0, gap) / long) ** 2 * 30;
		if (over && on.length) { const { a, b } = on[gaps.indexOf(gap)], out = Math.max(a[0], b[0]); sum += 4 * Math.max(0, (out + thick * (over ?? 1) - end.b[0]) / thick) ** 2; }
		// Its soft side looks at what it lies on, and it turns no more than it has to.
		const looks = turned(turns.reduce(after), pad), nearest = on[gaps.indexOf(gap)] ?? on[0], to = press ? minus([0, 0, 0], press.side) : nearest ? unit(minus(add(nearest.a, minus(nearest.b, nearest.a), 0.5), end.b)) : unit(minus(solids[0].from.map((value, i) => (value + solids[0].to[i]) / 2) as Vec3, end.b));
		sum += 0.25 * (1 - dot(looks, to));
		const twist = (p[0] * way[0] + p[1] * way[1] + p[2] * way[2]) / 60;
		sum += 0.05 * (Math.hypot(p[0], p[1], p[2]) / 60) ** 2 + 0.15 * twist ** 2;
		p.slice(3).forEach((bend, i) => { sum += 3 * (Math.max(0, -bend - 5, bend - THUMB[many > 2 ? i : 1]) / 20) ** 2 + 0.02 * ((bend - 22) / 30) ** 2; });
		return sum;
	};
	const target = press ? press.place : on.length ? add(on[0].a, minus(on[0].b, on[0].a), 0.5) : (solids[0].from.map((value, i) => (value + solids[0].to[i]) / 2) as Vec3);
	const goal = turnTo(way, minus(add(target, [1, 0, 0], thick * 2), joints[0])), angle = Math.acos(Math.max(-1, Math.min(1, (goal[0] + goal[4] + goal[8] - 1) / 2))), spins = Math.sin(angle) || 1, straight = [goal[7] - goal[5], goal[2] - goal[6], goal[3] - goal[1]].map((value) => (value / (2 * spins)) * angle * (180 / Math.PI));
	let best: number[] = [], least = Number.POSITIVE_INFINITY;
	for (const [share, bend] of [[1, 10], [0.6, 30], [0.2, 15]]) {
		let at = [...straight.map((value) => value * share), ...Array.from({ length: many - 1 }, () => bend)], now = cost(at);
		for (let step = 24; step > 0.6; step /= 2) for (let again = 0, better = true; better && again < 14; again++) {
			better = false;
			for (let i = 0; i < at.length; i++) for (const by of [step, -step]) { const next = [...at]; next[i] += by; const each = cost(next); if (each < now - 1e-9) { at = next; now = each; better = true; } }
		}
		if (now < least) { least = now; best = at; }
	}
	return { turns: turnsOf(best).map(rounded), off: least };
}

const known = new WeakMap<Digits, Map<string, unknown>>();
function once<T>(digits: Digits, key: string, make: () => T): T {
	const mine = known.get(digits) ?? new Map<string, unknown>();
	known.set(digits, mine);
	const had = (mine.get(key) as T | undefined) ?? make();
	mine.set(key, had);
	return had;
}

/** How a finger leans to the side and then bends. */
const leant = (digit: Digit, [first, ...rest]: readonly number[], lean: number): Turn[] => {
	// It folds in its own plane, however far it stands apart from the others.
	const [, y, z] = unit(minus(digit.joints[1], digit.joints[0])), across = unit([0, -z, y] as Vec3), axis = (across[2] < 0 ? minus([0, 0, 0], across) : across) as Vec3;
	return [after(turnOf(lean, 0, 0), about(axis, first)), ...rest.map((bend) => about(axis, bend))];
};
/** Bent this far at its first joint, a finger belongs to a fist. */
const SHUT = 55, LEANS = 16;
/** The bent fingers of a fist lie against each other: each turns to the one beside it, from the middle one out, until they touch. */
function gathered({ fingers }: Digits, bends: Closed["fingers"]): Partial<Record<FingerName, Turn[]>> {
	const shut = FINGERS.filter((name) => fingers[name] && (bends[name]?.[0] ?? 0) > SHUT), first = Math.max(0, shut.indexOf("Middle")), made: Partial<Record<FingerName, Turn[]>> = {};
	if (shut.length < 2) return made;
	made[shut[first]] = leant(fingers[shut[first]]!, bends[shut[first]]!, 0);
	for (const i of [...shut.keys()].filter((each) => each !== first).sort((a, b) => Math.abs(a - first) - Math.abs(b - first))) {
		const name = shut[i], beside = shut[i < first ? i + 1 : i - 1], own = fingers[name]!, next = piecesOf(fingers[beside]!, made[beside]!), wanted = (own.thick + fingers[beside]!.thick) * SOFT;
		let best = 0, least = Number.POSITIVE_INFINITY;
		for (let lean = -LEANS; lean <= LEANS; lean += 0.5) {
			const gaps = piecesOf(own, leant(own, bends[name]!, lean)).slice(0, 2).map((piece, joint) => apart(piece, next[joint] ?? piece) - wanted), cost = gaps.reduce((sum, gap) => sum + (gap / own.thick) ** 2, 0) + (lean / 60) ** 2;
			if (cost < least) { least = cost; best = lean; }
		}
		made[name] = leant(own, bends[name]!, best);
	}
	return made;
}
/** The fingers bent so, and the thumb over the ones in `over`, or the last of them there is. */
export const closedOver = (digits: Digits, bends: Closed["fingers"], over: readonly FingerName[]): Closed => once(digits, JSON.stringify([bends, over]), () => {
	const turns = gathered(digits, bends), pieces = FINGERS.flatMap((name) => (digits.fingers[name] && bends[name] ? [{ name, own: turns[name] ? piecesOf(digits.fingers[name]!, turns[name]!) : bent(digits.fingers[name]!, bends[name]!) }] : [])), on = over.flatMap((name) => pieces.filter((each) => each.name === name).map(({ own }) => own[1]));
	return { fingers: bends, ...(Object.keys(turns).length && { turns: Object.fromEntries(Object.entries(turns).map(([name, each]) => [name, each.map(rounded)])) }), ...(digits.thumb && on.length && { thumb: thumbTo(digits.thumb, pieces.flatMap(({ own }) => own), digits.palm, { on, solids: [], over: Object.keys(turns).length ? PRESSED : GIVES }).turns }) };
});

const moved = ({ from, to, round }: Solid, by: Vec3): Solid => ({ from: add(from, by), to: add(to, by), ...(round && { round }) });
const middleOf = ({ from, to }: Solid): Vec3 => [0, 1, 2].map((axis) => (from[axis] + to[axis]) / 2) as Vec3;
/** Where the middle of a thing (x and y) lies in the hand so that its fingers get around it best. `solids`: the first is where it is held. */
export const placeIn = (digits: Digits, solids: readonly Solid[]): readonly [number, number] => once(digits, JSON.stringify(["place", solids]), () => {
	const [x, y] = middleOf(solids[0]), [from, to] = [solids[0].from, solids[0].to], bases = FINGERS.flatMap((name) => digits.fingers[name] ?? []), base = bases.reduce((sum, { joints }) => sum + joints[0][1] / bases.length, 0), wide = to[0] - from[0], deep = to[1] - from[1];
	const sides = bases.map(({ joints }) => joints[0][2]), [least, most] = [Math.min(...sides), Math.max(...sides)];
	let best: [number, number] = [0, 0], good = Number.NEGATIVE_INFINITY;
	for (let step = 0; step <= 12; step++) {
		const at = base * 0.5 + (step / 12) * (1.5 * base - base * 0.5);
		// It lies on the palm, or on the fingers where they begin.
		const under = digits.palm.filter((point) => Math.abs(point[1] - at) < deep / 2 + 0.01 && point[2] > least && point[2] < most).map(([out]) => out).sort((a, b) => a - b), flesh = Math.max(under.length ? under[Math.floor(under.length * 0.9)] : 0, ...bases.filter(({ joints }) => at - deep / 2 < joints[0][1]).map(({ joints, thick }) => joints[0][0] + thick * GIVES));
		const there = solids.map((solid) => moved(solid, [flesh + wide / 2 - x, at - y, 0])), on = bases.filter(({ joints }) => there.some((solid) => joints[0][2] > solid.from[2] - 0.02 && joints[0][2] < solid.to[2] + 0.02)), all = (on.length ? on : bases).map((digit) => close(digit, there, digits.palm));
		const worth = all.reduce((sum, { bends, touches, into }) => sum + touches + bends.reduce((a, b) => a + b, 0) / 90 - into * 60, 0) / all.length;
		if (worth > good + 1e-6) { good = worth; best = [flesh + wide / 2, at]; }
	}
	return best;
});

/** As thick as the handle of a bag, half of it. */
const HANDLE = 0.018, hooks = new WeakMap<Digits, Solid>();
/** Where the handle of what hangs from the hand lies in it. */
export function handleIn(digits: Digits): Solid {
	const had = hooks.get(digits), bar: Solid = { from: [-HANDLE, -HANDLE, -0.15], to: [HANDLE, HANDLE, 0.15], round: true }, made = had ?? moved(bar, [...placeIn(digits, [bar]), 0]);
	hooks.set(digits, made);
	return made;
}

/** The hand closed around something that is there. */
export const closedOn = (digits: Digits, solids: readonly Solid[]): Closed => once(digits, JSON.stringify(solids), () => {
	const named = FINGERS.filter((name) => digits.fingers[name]), all = named.map((name) => ({ name, on: solids.some((solid) => { const z = digits.fingers[name]!.joints[0][2]; return z > solid.from[2] - 0.02 && z < solid.to[2] + 0.02; }), ...close(digits.fingers[name]!, solids, digits.palm) }));
	// One that has nothing before it goes along with the one beside it.
	const fingers = Object.fromEntries(all.map(({ name, bends, on }, i) => { const beside = on ? undefined : [...all].filter((each) => each.on).sort((a, b) => Math.abs(all.indexOf(a) - i) - Math.abs(all.indexOf(b) - i))[0]; return [name, bends.map((bend, joint) => Math.round(Math.min(bend, beside ? beside.bends[joint] + 16 : bend) * 10) / 10)]; })) as Closed["fingers"];
	const pieces = named.map((name) => bent(digits.fingers[name]!, fingers[name]!));
	return { fingers, ...(digits.thumb && { thumb: thumbTo(digits.thumb, pieces.flat(), digits.palm, { on: pieces.slice(0, 2).map((own) => own[own.length - 1]), solids }).turns }) };
});

/** Something flat held in line with the fingers, as a key is: along the index, the thumb on its other face, the rest folded out of its way. From the wrist: `at`: the middle of it where it is held, `deep` in from its near edge; `ahead`: where it goes on to; `over`: the side of the thumb. */
export type InLine = { closed: Closed; at: Vec3; ahead: Vec3; over: Vec3; deep: number };
/** `long`: how far it goes on; `high`: across that; `thick`: between its faces; `side`: where the face for the thumb looks; `leans`: how far it stands off the finger, away from the thumb, in degrees. Nothing without a finger and a thumb of their own. */
export const heldInLine = (digits: Digits, { long, high, thick }: { long: number; high: number; thick: number }, side: Vec3 = [0.72, 0, 0.69], leans = 0): InLine | undefined => once(digits, JSON.stringify(["line", long, high, thick, side, leans]), () => {
	const first = FINGERS.find((name) => digits.fingers[name]), own = first && digits.fingers[first];
	if (!own || !digits.thumb) return undefined;
	let best: InLine | undefined, least = Number.POSITIVE_INFINITY;
	for (const bend of [10, 18, 26, 34]) {
		const bends = [bend, bend * 0.4, bend * 0.35].slice(0, own.joints.length - 1), pieces = bent(own, bends), last = pieces[pieces.length - 1], back = pieces[Math.max(0, pieces.length - 2)];
		// It lies on the line from the middle of the finger to its end, on the side that is half the palm's and half the thumb's.
		const along = unit(minus(last.b, back.a)), off = unit(add(side, along, -dot(side, along))), [cos, sin] = [Math.cos((leans * Math.PI) / 180), Math.sin((leans * Math.PI) / 180)];
		const ahead = unit(add(along.map((value) => value * cos) as Vec3, off, -sin)), over = unit(add(off.map((value) => value * cos) as Vec3, along, sin)), across = cross(over, ahead), deep = Math.min(1.75 * own.thick, long * 0.4);
		const pad = add(last.a, minus(last.b, last.a), 0.6), face = Math.max(...[back, last].flatMap(({ a, b }) => LOOKS.map((share) => dot(add(a, minus(b, a), share), over)))) + own.thick * (thick < own.thick / 2 ? 1.05 : GIVES), at = add(pad, over, face - dot(pad, over) + thick / 2);
		const inIt = ({ a, b, thick: by }: Piece): Piece => { const [p, q] = [a, b].map((point) => { const off = minus(point, at); return [dot(off, ahead), dot(off, across), dot(off, over)] as Vec3; }); return { a: p, b: q, thick: by }; }, slab: Solid = { from: [-deep, -high / 2, -thick / 2], to: [long - deep, high / 2, thick / 2] };
		const fingers: Closed["fingers"] = { [first]: bends };
		for (const name of FINGERS.filter((each) => each !== first && digits.fingers[each])) {
			const digit = digits.fingers[name]!, folds = Array.from({ length: 13 }, (_, i) => 42 + i * 4 + (name === "Pinky" ? 6 : 0)).map((fold) => { const each = [fold, Math.min(MOST[1], fold * 1.7), 50].slice(0, digit.joints.length - 1); return { each, far: Math.min(...bent(digit, each).map((piece) => pieceTo(inIt(piece), [slab]))) }; });
			fingers[name] = (folds.find(({ far }) => far > digit.thick * GIVES) ?? folds.reduce((a, b) => (b.far > a.far ? b : a))).each.map((value) => Math.round(value * 10) / 10);
		}
		const thumb = thumbTo(digits.thumb, Object.entries(fingers).flatMap(([name, each]) => bent(digits.fingers[name as FingerName]!, each!)), digits.palm, { on: [], solids: [], press: { place: add(at, over, thick / 2 + digits.thumb.thick * GIVES), side: over } });
		if (thumb.off < least) { least = thumb.off; best = { closed: { fingers, thumb: thumb.turns }, at, ahead, over, deep }; }
	}
	return best;
});
