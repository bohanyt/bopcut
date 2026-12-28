// The shapes of letters in 3D, without a page: outlines found from pixels, and solids with a front, sides and edges that
// have no holes.

import { BufferAttribute, Vector3 } from "three";
import { letterGeometry } from "../../web/space/letters/solid.js";
import { areaOf, traceOutlines } from "../../web/space/letters/trace.js";

/** A shape as a canvas draws it: how much of each pixel is in it, from 16 × 16 spots of it. */
function painted(width, height, isIn) {
	const data = new Uint8Array(width * height);
	for (let i = 0; i < data.length; i++) {
		let sum = 0;
		for (let spot = 0; spot < 256; spot++) if (isIn((i % width) + ((spot % 16) + 0.5) / 16, Math.floor(i / width) + (Math.floor(spot / 16) + 0.5) / 16)) sum++;
		data[i] = Math.round((sum / 256) * 255);
	}
	return { data, width, height };
}
const sharp = (outline) => outline.filter(({ corner }) => corner);
const farthest = (outline, wanted) => Math.max(...wanted.map(([x, y]) => Math.min(...outline.map((point) => Math.hypot(point.x - x, point.y - y)))));
const offCircle = (outline, x, y, radius) => Math.max(...outline.map((point) => Math.abs(Math.hypot(point.x - x, point.y - y) - radius)));

/** An outline as the pixels give one: y down, the letter on the right of the way. */
const around = (...points) => points.map(([x, y]) => ({ x, y, corner: true }));
const box = (left, top, right, bottom) => around([left, top], [right, top], [right, bottom], [left, bottom]);
const circle = (x, y, radius, way = 1) =>
	Array.from({ length: 48 }, (_, i) => {
		// The points of a hole are not in line with those around it.
		const angle = (way * (i + (way < 0 ? 0.3 : 0)) * 2 * Math.PI) / 48;
		return { x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius, corner: false };
	});

const spot = (solid, name, i) => new Vector3().fromBufferAttribute(solid.getAttribute(name), i);
const spots = (solid) => Array.from({ length: solid.getAttribute("position").count }, (_, i) => spot(solid, "position", i));
function trianglesOf(solid) {
	const index = [...solid.getIndex().array];
	return Array.from({ length: index.length / 3 }, (_, i) => index.slice(i * 3, i * 3 + 3));
}
/** What its faces hold: right only when they all look outwards. */
const volume = (solid) => trianglesOf(solid).reduce((sum, [a, b, c]) => sum + spot(solid, "position", a).dot(spot(solid, "position", b).cross(spot(solid, "position", c))), 0) / 6;
/** Sides of triangles that do not have exactly one neighbour the other way around: holes, or faces on top of each other. */
function openSides(solid) {
	const name = (i) => spot(solid, "position", i).toArray().map((value) => Math.round(value * 1000)).join();
	const sides = new Map();
	for (const triangle of trianglesOf(solid))
		for (const [i, from] of triangle.entries()) {
			const [one, other] = [name(from), name(triangle[(i + 1) % 3])];
			if (one === other) continue;
			const [key, way] = one < other ? [`${one}|${other}`, 1] : [`${other}|${one}`, -1];
			sides.set(key, (sides.get(key) ?? 0) + way);
		}
	return [...sides.values()].filter((count) => count !== 0).length;
}
/** How many faces look the other way than their light says. */
const wrongWay = (solid) =>
	trianglesOf(solid).filter(([a, b, c]) => {
		const [p, q, r] = [a, b, c].map((i) => spot(solid, "position", i));
		const face = q.sub(p).cross(r.sub(p));
		return face.length() > 1e-6 && face.dot(spot(solid, "normal", a).add(spot(solid, "normal", b)).add(spot(solid, "normal", c))) < 0;
	}).length;

