// What is drawn over the preview of an open 3D scene (scene-hands.js): the boxes of what is selected, the arrows, rings
// and corners it is held by, and the cameras, lights and the ground, which have no picture of their own. What can be
// taken has `data-grab`: "arrow:x", "ring:KEY", "size", "icon:CLIP" or "aim:CLIP".
import { cursorOf } from "./box.js";
import { arrowOf, ARROWS, ringOf } from "./space/hands/drag.js";
import { arrowsAt, cornersOf, lineBetween, outlineOf, outsideOf, ringsAt, spotOf } from "./space/hands/shapes.js";
import { along, cameraShape, clamp, eyeOf, lengthOf, minus, targetOf } from "./space/hands/view.js";
import { sign } from "./signs.js";

const SVG = "http://www.w3.org/2000/svg";
const SIGNS = { camera: "camera3d", light: "light3d", ground: "ground3d" };

export const draw = (tag, given = {}, ...inside) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) if (value !== undefined) made.setAttribute(name, typeof value === "number" ? Math.round(value * 100) / 100 : value);
	made.append(...inside);
	return made;
};
const pointsOf = (spots) => spots.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
const closed = (outline) => (outline.length > 1 ? [...outline, outline[0]] : outline);
const cursorAlong = (x, y) => cursorOf(x, y, 0);

/** Ambient light and light from all around come from everywhere. */
export const hasPlace = ({ kind, light }) => kind !== "light" || (light.kind !== "ambient" && light.kind !== "surroundings");

/** The place a light shines at or a camera looks at; null for what has none. */
export function aimOf({ kind, at, light }) {
	if (kind === "camera") return at;
	if (kind !== "light" || !light.target || light.kind === "point") return null;
	return [light.target.x, light.target.y, light.target.z];
}

/**
 * Where a thing is held: a camera on its body and not at what it looks at, the ground to the left, as its middle is under
 * what stands on it.
 */
export function heldAt(thing, canvas, aiming) {
	if (aiming === thing.clip) return aimOf(thing) ?? thing.pivot;
	if (thing.kind === "ground") return minus(thing.pivot, [Math.min(canvas.width, canvas.height) * 0.4, 0, 0]);
	return thing.kind === "camera" ? cameraShape({ camera: thing.camera, canvas }).eye : thing.pivot;
}

/** A line over any picture: light, with a dark edge. */
function line(ends, { color = "#fff", width = 1.5, dashed, opacity } = {}) {
	if (!ends?.length) return [];
	const shared = { points: pointsOf(ends), "stroke-dasharray": dashed ? "5 5" : undefined };
	return [draw("g", { class: "stroke", opacity }, draw("polyline", { ...shared, class: "shade", "stroke-width": width + 2 }), draw("polyline", { ...shared, style: `stroke:${color}`, "stroke-width": width }))];
}

function letter({ x, y }, axis, radius) {
	const name = draw("text", { x, y, "font-size": radius * 1.25 });
	name.textContent = axis.toUpperCase();
	return [draw("circle", { cx: x, cy: y, r: radius, class: `axis ${axis}` }), name];
}

/** `body`: the outline of a model. A press there takes the model, not an arrow that begins at its feet and goes up through it. */
function arrows(view, at, axes, sizes, gap, drag, body) {
	const { badge, hit } = sizes;
	const active = /^arrow:(.)$/.exec(drag?.grab)?.[1];
	return arrowsAt(view, at, axes, sizes, gap).map(({ axis, from, to, way, isAside }) => {
		const side = (by) => ({ x: to.x + (way.x * 0.62 - way.y * 0.78 * by) * badge, y: to.y + (way.y * 0.62 + way.x * 0.78 * by) * badge });
		const tip = { x: to.x + way.x * (badge + 7), y: to.y + way.y * (badge + 7) };
		const taken = draw(
			"g",
			{ "data-grab": `arrow:${axis}`, class: "take", style: `cursor:${cursorAlong(way.x, way.y)}` },
			...outsideOf(body, from, to).map(([one, other]) => draw("line", { x1: one.x, y1: one.y, x2: other.x, y2: other.y, "stroke-width": hit })),
			draw("circle", { cx: to.x + way.x * 3, cy: to.y + way.y * 3, r: hit }),
		);
		return draw("g", { opacity: active && active !== axis ? 0.25 : undefined }, ...line([from, to], { color: `var(--axis-${axis})`, width: 2.5, dashed: isAside }), draw("polygon", { points: pointsOf([side(1), tip, side(-1)]), class: `axis ${axis}` }), ...letter(to, axis, badge), taken);
	});
}

