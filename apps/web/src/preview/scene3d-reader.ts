// The open 3D scene as the preview shows it now: what it is seen with, and what stands where.
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { loadedModelTools } from "@/model3d/graphics";
import type { SceneCamera } from "@/space3d/camera";
import { sceneModels } from "@/space3d/scene-models";
import { sceneCameraAt, type SceneObject, sceneObjects } from "@/space3d/scene-objects";
import type { Sight } from "@/space3d/sight";
import type { SceneTracks } from "@/timeline";
import { is3dScene } from "@/timeline/scene3d";
import { useFreeView } from "./free-view-store";

export type OpenScene3d = {
	sceneId: string;
	time: number;
	tracks: SceneTracks;
	sight: Sight;
	/** The camera the video is seen with, also while the person looks from somewhere else. */
	camera: SceneCamera;
	isFree: boolean;
	objects: readonly SceneObject[];
	models: ReturnType<typeof sceneModels>;
	/** The models shown whose file is not read yet: their boxes are a guess. */
	unread: readonly MediaAsset[];
};

let last: { key: readonly unknown[]; scene: OpenScene3d } | null = null;

/** The open 3D scene; null in a flat one. The same object again while nothing it is read from has changed. */
export function readScene3d(editor: EditorCore): OpenScene3d | null {
	const open = editor.scenes.getActiveSceneOrNull();
	if (!open || !is3dScene(open)) return null;
	const { width, height } = editor.project.getCanvasSize();
	const tracks = editor.timeline.getPreviewTracks() ?? open.tracks;
	// At the end of the timeline the last frame is what shows.
	const time = Math.min(editor.playback.getCurrentTime(), editor.timeline.getLastFrameTime());
	const assets = editor.media.getAssets();
	const free = useFreeView.getState().view;
	const view = free?.sceneId === open.id ? free.camera : null;
	const read = (asset: MediaAsset) => !!asset.file && !!loadedModelTools()?.cachedModel(asset.id, asset.file);
	// A model that was read since has its true box.
	const readNow = assets.reduce((sum, asset) => sum + Number(read(asset)), 0);
	const key = [open.id, width, height, tracks, time, assets, view, readNow];
	if (last && last.key.length === key.length && key.every((value, i) => Object.is(value, last!.key[i]))) return last.scene;
	const camera = sceneCameraAt(tracks, time);
	const sight = { canvas: { width, height }, camera: view ?? camera };
	const models = sceneModels(assets, sight.canvas, time);
	const objects = sceneObjects({ tracks, sight, ...models });
	const shown = new Set(objects.flatMap(({ kind, element }) => (kind === "model" && element.type === "image" ? [element.mediaId] : [])));
	const scene = {
		sceneId: open.id, time, tracks, sight, camera, isFree: view !== null, objects, models,
		unread: assets.filter((asset) => shown.has(asset.id) && !read(asset)),
	};
	last = { key, scene };
	return scene;
}
