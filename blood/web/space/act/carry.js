// Things made elsewhere, in an acting scene: a clip of their own that goes with the hand that holds them, on every frame,
// and from hand to hand without a jump. Ordinary keyframes, so anybody can change them.

import { RATE, thin } from "./body.js";
import { add, after, anglesOf, back, between, inThere, LEVEL, minus, nearestAngles, turned, turnOf } from "./rig.js";
import { freely, isProp, LIES, liesIn } from "./together.js";

/** Seconds in which a thing leaves the way of the hand for the way into a slot. */
const AIMS = 0.3;
/** And the way out of it for the way of the hand, which has it already. */
const LEAVES = 0.26;

/** Frames from one hand to the other. */
const PASSES = 5;

/** A clip for every time a thing is out, however often it changes hands meanwhile. All bodies have settled. */
export function carried(people, length, pixels, own, where) {
	const spans = people
		.flatMap((holder) =>
			holder.held.flatMap(({ from, what }, i) => (what && !isProp(what) ? [{ what, holder, from, to: holder.held[i + 1]?.from ?? length }] : [])),
		)
		.filter(({ from, to }) => to - from > 0.5 / RATE)
		.sort((a, b) => a.from - b.from);
	const runs = [];
	for (const span of spans) {
		const last = runs.find((run) => run[0].what === span.what && Math.abs(run.at(-1).to - span.from) < 0.5 / RATE);
		if (last) last.push(span);
		else runs.push([span]);
	}
	return runs.map((run) => {
		const { what } = run[0],
			thing = own(what),
			{ offset, scale, turn: stands } = thing,
			pull = run[0].holder.pulls.find(
				(each) => each.what === what && Math.abs(run[0].from - each.to) < 3 && run[0].from >= each.from && run[0].from <= each.to,
			),
			first = Math.round((pull?.from ?? run[0].from) * RATE),
			{ holder: lets, to: until } = run.at(-1),
			put = lets.puts.find((each) => each.what === what && Math.abs(each.to - until) < 1 / RATE),
			last = Math.max(first + 1, Math.round((put ? Math.min(put.ends, length) : until) * RATE)),
			places = [],
			angles = [];
		let before,
			lies,
			passed = 0;
		for (let frame = first; frame <= last; frame++) {
			const at = run.findLastIndex(({ from }) => Math.round(from * RATE) <= frame),
				{ holder, from } = run[Math.max(0, at)],
				lying = liesIn(holder, what, frame),
				hand = holder.body.placed("HandR", frame);
			const free = freely(holder, what, frame);
			let place = free ? add(free.place, turned(free.turn, free.pivot), -1) : add(hand.place, turned(hand.turn, add(lying.place, turned(lying.turn, offset)))),
				turn = after(free ? free.turn : after(hand.turn, after(lying.turn, LIES)), stands);
			if (at > 0 && Math.round(from * RATE) === frame) passed = frame;
			const share = passed ? (frame - passed + 1) / (PASSES + 1) : 1;
			if (before && share < 1) {
				place = add(before.place, add(place, before.place, -1), share);
				turn = between(before.turn, turn, share);
			}
			if (put && at === run.length - 1) ({ place, turn } = into(put, { place, turn }, stands, frame));
			// What is pulled out goes its own way; then it settles in the hand, along with it wherever that goes.
			if (pull && frame / RATE < pull.to + LEAVES) {
				if (frame / RATE < pull.to) {
					const goes = pull.way(frame),
						its = after(goes.turn, stands);
					lies = { place: turned(back(turn), minus(goes.place, place)), turn: after(back(turn), its) };
					place = goes.place;
					turn = its;
				} else if (lies) {
					const gone = Math.min(1, (frame / RATE - pull.to) / LEAVES);
					place = add(place, turned(turn, lies.place), 1 - gone);
					turn = after(turn, between(lies.turn, LEVEL, gone));
				}
			}
			before = { place, turn };
			const clip = asClip(thing, where ? { place: inThere(where, place), turn: after(turnOf(0, where.turned, 0), turn) } : before, where?.scale);
			places.push(clip.place);
			angles.push(nearestAngles(anglesOf(clip.turn), angles.at(-1) ?? [0, 0, 0]));
		}
		const keyframes = [],
			start = first / RATE;
		const write = (path, values, off) => {
			for (const i of thin(values, off)) keyframes.push({ path, time: Math.round((i / RATE) * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000 });
		};
		const moved = places.map(([x, y, z]) => [x * pixels, -y * pixels, z * pixels]);
		["X", "Y", "Z"].forEach((axis, i) => {
			write(
				`transform.position${axis}`,
				moved.map((each) => each[i]),
				0.8,
			);
			write(
				`rotation${axis}`,
				angles.map((each) => each[i]),
				0.6,
			);
		});
		return {
			what,
			scale: scale * (where?.scale ?? 1),
			start,
			duration: Math.min(length - start, (last - first) / RATE),
			keyframes,
		};
	});
}

/** Where the clip goes, for the file's own zero to be at a place and turned so: the editor turns and grows it about its top node. `grown`: how large a unit is. */
function asClip({ top, scale }, { place, turn }, grown = 1) {
	return { place: add(add(place, turned(turn, top.place), scale), top.place, -1 / grown), turn: after(back(top.turn), after(turn, top.turn)) };
}

/** A thing on its way into something goes straight there, whatever is left of the turn of the hand. */
function into(put, held, stands, frame) {
	const part = Math.min(1, Math.max(0, (frame / RATE - put.from) / AIMS)),
		share = part * part * (3 - 2 * part),
		goes = put.way(frame);
	return { place: add(held.place, add(goes.place, held.place, -1), share), turn: between(held.turn, after(goes.turn, stands), share) };
}
