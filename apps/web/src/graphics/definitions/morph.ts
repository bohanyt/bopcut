// A plain shape that changes into another one (#1704): `morphTo` says into which, and `morph` (0 to 1,
// with keyframes) how far. Every plain shape can be seen whole from its middle, so on the way each
// direction from the middle simply goes from one outline's distance to the other's; both shapes' corners
// are among the directions, so each end is the shape itself.
import type { ParamDefinition, ParamValues } from "@/params";

/** A point of an outline, from the middle of the shape. */
export type OutlinePoint = [x: number, y: number];
/** The points round a shape, close together where it is round. */
export type Outline = OutlinePoint[];

const TURN = Math.PI * 2;
/** Directions between the corners, so the sides bend smoothly on the way. */
const DIRECTIONS = 120;
const ROUND_STEPS = 12;

export function ellipseOutline(radiusX: number, radiusY: number): Outline {
	return Array.from({ length: 180 }, (_, index) => {
		const angle = (index * TURN) / 180;
		return [Math.cos(angle) * radiusX, Math.sin(angle) * radiusY];
	});
}

/** Straight sides between `corners`, each corner rounded by `radius` (as far as its sides have room). */
export function roundedOutline(corners: Outline, radius = 0): Outline {
	if (!(radius > 0)) return corners;
	return corners.flatMap((corner, index): Outline => {
		const toward = ([x, y]: OutlinePoint) => {
			const length = Math.hypot(x - corner[0], y - corner[1]) || 1;
			return { x: (x - corner[0]) / length, y: (y - corner[1]) / length, length };
		};
		const before = toward(corners[(index + corners.length - 1) % corners.length]);
		const after = toward(corners[(index + 1) % corners.length]);
		const half = Math.acos(Math.max(-1, Math.min(1, before.x * after.x + before.y * after.y))) / 2;
		const reach = Math.min(radius / Math.tan(half), before.length / 2, after.length / 2);
		const round = reach * Math.tan(half);
		// The middle of the rounding lies on the line that halves the corner.
		const along = Math.hypot(before.x + after.x, before.y + after.y) || 1;
		const away = round / Math.sin(half) / along;
		const middle = [corner[0] + (before.x + after.x) * away, corner[1] + (before.y + after.y) * away];
		const from = Math.atan2(corner[1] + before.y * reach - middle[1], corner[0] + before.x * reach - middle[0]);
		const to = Math.atan2(corner[1] + after.y * reach - middle[1], corner[0] + after.x * reach - middle[0]);
		const sweep = ((to - from + TURN * 1.5) % TURN) - Math.PI;
		return Array.from({ length: ROUND_STEPS + 1 }, (_, step) => {
			const angle = from + (sweep * step) / ROUND_STEPS;
			return [middle[0] + Math.cos(angle) * round, middle[1] + Math.sin(angle) * round];
		});
	});
}

export const rectangleOutline = (halfWidth: number, halfHeight: number, radius = 0): Outline =>
	roundedOutline([[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]], radius);

/** The corners of a polygon with `sides` sides, or of a star when `depth` (0 to 1) pulls every second one in. */
export const cornersOutline = (radius: number, sides: number, depth?: number): Outline =>
	Array.from({ length: depth === undefined ? sides : sides * 2 }, (_, index) => {
		const angle = -Math.PI / 2 + (index * Math.PI) / (depth === undefined ? sides / 2 : sides);
		const reach = depth !== undefined && index % 2 === 1 ? radius * depth : radius;
		return [Math.cos(angle) * reach, Math.sin(angle) * reach];
	});

/** The shapes a shape can change into, each as large as fits in the box's half width and height. */
const TARGETS = {
	rectangle: { labelKey: "shapes.rectangle", outline: (x: number, y: number) => rectangleOutline(x, y) },
	ellipse: { labelKey: "shapes.ellipse", outline: (x: number, y: number) => ellipseOutline(x, y) },
	triangle: { labelKey: "shapes.triangle", outline: (x: number, y: number) => cornersOutline(Math.min(x, y), 3) },
	diamond: { labelKey: "shapes.diamond", outline: (x: number, y: number) => cornersOutline(Math.min(x, y), 4) },
	pentagon: { labelKey: "shapes.pentagon", outline: (x: number, y: number) => cornersOutline(Math.min(x, y), 5) },
	hexagon: { labelKey: "shapes.hexagon", outline: (x: number, y: number) => cornersOutline(Math.min(x, y), 6) },
	star: { labelKey: "shapes.star", outline: (x: number, y: number) => cornersOutline(Math.min(x, y), 5, 0.45) },
} as const;
type Target = keyof typeof TARGETS;
export type MorphKey = "morphTo" | "morph";

