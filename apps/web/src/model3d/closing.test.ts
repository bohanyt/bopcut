import { expect, test } from "bun:test";
import { add, after, LEVEL, minus, size, turned, turnOf, type Turn, type Vec3 } from "@/agent/acting/rig";
import { checkScene, readModel, readSurface } from "@/agent/acting/check";
import type { Clip } from "@/agent/acting/kept";
import { freely } from "@/agent/acting/together";
import { TICKS_PER_SECOND } from "@/wasm";
import { inHand, propSpace, solidsIn } from "./blocky-props";
import { bent, type Closed, closedOn, closedOver, type Digit, digitOf, type Digits, type FingerName, handleIn, piecesIn, toLine } from "./closing";
import { emptyGeometry, GlbWriter } from "./glb-writer";

/** A short, thick hand with three fingers of three pieces. */
const finger = (z: number, long = 1): Digit => ({ joints: [[0, -0.126, z], [0, -0.126 - 0.06 * long, z], [0, -0.126 - 0.1 * long, z], [0, -0.126 - 0.13 * long, z]], thick: 0.03 });
const digits: Digits = { fingers: { Index: finger(0.064), Middle: finger(0, 1.1), Pinky: finger(-0.064, 0.85) }, thumb: { joints: [[0.011, -0.025, 0.039], [0.023, -0.074, 0.092], [0.03, -0.116, 0.126], [0.026, -0.14, 0.147]], thick: 0.032 }, palm: [[0.03, -0.09, 0.03], [0.03, -0.09, -0.03], [0.03, -0.06, 0], [0.03, -0.11, 0]] };
const hand = { hand: 0.3, fingers: true, digits }, names = Object.keys(digits.fingers) as FingerName[];
/** The lines of the thumb, turned so. */
const thumbOf = (turns: readonly Vec3[]): [Vec3, Vec3][] => { const { joints } = digits.thumb!; let turn: Turn = LEVEL, at = joints[0]; return joints.slice(1).map((joint, i) => { turn = after(turn, turnOf(...turns[i])); const from = at; at = add(at, turned(turn, minus(joint, joints[i]))); return [from, at]; }); };
const between = ([a, b]: [Vec3, Vec3], line: { a: Vec3; b: Vec3 }) => Math.min(...[0, 0.25, 0.5, 0.75, 1].map((share) => toLine(add(a, minus(b, a), share), line.a, line.b)));

test("fingers bend until they are around a stick, neither in it nor beside it, whatever is wider above (L043)", () => {
	for (const name of ["Sword", "Mic"] as const) {
		const [held] = solidsIn(propSpace(name), hand), { fingers } = closedOn(digits, solidsIn(propSpace(name), hand));
		const off = (at: Vec3) => Math.hypot(...at.map((value, axis) => Math.max(0, held.from[axis] - value, value - held.to[axis])));
		for (const each of names) {
			const pieces = bent(digits.fingers[each]!, fingers[each]!), near = pieces.map(({ a, b }) => Math.min(...[0, 0.25, 0.5, 0.75, 1].map((share) => off(add(a, minus(b, a), share)))));
			expect([Math.min(...near) > 0.026, near.filter((far) => far < 0.036).length > 1, fingers[each]!.reduce((a, b) => a + b) > 100]).toEqual([true, true, true]);
		}
	}
	// The guard of a sword does not keep its handle from the palm.
	expect(inHand(propSpace("Sword"), hand).at[0]).toBeLessThan(0.08);
	expect(inHand(propSpace("Sword"), { hand: 0.3, fingers: true }).at[0]).toBeGreaterThan(0.1);
});

test("a thicker thing leaves the fingers further open, and corners count", () => {
	const around = (wide: number, round?: true) => { const each = closedOn(digits, solidsIn({ from: [-wide / 2, -wide / 2, -0.1], to: [wide / 2, wide / 2, 0.1], ...(round && { round }) }, hand)); return each.fingers.Middle!.reduce((a, b) => a + b); };
	expect([around(0.04, true) > around(0.2, true) + 20, around(0.16, true) !== around(0.16)]).toEqual([true, true]);
	expect(solidsIn({ from: [0, 0, 0], to: [0.2, 0.1, 0.3], thick: 0.06 }, hand)[0].to[0] - solidsIn({ from: [0, 0, 0], to: [0.2, 0.1, 0.3], thick: 0.06 }, hand)[0].from[0]).toBeCloseTo(0.06, 5);
});

