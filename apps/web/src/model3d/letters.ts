// The shape of a letter in 3D: its outline with a thickness, and an edge that is cut off straight or round.
import * as THREE from "three";
import type { Outline } from "@/text3d/trace";

export type LetterShape = {
	/** How thick it is, and how much of its edge is cut off (in the outline's pixels); `round`: rounded in place of straight. */
	depth: number; edge: number; round: boolean;
};

type Point = { x: number; y: number };
const minus = (one: Point, other: Point): Point => ({ x: one.x - other.x, y: one.y - other.y });
const dot = (one: Point, other: Point): number => one.x * other.x + one.y * other.y;
const cross = (one: Point, other: Point): number => one.x * other.y - one.y * other.x;

/** Two sides of an outline that turn more than this are an edge to the light, not a curve. */
const CREASE = Math.cos((30 * Math.PI) / 180);
/** A cut-off edge takes at most this much of a stroke from each side. */
const STROKE = 0.42;
const ROUND_STEPS = 4;
/** In a corner that the letter goes around, the edge is at most this much wider than at a side. */
const POINTED = 1.5;
/** The face that is left between the cut-off edges is sound when its triangles cover it once, but for this share. */
const COVERED = 0.002;

type Side = { from: Point; to: Point; way: Point; /** Out of the letter. */ out: Point; length: number };

/** The sides of an outline (y down, the letter on the right of the way). */
function sidesOf(outline: readonly Point[]): Side[] {
	return outline.flatMap((from, i) => {
		const to = outline[(i + 1) % outline.length];
		const length = Math.hypot(to.x - from.x, to.y - from.y);
		if (length < 1e-4) return [];
		const way = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
		return [{ from, to, way, out: { x: way.y, y: -way.x }, length }];
	});
}

/** How thick the letter is behind the middle of each side; a side close by along the outline is the other side of a corner, not of the stroke. */
function thicknessOf(shapes: readonly Side[][]): number[][] {
	return shapes.map((sides, shape) => {
		const far = sides.reduce<number[]>((sums, { length }) => [...sums, sums[sums.length - 1] + length], [0]);
		const around = far[sides.length];
		return sides.map(({ from, to, out }, i) => {
			const start = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
			let nearest = Infinity;
			for (const [other, against] of shapes.entries()) for (const [j, side] of against.entries()) {
				if (other === shape && j === i) continue;
				// Where the line into the letter meets that side.
				const facing = -cross(out, side.way);
				if (Math.abs(facing) < 1e-9 || dot(out, side.out) > 0) continue;
				const away = minus(side.from, start);
				const depth = cross(away, side.way) / facing;
				if (depth <= 1e-6 || depth >= nearest) continue;
				const along = cross(away, { x: -out.x, y: -out.y }) / facing;
				if (along < -1e-6 || along > side.length + 1e-6) continue;
				if (other === shape) {
					const apart = Math.abs(far[j] + along - far[i] - sides[i].length / 2);
					if (Math.min(apart, around - apart) < depth * 2.5) continue;
				}
				nearest = depth;
			}
			return nearest;
		});
	});
}

/** The outline this much further in: for each of its points where that goes. Sides that get shorter than nothing on the way go, and their neighbours meet. */
function movedIn(sides: readonly Side[], amounts: readonly number[]): Point[] {
	const n = sides.length;
	const [before, after] = [sides.map((_, i) => (i - 1 + n) % n), sides.map((_, i) => (i + 1) % n)];
	const gone = sides.map(() => false);
	/** Where two sides meet once they are moved in. */
	const meet = (one: number, other: number): Point => {
		const [a, b] = [sides[one], sides[other]];
		const slant = cross(a.way, b.way);
		const corner = after[one] === other && (one + 1) % n === other ? b.from : undefined;
		// Nearly one line, or back along itself: as far in as both are on average.
		if (Math.abs(slant) < 0.12) {
			const out = { x: a.out.x + b.out.x, y: a.out.y + b.out.y };
			const size = dot(out, out);
			const at = corner ?? { x: (a.to.x + b.from.x) / 2, y: (a.to.y + b.from.y) / 2 };
			const by = size < 0.5 ? 0 : (amounts[one] + amounts[other]) / size;
			return { x: at.x - out.x * by, y: at.y - out.y * by };
		}
		const [p, q] = [{ x: a.from.x - a.out.x * amounts[one], y: a.from.y - a.out.y * amounts[one] }, { x: b.from.x - b.out.x * amounts[other], y: b.from.y - b.out.y * amounts[other] }];
		const along = cross(minus(q, p), b.way) / slant;
		const met = { x: p.x + a.way.x * along, y: p.y + a.way.y * along };
		if (slant > 0 || !corner) return met;
		// In a corner that the letter goes around, a sharp one would get a long point.
		const into = minus(met, corner), size = Math.hypot(into.x, into.y), most = Math.max(amounts[one], amounts[other]) * POINTED;
		return size <= most ? met : { x: corner.x + (into.x / size) * most, y: corner.y + (into.y / size) * most };
	};
	/** How long a side is then. */
	const left = (i: number) => dot(minus(meet(i, after[i]), meet(before[i], i)), sides[i].way);
	const lengths = sides.map((_, i) => left(i));
	for (let count = n; count > 3; count--) {
		let shortest = -1;
		for (let i = 0; i < n; i++) if (!gone[i] && lengths[i] < -1e-6 && (shortest < 0 || lengths[i] < lengths[shortest])) shortest = i;
		if (shortest < 0) break;
		gone[shortest] = true;
		const [one, other] = [before[shortest], after[shortest]];
		after[one] = other;
		before[other] = one;
		lengths[one] = left(one);
		lengths[other] = left(other);
	}
	return sides.map((_, i) => {
		// The point at the start of a side: between the nearest sides around it that are left.
		let [one, other] = [(i - 1 + n) % n, i];
		for (let step = 0; step < n && gone[one]; step++) one = (one - 1 + n) % n;
		for (let step = 0; step < n && gone[other]; step++) other = (other + 1) % n;
		return meet(one, other);
	});
}

