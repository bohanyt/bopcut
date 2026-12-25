// Where people can act in a building: in front of it, and in its rooms. Each area is a small stage of its own, as the
// places made by code are (model3d/blocky-place.ts): the middle of its floor at 0, the camera looking from +z. A room
// is opened on the camera's side, as a set in a film studio is.
import type { Block, Building } from "./building";
import type { Looks } from "./jar";
import { blockFaces, SIDES, type Vec3 } from "./shapes";

export type AreaSpot = { x: number; z: number; /** Which way one looks there, in degrees; 0 is the camera. */ turned?: number; /** The thing one looks at from there. */ looks?: { x: number; y: number; z: number } };
/** Where a camera can stand: how far to the sides, back, and from where on it is open to the sides too. */
export type Walls = { side: number; back: number; open?: number };
export type Area = {
	name: string; /** What it is, in a few words. */ what: string; inside: boolean; spots: Record<string, AreaSpot>; walls?: Walls; /** How high the building rises over where one stands. */ rises?: number;
	/** The middle of the stage in the building (blocks from its low corner), its floor, and which way the camera's side lies. */
	at: Vec3; faces: Way; /** What stands further to the camera than this, above the floor, is left out. */ front: number;
	/** The ground around the building: how high it is and what it is made of. */ ground: { y: number; block: Block | null }; /** Of a room: how many blocks of floor it has. */ floor: number;
};
export type Way = "south" | "east" | "north" | "west";
const WAYS: readonly Way[] = ["south", "east", "north", "west"];

/** A place of the building (blocks) on the stage of an area, and back. */
export function onStage({ at, faces }: Pick<Area, "at" | "faces">, [x, y, z]: Vec3): Vec3 {
	const [dx, , dz] = SIDES[faces], [a, c] = [x - at[0], z - at[2]];
	return [a * dz - c * dx, y - at[1], a * dx + c * dz];
}
export const inBuilding = ({ at, faces }: Pick<Area, "at" | "faces">, [x, y, z]: Vec3): Vec3 => { const [dx, , dz] = SIDES[faces]; return [at[0] + x * dz + z * dx, at[1] + y, at[2] - x * dx + z * dz]; };
/** The building as it stands on the stage of an area: without what is between the camera and the people, and what is too far to be seen. */
export function setOf(building: Building, area: Area): Building {
	const stands = (x: number, y: number, z: number) => { const [a, b, c] = onStage(area, [x + 0.5, y + 0.5, z + 0.5]); return !(b > 0 && c > area.front) && Math.abs(a) < FAR && Math.abs(c) < FAR; };
	return { ...building, at: (x, y, z) => (stands(x, y, z) ? building.at(x, y, z) : null), each: (visit) => building.each((block, x, y, z) => { if (stands(x, y, z)) visit(block, x, y, z); }) };
}
/** So far around the stage there is something: the sky is a little further (model3d/blocky-place.ts). */
export const FAR = 56;
/** How the building is turned to be seen from that side, in degrees about y. */
export const turnOfArea = ({ faces }: Pick<Area, "faces">) => { const [dx, , dz] = SIDES[faces]; return (-Math.atan2(dx, dz) * 180) / Math.PI; };

/** Blocks one walks through although they have a shape, and those one never does. */
const THROUGH = /(sign|banner|torch|rail|button|plate|carpet|lever|wire|head|skull)$/, NEVER = /(door|gate|pane|bars|fence|_wall|chain|water|lava|kelp|cactus|fire)$/;
/** Worth standing at, by the word a script would use for it. */
const THINGS: readonly [RegExp, string][] = [
	[/(^|_)chest$|^barrel$|shulker_box$/, "chest"], [/_bed$/, "bed"], [/^(blast_)?furnace$|^smoker$/, "furnace"], [/^crafting_table$/, "table"], [/bookshelf$/, "books"], [/^enchanting_table$/, "enchanting-table"], [/anvil$/, "anvil"],
	[/_door$/, "door"], [/^nether_portal$/, "portal"], [/^brewing_stand$/, "brewing-stand"], [/^lectern$/, "lectern"], [/^jukebox$/, "jukebox"], [/^(soul_)?campfire$/, "campfire"], [/cauldron$/, "cauldron"], [/^bell$/, "bell"],
];
const thingOf = (block: Block | null) => (block ? THINGS.find(([name]) => name.test(block.name))?.[1] : undefined);