function rings(view, thing, sizes, drag) {
	const active = /^ring:(.+)$/.exec(drag?.grab)?.[1];
	const all = ringsAt(view, thing.pivot, thing.turns, sizes);
	return [
		...all
			.filter(({ key }) => !active || active === key)
			.map(({ key, name, front, back }) =>
				draw(
					"g",
					{ class: `ring ${name}` },
					draw("path", { d: back, "stroke-width": 1.25, opacity: active ? 0.8 : 0.4 }),
					draw("path", { d: front, "stroke-width": 4.5, class: "shade" }),
					draw("path", { d: front, "stroke-width": 2.5 }),
					draw("path", { d: front, "stroke-width": sizes.hit, class: "take", "data-grab": `ring:${key}` }),
				),
			),
		...(active ? [] : all).map(({ key, name, badge }) => draw("g", { "data-grab": `ring:${key}`, class: "take turns" }, ...letter(badge, name, sizes.badge - 1), draw("circle", { cx: badge.x, cy: badge.y, r: sizes.hit }))),
	];
}

/** A camera as what it takes: its place, the picture, and which side of that is up. */
function cameraLines(view, camera, isPicked) {
	const { eye, corners: far } = cameraShape({ camera, canvas: view.sight.canvas });
	// Selected, all the way to what it looks at; else no larger than it takes to see which way it points.
	const corners = isPicked ? far : far.map((corner) => along(eye, minus(corner, eye), 0.3));
	const [left, right, , down] = corners;
	const up = along([0, 1, 2].map((i) => (left[i] + right[i]) / 2), minus(left, down), 0.08);
	const inset = (from, to) => along(from, minus(to, from), 0.45);
	return [
		...corners.flatMap((corner) => line(lineBetween(view, eye, corner), { width: 1, opacity: 0.7 })),
		...corners.flatMap((corner, i) => line(lineBetween(view, corner, corners[(i + 1) % 4]))),
		...line(lineBetween(view, inset(left, right), up)),
		...line(lineBetween(view, up, inset(right, left))),
	];
}

/** How a selected light shines: to what, and how wide. */
function lightLines(view, thing) {
	const [aim, { light }] = [aimOf(thing), thing];
	if (!aim) return [];
	const way = minus(aim, thing.at);
	const far = lengthOf(way);
	const { color } = light;
	if (light.kind !== "spot" || far < 1) return line(lineBetween(view, thing.at, aim), { color, dashed: true });
	const ring = ringOf(aim, way, far * Math.tan((Math.min(light.angle, 150) * Math.PI) / 360), 48);
	return [...ring.flatMap((place, i) => line(lineBetween(view, place, ring[(i + 1) % ring.length]), { color, width: 1 })), ...[0, 12, 24, 36].flatMap((i) => line(lineBetween(view, thing.at, ring[i]), { color, width: 1, opacity: 0.7 }))];
}

/** How high the ground is: a circle on it. */
function groundLines(view, { at }) {
	const ring = ringOf(at, [0, 1, 0], view.sight.canvas.height / 2, 48);
	return ring.flatMap((place, i) => line(lineBetween(view, place, ring[(i + 1) % ring.length]), { width: 1.25 }));
}

/** Something without a picture, or what a light or a camera is turned to. `moves`: a drag on it moves it. */
function mark({ x, y }, name, { grab, moves = true, isPicked, color, hit }) {
	const drawn = sign(name);
	for (const [side, at] of [["x", x - 8], ["y", y - 8], ["width", 16], ["height", 16]]) drawn.setAttribute(side, at.toFixed(1));
	return draw(
		"g",
		{ class: ["mark", isPicked && "picked", grab && (moves ? "moves" : "picks")].filter(Boolean).join(" "), "data-grab": grab },
		...(isPicked ? [draw("circle", { cx: x, cy: y, r: 16.5, class: "around" })] : []),
		draw("circle", { cx: x, cy: y, r: 13.5 }),
		drawn,
		...(color ? [draw("circle", { cx: x + 10, cy: y + 10, r: 5, class: "color", style: `fill:${color}` })] : []),
		draw("circle", { cx: x, cy: y, r: Math.max(16, hit), class: "take" }),
	);
}

/**
 * All that lies over the picture: `{ parts, readout, isOutside }`. `view` as in space/hands/shapes.js, `room` the size of the
 * preview, `reach` how far beyond it is drawn as well (above, right, below, left), `picked` and `free` the ids of the clips that are selected and of those a hand can take.
 */
