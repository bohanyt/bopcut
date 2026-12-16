import type { PreparedModel } from "@/model3d/render";
import type { Model3dState } from "@/model3d/state";
import type { SceneCamera } from "@/space3d/camera";
import { BaseNode } from "./base-node";
import type { Model3dNodeParams } from "./model3d-node";
import { VisualNode, type ResolvedVisualNodeState } from "./visual-node";

/**
 * A 3D scene (space3d/): its children stand in one space, drawn together as its camera sees them. Every
 * child is resolved flat (in the middle of the canvas, not turned) with its place in the scene beside it.
 */
export class Space3dNode extends BaseNode {
	/** The picture drawn last, and what it was drawn from: the same scene again is not drawn again. */
	drawn: { key: string; canvas: OffscreenCanvas; version: number } | null = null;
	/** Motion blur: the shares of the open shutter the scene is drawn at in this frame, to average; none: once. */
	shares: readonly number[] = [];

	/** `view`: seen from there in place of from its camera (looking around in the preview). */
	constructor(readonly view?: SceneCamera) {
		super();
	}
}

export interface ResolvedSpaceModelState extends ResolvedVisualNodeState {
	model: PreparedModel;
	/** The clip's 3D settings at this moment. */
	state: Model3dState;
	/** Seconds into the clip's source, for the file's own animation. */
	seconds: number;
}

/** A 3D model in a 3D scene: an object of the scene, not a picture (a clip on its own is a Model3dNode). */
export class SpaceModelNode extends VisualNode<Model3dNodeParams, ResolvedSpaceModelState> {}