type Body = { /** One walks through it. */ through: boolean; /** Its upper side carries somebody: how high that is in the block. */ top: number | null };
const FREE: Body = { through: true, top: null };

/** How a block is in somebody's way. */
function bodiesOf(looks: Looks): (block: Block | null) => Body {
	const known = new Map<string, Body>();
	return (block) => {
		if (!block) return FREE;
		let found = known.get(block.key);
		if (!found) {
			const faces = blockFaces(looks, block, 0) ?? [], high = Math.max(0, ...faces.flatMap(({ corners }) => corners.map(([, y]) => y)));
			const up = faces.filter(({ side, corners }) => side === "up" && corners.every(([, y]) => y > high - 1e-3)).reduce((sum, { corners: [a, b, , d] }) => sum + Math.hypot(b[0] - a[0], b[2] - a[2]) * Math.hypot(d[0] - a[0], d[2] - a[2]), 0);
			const never = NEVER.test(block.name) || block.props.waterlogged === "true";
			// What is flat on the floor, or thin as grass and flowers are, is no obstacle.
			found = { through: !never && (THROUGH.test(block.name) || high <= 0.2 || up < 0.05), top: !never && up > 0.8 && high <= 1.001 ? high : null };
			known.set(block.key, found);
		}
		return found;
	};
}

type Cell = { x: number; z: number; /** The height of the floor. */ y: number };
/** How far around the building the ground goes on, for somebody to stand on. */
const AROUND = 8;
const MOST_ROOMS = 8, LEAST_CELLS = 6;
/** The largest part of a room that is used: people two blocks high are lost in more. */
const WIDEST = 9, DEEPEST = 6;

/** The ground around the building: that of its edge, when most of the edge has any. */
function groundOf(building: Building, bodyOf: (block: Block | null) => Body): Area["ground"] {
	const [wide, high, deep] = building.size, tops = new Map<string, { y: number; block: Block; many: number }>();
	let edge = 0;
	for (let x = 0; x < wide; x++) for (let z = 0; z < deep; z++) {
		if (x && z && x < wide - 1 && z < deep - 1) continue;
		edge++;
		for (let y = high - 1; y >= 0; y--) {
			const block = building.at(x, y, z), { top } = bodyOf(block);
			if (!block || /leaves$|_log$|_planks$|_wool$/.test(block.name) || top !== 1) continue;
			const key = `${y} ${block.name}`, found = tops.get(key);
			if (found) found.many++; else tops.set(key, { y: y + 1, block, many: 1 });
			break;
		}
	}
	const [most] = [...tops.values()].sort((a, b) => b.many - a.many);
	if (most && most.many > edge * 0.2) return { y: most.y, block: most.block };
	// Cut out without its ground: as low as its lowest door, or as itself.
	let door = Infinity;
	building.each((block, _x, y) => { if (/_door$/.test(block.name) && block.props.half !== "upper") door = Math.min(door, y); });
	return { y: Number.isFinite(door) ? door : 0, block: null };
}

