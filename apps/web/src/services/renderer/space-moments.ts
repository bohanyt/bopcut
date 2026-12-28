// Motion blur in 3D: how far the clips of a 3D scene go while the shutter of a frame is open, and at which
// moments of it the scene is drawn. Their pictures are averaged by the 3D code (model3d/average.ts); flat
// clips in a flat scene are blurred by the compositor instead (motion-moments.ts).
import type { Model3dState } from "@/model3d/state";
import { nearness } from "@/space3d/camera";
import { along, axesOf, project, type Sight, targetOf, turned, type Vec } from "@/space3d/sight";
import { fittedModelScale, unitsPerPixel } from "@/space3d/units";
import type { AnyBaseNode } from "./nodes/base-node";
import { cameraNow, roleOf } from "./compositor/space3d";
import type { FrameSize } from "./compositor/types";
import { momentShares, PROBE_SHARES } from "./motion-moments";
import { GraphicNode } from "./nodes/graphic-node";
import { type Space3dNode, SpaceModelNode } from "./nodes/space3d-node";
import { type ResolvedTextNodeState, TextNode } from "./nodes/text-node";
import { VisualNode, type ResolvedPlace3d, type ResolvedVisualNodeState } from "./nodes/visual-node";

/** A 3D model, or the letters of a 3D text, at a moment: its settings, and where the file's own animation is. */
export type Pose = { state: Model3dState; clock: number };

/** A pose that changes in another way than by turning as a whole counts as going this many pixels. */
const POSED = 32;
/** Farther than anything goes that is still seen: something that comes past the camera. */
const FARTHEST = 1e6;

const turnsOf = ({ rotation, camera: { orbit, elevation, roll } }: Model3dState) => [...rotation, orbit, elevation, roll];
/** What else moves its outline: a new color or light smears nothing. */
const shapeOf = ({ parts, scale, distance, fov, camera: { target }, letters }: Model3dState) => JSON.stringify([
	[...parts], scale, distance, fov, target, letters && [letters.letters, letters.words, letters.size, letters.depth, letters.edge],
]);

/** How far what is `radius` pixels from the middle of it goes, over all these poses. */
export function poseTravel(poses: readonly Pose[], radius: number): number {
	let turnedBy = 0;
	let reshaped = false;
	for (const [index, pose] of poses.entries()) {
		const before = poses[index - 1];
		if (!before || (before.state === pose.state && before.clock === pose.clock)) continue;
		const turns = turnsOf(before.state);
		turnedBy += Math.hypot(...turnsOf(pose.state).map((angle, axis) => angle - turns[axis]));
		reshaped ||= before.clock !== pose.clock || shapeOf(before.state) !== shapeOf(pose.state);
	}
	return Math.max(turnedBy * radius, reshaped ? POSED : 0);
}

/** The corners of a flat clip where it stands, as the camera of `sight` is. */
function cornersOf({ x, y, z, width, height, ...place }: ResolvedPlace3d, { camera }: Sight): Vec[] {
	const middle = [x, y, z];
	const { right, down } = axesOf(camera);
	return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([across, downward]) => {
		const corner = [(across * width) / 2, (downward * height) / 2, 0];
		if (!place.faceCamera) return along(middle, turned(corner, place), 1);
		const [beside, under] = turned(corner, { rotate: place.rotate, rotateX: 0, rotateY: 0 });
		return along(along(middle, right, beside), down, under);
	});
}

/** Four points of what the camera looks at, at the edges of its picture: they pass by as it moves. */
function seenPoints({ camera, canvas }: Sight): Vec[] {
	const near = nearness(camera, camera.distance);
	const { right, down } = axesOf(camera);
	return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([across, downward]) =>
		along(along(targetOf(camera), right, (across * canvas.width) / 2 / near), down, (downward * canvas.height) / 2 / near));
}

/** A clip that stands in the scene itself, and is seen. */
function standing(node: AnyBaseNode) {
	if (!(node instanceof VisualNode || node instanceof TextNode) || (node instanceof GraphicNode && roleOf(node))) return null;
	const resolved: ResolvedVisualNodeState | ResolvedTextNodeState | null = node.resolved;
	return resolved?.place3d && resolved.opacity > 0 ? { node, resolved, place: resolved.place3d } : null;
}

/**
 * The shares of the open shutter a 3D scene is drawn at, or none when nothing in it that has motion blur moves:
 * its clips, and everything it shows when its camera has it. Lights and the ground stay as they are.
 */
export function sceneShares(node: Space3dNode, renderer: FrameSize, quick = false): ReturnType<typeof momentShares> {
	const still = { shares: [], reduced: false };
	if (!node.children.some((child) => (child instanceof VisualNode || child instanceof TextNode) && child.resolved?.atShare)) return still;
	const canvas = { width: renderer.width, height: renderer.height };
	const sights = PROBE_SHARES.map((share): Sight => ({ camera: node.view ?? cameraNow(node.children, renderer.height, share), canvas }));
	const cameraMoves = new Set(sights.map(({ camera }) => JSON.stringify(camera))).size > 1;
	const scale = renderer.outputWidth / renderer.width;
	/** How far the point that goes furthest goes in the picture; `points` has them at each of the times looked at. */
	const travelled = (points: readonly (readonly Vec[])[]): number => {
		let furthest = 0;
		for (const corner of points[0].keys()) {
			let gone = 0;
			let before: ReturnType<typeof project> = null;
			for (const [index, sight] of sights.entries()) {
				const now = project(sight, points[index][corner]);
				if (now && before) gone += Math.hypot(now.x - before.x, now.y - before.y) * scale;
				else if (index > 0 && (now || before)) gone = FARTHEST;
				before = now;
			}
			furthest = Math.max(furthest, Number.isFinite(gone) ? Math.min(gone, FARTHEST) : FARTHEST);
		}
		return furthest;
	};

	let most = 0;
	let finished = false;
	if (cameraMoves) {
		const points = seenPoints(sights[Math.floor(sights.length / 2)]);
		most = travelled(sights.map(() => points));
	}
	for (const child of node.children) {
		const clip = standing(child);
		if (!clip) continue;
		const { resolved, place } = clip;
		const isModel = child instanceof SpaceModelNode || (child instanceof TextNode && !!child.resolved?.solid);
		finished ||= isModel && (resolved.effectPasses.length > 0 || !!clip.node.params.masks?.length);
		const { atShare } = resolved;
		if (!cameraMoves && !atShare) continue;
		const moments = atShare && PROBE_SHARES.map((share) => atShare(share));
		// A model fitted to the frame fills a part of it only.
		const fitted = child instanceof SpaceModelNode && child.resolved?.state.placement === "fit"
			? (2 * fittedModelScale(canvas)) / unitsPerPixel(canvas.height) : null;
		const places = sights.map((_, index): ResolvedPlace3d => {
			const then = moments?.[index]?.place3d ?? place;
			return fitted === null ? then : { ...then, width: (then.width / canvas.width) * fitted, height: (then.height / canvas.height) * fitted };
		});
		most = Math.max(most, travelled(places.map((then, index) => cornersOf(then, sights[index]))));
		const poses = moments?.flatMap((moment) => moment?.pose ?? []) ?? [];
		if (poses.length > 1) {
			const middle = Math.floor(sights.length / 2);
			const near = project(sights[middle], [places[middle].x, places[middle].y, places[middle].z])?.near ?? 1;
			most = Math.max(most, poseTravel(poses, (Math.max(places[middle].width, places[middle].height) / 2) * near * scale));
		}
	}
	return momentShares({ travelled: most, cost: finished ? "masked" : "space", quick, reshaped: false });
}