/** Which outlines are the holes of which other one. */
function grouped(outlines: readonly Outline[]): { outer: number; holes: number[] }[] {
	const area = (outline: Outline) => Math.abs(outline.reduce((sum, point, i) => sum + cross(point, outline[(i + 1) % outline.length]), 0) / 2);
	const inside = (point: Point, outline: Outline) => outline.reduce((is, from, i) => {
		const to = outline[(i + 1) % outline.length];
		return from.y > point.y !== to.y > point.y && point.x < from.x + ((point.y - from.y) / (to.y - from.y)) * (to.x - from.x) ? !is : is;
	}, false);
	const around = outlines.map((outline, i) => outlines.flatMap((other, j) => (i !== j && area(other) > area(outline) && inside(outline[0], other) ? [j] : [])));
	return outlines.flatMap((_, i) => (around[i].length % 2 ? [] : [{
		outer: i,
		// The holes right inside it: around them is one outline more.
		holes: outlines.flatMap((_, j) => (around[j].length === around[i].length + 1 && around[j].includes(i) ? [j] : [])),
	}]));
}

type Cap = { points: Point[]; /** Counterclockwise with y up. */ faces: [number, number, number][] };

/** The face between the outlines, as triangles; null when they cross. */
function capsOf(outlines: readonly Point[][], groups: ReturnType<typeof grouped>): Cap[] | null {
	const caps: Cap[] = [];
	for (const { outer, holes } of groups) {
		// Points that met are one.
		const rings = [outer, ...holes].map((i) => outlines[i].filter(({ x, y }, j, ring) => { const next = ring[(j + 1) % ring.length]; return Math.hypot(next.x - x, next.y - y) > 1e-4; }))
			.filter((ring, i) => i === 0 || ring.length > 2);
		if (rings[0].length < 3) continue;
		const [shape, ...inside] = rings.map((ring) => ring.map(({ x, y }) => new THREE.Vector2(x, y)));
		const points = rings.flat();
		const turnOf = ([a, b, c]: readonly number[]) => cross(minus(points[b], points[a]), minus(points[c], points[a])) / 2;
		const faces = THREE.ShapeUtils.triangulateShape(shape, inside).flatMap((face): Cap["faces"] => {
			const turn = turnOf(face);
			const [a, b, c] = face;
			return Math.abs(turn) < 1e-9 ? [] : [turn < 0 ? [a, b, c] : [a, c, b]];
		});
		const covered = faces.reduce((sum, face) => sum + Math.abs(turnOf(face)), 0);
		const size = rings.reduce((sum, ring) => sum + ring.reduce((part, point, i) => part + cross(point, ring[(i + 1) % ring.length]), 0) / 2, 0);
		if (Math.abs(covered - size) > COVERED * covered) return null;
		caps.push({ points, faces });
	}
	return caps;
}

/** Where the front's rim is when this much is cut off the edge: less where a stroke is thin. */
function rimsOf(shapes: readonly Side[][], thick: readonly number[][], cut: number): Point[][] {
	return shapes.map((sides, shape) => {
		const n = sides.length;
		if (cut === 0) return sides.map(({ from }) => from);
		const own = sides.map((_, i) => Math.min(cut, thick[shape][i] * STROKE));
		// Evened out along the outline, so the edge does not jump where a stroke gets thin.
		const reach = cut * 1.5;
		const even = own.map((_, i) => {
			let [sum, weight] = [0, 0];
			for (const way of [1, -1]) {
				for (let j = i, away = 0, step = 0; step < n && away <= reach; step++) {
					const share = (1 - away / (reach * 1.01)) * sides[j].length;
					sum += own[j] * share;
					weight += share;
					away += (sides[j].length + sides[(j + way + n) % n].length) / 2;
					j = (j + way + n) % n;
				}
			}
			return Math.min(own[i], sum / weight);
		});
		return movedIn(sides, even);
	});
}