export function areasOf(building: Building, looks: Looks): Area[] {
	const [wide, high, deep] = building.size, bodyOf = bodiesOf(looks), bodyAt = (x: number, y: number, z: number) => bodyOf(building.at(x, y, z));
	const index = (x: number, y: number, z: number) => (y * deep + z) * wide + x;
	// The floors somebody can stand on, each with room above it, and whether something is over them.
	const floors = new Map<number, Cell & { roofed: boolean }>();
	for (let x = 0; x < wide; x++) for (let z = 0; z < deep; z++) {
		let roof = Infinity;
		for (let y = high - 1; y >= 0; y--) {
			const block = building.at(x, y, z), { top, through } = bodyOf(block);
			if (top !== null && !/leaves$/.test(block!.name) && [1, 2].every((up) => bodyAt(x, y + up, z).through)) floors.set(index(x, y, z), { x, z, y: y + top, roofed: roof - y <= 14 });
			if (!through && !/leaves$/.test(block!.name)) roof = y;
		}
	}
	const floorAt = (x: number, y: number, z: number) => (x < 0 || z < 0 || x >= wide || z >= deep ? undefined : [0, 1, -1].map((up) => floors.get(index(x, Math.ceil(y) - 1 + up, z))).find(Boolean));

	const ground = groundOf(building, bodyOf), rooms: Area[] = [], seen = new Set<object>();
	for (const first of floors.values()) {
		if (!first.roofed || seen.has(first)) continue;
		const cells = [first];
		let open = 0, shut = 0;
		seen.add(first);
		for (const cell of cells) for (const [dx, , dz] of WAYS.map((way) => SIDES[way])) {
			const next = floorAt(cell.x + dx, cell.y, cell.z + dz);
			if (next?.roofed) { if (!seen.has(next)) { seen.add(next); cells.push(next); } } else if (bodyAt(cell.x + dx, Math.ceil(cell.y) + 1, cell.z + dz).through && bodyAt(cell.x + dx, Math.ceil(cell.y), cell.z + dz).through) open++; else shut++;
		}
		// Under a porch or a tree there is no room.
		if (cells.length < LEAST_CELLS || shut < open * 1.5) continue;
		const room = roomOf(cells, building, ground);
		if (room) rooms.push(room);
	}
	rooms.sort((a, b) => b.floor * Object.keys(b.spots).length - a.floor * Object.keys(a.spots).length);
	return [frontOf(building, ground, bodyAt, floorAt), ...rooms.slice(0, MOST_ROOMS).map((room, i) => ({ ...room, name: i ? `inside-${i + 1}` : "inside" }))];
}

/** What stands on a stage, with a free place beside it from which somebody looks at it. */
function thingSpots(area: Pick<Area, "at" | "faces">, building: Building, free: (x: number, z: number) => boolean, { side, back, front }: { side: number; back: number; front: number }): Record<string, AreaSpot> {
	const found: Record<string, AreaSpot> = {}, many = new Map<string, number[][]>(), taken = new Set<string>();
	const near: { name: string; x: number; z: number; way: Vec3; up: number }[] = [], round = (value: number) => Math.round(value * 100) / 100;
	for (let x = -Math.floor(side); x <= side; x++) for (let z = -Math.floor(-back); z <= front; z++) {
		// The middle of the block this place is in.
		const cell = inBuilding(area, [x, 0, z]).map(Math.floor), [sx, , sz] = onStage(area, [cell[0] + 0.5, area.at[1], cell[2] + 0.5]);
		if (!free(cell[0], cell[2])) continue;
		for (const way of WAYS) for (const up of [0, 1]) {
			const [dx, , dz] = SIDES[way], name = thingOf(building.at(cell[0] + dx, Math.ceil(area.at[1]) + up, cell[2] + dz));
			if (name) { near.push({ name, x: sx, z: sz, way: onStage({ at: [0, 0, 0], faces: area.faces }, [dx, 0, dz]), up }); break; }
		}
	}
	near.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
	for (const { name, x, z, way, up } of near) {
		const nth = (many.get(name)?.length ?? 0) + 1, key = `${x} ${z}`, there = [x + way[0], z + way[2]], known = many.get(name) ?? [];
		// The other half of a bed or of a large chest is the same one.
		if (nth > 2 || taken.has(key) || known.some(([a, b]) => Math.hypot(a - there[0], b - there[1]) < 2.1)) continue;
		many.set(name, [...known, there]);
		taken.add(key);
		// Nobody turns their back on the viewer: whoever stands at a chest by the wall is seen from the side.
		const turned = Math.round((Math.atan2(way[0], way[2]) * 180) / Math.PI);
		found[nth > 1 ? `${name}-${nth}` : name] = { x: round(x), z: round(z), turned: Math.abs(turned) > 125 ? 125 : turned, looks: { x: round(x + way[0]), y: up + 0.5, z: round(z + way[2]) } };
	}
	return found;
}

