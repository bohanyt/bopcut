// Where a clip is, as another clip it is attached to carries it: the arithmetic (pure).
// A pose is in canvas pixels from the middle of the canvas (y down, z toward the viewer) and degrees, as
// a clip's own settings are. z, rotateX and rotateY count only inside a 3D scene.
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { Transform } from "@/rendering";

export interface Pose {
	x: number;
	y: number;
	z: number;
	rotate: number;
	rotateX: number;
	rotateY: number;
	scaleX: number;
	scaleY: number;
}

/** The setting behind each number of a pose. */
export const POSE_PATHS = {
	x: "transform.positionX", y: "transform.positionY", z: "transform.positionZ",
	rotate: "transform.rotate", rotateX: "transform.rotateX", rotateY: "transform.rotateY",
	scaleX: "transform.scaleX", scaleY: "transform.scaleY",
} as const satisfies Record<keyof Pose, string>;
export const POSE_KEYS = Object.keys(POSE_PATHS) as (keyof Pose)[];

export const transformOf = ({ x, y, rotate, scaleX, scaleY }: Pose): Transform => ({ position: { x, y }, rotate, scaleX, scaleY });

/** Below this size there is no telling where on it a clip is. */
const SMALLEST_HOLDER = 0.001;
/**
 * Whether a clip can be attached to another with this pose: it must not be shrunk to nothing, which settings and
 * keyframes stop short of, at the smallest scale.
 */
export const canHold = ({ scaleX, scaleY }: Pose): boolean => Math.min(Math.abs(scaleX), Math.abs(scaleY)) > MIN_TRANSFORM_SCALE;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;
const side = (value: number) => (value < 0 ? -1 : 1);
/** Never divided by nothing. */
const divisor = (value: number) => side(value) * Math.max(Math.abs(value), SMALLEST_HOLDER);

type Vec = readonly [number, number, number];
/** The right, the bottom and the front of something turned. */
type Turn = readonly [Vec, Vec, Vec];
const dot = (one: Vec, other: Vec) => one[0] * other[0] + one[1] * other[1] + one[2] * other[2];
/** A point given along the axes of `turn`. */
const out = (turn: Turn, [x, y, z]: Vec): Vec => [0, 1, 2].map((i) => turn[0][i] * x + turn[1][i] * y + turn[2][i] * z) as unknown as Vec;
/** How far a point goes along each axis of `turn`. */
const along = (turn: Turn, point: Vec): Vec => [dot(turn[0], point), dot(turn[1], point), dot(turn[2], point)];

/** As a card is turned in a 3D scene (space3d/sight.ts): about its own axis first, then back, then to the side. */
function turnOf({ rotate, rotateX, rotateY }: Pose): Turn {
	const [sz, cz, sx, cx, sy, cy] = [rotate, rotateX, rotateY].flatMap((value) => [Math.sin(radians(value)), Math.cos(radians(value))]);
	return [
		[cz * cy + sz * sx * sy, sz * cx, sz * sx * cy - cz * sy],
		[cz * sx * sy - sz * cy, cz * cx, cz * sx * cy + sz * sy],
		[cx * sy, -sx, cx * cy],
	];
}

type Angles = Pick<Pose, "rotate" | "rotateX" | "rotateY">;
/** The same direction as `value` degrees, at most half a turn from `near`. */
const unwound = (value: number, near: number) => value + 360 * Math.round((near - value) / 360);

/** The angles that turn something like this; of the many that do, those nearest to `near`. */
function anglesOf([right, down, front]: Turn, near: Angles): Angles {
	const sx = Math.max(-1, Math.min(1, -front[1]));
	const level = Math.abs(sx) > 1 - 1e-9;
	const rotateX = degrees(Math.asin(sx));
	// Tipped straight back, turning about its own axis and to the side are the same: it is all the first.
	const rotate = degrees(level ? Math.atan2(-down[0], right[0]) : Math.atan2(right[1], down[1]));
	const rotateY = level ? 0 : degrees(Math.atan2(front[0], front[2]));
	const [one, other] = [{ rotate, rotateX, rotateY }, { rotate: rotate + 180, rotateX: 180 - rotateX, rotateY: rotateY + 180 }].map((angles) => {
		const found = { rotate: unwound(angles.rotate, near.rotate), rotateX: unwound(angles.rotateX, near.rotateX), rotateY: unwound(angles.rotateY, near.rotateY) };
		return { found, far: Math.abs(found.rotate - near.rotate) + Math.abs(found.rotateX - near.rotateX) + Math.abs(found.rotateY - near.rotateY) };
	});
	return (other.far < one.far - 1e-6 ? other : one).found;
}

const tilted = (pose: Pose) => pose.rotateX % 360 !== 0 || pose.rotateY % 360 !== 0;
/** How much a holder stretches something along its depth, as 3D text and models do. */
const depth = ({ scaleX, scaleY }: Pose) => Math.sqrt(Math.abs(scaleX * scaleY));

