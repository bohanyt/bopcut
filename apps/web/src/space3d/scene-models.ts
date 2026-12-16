import { isModelFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { modelSourceSeconds } from "@/model3d/animation-time";
import { loadedModelCorners, loadedModelDistance } from "@/model3d/graphics";
import { modelParamsAt } from "@/model3d/params-at-time";
import { model3dState } from "@/model3d/state";
import type { ParamValues } from "@/params";
import type { SceneObject } from "./scene-objects";
import type { Sight, Vec } from "./sight";

/** What finding a 3D scene's models in the picture needs to know of the project: for `sceneObjects`, and `hitModel` for `objectsAt`. */
export function sceneModels(mediaAssets: MediaAsset[], canvas: Sight["canvas"], time: number) {
	const files = new Map(mediaAssets.flatMap(({ id, type, file }) => (type === "image" && isModelFile(file) ? [[id, file] as const] : [])));
	return {
		mediaAssets,
		time,
		isModel: (mediaId: string) => files.has(mediaId),
		modelCorners: (mediaId: string, params: ParamValues): readonly Vec[] | undefined => loadedModelCorners({ id: mediaId, file: files.get(mediaId), params }),
		hitModel: ({ element, at: [x, y], place, scale }: SceneObject, ray: { from: Vec; toward: Vec }): number | null | undefined => {
			if (element.type !== "image") return null;
			const { mediaId: id, params, animations, startTime, trimStart } = element;
			const localTime = time - startTime;
			return loadedModelDistance({
				id, file: files.get(id), canvas, ray, place: { ...place, x, y }, scale,
				state: model3dState(modelParamsAt({ params, animations, localTime })), seconds: modelSourceSeconds(localTime, trimStart),
			});
		},
	};
}