const FIST: Closed["fingers"] = { Index: [74, 80, 52], Middle: [80, 86, 56], Pinky: [90, 97, 63] };
test("the thumb of a fist lies over the fingers, on their outside (L044)", () => {
	const fist = closedOver(digits, FIST, ["Middle", "Index"]), { thumb } = fist, pieces = names.flatMap((name) => piecesIn(digits, fist, name)), lines = thumbOf(thumb!), [, end] = lines[2];
	const middle = piecesIn(digits, fist, "Middle")[1];
	expect(toLine(end, middle.a, middle.b)).toBeLessThan(0.08);
	expect(end[0]).toBeGreaterThan(Math.max(middle.a[0], middle.b[0]) + 0.01);
	expect(Math.min(...lines.slice(1).flatMap((line) => pieces.map((piece) => between(line, piece))))).toBeGreaterThan(0.045);
	// The same hand and shape are worked out once.
	expect(closedOver(digits, FIST, ["Middle", "Index"]).thumb).toBe(thumb);
	expect(closedOver(digits, FIST, ["Ring"]).thumb).toBeUndefined();
});

test("the fingers of a fist lie against each other, on a hand whose fingers stand apart (L046)", () => {
	const wide = (z: number, slant: number): Digit => { const own = finger(z); return { ...own, joints: own.joints.map(([x, y], i) => [x, y, z + slant * i] as Vec3) }; };
	const spread: Digits = { ...digits, fingers: { Index: wide(0.064, 0.02), Middle: wide(0, 0), Pinky: wide(-0.072, -0.022) } }, bends = { Index: [86, 100, 66], Middle: [88, 104, 68], Pinky: [92, 106, 70] }, fist = closedOver(spread, bends, ["Middle", "Index"]);
	const near = (closed: Closed, name: FingerName) => { const [, own] = piecesIn(spread, closed, name), [, middle] = piecesIn(spread, closed, "Middle"); return Math.max(toLine(own.a, middle.a, middle.b), toLine(own.b, middle.a, middle.b)); };
	for (const name of ["Index", "Pinky"] as const) {
		// Two thicknesses are 0.06; bent alone, they go on standing apart.
		expect([name, near(fist, name) < 0.075, near(fist, name) > 0.04, near({ fingers: bends }, name) > 0.1]).toEqual([name, true, true, true]);
	}
	// One finger alone has nothing to lie against.
	expect(closedOver(spread, { Index: [2, 2, 2], Middle: [2, 2, 2], Pinky: [90, 97, 63] }, ["Pinky"]).turns).toBeUndefined();
});

test("what hangs from a hand hangs in its fingers, not beside them (L045)", () => {
	const { fingers } = closedOn(digits, [handleIn(digits)]), body = { rig: hand, placed: () => ({ place: [0, 1, 0], turn: LEVEL }), headingOn: () => 0, easedAt: () => 0 };
	const { place } = freely({ body, own: () => ({ free: { grip: "hang", pivot: [0, 0.4, 0] } }) } as never, "Bag", 0)!, off = minus(place, [0, 1, 0]);
	for (const name of names) {
		const { joints, thick } = digits.fingers[name]!, z = joints[0][2], near = bent(digits.fingers[name]!, fingers[name]!).map(({ a, b }) => toLine([off[0], off[1], z], a, b));
		// Every finger lies on the handle, and more than one piece of it goes around.
		expect([name, Math.min(...near) > thick + 0.018 - 0.005, near.filter((far) => far < thick + 0.03).length > 1]).toEqual([name, true, true]);
	}
});

