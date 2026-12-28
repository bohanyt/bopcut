// How a hand holds something thin between its thumb and its fingers, worked out from where its finger bones are: the
// fingers bend until their ends lie across the palm's side, and the thumb turns to meet them. Seen from the wrist of a
// right hand that hangs: fingers down, palm to +x, thumb to +z.
import { add, anglesOf, minus, size, turned, turnOf, turnTo } from "./rig.js";

/** How far the ends of the fingers are turned, a little past straight across, and how far they bend at the palm where the thumb reaches them either way. */
const ACROSS = 102,
	EASY = 66;
/** The joints of a finger, from the wrist, and as much again as its last piece for its end. */
const withEnd = (joints) => {
	const last = joints[joints.length - 1],
		before = joints[joints.length - 2];
	return [...joints, add(last, minus(last, before), 0.9)];
};

const around = new WeakMap();
/** The same hand around something this thick (units). It is asked for on every frame of every reach, so it is worked out once. */
export function pinchAround(pinch, apart) {
	if (!pinch.of || apart <= 0.002) return pinch;
	const mine = around.get(pinch) ?? new Map(),
		made = mine.get(apart) ?? pinchOf(pinch.of.finger, pinch.of.thumb, pinch.of.thick, apart, pinch.of) ?? pinch;
	around.set(pinch, mine.set(apart, made));
	return made;
}

/** `finger`: the one that meets the thumb. `thick`: half of how thick a finger is; `between`: how thick what lies between them is; `skin`: points of the thumb, whose bones often end long before it does and lie deeper in it than those of a finger. */
export function pinchOf(finger, thumb, thick, between = 0, { skin = [], palm } = {}) {
	if (finger.length < 2 || thumb.length < 2) return undefined;
	const base = thumb[0],
		reach = (point) => size(minus(point, base)),
		far = Math.max(0, ...skin.map(reach)),
		pad = skin.filter((point) => reach(point) > 0.75 * far),
		[front, end] = [skin.filter((point) => reach(point) > 0.4 * far), pad].map((points) => points.map((point) => minus(point, base)));
	// Its end is in the middle of the last of its skin.
	const row = withEnd(finger),
		way = minus(pad.length ? pad.reduce((sum, point) => add(sum, point), [0, 0, 0]).map((value) => value / pad.length) : withEnd(thumb).at(-1), base),
		long = size(way),
		more = finger.length > 2 ? 1.08 + 0.7 : 1.08;
	const turns = (goal) => anglesOf(turnTo(way, goal)).map((angle) => Math.round(angle * 10) / 10);
	let best,
		off = Number.POSITIVE_INFINITY;
	for (let bend = skin.length ? 20 : 30; bend <= 80; bend += 2) {
		const ends = (ACROSS - bend) / (bend * more);
		let turn = 0,
			at = row[0];
		const bends = [bend, bend * 1.08 * ends, bend * 0.7 * ends];
		row.slice(1).forEach((joint, i, rest) => {
			turn += bends[i] ?? 0;
			at = add(at, turned(turnOf(0, 0, turn), minus(joint, row[i])), i === rest.length - 1 ? 0.75 : 1);
		});
		// The side of its end that looks back at the thumb.
		const spot = add(at, turned(turnOf(0, 0, turn), [1, 0, 0]), thick),
			top = spot[1] + between;
		let goal = minus([spot[0], top + thick, spot[2]], base);
		// The thumb lies on it with its skin, wherever that comes lowest beyond the palm.
		const lowest = (points) => {
			const lies = turnTo(way, goal);
			return Math.min(
				...points
					.map((point) => turned(lies, point))
					.filter(([x]) => base[0] + x > (palm ?? 0))
					.map(([, y]) => base[1] + y),
			);
		};
		for (let i = 0; front.length && i < 6; i++) {
			const low = lowest(front);
			if (Number.isFinite(low)) goal = add(goal, [0, top - low, 0]);
		}
		// Its end on the thing matters most, then that it is there where the fingers are.
		const apart =
			((end.length ? 0.3 : 1) * Math.abs(size(goal) - long)) / long +
			Math.abs(bend - EASY) / 300 +
			(end.length ? 3 * Math.min(1, Math.max(0, lowest(end) - top) / long) : 0);
		if (apart >= off) continue;
		off = apart;
		best = {
			of: { finger, thumb, thick, ...(skin.length && { skin }), ...(palm !== undefined && { palm }) },
			at: [spot[0], spot[1] + between / 2, (spot[2] + base[2]) / 2],
			bend,
			ends,
			thumb: turns(goal),
			clear: turns(add(goal, [0, 0.45 * long, 0])),
		};
	}
	return best;
}
