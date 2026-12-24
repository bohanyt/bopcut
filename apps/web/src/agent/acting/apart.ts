// Heads do not go into each other. Where they end up is known only once everybody leans, bows and reaches, so it is
// looked at then: whoever would meet stands a little further off from a moment before to a moment after, in steps of
// their own, and everything is worked out again from there. Hands go on to where they went.
import { smooth } from "./alive";
import { type Body, RATE } from "./body";
import { add, back, minus, size, turned, unit, type Vec3 } from "./rig";

/** Between two heads, in units. */
const GAP = 0.05;
/** 2 is a ball, 1 a box. */
const CORNERS = 1.4;
/** How long before it is needed somebody makes room, and keeps it after, in frames; and how softly. */
const EARLY = 24, SOFTLY = 15, ROUNDS = 3;

/** The middle of a head on a frame, and how far it reaches from there one way, tipped as it is. */
function headOf(body: Body, frame: number): { middle: Vec3; reach: (way: Vec3) => number } {
	const { place, turn } = body.placed("Head", frame), { from, to } = body.skull;
	return {
		middle: add(place, turned(turn, to.map((value, i) => (value + from[i]) / 2) as Vec3)),
		// Between a ball and a box, as hats have corners.
		reach: (way) => turned(back(turn), way).reduce((sum, value, i) => sum + Math.abs((value * (to[i] - from[i])) / 2) ** CORNERS, 0) ** (1 / CORNERS),
	};
}

/** All bodies settled, with room between their heads. `stays`: whoever sits does not move, so the other one does. */
export function keepApart(people: readonly { body: Body; stays: (time: number) => boolean }[]): void {
	for (let round = 0; ; round++) {
		for (const { body } of people) body.settleAll();
		if (people.length < 2 || round === ROUNDS || people.some(({ body }) => !body.rig.joints.Head)) return;
		const frames = people[0].body.frames, by = people.map(() => ({ x: new Array<number>(frames).fill(0), z: new Array<number>(frames).fill(0) }));
		let most = 0;
		for (let i = 0; i < frames; i++) {
			const heads = people.map(({ body }) => headOf(body, i)), stay = people.map(({ stays }) => stays(i / RATE));
			for (let a = 0; a < people.length; a++) for (let b = a + 1; b < people.length; b++) {
				const way = minus(heads[b].middle, heads[a].middle), [x, , z] = way, apart = Math.hypot(x, z) || 1e-6, far = size(way);
				// Whoever is above or below somebody is not in their way.
				if ((stay[a] && stay[b]) || apart < far * 0.5) continue;
				const lacks = ((heads[a].reach(unit(way)) + heads[b].reach(unit(way)) + GAP - far) * far) / apart;
				if (lacks < 0.01) continue;
				most = Math.max(most, lacks);
				for (const [who, sign] of [[a, -1], [b, 1]] as const) if (!stay[who]) {
					const share = (sign * lacks) / (stay[a] || stay[b] ? 1 : 2) / apart;
					by[who].x[i] += x * share;
					by[who].z[i] += z * share;
				}
			}
		}
		if (most < 0.02) return;
		people.forEach(({ body }, who) => body.again({ x: early(by[who].x), z: early(by[who].z) }));
	}
}

/** The largest of what is needed around each frame, softly there and back. */
const early = (values: readonly number[]): number[] => smooth(values.map((_, i) => values.slice(Math.max(0, i - EARLY), i + EARLY + 1).reduce((most, value) => (Math.abs(value) > Math.abs(most) ? value : most), 0)), SOFTLY);