/** The two settings of a shape that can change into another one; `own` is left out of the list. */
export function morphParams(own?: Target): ParamDefinition<MorphKey>[] {
	return [
		{
			key: "morphTo",
			labelKey: "params.morphTo",
			type: "select",
			default: "none",
			keyframable: false,
			options: [
				{ value: "none", labelKey: "params.none" },
				...(Object.keys(TARGETS) as Target[]).filter((target) => target !== own).map((target) => ({ value: target, labelKey: TARGETS[target].labelKey })),
			],
		},
		{
			key: "morph",
			labelKey: "params.morph",
			type: "number",
			// All the way, so choosing a shape shows it.
			default: 1,
			min: 0,
			max: 1,
			step: 0.01,
			unit: "percent",
			slider: {},
			dependencies: [{ param: "morphTo", notEquals: "none" }],
		},
	];
}

const turnOf = ([x, y]: OutlinePoint) => (Math.atan2(y, x) + TURN) % TURN;

/** How far the outline is from the middle, in any direction. */
function distances(outline: Outline): (angle: number) => number {
	const points = outline.map((point) => ({ point, angle: turnOf(point) })).sort((a, b) => a.angle - b.angle);
	return (angle) => {
		let low = 0, high = points.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (points[middle].angle <= angle) low = middle + 1;
			else high = middle;
		}
		const [ax, ay] = points[(low + points.length - 1) % points.length].point;
		const [bx, by] = points[low % points.length].point;
		// Where the direction crosses the side between the two points next to it.
		const across = Math.cos(angle) * (by - ay) - Math.sin(angle) * (bx - ax);
		return Math.abs(across) < 1e-9 ? Math.hypot(ax, ay) : (ax * (by - ay) - ay * (bx - ax)) / across;
	};
}

/** The outline `share` (0 to 1) of the way from one shape to the other. */
export function betweenOutlines(from: Outline, to: Outline, share: number): Outline {
	const [near, far] = [distances(from), distances(to)];
	const angles = [...from.map(turnOf), ...to.map(turnOf), ...Array.from({ length: DIRECTIONS }, (_, index) => (index * TURN) / DIRECTIONS)].sort((a, b) => a - b);
	return angles.filter((angle, index) => index === 0 || angle - angles[index - 1] > 1e-6).map((angle) => {
		const reach = near(angle) * (1 - share) + far(angle) * share;
		return [Math.cos(angle) * reach, Math.sin(angle) * reach];
	});
}

/**
 * The outline of a shape that is on its way to another one, or null when it is (still) itself: then it is
 * drawn as it always is. `inset`: how far the shape stays off the edges of its box, for its stroke.
 */
export function morphedPath({ params, width, height, inset, own }: {
	params: ParamValues; width: number; height: number; inset: number;
	own: (halfWidth: number, halfHeight: number) => Outline;
}): Path2D | null {
	const to = String(params.morphTo ?? "none");
	const share = Math.min(1, Math.max(0, Number(params.morph ?? 1)));
	if (!Object.hasOwn(TARGETS, to) || !(share > 0)) return null;
	const [halfWidth, halfHeight] = [Math.max(1, width / 2 - inset), Math.max(1, height / 2 - inset)];
	const target = TARGETS[to as Target].outline(halfWidth, halfHeight);
	const path = new Path2D();
	for (const [index, [x, y]] of (share === 1 ? target : betweenOutlines(own(halfWidth, halfHeight), target, share)).entries()) {
		if (index === 0) path.moveTo(width / 2 + x, height / 2 + y);
		else path.lineTo(width / 2 + x, height / 2 + y);
	}
	path.closePath();
	return path;
}