/** `check(isRight, what, more)` is told of each claim. */
export function checkShapes(check) {
	const near = (a, b, by) => Math.abs(a - b) <= by;
	const boxes = traceOutlines(painted(120, 100, (x, y) => x > 20.3 && x < 90.7 && y > 15.5 && y < 80.2));
	check(boxes.length === 1 && boxes[0].length === 4 && sharp(boxes[0]).length === 4 && farthest(boxes[0], [[20.3, 15.5], [90.7, 15.5], [90.7, 80.2], [20.3, 80.2]]) < 0.15, "a drawn box has four corners, to a small part of a pixel");

	const tips = [[60, 12], [108, 90], [14, 70]];
	const onRight = ([ax, ay], [bx, by], x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
	const [slanted] = traceOutlines(painted(120, 100, (x, y) => tips.every((tip, i) => onRight(tip, tips[(i + 1) % 3], x, y))));
	check(sharp(slanted).length === 3 && slanted.length < 8 && farthest(sharp(slanted), tips) < 0.5, "a slanted triangle has three");

	const [round] = traceOutlines(painted(130, 130, (x, y) => Math.hypot(x - 64, y - 66) < 50));
	check(!sharp(round).length && offCircle(round, 64, 66, 50) < 0.3 && round.length > 40 && round.length < 120 && near(Math.abs(areaOf(round)), Math.PI * 2500, 50), "a circle has none, and is round", `${round.length} points`);

	const ring = traceOutlines(painted(130, 130, (x, y) => Math.hypot(x - 65, y - 65) < 50 && Math.hypot(x - 65, y - 65) > 25)).sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a)));
	const dots = traceOutlines(painted(130, 60, (x, y) => Math.hypot(x - 30, y - 30) < 20 || Math.hypot(x - 95, y - 30) < 20));
	const way = Math.sign(areaOf(ring[0]));
	check(ring.length === 2 && Math.sign(areaOf(ring[1])) === -way && offCircle(ring[1], 65, 65, 25) < 0.3 && dots.length === 2 && dots.every((dot) => Math.sign(areaOf(dot)) === way), "a hole goes the other way around, a second part does not");
	const [full] = traceOutlines(painted(40, 30, () => true));
	check(!traceOutlines(painted(40, 40, (x, y) => Math.hypot(x - 20, y - 20) < 1.5)).length && !traceOutlines(painted(40, 40, () => false)).length && near(Math.abs(areaOf(full)), 1200, 50), "a speck and nothing have no outline; what reaches the edge of the picture closes");

	const disc = (radius) => 48 * 0.5 * Math.sin((2 * Math.PI) / 48) * radius ** 2;
	const letters = [
		["a box", [box(0, 0, 40, 60)], 2400],
		["a round letter with a hole", [circle(0, 0, 50), circle(0, 0, 25, -1)], disc(50) - disc(25)],
		["a letter of two parts", [box(0, 20, 12, 80), circle(6, 4, 8)], 720 + disc(8)],
		["a letter with a corner inwards", [around([0, 0], [15, 0], [15, 65], [50, 65], [50, 80], [0, 80])], 15 * 80 + 35 * 15],
	];
	for (const [name, outlines, area] of letters) {
		const plain = letterGeometry(outlines, { depth: 20, edge: 0, round: false });
		const cuts = [false, true].map((isRound) => letterGeometry(outlines, { depth: 20, edge: 2, round: isRound }));
		const whole = volume(plain);
		check([plain, ...cuts].every((solid) => !openSides(solid) && !wrongWay(solid)), `${name} has no gap and looks outwards`, [plain, ...cuts].map((solid) => `${openSides(solid)} ${wrongWay(solid)}`).join(", "));
		check(near(whole, area * 20, 1) && cuts.every((solid) => volume(solid) < whole && volume(solid) > whole * 0.9 && near(Math.max(...spots(solid).map(({ z }) => z)), 10, 0.5) && near(Math.min(...spots(solid).map(({ z }) => z)), -10, 0.5)), "  and is as thick as asked, its edges taking little of it", `${whole.toFixed(0)}: ${cuts.map((solid) => volume(solid).toFixed(0)).join(" straight, ")} round`);
	}
	const thin = letterGeometry([box(0, 0, 6, 80)], { depth: 40, edge: 10, round: false });
	const face = spots(thin).filter(({ z }) => near(z, 20, 1e-3)).map(({ x }) => x);
	const left = Math.max(...face) - Math.min(...face);
	check(!openSides(thin) && !wrongWay(thin) && left > 0.5 && left < 6, "an edge wider than the stroke takes only a part of it", `${left.toFixed(2)} of 6 are left`);

	const plain = letterGeometry([box(0, 0, 40, 60)], { depth: 20, edge: 2, round: false });
	const [, flank] = plain.groups;
	const looks = Array.from(plain.getIndex().array.slice(flank.start, flank.start + flank.count), (i) => Math.abs(spot(plain, "normal", i).z));
	check(plain.groups.map(({ materialIndex }) => materialIndex).join() === "0,1" && flank.count === 24 && Math.max(...looks) < 1e-6, "its sides are a part of their own, for their color");
	const square = letterGeometry([box(0, 0, 40, 60)], { depth: 20, edge: 0, round: false });
	const ways = new Map();
	for (const [i, at] of spots(square).entries()) {
		const key = at.toArray().map(Math.round).join();
		ways.set(key, (ways.get(key) ?? new Set()).add(spot(square, "smoothNormal", i).toArray().map((value) => value.toFixed(3)).join()));
	}
	check(ways.size === 8 && [...ways.values()].every(({ size }) => size === 1), "points that meet go one way out, for a line around it");
	// A hole that goes over the edge of its letter, as a drawing made of pictures can have it.
	const crossed = letterGeometry([box(0, 0, 100, 100), box(80, 40, 120, 60).reverse()], { depth: 20, edge: 2, round: false });
	const covered = trianglesOf(crossed).filter((face) => face.every((i) => near(spot(crossed, "position", i).z, 10, 1e-3))).reduce((sum, [a, b, c]) => {
		const [one, two, three] = [a, b, c].map((i) => spot(crossed, "position", i));
		return sum + two.sub(one).cross(three.sub(one)).z / 2;
	}, 0);
	check(covered > 9000, "a letter whose outlines cross still has a front", covered.toFixed(0));
	check(letterGeometry([], { depth: 20, edge: 2, round: true }).getIndex().count === 0 && square.getAttribute("position") instanceof BufferAttribute, "a letter that draws nothing has no faces");
}
