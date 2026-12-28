// What the drawing of wet floors (mirror.ts) works out without the graphics card.

/** Where the mirror picture is looked at about a point, in parts of how far it is spread. */
export type Tap = readonly [x: number, y: number];

/** `count` places spread evenly over a disc, the same ones every time: a frame looks the same whenever it is drawn. */
export function wetTaps(count: number): Tap[] {
	return Array.from({ length: count }, (_, index) => {
		const [far, angle] = [Math.sqrt((index + 0.5) / count), index * 2.399963229728653];
		return [Math.round(far * Math.cos(angle) * 1e4) / 1e4, Math.round(far * Math.sin(angle) * 1e4) / 1e4] as const;
	});
}

/**
 * Which mirror picture each wet surface of a scene gets, by how high it lies: surfaces at one height (within `step`)
 * share one, and a scene has at most `most`, for the first surfaces given. `of[i]` is the place of surface i's mirror
 * in `heights`, or -1 for a surface that gets none.
 */
export function mirrorsFor(surfaces: readonly number[], most: number, step: number): { heights: number[]; of: number[] } {
	const heights: number[] = [];
	const of = surfaces.map((height) => {
		const same = heights.findIndex((other) => Math.abs(other - height) <= step);
		if (same >= 0 || heights.length >= most) return same;
		heights.push(height);
		return heights.length - 1;
	});
	return { heights, of };
}