test("a finger is as thick as its skin says, and ends in the middle of its round end", () => {
	const ring = (y: number, wide: number): Vec3[] => Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * wide, y, Math.sin((i * Math.PI) / 4) * wide]);
	const own = digitOf([[0, 0, 0], [0, -0.1, 0]], [[...ring(-0.02, 0.03), ...ring(-0.08, 0.03)], [...ring(-0.12, 0.03), ...ring(-0.17, 0.03), [0, -0.2, 0]]])!;
	expect(own.thick).toBeCloseTo(0.03, 3);
	expect(own.joints[2][1]).toBeCloseTo(-0.17, 2);
	expect([digitOf([[0, 0, 0]], [[]]), digitOf([[0, 0, 0], [0, -1, 0]], [[], []])]).toEqual([undefined, undefined]);
});

test("a thumb in its own fingers is told about, and one that lies over them is not", () => {
	const file = new GlbWriter(), nodes: object[] = [], meshes: object[] = [];
	const put = (name: string, translation: Vec3, long: Vec3, thick: number, children: number[] = []) => {
		// Rings around the line of each piece.
		const shape = emptyGeometry(), way = long.map((value) => value / (size(long) || 1)) as Vec3, side: Vec3 = Math.abs(way[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], other: Vec3 = [way[1] * side[2] - way[2] * side[1], way[2] * side[0] - way[0] * side[2], way[0] * side[1] - way[1] * side[0]];
		for (let step = 0; step < 4; step++) for (let i = 0; i < 8; i++) { const angle = (i * Math.PI) / 4; shape.pos.push(...add(add(add([0, 0, 0], long, step / 3), side, Math.cos(angle) * thick), other, Math.sin(angle) * thick)); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); }
		shape.idx.push(0, 1, 2);
		return nodes.push({ name, translation, mesh: meshes.push({ primitives: [file.primitive(shape, 0)] }) - 1, ...(children.length && { children }) }) - 1;
	};
	const chain = (name: string, { joints, thick }: Digit): number => { let below: number[] = []; for (let i = joints.length - 2; i >= 0; i--) below = [put(`${name}R${i ? i + 1 : ""}`, i ? minus(joints[i], joints[i - 1]) : joints[0], minus(joints[i + 1], joints[i]), thick, below)]; return below[0]; };
	const wrist = put("HandR", [0, -0.5, 0], [0, -0.1, 0], 0.03, [...names.map((name) => chain(name, digits.fingers[name]!)), chain("Thumb", digits.thumb!)]);
	const top = [put("Head", [0, 1.5, 0], [0, 0.4, 0], 0.2), put("ArmR", [-0.3, 1.4, 0], [0, -0.4, 0], 0.05, [wrist]), put("LegR", [-0.1, 0.7, 0], [0, -0.7, 0], 0.05)];
	const glb = file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: top }], nodes: nodes as never, meshes: meshes as never, materials: [{}] }), model = readSurface(glb, readModel(glb));
	const look = (thumb: readonly Vec3[]) => {
		const params: Record<string, number> = {}, joint = (name: string, angles: readonly number[]) => ["X", "Y", "Z"].forEach((axis, i) => { params[`part.${name}.rotation${axis}`] = angles[i]; });
		for (const name of names) closedOver(digits, FIST, ["Middle", "Index"]).turns![name]!.forEach((angles, i) => joint(`${name}R${i ? i + 1 : ""}`, angles));
		thumb.forEach((angles, i) => joint(`ThumbR${i ? i + 1 : ""}`, angles));
		const clip = { id: "a", name: "Ann", mediaId: "a", startTime: 0, duration: 2 * TICKS_PER_SECOND, params, animations: {} } as unknown as Clip;
		return checkScene({ clips: [clip], models: new Map([["a", model]]), canvas: { width: 1080, height: 1920 }, length: 2 }).map(({ says }) => says).filter((says) => says.includes("thumb"));
	};
	expect(look(closedOver(digits, FIST, ["Middle", "Index"]).thumb!)).toEqual([]);
	// The thumb of a hand whose fingers are only bones goes into them.
	const inside = closedOver({ ...digits, fingers: Object.fromEntries(names.map((name) => [name, { ...digits.fingers[name]!, thick: 0.002 }])), thumb: { ...digits.thumb!, thick: 0.002 } }, FIST, ["Middle", "Index"]).thumb!;
	expect(look(inside)).toEqual([expect.stringContaining("the thumb of Ann's right hand goes into its own fingers. Turn it off with part.ThumbR")]);
});