/** For each point the middle of all ways that the faces around it look, for an outline without gaps at the edges (model3d/outline). */
function smoothed(positions: readonly number[], normals: readonly number[]): number[] {
	const ways = new Map<string, { seen: Set<string>; sum: [number, number, number] }>();
	const at = (i: number) => `${Math.round(positions[i] * 100)},${Math.round(positions[i + 1] * 100)},${Math.round(positions[i + 2] * 100)}`;
	for (let i = 0; i < positions.length; i += 3) {
		const own = ways.get(at(i)) ?? { seen: new Set<string>(), sum: [0, 0, 0] as [number, number, number] };
		ways.set(at(i), own);
		const way = `${Math.round(normals[i] * 50)},${Math.round(normals[i + 1] * 50)},${Math.round(normals[i + 2] * 50)}`;
		if (own.seen.has(way)) continue;
		own.seen.add(way);
		for (const axis of [0, 1, 2]) own.sum[axis] += normals[i + axis];
	}
	const out: number[] = [];
	for (let i = 0; i < positions.length; i += 3) {
		const { sum } = ways.get(at(i))!;
		const size = Math.hypot(...sum);
		// Ways that cancel each other out leave its own.
		out.push(...(size > 1e-6 ? sum.map((value) => value / size) : normals.slice(i, i + 3)));
	}
	return out;
}

/**
 * A letter from its outlines, y up, its middle in depth at 0. Its first group is the front, the back and the cut-off
 * edges, the second one its sides.
 */
export function letterGeometry(outlines: readonly Outline[], { depth, edge, round }: LetterShape): THREE.BufferGeometry {
	const shapes = outlines.map(sidesOf);
	const groups = grouped(outlines);
	let cut = Math.max(0, Math.min(edge, depth / 2));
	const thick = cut > 0 ? thicknessOf(shapes) : [];
	let rims = rimsOf(shapes, thick, cut);
	let caps = capsOf(rims, groups);
	// Where parts of the rim cross, with less of an edge, and at last with none.
	for (let tries = 0; !caps && cut > 0; tries++) {
		cut = tries < 4 ? cut * 0.6 : 0;
		rims = rimsOf(shapes, thick, cut);
		caps = capsOf(rims, groups);
	}
	caps ??= [];
	const positions: number[] = [];
	const normals: number[] = [];
	const front: number[] = [];
	const flank: number[] = [];
	const add = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
		positions.push(x, -y, z);
		normals.push(nx, -ny, nz);
		return positions.length / 3 - 1;
	};
	const half = depth / 2;
	// From the front's rim to the sides: how far in, how far back, and which way it faces.
	const steps = cut === 0 ? [] : round ? ROUND_STEPS : 1;
	const profile = Array.from({ length: cut === 0 ? 0 : (steps as number) + 1 }, (_, i) => {
		const angle = (i / (steps as number)) * (Math.PI / 2);
		const facing = round ? angle : Math.PI / 4;
		return { inward: round ? 1 - Math.sin(angle) : 1 - i, back: round ? 1 - Math.cos(angle) : i, out: Math.sin(facing), up: Math.cos(facing) };
	});
	for (const [shape, sides] of shapes.entries()) {
		const n = sides.length;
		const rim = rims[shape];
		/** One line of points from front to back at a point of the outline, for the light on one side of it. */
		const column = (i: number, out: Point) => {
			const { from } = sides[i];
			const into = minus(rim[i], from);
			const edgeAt = (sign: 1 | -1) => profile.map(({ inward, back, out: aside, up }) =>
				add(from.x + into.x * inward, from.y + into.y * inward, sign * (half - cut * back), out.x * aside, out.y * aside, up * sign));
			return { front: edgeAt(1), side: [add(from.x, from.y, half - cut, out.x, out.y, 0), add(from.x, from.y, cut - half, out.x, out.y, 0)], back: edgeAt(-1) };
		};
		const columns = sides.map(({ out }, i) => {
			const other = sides[(i - 1 + n) % n].out;
			if (dot(out, other) < CREASE) return { ends: column(i, other), starts: column(i, out) };
			const both = { x: out.x + other.x, y: out.y + other.y };
			const size = Math.hypot(both.x, both.y);
			const one = column(i, { x: both.x / size, y: both.y / size });
			return { ends: one, starts: one };
		});
		const strip = (into: number[], one: number[], other: number[]) => {
			for (let i = 0; i + 1 < one.length; i++) into.push(one[i], other[i], one[i + 1], other[i], other[i + 1], one[i + 1]);
		};
		for (let i = 0; i < n; i++) {
			const [one, other] = [columns[i].starts, columns[(i + 1) % n].ends];
			strip(flank, one.side, other.side);
			strip(front, one.front, other.front);
			strip(front, other.back, one.back);
		}
	}
	for (const { points, faces } of caps) {
		for (const sign of [1, -1] as const) {
			const ids = points.map(({ x, y }) => add(x, y, sign * half, 0, 0, sign));
			for (const [a, b, c] of faces) front.push(...(sign > 0 ? [ids[a], ids[b], ids[c]] : [ids[a], ids[c], ids[b]]));
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
	geometry.setAttribute("smoothNormal", new THREE.Float32BufferAttribute(smoothed(positions, normals), 3));
	geometry.setIndex([...front, ...flank]);
	geometry.addGroup(0, front.length, 0);
	geometry.addGroup(front.length, flank.length, 1);
	return geometry;
}
