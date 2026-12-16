import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isModelFile } from "@/media/media-utils";
import { loadedGroundHeight } from "@/model3d/graphics";
import type { SceneOptions } from "@/space3d/into-scene";

/** What turning clips into a 3D scene, and back, needs to know about the project. */
export function scene3dOptions(editor: EditorCore): SceneOptions {
	const t = getBrowserTranslator();
	const models = new Map(editor.media.getAssets().flatMap(({ id, type, file }) => (type === "image" && isModelFile(file) ? [[id, file] as const] : [])));
	return {
		canvas: editor.project.getCanvasSize(),
		isModel: (mediaId) => models.has(mediaId),
		groundUnder: (mediaId, params) => loadedGroundHeight(mediaId, models.get(mediaId), params),
		names: { camera: t("shapes.camera3d"), light: t("shapes.light3d"), ambient: t("params.ambientIntensity"), ground: t("shapes.ground3d") },
	};
}