export function marksOf({ scene, view, room, reach, sizes, tool, aiming, picked, free, drag, isFree, isPosing }) {
	const { things, sight, camera } = scene;
	const { canvas } = sight;
	const [above, right, below, left] = reach;
	const isPicked = ({ clip }) => picked.includes(clip);
	const filming = things.findLast(({ kind }) => kind === "camera");
	const spotFor = (thing) => heldAt(thing, canvas, null);
	// From its own place, where a free view begins, a camera can't be seen: it is all around.
	const isHere = (eye) => lengthOf(minus(eye, eyeOf(sight))) < lengthOf(minus(eyeOf(sight), targetOf(sight.camera))) * 0.05;
	const isSeen = (thing) => hasPlace(thing) && !(thing.kind === "camera" && isHere(spotFor(thing)));
	// Seen through the camera the picture stays as it will be, but for what is being worked on.
	const marked = things.filter((thing) => SIGNS[thing.kind] && isSeen(thing) && (isFree || isPicked(thing)));
	const own = things.filter(isPicked);
	const only = picked.length === 1 && own.length === 1 && isSeen(own[0]) ? own[0] : null;
	const isLocked = !!only && !free.includes(only.clip);
	const aim = only && aimOf(only);
	const at = only && heldAt(only, canvas, aim ? aiming : null);
	const middle = at && spotOf(view, at);
	const hasPicture = only?.kind === "card" || only?.kind === "model";
	const shown = hasPicture ? tool : "move";
	const outline = (thing) => outlineOf(sight, thing.corners).map(view.on);
	const isHeld = ["move", "turn", "scale"].includes(drag?.kind);

	const parts = [];
	if (isFree && !isHere(eyeOf({ camera, canvas }))) parts.push(...cameraLines(view, camera, !!filming && isPicked(filming)));
	for (const thing of marked) if (thing.kind === "camera" && thing !== filming) parts.push(...cameraLines(view, thing.camera, isPicked(thing)));
	for (const thing of own) parts.push(...(thing.corners.length ? [draw("g", { class: "outline" }, ...line(closed(outline(thing)), { width: 1.25 }))] : thing.kind === "light" ? lightLines(view, thing) : thing.kind === "ground" ? groundLines(view, thing) : []));
	for (const [from, to] of drag?.lines ?? []) parts.push(...line(lineBetween(view, from, to), { color: "#ffd54a", width: 1.25 }));
	for (const thing of marked) {
		const spot = spotOf(view, spotFor(thing));
		if (spot) parts.push(mark(spot, SIGNS[thing.kind], { grab: `icon:${thing.clip}`, moves: !isFree || isPicked(thing), isPicked: isPicked(thing), color: thing.light?.color, hit: sizes.hit }));
	}
	const aimed = aim && spotOf(view, aim);
	if (aimed) parts.push(mark(aimed, "aim", { grab: isLocked ? undefined : `aim:${only.clip}`, isPicked: aiming === only.clip, hit: sizes.hit }));
	if (middle && !isLocked && !isPosing && (!isHeld || drag.grab)) {
		if (shown === "move") {
			parts.push(...arrows(view, at, only.kind === "ground" ? ["y"] : ["x", "y", "z"], sizes, hasPicture ? 10 : 18, drag, only.kind === "model" ? outline(only) : []));
			if (hasPicture) parts.push(draw("circle", { cx: middle.x, cy: middle.y, r: 4, class: "middle" }));
		}
		if (shown === "turn") parts.push(...rings(view, only, sizes, drag));
		if (shown === "scale")
			for (const { x, y } of cornersOf(outline(only), middle, room, sizes.hit * 2 + 4))
				parts.push(draw("g", { "data-grab": "size", class: "take corner", style: `cursor:${cursorAlong(x - middle.x, y - middle.y)}` }, draw("circle", { cx: x, cy: y, r: sizes.hit }), draw("rect", { x: x - 5.5, y: y - 5.5, width: 11, height: 11, rx: 2 })));
	}
	return { parts, readout: drag?.readout ? { text: drag.readout, ...readoutAt() } : null, isOutside: !!only && !isHeld && !(middle && middle.x >= -left && middle.y >= -above && middle.x <= room.width + right && middle.y <= room.height + below) };

	/** Beside the handle whose number it is, within what is drawn. */
	function readoutAt() {
		let spot = { x: room.width / 2, y: 8 };
		const axis = /^arrow:(.)$/.exec(drag.grab)?.[1];
		const [arrow] = middle && axis ? arrowsAt(view, at, [axis], sizes, 0) : [];
		if (arrow) spot = { x: arrow.to.x + arrow.way.x * 40, y: arrow.to.y + arrow.way.y * 30 - 10 };
		else if (middle) spot = { x: middle.x, y: middle.y + (shown === "turn" ? sizes.ring + 12 : 14) };
		return { x: clamp(spot.x, 28 - left, room.width + right - 28), y: clamp(spot.y, 4 - above, room.height + below - 28) };
	}
}

/** The places that must be in the picture to see a thing and what it is held by. */
export function placesOf(thing, canvas) {
	if (thing.corners.length) return thing.corners;
	// A light and the ground have no size: some of the space around them.
	const room = canvas.height / 4;
	const around = (at) => [[room, 0, 0], [0, room, 0], [0, 0, room]].flatMap((way) => [along(at, way, 1), along(at, way, -1)]);
	if (thing.kind === "camera") {
		const { eye, corners } = cameraShape({ camera: thing.camera, canvas });
		return [...around(eye), ...corners];
	}
	const aim = aimOf(thing);
	return [...around(heldAt(thing, canvas, null)), ...(aim ? [aim] : [])];
}

/** The line of the picture an arrow is dragged along that points at the camera, or nothing. */
export const asideOf = (sight, at, axis) => arrowOf(sight, at, ARROWS[axis], 1)?.aside;