/**
 * How much a holder stretches a clip that stands turned in it like this, along the clip's right and its
 * bottom. With another width than height this is exact for a clip that is level or upright in the holder;
 * one in between would come out slanted, which a clip cannot be: it only gets longer or shorter.
 */
function stretch({ scaleX, scaleY }: Pose, right: Vec, down: Vec, deep: number): [number, number] {
	const [x, y] = [Math.abs(scaleX), Math.abs(scaleY)];
	if (x === y) return [x, x];
	const by = ([a, b, c]: Vec) => Math.hypot(a * x, b * y, c * deep);
	return [by(right), by(down)];
}
const flat = (degrees: number): [Vec, Vec] => {
	const [sin, cos] = [Math.sin(radians(degrees)), Math.cos(radians(degrees))];
	return [[cos, sin, 0], [-sin, cos, 0]];
};
/** Seen in a mirror (the holder is flipped), a turn goes the other way. */
const mirrored = ([right, down, front]: Turn, { scaleX, scaleY }: Pose): Turn => {
	const [x, y] = [side(scaleX), side(scaleY)];
	return [[right[0], right[1] * x * y, right[2] * x], [down[0] * x * y, down[1], down[2] * y], [front[0] * x, front[1] * y, front[2]]];
};

/** Where something is that stands at `own` in what `holder` holds. `space`: in a 3D scene. */
export function placed(holder: Pose, own: Pose, space: boolean): Pose {
	const flip = side(holder.scaleX) * side(holder.scaleY);
	const deep = depth(holder);
	const offset: Vec = [own.x * holder.scaleX, own.y * holder.scaleY, own.z * deep];
	const sizes = ([x, y]: [number, number]) => ({ scaleX: own.scaleX * side(holder.scaleX) * x, scaleY: own.scaleY * side(holder.scaleY) * y });
	const turn = flip * own.rotate;
	const near: Angles = { rotate: holder.rotate + turn, rotateX: holder.rotateX + own.rotateX, rotateY: holder.rotateY + own.rotateY };
	if (!space || (!tilted(holder) && !tilted(own))) {
		const [x, y] = out(turnOf({ ...holder, rotateX: 0, rotateY: 0 }), offset);
		const [right, down] = flat(turn);
		return { ...(space ? near : own), rotate: near.rotate, x: holder.x + x, y: holder.y + y, z: space ? holder.z + offset[2] : own.z, ...sizes(stretch(holder, right, down, deep)) };
	}
	const held = turnOf(holder);
	const inside = mirrored(turnOf(own), holder);
	const [x, y, z] = out(held, offset);
	const turned: Turn = [out(held, inside[0]), out(held, inside[1]), out(held, inside[2])];
	return { x: holder.x + x, y: holder.y + y, z: holder.z + z, ...anglesOf(turned, near), ...sizes(stretch(holder, inside[0], inside[1], deep)) };
}

/** The other way round: where something at `there` stands in what `holder` holds. */
export function within(holder: Pose, there: Pose, space: boolean): Pose {
	const flip = side(holder.scaleX) * side(holder.scaleY);
	const deep = Math.max(depth(holder), SMALLEST_HOLDER);
	const from: Vec = [there.x - holder.x, there.y - holder.y, there.z - holder.z];
	const place = ([x, y, z]: Vec) => ({ x: x / divisor(holder.scaleX), y: y / divisor(holder.scaleY), z: z / deep });
	const sizes = ([x, y]: [number, number]) => ({ scaleX: (there.scaleX * side(holder.scaleX)) / divisor(x), scaleY: (there.scaleY * side(holder.scaleY)) / divisor(y) });
	const turn = there.rotate - holder.rotate;
	const near: Angles = { rotate: flip * turn, rotateX: there.rotateX - holder.rotateX, rotateY: there.rotateY - holder.rotateY };
	if (!space || (!tilted(holder) && !tilted(there))) {
		const own = place(along(turnOf({ ...holder, rotateX: 0, rotateY: 0 }), from));
		const [right, down] = flat(turn);
		return { ...(space ? near : there), rotate: near.rotate, x: own.x, y: own.y, z: space ? own.z : there.z, ...sizes(stretch(holder, right, down, deep)) };
	}
	const held = turnOf(holder);
	const now = turnOf(there);
	const inside: Turn = [along(held, now[0]), along(held, now[1]), along(held, now[2])];
	return { ...place(along(held, from)), ...anglesOf(mirrored(inside, holder), near), ...sizes(stretch(holder, inside[0], inside[1], deep)) };
}

export const samePose = (one: Pose, other: Pose, space: boolean): boolean =>
	POSE_KEYS.every((key) => one[key] === other[key] || (!space && (key === "z" || key === "rotateX" || key === "rotateY")));
