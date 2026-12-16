// A camera that moves over a Blender scene's frames, as the fewest keyframes that show the same.

/**
 * One keyframe, `time` in seconds from the scene's first frame. It goes straight to the next one; or along a
 * curve, with how much the value changes a second as it leaves this one and as it gets to the next; or it stays
 * until the next one, and is there at once (`cut`).
 */
export type CameraKey = { time: number; value: number; curve?: { leaves: number; arrives: number }; cut?: true };
/** Keyframes by camera setting (cameraOrbit …), only for the settings that change. */
export type CameraMove = Record<string, CameraKey[]>;

export const CAMERA_SETTINGS = ["cameraOrbit", "cameraElevation", "cameraRoll", "cameraTargetX", "cameraTargetY", "cameraTargetZ", "cameraDistance", "cameraFov"] as const;
const ROUND = new Set<string>(["cameraOrbit", "cameraRoll"]);
/** How far off the picture may be: in all about a pixel of a full HD frame, as degrees, as a share of the distance, and of the distance itself. */
const DEGREES = 0.008;
const ASIDE = 0.00015;
const NEARER = 0.0004;

/** Angles that go on past half a turn in place of starting over on the other side. */
function unwound(values: readonly number[]): number[] {
	let turns = 0;
	return values.map((value, i) => {
		if (i > 0) turns -= Math.round((value - values[i - 1]) / 360);
		return value + turns * 360;
	});
}

/** The way from the first of some values to the last that is within `off` of all between: straight if that does, or else a curve (its slopes at both ends, for the whole way); null when neither is. */
function wayOf(values: readonly number[], off: number): { curve?: { leaves: number; arrives: number } } | null {
	const last = values.length - 1;
	const [first, end] = [values[0], values[last]];
	const fits = (leaves: number, arrives: number) => values.every((value, i) => {
		const t = i / last, s = 1 - t;
		return Math.abs(first * s * s * (1 + 2 * t) + leaves * t * s * s + end * t * t * (1 + 2 * s) - arrives * t * t * s - value) <= off;
	});
	if (fits(end - first, end - first)) return {};
	// One value between: the parabola through all three.
	if (last === 2) return { curve: { leaves: 4 * values[1] - 3 * first - end, arrives: first + 3 * end - 4 * values[1] } };
	// Least squares for the two slopes.
	let [aa, ab, bb, ar, br] = [0, 0, 0, 0, 0];
	for (let i = 1; i < last; i++) {
		const t = i / last, s = 1 - t;
		const [a, b] = [t * s * s, -t * t * s];
		const rest = values[i] - first * s * s * (1 + 2 * t) - end * t * t * (1 + 2 * s);
		aa += a * a; ab += a * b; bb += b * b; ar += a * rest; br += b * rest;
	}
	const size = aa * bb - ab * ab;
	const curve = { leaves: (ar * bb - br * ab) / size, arrives: (br * aa - ar * ab) / size };
	return fits(curve.leaves, curve.arrives) ? { curve } : null;
}

/** Keyframes that keep within `off` of values `step` seconds apart, the first one `from` steps in: each as far from the last one as that goes. */
function keysOf(values: readonly number[], from: number, step: number, off: number): CameraKey[] {
	const keys: CameraKey[] = [];
	const last = values.length - 1;
	for (let start = 0; start < last;) {
		// To the next value it is always straight. Twice as far each time, then halfway between what fits and what does not.
		let [end, way] = [start + 1, wayOf(values.slice(start, start + 2), off) ?? {}];
		let beyond = last + 1;
		for (let reach = 2; end < last && end + 1 < beyond;) {
			const next = beyond > last ? Math.min(last, start + reach) : Math.floor((end + beyond) / 2);
			const found = wayOf(values.slice(start, next + 1), off);
			if (found) [end, way] = [next, found];
			else beyond = next;
			reach *= 2;
		}
		const seconds = (end - start) * step;
		keys.push({ time: (from + start) * step, value: values[start], ...(way.curve && { curve: { leaves: way.curve.leaves / seconds, arrives: way.curve.arrives / seconds } }) });
		start = end;
	}
	return [...keys, { time: (from + last) * step, value: values[last] }];
}

/**
 * The camera's settings at each of the scene's frames (`values`, all as long), `step` seconds apart, as keyframes.
 * `cuts`: the frames another camera takes over at. Null when the data is not that, or nothing moves.
 */
export function cameraMove(data: unknown): CameraMove | null {
	const { step, values, cuts } = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
	if (typeof step !== "number" || !(step > 0) || !values || typeof values !== "object" || !Array.isArray(cuts)) return null;
	const given = CAMERA_SETTINGS.map((key) => (values as Record<string, unknown>)[key]);
	const isRow = (row: unknown): row is number[] => Array.isArray(row) && row.length > 1 && row.every(Number.isFinite);
	if (!given.every(isRow) || new Set(given.map(({ length }) => length)).size > 1) return null;
	const rows = new Map(CAMERA_SETTINGS.map((key, i) => [key as string, ROUND.has(key) ? unwound(given[i]) : given[i]]));
	const frames = given[0].length;
	const starts = new Set(cuts.filter((frame): frame is number => Number.isInteger(frame) && frame > 0 && frame < frames));
	// Over the top of what it looks at a camera faces the other way at once: the way there in between is not its own.
	for (const key of ROUND) for (let i = 1; i < frames; i++) if (Math.abs(rows.get(key)![i] - rows.get(key)![i - 1]) > 90) starts.add(i);
	const parts = [0, ...[...starts].sort((one, other) => one - other), frames].flatMap((from, i, all) => (i < all.length - 1 ? [[from, all[i + 1]]] : []));
	const nearest = rows.get("cameraDistance")!.reduce((one, other) => Math.min(one, other));
	const move: CameraMove = {};
	for (const [key, row] of rows) {
		const off = key.startsWith("cameraTarget") ? nearest * ASIDE : key === "cameraDistance" ? nearest * NEARER : DEGREES;
		if (row.every((value) => Math.abs(value - row[0]) <= off)) continue;
		move[key] = parts.flatMap(([from, to]) => {
			const keys = keysOf(row.slice(from, to), from, step, off);
			if (to < frames) keys[keys.length - 1] = { ...keys[keys.length - 1], cut: true };
			return keys;
		});
	}
	return Object.keys(move).length > 0 ? move : null;
}
