// The light in a building, worked out once when its model is made: how much of the even light around reaches each corner
// of a face, what the lamps give there with their shadows, and what the key light gives back from what it falls on. Blocks
// stand still, so none of it has to be worked out again for a picture.
import type { Vec3 } from "./shapes";

/** Light in linear red, green and blue: 1 is as much as an even light of strength 1 gives. */
type Color = [number, number, number];
/** What reaches a place: of the even light around, of the lamps, and of the key light by way of other blocks. */
export type Received = { around: Color; lamps: Color; key: Color };
export type BakeLamp = { at: Vec3; /** The block it is in, which throws no shadow of it. */ block: Vec3; color: Color; strength: number };
export type BakeRoom = {
	/** The part of the building that is looked at, in whole blocks. */
	from: Vec3; to: Vec3;
	/** Whether a quarter of a block (counted in quarters) lets no light through. */
	solid: (x: number, y: number, z: number) => boolean;
	/** The color of a block's side, 0 to 1, by the side's number (`SIDE`). */
	color: (x: number, y: number, z: number, side: number) => Color | null;
	lamps: readonly BakeLamp[];
	/** Toward the key light. */
	key: Vec3 | null;
	/** The ground around the building. */
	ground: { y: number; color: Color };
};

/** Sides by number: down, up, north, south, west, east. */
export const SIDE: readonly Vec3[] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const FINE = 4, BOUNCES = 4, PATCH_RAYS = 64, POINT_RAYS = 96, LAMP_REACH = 16;

/** Ways out of a surface that looks along `normal`, more of them straight out, as light counts there. */
export function waysOut(normal: Vec3, many: number): Vec3[] {
	const [x, y, z] = normal, side: Vec3 = Math.abs(y) > 0.9 ? [1, 0, 0] : [0, 1, 0];
	const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const unit = (v: Vec3): Vec3 => { const long = Math.hypot(...v); return [v[0] / long, v[1] / long, v[2] / long]; };
	const u = unit(cross(side, normal)), v = cross(normal, u);
	return Array.from({ length: many }, (_, i) => {
		const r = Math.sqrt((i + 0.5) / many), turn = i * 2.399963229728653, out = Math.sqrt(1 - r * r), a = r * Math.cos(turn), b = r * Math.sin(turn);
		return [u[0] * a + v[0] * b + x * out, u[1] * a + v[1] * b + y * out, u[2] * a + v[2] * b + z * out];
	});
}

export class Bake {
	private readonly many: Vec3;
	private readonly cells: Uint8Array;
	private readonly low: Vec3;
	private readonly known = new Map<number, number>();
	private readonly patches: { at: Vec3; side: number; color: Color; hits: Int32Array; direct: Received; light: Received }[] = [];
	private readonly ways = SIDE.map((side) => waysOut(side, PATCH_RAYS));
	private readonly out = new Map<string, Vec3[]>();

	constructor(private readonly room: BakeRoom) {
		this.low = room.from.map((each) => each * FINE) as Vec3;
		this.many = room.to.map((each, i) => (each - room.from[i]) * FINE) as Vec3;
		const [wide, high, deep] = this.many;
		this.cells = new Uint8Array(wide * high * deep);
		for (let y = 0, i = 0; y < high; y++) for (let z = 0; z < deep; z++) for (let x = 0; x < wide; x++, i++) this.cells[i] = room.solid(x + this.low[0], y + this.low[1], z + this.low[2]) ? 1 : 0;
	}

	private taken(x: number, y: number, z: number): boolean {
		const [a, b, c] = [x - this.low[0], y - this.low[1], z - this.low[2]], [wide, high, deep] = this.many;
		return a >= 0 && b >= 0 && c >= 0 && a < wide && b < high && c < deep && this.cells[(b * deep + c) * wide + a] === 1;
	}