/** Where people stand on a free floor so wide, from its back to its front. */
function floorSpots(wide: number, back: number, front: number): Record<string, AreaSpot> {
	const [side, far, behind, ahead] = [Math.min(0.95, wide / 2 - 0.45), Math.min(1.3, wide / 2 - 0.5), Math.max(-1.9, back + 0.5), Math.min(1.4, front - 0.5)].map((value) => Math.round(value * 100) / 100);
	return {
		left: { x: -side, z: 0 }, middle: { x: 0, z: 0 }, right: { x: side, z: 0 },
		...(behind <= -0.9 && { "back-left": { x: -far, z: behind }, back: { x: 0, z: behind }, "back-right": { x: far, z: behind } }), ...(ahead >= 0.8 && { front: { x: 0, z: ahead } }),
	};
}

/** The best stage in a room: its largest free floor, seen from the side that shows the most. */
function roomOf(cells: readonly Cell[], building: Building, ground: Area["ground"]): Area | null {
	const levels = new Map<number, Cell[]>();
	for (const cell of cells) levels.set(cell.y, [...(levels.get(cell.y) ?? []), cell]);
	const [[y, level]] = [...levels].sort((a, b) => b[1].length - a[1].length), has = new Set(level.map(({ x, z }) => `${x} ${z}`)), free = (x: number, z: number) => has.has(`${x} ${z}`);
	let best: { score: number; at: Vec3; faces: Way; wide: number; deep: number } | undefined;
	for (const { x, z } of level) {
		let most = Infinity;
		for (let down = 1; down <= WIDEST && free(x, z + down - 1); down++) {
			let across = 0;
			while (across < Math.min(WIDEST, most) && free(x + across, z + down - 1)) across++;
			most = across;
			for (const faces of WAYS) {
				const side = SIDES[faces][0] !== 0, [w, d] = side ? [down, across] : [across, down];
				if (w < 3 || d < 2 || d > DEEPEST) continue;
				const at: Vec3 = [x + across / 2, y, z + down / 2], stage = { at, faces };
				// What is on the wall behind the people is worth seeing.
				let shows = 0;
				for (let a = -w / 2 - 1 + 0.5; a < w / 2 + 1; a++) for (const back of [1, 2]) for (const up of [0, 1, 2]) {
					const [bx, by, bz] = inBuilding(stage, [a, up, -d / 2 - back + 0.5]).map(Math.floor), block = building.at(bx, by, bz);
					if (thingOf(block)) shows += 0.5; else if (block && /glass|torch|lantern|painting|pot|shelf/.test(block.name)) shows += 0.25;
				}
				const score = Math.min(w, 7) * 1.5 + Math.min(d, 5) * 1.2 + Math.min(4, shows);
				if (!best || score > best.score) best = { score, at, faces, wide: w, deep: d };
			}
		}
	}
	if (!best) return null;
	// People stand a little behind the middle of a deep room, with the rest of it before them.
	const { faces, wide, deep } = best, back = -Math.min(2.5, deep * 0.6), front = Math.round((back + deep) * 100) / 100, at = inBuilding({ at: best.at, faces }, [0, 0, -deep / 2 - back]), stage = { at, faces };
	const things = thingSpots(stage, building, free, { side: 5, back: back - 1.5, front });
	const stands = [...new Set(Object.keys(things).map((name) => name.replace(/-\d+$/, "")))];
	return { name: "inside", inside: true, ground, floor: level.length, what: `a room: ${level.length} blocks of floor${stands.length ? `, with ${stands.join(", ")}` : ""}`, ...stage, front, walls: { side: wide / 2 - 0.25, back: back + 0.25, open: front }, spots: { ...things, ...floorSpots(wide, back, front), "off-left": { x: -5, z: front + 0.4 }, "off-right": { x: 5, z: front + 0.4 } } };
}

