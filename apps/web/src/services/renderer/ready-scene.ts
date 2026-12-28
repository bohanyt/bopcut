// The next 3D scene or model, got ready before its cut (see model3d/ready).
import { loadModelTools, modelRenderSize } from "@/model3d/graphics";
import { model3dState } from "@/model3d/state";
import { is3dText } from "@/text3d/params";
import type { CanvasRenderer } from "./canvas-renderer";
import { cameraNow, litNow, modelObject, roleOf } from "./compositor/space3d";
import { GraphicNode } from "./nodes/graphic-node";
import { Model3dNode } from "./nodes/model3d-node";
import { Space3dNode, SpaceModelNode } from "./nodes/space3d-node";
import { TextNode } from "./nodes/text-node";
import { modelPoseAt, resolveRenderTree } from "./resolve";

/**
 * Reads the models and the text in 3D a 3D scene shows at `time` (its own), or a model on its own, and answers
 * the steps left until they can be drawn at once; null without any. The flat clips of a scene are left out:
 * their pictures come as fast as on a flat canvas, and reading a video here would move the one that plays.
 */
export async function readyScene({ scene: shown, renderer, time, signal }: { scene: Space3dNode | Model3dNode; renderer: CanvasRenderer; time: number; signal: AbortSignal }): Promise<Iterator<boolean> | null> {
	if (shown instanceof Model3dNode) {
		const { preparedModel, readyModel3d } = await loadModelTools();
		signal.throwIfAborted();
		const { mediaId, file, timeOffset, params: { modelPlacement } } = shown.params;
		const model = await preparedModel(mediaId, file);
		signal.throwIfAborted();
		const { params, time: seconds } = modelPoseAt(shown, time - timeOffset);
		return readyModel3d({ model, state: model3dState(params), time: seconds, ...modelRenderSize(modelPlacement, renderer) });
	}
	// Nodes of its own: the frame that plays clears those of the tree.
	const scene = new Space3dNode(shown.view);
	for (const child of shown.children) {
		if (child instanceof SpaceModelNode) scene.add(new SpaceModelNode(child.params));
		else if (child instanceof TextNode && is3dText(child.params)) scene.add(new TextNode(child.params));
		else if (child instanceof GraphicNode && roleOf(child)) scene.add(new GraphicNode(child.params));
	}
	await resolveRenderTree({ node: scene, renderer, time, signal, quick: true });
	const { readySpace3d, textModel } = await loadModelTools();
	signal.throwIfAborted();
	const objects = scene.children.flatMap((child, index) => {
		const id = `ready:${index}`;
		if (child instanceof TextNode) {
			const { solid, place3d: place, transform } = child.resolved ?? {};
			return solid && place && transform ? [modelObject({ id, model: textModel(child.params.id), state: solid, seconds: 0, place, transform })] : [];
		}
		const now = child instanceof SpaceModelNode ? child.resolved : null;
		return now?.place3d ? [modelObject({ ...now, id, place: now.place3d })] : [];
	});
	const { width, height, outputWidth, outputHeight } = renderer;
	return objects.length ? readySpace3d({ objects, camera: scene.view ?? cameraNow(scene.children, height), ...litNow(scene.children), canvas: { width, height }, width: outputWidth, height: outputHeight }) : null;
}