	/** What a ray from a place (blocks) meets: a patch's number, -1 for the open sky, -2 for the ground around. `past`: a block that is not in its way. */
	private meets(from: Vec3, way: Vec3, most = Infinity, past?: Vec3): number {
		const [wide, high, deep] = this.many, cells = this.cells;
		const px = from[0] * FINE - this.low[0], py = from[1] * FINE - this.low[1], pz = from[2] * FINE - this.low[2];
		let x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz);
		const sx = way[0] > 0 ? 1 : -1, sy = way[1] > 0 ? 1 : -1, sz = way[2] > 0 ? 1 : -1;
		const dx = Math.abs(1 / way[0]), dy = Math.abs(1 / way[1]), dz = Math.abs(1 / way[2]);
		let tx = (way[0] > 0 ? x + 1 - px : px - x) * dx, ty = (way[1] > 0 ? y + 1 - py : py - y) * dy, tz = (way[2] > 0 ? z + 1 - pz : pz - z) * dz;
		const last = most * FINE;
		for (let t = 0, side = -1; ; ) {
			if (x < 0 || y < 0 || z < 0 || x >= wide || y >= high || z >= deep) break;
			if (side >= 0 && cells[(y * deep + z) * wide + x]) {
				const bx = Math.floor((x + this.low[0]) / FINE), by = Math.floor((y + this.low[1]) / FINE), bz = Math.floor((z + this.low[2]) / FINE);
				if (!past || bx !== past[0] || by !== past[1] || bz !== past[2]) return most === Infinity ? this.patch(bx, by, bz, side) : 0;
			}
			if (tx <= ty && tx <= tz) { t = tx; tx += dx; x += sx; side = sx > 0 ? 4 : 5; }
			else if (ty <= tz) { t = ty; ty += dy; y += sy; side = sy > 0 ? 0 : 1; }
			else { t = tz; tz += dz; z += sz; side = sz > 0 ? 2 : 3; }
			if (t >= last) return -1;
		}
		return way[1] < 0 ? -2 : -1;
	}

	private patch(x: number, y: number, z: number, side: number): number {
		const [wide, , deep] = this.many, key = (((y - this.room.from[1]) * deep + (z - this.room.from[2])) * wide + (x - this.room.from[0])) * 6 + side;
		const found = this.known.get(key);
		if (found !== undefined) return found;
		const index = this.patches.length, out = SIDE[side];
		// The middle of that side of the block, or of what there is of it: the first free place on the way out.
		const at: Vec3 = [x + 0.5, y + 0.5, z + 0.5];
		let far = 0.02;
		for (const [i, each] of out.entries()) if (each) far = 0.5 + 0.02, at[i] = (at[i] - each * 0.5);
		for (let step = 0; step < FINE; step++) { const f = (step + 0.5) / FINE; if (this.taken(...(at.map((each, i) => Math.floor((each + out[i] * f) * FINE)) as Vec3))) far = (step + 1) / FINE + 0.02; }
		this.known.set(key, index);
		this.patches.push({ at: at.map((each, i) => each + out[i] * far) as Vec3, side, color: this.room.color(x, y, z, side) ?? [0.4, 0.4, 0.4], hits: new Int32Array(0), direct: nothing(), light: nothing() });
		return index;
	}

	/** What the lamps and the key light give straight to a place that looks along `normal`. */
	private straight(at: Vec3, normal: Vec3): Received {
		const got = nothing(), { key, lamps } = this.room;
		if (key) { const faces = dot(key, normal); if (faces > 0 && this.meets(at, key, 1000) < 0) got.key.fill(faces); }
		for (const { at: from, block, color, strength } of lamps) {
			const way: Vec3 = [from[0] - at[0], from[1] - at[1], from[2] - at[2]], far = Math.hypot(...way);
			if (far > LAMP_REACH || far < 1e-3) continue;
			const unit: Vec3 = [way[0] / far, way[1] / far, way[2] / far], faces = dot(unit, normal);
			if (faces <= 0 || this.meets(at, unit, far - 0.05, block) !== -1) continue;
			const much = (strength * faces) / (far * far + 0.1) * (1 - (far / LAMP_REACH) ** 4);
			for (let i = 0; i < 3; i++) got.lamps[i] += color[i] * much;
		}
		return got;
	}

	private readonly ground: Received = { around: [1, 1, 1], lamps: [0, 0, 0], key: [0, 0, 0] };
	/** Adds up what comes back from what the rays met. `whole`: with the light of the sky itself. */
	private gather(hits: Int32Array): Received {
		const got = nothing();
		for (const hit of hits) {
			if (hit === -1) { for (let i = 0; i < 3; i++) got.around[i]++; continue; }
			const { color, light } = hit === -2 ? { color: this.room.ground.color, light: this.ground } : this.patches[hit];
			for (let i = 0; i < 3; i++) { got.around[i] += color[i] * light.around[i]; got.lamps[i] += color[i] * light.lamps[i]; got.key[i] += color[i] * light.key[i]; }
		}
		for (const all of [got.around, got.lamps, got.key]) for (let i = 0; i < 3; i++) all[i] /= hits.length || 1;
		return got;
	}

	/** Light goes from block to block until little changes: first all patches that the places of `points` see, and those they see. */
	private settled = 0;
	private settle(): void {
		for (; this.settled < this.patches.length; this.settled++) {
			const patch = this.patches[this.settled];
			patch.hits = Int32Array.from(this.ways[patch.side], (way) => this.meets(patch.at, way));
			patch.direct = this.straight(patch.at, SIDE[patch.side]);
		}
		if (this.room.key) this.ground.key.fill(Math.max(0, this.room.key[1]));
		for (const patch of this.patches) patch.light = patch.direct;
		for (let i = 0; i < BOUNCES; i++) {
			const next = this.patches.map(({ hits, direct }) => { const got = this.gather(hits); for (let c = 0; c < 3; c++) { got.lamps[c] += direct.lamps[c]; got.key[c] += direct.key[c]; } return got; });
			this.patches.forEach((patch, i) => { patch.light = next[i]; });
		}
	}

	/** What reaches each of these places on a surface: without the key light's own shine, which a scene's light with its shadow gives. */
	receive(points: readonly { at: Vec3; normal: Vec3 }[]): Received[] {
		const met = points.map(({ at, normal }) => {
			const name = normal.map((each) => each.toFixed(2)).join();
			let ways = this.out.get(name);
			if (!ways) { ways = waysOut(normal, POINT_RAYS); this.out.set(name, ways); }
			return Int32Array.from(ways, (way) => this.meets(at, way));
		});
		this.settle();
		return points.map(({ at, normal }, i) => {
			const got = this.gather(met[i]), { lamps } = this.straight(at, normal);
			for (let c = 0; c < 3; c++) got.lamps[c] += lamps[c];
			return got;
		});
	}

	isFree(at: Vec3): boolean { return !this.taken(Math.floor(at[0] * FINE), Math.floor(at[1] * FINE), Math.floor(at[2] * FINE)); }
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nothing = (): Received => ({ around: [0, 0, 0], lamps: [0, 0, 0], key: [0, 0, 0] });