/** The stage in front of the building: flat ground with a door or most of the building behind it. */
function frontOf(building: Building, ground: Area["ground"], bodyAt: (x: number, y: number, z: number) => Body, floorAt: (x: number, y: number, z: number) => { y: number; roofed: boolean } | undefined): Area {
	const [wide, high, deep] = building.size, tops = new Int32Array(wide * deep), doors: { x: number; z: number; y: number }[] = [];
	building.each((block, x, y, z) => { if (!/leaves$/.test(block.name)) tops[z * wide + x] = y + 1; if (/_door$/.test(block.name) && block.props.half !== "upper") doors.push({ x: x + 0.5, y, z: z + 0.5 }); });
	const outside = (x: number, z: number) => x < 0 || z < 0 || x >= wide || z >= deep;
	/** How high somebody stands there under the open sky. */
	const standing = (x: number, z: number): number | undefined => {
		if (outside(x, z)) return ground.y;
		for (let y = Math.min(high, tops[z * wide + x]); y > 0; y--) { const floor = floorAt(x, y, z); if (floor && !floor.roofed) return floor.y; if (!bodyAt(x, y - 1, z).through) return undefined; }
		return undefined;
	};
	const step = Math.max(1, Math.round(Math.sqrt(((wide + 2 * AROUND) * (deep + 2 * AROUND)) / 12_000)));
	let best: { score: number; at: Vec3; faces: Way } | undefined;
	for (let x = -AROUND; x < wide + AROUND; x += step) for (let z = -AROUND; z < deep + AROUND; z += step) {
		const y = standing(x, z);
		if (y === undefined) continue;
		for (const faces of WAYS) {
			const stage = { at: [x + 0.5, y, z + 0.5] as Vec3, faces }, spot = (a: number, c: number) => inBuilding(stage, [a, 0, c]).map(Math.floor);
			let flat = true;
			for (let a = -2; flat && a <= 2; a++) for (let c = -2; flat && c <= 1; c++) { const [bx, , bz] = spot(a, c); flat = standing(bx, bz) === y; }
			if (!flat) continue;
			// What a camera sees of the building behind them: many kinds of blocks are a front, a few are a bare wall. And how much stands in front.
			let before = 0, hits = 0;
			for (let a = -3; a <= 3; a++) for (let c = 2; c <= 7; c++) { const [bx, , bz] = spot(a, c); if (!outside(bx, bz)) before += Math.min(9, Math.max(0, tops[bz * wide + bx] - y)); }
			const kinds = new Set<string>();
			for (let a = -4; a <= 4; a++) for (let c = -3, low = 0; c >= -14 && low < 9; c--) {
				const [bx, , bz] = spot(a, c);
				if (outside(bx, bz)) continue;
				// Further away, only what rises over what is before it.
				for (const most = Math.min(9, tops[bz * wide + bx] - y); low < most; low++) { const block = building.at(bx, y + low, bz); if (block) { hits++; kinds.add(block.name); } }
			}
			const behind = 16 * Math.min(14, kinds.size) + 1.5 * hits;
			const door = Math.max(0, ...doors.map((door) => { const [a, b, c] = onStage(stage, [door.x, door.y, door.z]); return c < -2 && c > -9 && Math.abs(b) < 4 ? 160 - 30 * Math.abs(a) - 14 * Math.abs(c + 4) : 0; }));
			const score = behind + door - 3 * before;
			if (!best || score > best.score) best = { score, at: stage.at, faces };
		}
	}
	const stage = best ?? { at: [wide / 2, ground.y, deep + 4] as Vec3, faces: "south" as Way };
	let rises = 0;
	for (let a = -8; a <= 8; a++) for (let c = -14; c <= -3; c++) { const [x, , z] = inBuilding(stage, [a, 0, c]).map(Math.floor); if (!outside(x, z)) rises = Math.max(rises, tops[z * wide + x] - stage.at[1]); }
	const things = thingSpots(stage, building, (x, z) => standing(x, z) === stage.at[1], { side: 6, back: -5, front: 2.5 });
	return { name: "front", what: "outside, in front of the building", inside: false, at: stage.at, faces: stage.faces, front: 2.5, ground, floor: 0, rises, spots: { ...things, ...floorSpots(5, -2.5, 2.5), "off-left": { x: -5, z: 0 }, "off-right": { x: 5, z: 0 } } };
}

